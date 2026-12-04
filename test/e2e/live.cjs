#!/usr/bin/env node
// Live delivery check of one review on production, in a real browser: a song is done when this
// passes (add-song, "Done = live"; the owner's order of 2026-11-28: not done until verified in a
// browser through Playwright on the delivery).
//
//   node test/e2e/live.cjs <slug> [--expect <sha>] [--base URL] [--out dir]
//   npm run live -- <slug> --expect <sha>
//
// Every expectation is derived from this checkout's static/data/catalog.json and the review's
// front matter, never typed in: the page's path in each language, its video, its concepts, its
// curated connections and the reviews that link back to it (connections and related tracks),
// its versions (each row with its still, each id present), each language's social card
// (og/<page path slugified>.jpg) and, per production's og/manifest.json, that it is the track card
// of this very track in that language with its still (rule project.social-preview), the search
// indexes. revision.txt must start with --expect when
// given. The run is "deployed" when production serves the commit under test: revision.txt starts
// with --expect, or (without --expect) equals this checkout's HEAD. Only a run that is not
// deployed (production behind the checkout) may skip: a backlink from a review production does
// not have yet, and a versions section the live templates do not render yet (then each version
// other than the page's own video must still appear somewhere on the page). Deployed, both
// fail. Each language is opened on a
// desktop (1440 px) and a phone (390 px); screenshots go to --out (default: a temporary
// directory). Exit 0 pass, 1 a failure, 2 usage, 3 skipped (playwright-core not installed).
// CHROME_PATH=<binary> uses that browser instead of Playwright's chromium.
//
//   node test/e2e/live.cjs --all-cards [--sample <n>] [--base URL]
//
// Every card of production at once, without a browser: for every page of the live sitemap its
// card is in og/manifest.json, of a designed kind, in the page's language and of the page's
// path, and every track page in every language has the track card of its own track (with its
// still when the track has a video), judged against the live data/catalog.json; then <n>
// (default 40) of the images, the first of each kind and a spread of the rest, answer a HEAD with
// 200, the card format and a size within data/media.toml [social] card_kb.
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
const DEFAULT_BASE = 'https://korczis.github.io/sonic-playground';
// Third-party frames (the YouTube player, its ads and fonts) are not the site's console.
const FOREIGN = /youtube|ytimg|doubleclick|googlevideo|google\.com|gstatic/i;
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900, mobile: false },
  { name: 'phone', width: 390, height: 844, mobile: true },
];

function usage(message) {
  if (message) console.error(`live: ${message}`);
  console.error('usage: node test/e2e/live.cjs <slug> [--expect <sha>] [--base URL] [--out dir]');
  process.exit(2);
}

function args(argv) {
  const out = { slug: '', expect: '', base: DEFAULT_BASE, out: '', allCards: false, sample: '40' };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--all-cards') out.allCards = true;
    else if (a === '--expect' || a === '--base' || a === '--out' || a === '--sample') {
      if (!argv[i + 1]) usage(`${a} needs a value`);
      out[a.slice(2)] = argv[i + 1];
      i += 1;
    } else if (a.startsWith('--')) usage(`unknown option ${a}`);
    else if (!out.slug) out.slug = a.replace(/\.md$/, '').replace(/\/$/, '');
    else usage(`one slug only (got ${a})`);
  }
  if (!out.slug && !out.allCards) usage('a review slug (or --all-cards) is required');
  out.base = out.base.replace(/\/+$/, '');
  return out;
}

// The sources named in a front matter's `connections = [ ... ]` (an inline array of tables).
function connections(text) {
  const front = (text.split(/^\+\+\+\s*$/m)[1]) || '';
  const block = front.match(/^connections = \[([\s\S]*?)^\]/m);
  return block ? [...block[1].matchAll(/source = "([^"]+\.md)"/g)].map((m) => m[1]) : [];
}

// The social card of a page, named as templates/base.html names it: the page path slugified,
// in the format of static/data/images.json (data/media.toml [social]), its URL carrying the cards'
// version (?v=<version>) so a network that cached the card by its URL fetches the new one.
// The kinds scripts/og.cjs designs a card for, written here so a manifest cannot widen them.
const CARD_KINDS = ['home', 'track', 'taxonomy', 'term', 'concept', 'yearbook', 'yearbooks', 'archive', 'insights',
  'welcome', 'author', 'visualizer', 'visualizations', '404'];
function cardQuery() {
  return `?v=${JSON.parse(fs.readFileSync(path.join(ROOT, 'static/data/images.json'), 'utf8')).social.version}`;
}
function cardKey(pagePath) {
  return pagePath.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'home';
}
function socialImage(pagePath) {
  const media = JSON.parse(fs.readFileSync(path.join(ROOT, 'static/data/images.json'), 'utf8'));
  const ext = media.social.format === 'jpeg' ? 'jpg' : media.social.format;
  return `og/${cardKey(pagePath)}.${ext}`;
}

/** Why a manifest entry is not the track card of `track` at `pagePath` in `lang` ('' if it is). */
function notTrackCard(card, track, lang, pagePath) {
  if (!card) return 'no entry in og/manifest.json';
  if (card.kind !== 'track' || card.track !== track.source) return `a ${card.kind} card of ${card.track || card.path}`;
  if (card.lang !== lang || card.path !== pagePath) return `the card of /${card.path} in ${card.lang}`;
  if (track.youtube && !track.video_gone && !card.still) return 'a track card without its still';
  return '';
}

// --all-cards: every card of production against the live manifest, sitemap and catalogue.
async function allCards(opts) {
  const get = (p) => fetch(`${opts.base}/${p}?live=${Date.now()}`);
  const manifest = await get('og/manifest.json').then((r) => (r.ok ? r.json() : null)).catch(() => null);
  if (!manifest) {
    console.log(`FAIL ${opts.base}/og/manifest.json is not served`);
    process.exit(1);
  }
  const catalog = await (await get('data/catalog.json')).json();
  const social = (await (await get('data/images.json')).json()).social;
  const sitemap = await (await get('sitemap.xml')).text();
  const prefix = new URL(opts.base + '/').pathname;
  const pages = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname.slice(prefix.length))
    .filter((p) => !/\/page\/1\/$/.test(p)); // a listing's first page is a redirect stub, no page
  const tracks = new Map();
  for (const t of catalog.tracks) {
    tracks.set(t.path, [(catalog.languages || ['en'])[0], t]);
    for (const [lang, tr] of Object.entries(t.i18n || {})) if (tr.path) tracks.set(tr.path, [lang, t]);
  }
  const failures = [];
  const perKind = {};
  for (const p of pages) {
    const card = manifest.cards[cardKey(p)];
    const langs = catalog.languages || ['en'];
    const lang = langs.includes(p.split('/')[0]) ? p.split('/')[0] : langs[0];
    let why = '';
    if (tracks.has(p)) why = notTrackCard(card, tracks.get(p)[1], tracks.get(p)[0], p);
    else if (!card) why = 'no entry in og/manifest.json';
    else if (!CARD_KINDS.includes(card.kind) || card.kind === 'track') why = `a ${card.kind} card`;
    else if (card.lang !== lang || card.path !== p) why = `the card of /${card.path} in ${card.lang}`;
    if (why) failures.push(`/${p}: ${why}`);
    if (card) perKind[`${card.lang}:${card.kind}`] = (perKind[`${card.lang}:${card.kind}`] || 0) + 1;
  }
  console.log(`${failures.length ? 'FAIL' : 'PASS'} ${pages.length} page(s), every one its own card ` +
    `(${Object.entries(perKind).sort().map(([k, n]) => `${k}=${n}`).join(' ')})`);
  failures.slice(0, 20).forEach((f) => console.log(`  ${f}`));
  // A sample of the images: the first card of each kind and an even spread of the rest.
  const keys = Object.keys(manifest.cards);
  const n = Math.max(1, Number(opts.sample) || 40);
  const firsts = [...new Set(keys.map((k) => manifest.cards[k].kind))].map((kind) => keys.find((k) => manifest.cards[k].kind === kind));
  const spread = Array.from({ length: Math.max(0, n - firsts.length) }, (_, i) => keys[Math.floor((i * keys.length) / Math.max(1, n - firsts.length))]);
  const sample = [...new Set([...firsts, ...spread])];
  const bad = [];
  for (const k of sample) {
    const r = await fetch(`${opts.base}/og/${k}.${manifest.ext}`, { method: 'HEAD' }).catch(() => null);
    const size = Number(r && r.headers.get('content-length'));
    // Its size is the one og.cjs recorded when it rendered the card: a stub or a stale file differs.
    if (!r || !r.ok || r.headers.get('content-type') !== `image/${social.format}` || size !== manifest.cards[k].bytes
      || !(size >= social.card_min_kb * 1024 && size <= social.card_kb * 1024)) {
      bad.push(`og/${k}.${manifest.ext}: ${r ? `${r.status} ${r.headers.get('content-type')} ${size} B` : 'no answer'}` +
        ` (the manifest: ${manifest.cards[k].bytes} B)`);
    }
  }
  console.log(`${bad.length ? 'FAIL' : 'PASS'} ${sample.length} card image(s) answer HEAD 200 as image/${social.format}, ` +
    `the size og.cjs recorded, within ${social.card_min_kb}-${social.card_kb} kB`);
  bad.slice(0, 20).forEach((f) => console.log(`  ${f}`));
  process.exit(failures.length || bad.length ? 1 : 0);
}

// The commit this checkout is at, to tell a page the checkout has and production not yet.
function head() {
  try {
    return require('node:child_process').execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  } catch (e) {
    return '';
  }
}

// What production must show for the review, from the checkout's data.
function expectations(slug) {
  const catalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'static/data/catalog.json'), 'utf8'));
  const source = `${slug}.md`;
  const track = catalog.tracks.find((t) => t.source === source);
  if (!track) usage(`${source} is not in static/data/catalog.json`);
  const bySource = new Map(catalog.tracks.map((t) => [t.source, t]));
  const slugOf = new Map(catalog.concepts.map((c) => [c.term, c.slug]));
  const own = connections(fs.readFileSync(path.join(ROOT, 'content', source), 'utf8'))
    .filter((s) => bySource.has(s));
  const back = new Set();
  for (const file of fs.readdirSync(path.join(ROOT, 'content'))) {
    if (!/^[^.]+\.md$/.test(file) || file === source || !bySource.has(file)) continue;
    if (connections(fs.readFileSync(path.join(ROOT, 'content', file), 'utf8')).includes(source)) back.add(file);
  }
  for (const t of catalog.tracks) {
    if (t.source !== source && (t.related || []).some((r) => r.source === source)) back.add(t.source);
  }
  const langs = track.langs || ['en'];
  return {
    track,
    source,
    langs,
    paths: Object.fromEntries(langs.map((l) => [l, l === 'en' ? track.path : track.i18n[l].path])),
    titles: Object.fromEntries(langs.map((l) => [l, l === 'en' ? track.title : track.i18n[l].title])),
    social: Object.fromEntries(langs.map((l) => [l, socialImage(l === 'en' ? track.path : track.i18n[l].path)])),
    concepts: (track.facets.concept || []).map((term) => slugOf.get(term)).filter(Boolean),
    connections: own.map((s) => bySource.get(s).path),
    backlinks: [...back].sort().map((s) => bySource.get(s).path),
    versions: track.versions || [],
  };
}

async function main() {
  const opts = args(process.argv.slice(2));
  if (opts.allCards) return allCards(opts);
  const want = expectations(opts.slug);
  let chromium;
  try {
    ({ chromium } = require('playwright-core'));
  } catch (e) {
    console.log('live: playwright-core not installed (npm ci); skipped');
    process.exit(3);
  }
  const out = opts.out || fs.mkdtempSync(path.join(os.tmpdir(), `live-${opts.slug}-`));
  fs.mkdirSync(out, { recursive: true });
  const results = [];
  const check = (ok, what) => {
    results.push({ ok: !!ok, what });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${what}`);
  };
  const skip = (what) => {
    results.push({ ok: true, skipped: true, what });
    console.log(`SKIP ${what}`);
  };
  const bust = () => `?live=${Date.now()}`;
  const url = (p) => `${opts.base}/${p}`;

  console.log(`live: ${want.source} on ${opts.base} (${want.langs.join(', ')}; ` +
    `${want.versions.length} version(s), ${want.concepts.length} concept(s), ` +
    `${want.connections.length} connection(s), ${want.backlinks.length} backlink(s)); screenshots ${out}`);

  const revision = await fetch(url(`revision.txt${bust()}`)).then((r) => (r.ok ? r.text() : '')).catch(() => '');
  if (opts.expect) {
    check(revision.trim().startsWith(opts.expect), `revision.txt serves ${opts.expect} (got ${revision.trim().slice(0, 12) || 'nothing'})`);
  } else {
    skip(`revision.txt not compared (no --expect); production serves ${revision.trim().slice(0, 12) || 'nothing'}`);
  }
  // Deployed: production serves the commit under test, the one --expect names (whichever
  // checkout runs this), or without --expect this checkout's HEAD. Only a run that is not deployed
  // (production behind the checkout) may skip what production cannot have yet.
  const served = revision.trim();
  const checkout = head();
  const deployed = opts.expect ? served.startsWith(opts.expect) : !!checkout && served === checkout;
  if (opts.expect && checkout && !checkout.startsWith(opts.expect)) {
    // Not a failure by itself (a feature checkout merged into main expects the same pages), but
    // a checkout ahead of --expect expects pages that commit does not have: name it.
    console.log(`NOTE the expectations come from this checkout (${checkout.slice(0, 12)}), not from ${opts.expect}`);
  }
  if (!deployed) {
    skip(`production serves ${served.slice(0, 12) || 'nothing'}, not the commit under test ` +
      `(${(opts.expect || checkout).slice(0, 12) || 'unknown'}): a backlink from a review production lacks, ` +
      'and a versions section its templates lack, are skipped');
  }

  const launch = { headless: true };
  if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
  const browser = await chromium.launch(launch);
  try {
    for (const lang of want.langs) {
      for (const vp of VIEWPORTS) {
        await page(browser, lang, vp);
      }
    }
    await resources();
    await backlinks();
  } finally {
    await browser.close();
  }

  async function page(b, lang, vp) {
    const tag = `${lang}/${vp.name}`;
    const ctx = await b.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.mobile, hasTouch: vp.mobile });
    const p = await ctx.newPage();
    const errors = [];
    p.on('console', (m) => {
      if (m.type() === 'error' && !FOREIGN.test((m.location() || {}).url || '')) errors.push(m.text());
    });
    p.on('pageerror', (e) => errors.push(String(e)));
    const pagePath = want.paths[lang];
    const resp = await p.goto(url(pagePath) + bust(), { waitUntil: 'networkidle' }).catch((e) => ({ status: () => String(e) }));
    check(resp && resp.status() === 200, `${tag}: ${pagePath} answers 200 (${resp && resp.status()})`);
    const seen = await p.evaluate(() => {
      const attr = (s, a) => (document.querySelector(s) || { getAttribute: () => '' }).getAttribute(a) || '';
      const ld = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => {
        try { return JSON.parse(s.textContent); } catch (e) { return null; }
      });
      const still = document.querySelector('[data-video] img');
      return {
        title: document.title,
        lang: document.documentElement.lang,
        desc: attr('meta[name="description"]', 'content'),
        ogType: attr('meta[property="og:type"]', 'content'),
        ogImage: attr('meta[property="og:image"]', 'content'),
        canonical: attr('link[rel="canonical"]', 'href'),
        hreflang: [...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((l) => l.hreflang),
        ld,
        hrefs: [...document.querySelectorAll('main a[href]')].map((a) => a.href),
        html: document.documentElement.outerHTML,
        still: still ? { src: still.currentSrc || still.src, ok: still.complete && still.naturalWidth > 0 } : null,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    const title = want.titles[lang];
    check(seen.title.includes(want.track.track) || seen.title.includes(title), `${tag}: title "${seen.title}"`);
    check(seen.lang.startsWith(lang), `${tag}: html lang ${seen.lang}`);
    check(seen.desc.length >= 50, `${tag}: meta description (${seen.desc.length} chars)`);
    check(seen.ogType === 'music.song' && seen.ogImage.endsWith(`/${want.social[lang]}${cardQuery()}`),
      `${tag}: og:type ${seen.ogType}, og:image ${seen.ogImage}`);
    check(seen.canonical.endsWith(`/${pagePath}`), `${tag}: canonical ${seen.canonical}`);
    const hreflangMissing = want.langs.filter((l) => !seen.hreflang.includes(l));
    check(hreflangMissing.length === 0, `${tag}: hreflang ${seen.hreflang.join(',')}${hreflangMissing.length ? ' (missing ' + hreflangMissing.join(',') + ')' : ''}`);
    const flat = JSON.stringify(seen.ld);
    check(seen.ld.length > 0 && seen.ld.every(Boolean) && flat.includes('MusicRecording'), `${tag}: JSON-LD parses, MusicRecording`);
    const linked = (target) => seen.hrefs.some((h) => h.split(/[?#]/)[0].endsWith(`/${target}`));
    const prefix = lang === 'en' ? '' : `${lang}/`;
    const conceptsMissing = want.concepts.filter((c) => !linked(`${prefix}concept/${c}/`));
    check(conceptsMissing.length === 0, `${tag}: links its ${want.concepts.length} concept page(s)${conceptsMissing.length ? ' (missing ' + conceptsMissing.join(',') + ')' : ''}`);
    const connectionsMissing = want.connections.filter((c) => !seen.hrefs.some((h) => h.includes(`/${c}`)));
    check(connectionsMissing.length === 0, `${tag}: links its ${want.connections.length} connection(s)${connectionsMissing.length ? ' (missing ' + connectionsMissing.join(',') + ')' : ''}`);
    if (want.track.youtube) {
      check(seen.still && seen.still.ok, `${tag}: the video's still loaded (${seen.still ? seen.still.src : 'none'})`);
    }
    await versions(p, tag, seen.html);
    check(seen.overflow <= 1, `${tag}: no horizontal overflow (${seen.overflow}px)`);
    await p.screenshot({ path: path.join(out, `${lang}-${vp.name}-top.png`) });
    if (want.track.youtube) {
      // Play: the still turns into the youtube-nocookie player of the review's own video.
      await p.click('[data-video] [data-play]').catch(() => {});
      await p.waitForFunction(() => !!document.querySelector('iframe#player-video'), null, { timeout: 15000 }).catch(() => {});
      const src = await p.evaluate(() => (document.querySelector('iframe#player-video') || {}).src || '');
      check(src.includes('youtube-nocookie.com') && src.includes(want.track.youtube), `${tag}: plays ${want.track.youtube} (${src.slice(0, 80) || 'no player'})`);
      await p.waitForTimeout(1500);
      await p.screenshot({ path: path.join(out, `${lang}-${vp.name}-playing.png`) });
    }
    check(errors.length === 0, `${tag}: no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }

  async function versions(p, tag, html) {
    if (!want.versions.length) return;
    const section = p.locator('section[aria-labelledby="versions-title"]');
    const keys = want.versions.map((v) => v.youtube || v.url);
    if (await section.count() === 0) {
      if (deployed) {
        check(false, `${tag}: the versions section (section[aria-labelledby="versions-title"]) is missing, ` +
          `though the catalogue lists ${keys.length} version(s)`);
        return;
      }
      skip(`${tag}: no versions section on production yet; looking for the other versions' ids anywhere`);
      // The page's own video is always in its HTML: only the other versions prove anything.
      const others = want.versions.filter((v) => !v.this_page).map((v) => v.youtube || v.url);
      if (!others.length) return;
      const missing = others.filter((k) => !html.includes(k));
      check(missing.length === 0, `${tag}: every other version (${others.length}) appears on the page${missing.length ? ' (missing ' + missing.join(',') + ')' : ''}`);
      return;
    }
    await section.scrollIntoViewIfNeeded();
    // Stills below the fold load lazily: bring each into view, then wait for them all.
    for (const img of await section.locator('img').all()) await img.scrollIntoViewIfNeeded().catch(() => {});
    await p.waitForFunction(() => [...document.querySelectorAll('section[aria-labelledby="versions-title"] img')]
      .every((i) => i.complete), null, { timeout: 15000 }).catch(() => {});
    const rows = await section.evaluate((s) => ({
      html: s.innerHTML,
      stills: [...s.querySelectorAll('img')].map((i) => ({ src: i.currentSrc || i.src, srcset: i.srcset || '',
        ok: i.complete && i.naturalWidth > 0, sized: !!(i.getAttribute('width') && i.getAttribute('height') && i.getAttribute('sizes')) })),
    }));
    const missing = keys.filter((k) => !rows.html.includes(k));
    check(missing.length === 0, `${tag}: the versions section lists all ${keys.length}${missing.length ? ' (missing ' + missing.join(',') + ')' : ''}`);
    const stillOf = (id) => rows.stills.find((s) => s.src.includes(`/vi/${id}/`) || s.srcset.includes(`/vi/${id}/`));
    const shown = want.versions.filter((v) => v.youtube && !v.gone);
    const broken = shown.filter((v) => { const s = stillOf(v.youtube); return !s || !s.ok || !s.sized; }).map((v) => v.youtube);
    check(broken.length === 0, `${tag}: ${shown.length} version still(s) loaded with srcset, sizes, width and height${broken.length ? ' (not: ' + broken.join(',') + ')' : ''}`);
    const goneShown = want.versions.filter((v) => v.gone && stillOf(v.youtube)).map((v) => v.youtube);
    check(goneShown.length === 0, `${tag}: no still requested for a gone version${goneShown.length ? ' (' + goneShown.join(',') + ')' : ''}`);
    await p.screenshot({ path: path.join(out, `${tag.replace('/', '-')}-versions.png`) });
  }

  async function resources() {
    // What each language's card shows, per production's manifest (scripts/og.cjs).
    const manifest = await fetch(url(`og/manifest.json${bust()}`)).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    for (const lang of want.langs) {
      const og = want.social[lang];
      const r = await fetch(url(og + bust())).catch(() => null);
      check(r && r.ok && /^image\//.test(r.headers.get('content-type') || ''), `${og}: ${r ? r.status + ' ' + r.headers.get('content-type') : 'no answer'}`);
      if (!manifest && !deployed) {
        skip(`${og}: production serves no og/manifest.json yet, so what the card shows is not checked`);
      } else {
        const why = notTrackCard(manifest && manifest.cards[cardKey(want.paths[lang])], want.track, lang, want.paths[lang]);
        check(!why, `${og}: the track card of ${want.source} in ${lang}${why ? ` (it is ${why})` : ''}`);
      }
      const prefix = lang === 'en' ? '' : `${lang}/`;
      for (const c of want.concepts) {
        const res = await fetch(url(`${prefix}concept/${c}/${bust()}`)).catch(() => null);
        check(res && res.ok, `${prefix}concept/${c}/: ${res ? res.status : 'no answer'}`);
      }
      const index = `data/search${lang === 'en' ? '' : '.' + lang}.json`;
      const body = await fetch(url(index + bust())).then((x) => (x.ok ? x.json() : {})).catch(() => ({}));
      check(body.tracks && want.source in body.tracks, `${index} lists ${want.source}`);
    }
  }

  async function backlinks() {
    if (!want.backlinks.length) return skip('no review links to this one (no connection or related track names it)');
    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    for (const from of want.backlinks) {
      const resp = await p.goto(url(from) + bust(), { waitUntil: 'domcontentloaded' }).catch(() => null);
      if (resp && resp.status() === 404 && !deployed) {
        skip(`${from} is not on production yet (404), so its link back to ${want.track.path} is not checked`);
        continue;
      }
      const n = resp && resp.ok() ? await p.locator(`main a[href*="/${want.track.path}"]`).count() : 0;
      check(n > 0, `${from} links back to ${want.track.path}${resp && resp.ok() ? '' : ` (${resp ? resp.status() : 'no answer'})`}`);
    }
    await ctx.close();
  }

  fs.writeFileSync(path.join(out, 'live.json'), JSON.stringify({ slug: opts.slug, base: opts.base, revision: revision.trim(), results }, null, 1));
  const failed = results.filter((r) => !r.ok).length;
  const skipped = results.filter((r) => r.skipped).length;
  console.log(`\nlive: ${results.length - failed - skipped}/${results.length - skipped} passed, ${skipped} skipped -> ${path.join(out, 'live.json')}`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(`live: ${e && e.stack ? e.stack : e}`);
  process.exit(1);
});
