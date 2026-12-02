// Social preview images (Open Graph / X cards), one per page, generated at build time.
//
//   node scripts/og.cjs <public dir> [<key>...]     render every card (or only those keys)
//   node scripts/og.cjs <public dir> --plan         classify every page, fetch its stills and write
//                                                   og/plan.json (no browser): what each card shows
//
// For every page of <public dir>/sitemap.xml (and the 404 page) it renders a 1200x630 card in a
// headless browser and writes <public dir>/og/<key>.<ext>, where <key> is the page path slugified
// ("home" for the root) — the same key templates/base.html derives for og:image. The card is the
// page's own, in the page's language (rule project.social-preview): its kind comes from where the
// page sits in the built site and the derived catalogue (a track in any language, a facet list, a
// term, a concept, a yearbook, a section page), and every value it shows comes from that page's
// own data: a track's still, artist, track, facts and localised genres and feelings; a term's
// family, count, neighbours and the stills of the tracks the page lists; a concept's category
// and definition in that language; a yearbook's ranks. A page whose kind has no card here is an
// error, never a generic card. Every still is fetched once per run, through one cache, with a
// timeout and one retry (data/media.toml [social]); a still that fails or is YouTube's 120x90
// placeholder falls back to the record art and is recorded, and more such stills than
// still_failures_max fail the run. og/manifest.json, written after the cards are rendered,
// records for every card its kind, language, the track and the tracks whose stills it shows, the
// size its titles were fitted to, its bytes and their sha256, so scripts/check-built.py, the
// smoke test and test/e2e/live.cjs judge what a card shows and that the file is that card. Exit
// 0 ok, 1 failure (an unclassified page, too many failed stills, a card that would not render),
// 3 skipped (playwright-core not installed). Keys after the directory render only those cards (a
// quick look); the manifest keeps its other entries.
'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(process.argv[2] || 'public');
const planOnly = process.argv.includes('--plan');
const only = new Set(process.argv.slice(3).filter((a) => a !== '--plan'));
const catalog = JSON.parse(fs.readFileSync(path.join(root, 'data/catalog.json'), 'utf8'));
const sitemap = fs.readFileSync(path.join(root, 'sitemap.xml'), 'utf8');
const urls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
const base = urls[0].replace(/\/?$/, '/').replace(/^(https?:\/\/[^/]+\/[^/]*\/?).*$/, '$1');
const prefix = new URL(base).pathname; // /sonic-playground/
const site = 'Sonic Playground';
const s = catalog.stats;
const host = new URL(base).host + prefix.replace(/\/$/, '');
const i18n = JSON.parse(fs.readFileSync(path.join(root, 'data/i18n.json'), 'utf8'));
// The card's format and quality: data/media.toml [social], carried by static/data/images.json.
const social = JSON.parse(fs.readFileSync(path.join(root, 'data/images.json'), 'utf8')).social;
const ext = social.format === 'jpeg' ? 'jpg' : social.format;
// Where the YouTube stills come from (a test points it at its own host).
const STILL_HOST = (process.env.OG_STILL_HOST || 'https://i.ytimg.com').replace(/\/$/, '');
const icon = 'data:image/svg+xml;base64,' + fs.readFileSync(path.join(root, 'favicon.svg')).toString('base64');

const strip = (p) => p.replace(/^\/+|\/+$/g, '');
const bySource = new Map(catalog.tracks.map((x) => [x.source, x]));
// A track page in every language it has: its English path and each translation's own.
const trackAt = new Map();
catalog.tracks.forEach((x) => {
  trackAt.set(strip(x.path), x);
  Object.values(x.i18n || {}).forEach((v) => { if (v.path) trackAt.set(strip(v.path), x); });
});
const facetNames = new Set(catalog.facet_names);
const termsOf = Object.fromEntries(catalog.facet_names.map((f) =>
  [f, new Map((catalog.facets[f] || []).map((x) => [x.slug, x]))]));
const conceptAt = new Map(catalog.concepts.map((c) => [c.slug, c]));
const yearAt = new Map(catalog.yearbooks.map((y) => [String(y.year), y]));
const familyOf = new Map();
catalog.genre_families.forEach((f) => f.names.forEach((n) => { if (!familyOf.has(n)) familyOf.set(n, f.id); }));
// The pages a paginated listing has: the highest /page/<n>/ the sitemap names under it.
const pagesOf = new Map();
urls.forEach((u) => {
  const m = strip(new URL(u).pathname.slice(prefix.length)).match(/^(.*)\/page\/(\d+)$/);
  if (m) pagesOf.set(m[1], Math.max(pagesOf.get(m[1]) || 1, Number(m[2])));
});

// ---- interface strings, read the way static/js/i18n.js reads them ---------------------------
function t(lang, k, vars = {}) {
  const own = i18n.locales[lang].strings;
  const src = k in own ? own : i18n.locales[i18n.default].strings;
  let text = src[k];
  if (text === undefined) throw new Error(`no interface string ${k} (data/i18n)`);
  if (typeof text === 'object') {
    const n = Number(vars.n);
    const rule = src['locale.plural'] || {};
    const cat = Object.keys(rule).find((c) => rule[c].includes(n) && c in text);
    text = text[cat || 'other'];
  }
  return String(text).replace(/\{([a-z_]+)\}/g, (m, name) => (!(name in vars) ? m
    : COUNTS.has(name) ? num(lang, vars[name]) : String(vars[name])));
}
// The variables of the interface strings that are counts, written in the language's digits
// ("1 331 skladeb"); a year is not a count.
const COUNTS = new Set(['n', 's', 'r', 'tracks', 'artists']);
function num(lang, n) {
  return typeof n === 'number' ? new Intl.NumberFormat(lang).format(n) : String(n);
}
// The artists of a credit: "Oliver Koletzki, Fran" and "Bakermat feat. Alex Clare" are two each,
// cut as the explorer cuts a card's credit (catalog.json search.credit when the catalogue carries
// it, else the same pattern).
const CREDIT = new RegExp((catalog.search && typeof catalog.search.credit === 'string' && catalog.search.credit)
  || ',\\s+|\\s+(?:feat\\.?|ft\\.?|featuring)\\s+', 'i');
function artistNames(credit) {
  return [...new Set(String(credit || '').split(CREDIT).map((n) => n.trim()).filter(Boolean))];
}
/** Names with their counts, most first, then by name (code points, as everywhere). */
function ranked(count) {
  return [...count].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}
/** A taxonomy term's label in a language (term.<facet>.<term>), the term itself otherwise. */
function term(lang, facet, name) {
  return i18n.locales[lang].strings[`term.${facet}.${name}`] || name;
}
function hostOf(lang) {
  return host + (lang === i18n.default ? '' : '/' + lang);
}
function esc(v) {
  return String(v).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
function meta(html, prop) {
  const m = html.match(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`));
  return m ? m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>') : '';
}
// The videos whose still failed to load this run: their tracks are shown without one.
const failedStills = new Set();
function playable(x) {
  return !!(x && x.youtube && !x.video_gone && !failedStills.has(x.youtube));
}
function still(x, size = 'hqdefault') {
  return playable(x) ? `${STILL_HOST}/vi/${x.youtube}/${size}.jpg` : '';
}
/** The tracks a built page lists in its <main>, in its order, its hrefs resolved against the
 *  page's own URL: what a collection card shows. */
function ownTracks(html, pageUrl) {
  const start = html.indexOf('<main');
  const end = html.lastIndexOf('</main>');
  const seen = new Set();
  const out = [];
  if (start < 0 || end < start) return out;
  for (const m of html.slice(start, end).matchAll(/href="([^"#?]+)/g)) {
    const p = new URL(m[1].replace(/&amp;/g, '&'), pageUrl).pathname;
    const x = p.startsWith(prefix) && trackAt.get(strip(p.slice(prefix.length)));
    if (x && !seen.has(x.source)) { seen.add(x.source); out.push(x); }
  }
  return out;
}
/** The most frequent terms of a facet among tracks, with their counts. */
function topTerms(tracks, facet, n) {
  const count = new Map();
  tracks.forEach((x) => (x.facets[facet] || []).forEach((y) => count.set(y, (count.get(y) || 0) + 1)));
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);
}
function tracksWith(facet, name) {
  return catalog.tracks.filter((x) => (x.facets[facet] || []).includes(name));
}

// The two colours of a kind's glow and pill: a facet is recognisable in a feed by its colour.
const ACCENT = {
  genre: ['#7c3aed', '#db2777'], sentiment: ['#db2777', '#f59e0b'], mood: ['#0d9488', '#7c3aed'],
  instrument: ['#d97706', '#be123c'], concept: ['#0284c7', '#7c3aed'], yearbook: ['#16a34a', '#0891b2'],
  page: ['#6d28d9', '#9d174d'],
};

const STYLE = `
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;overflow:hidden;font-family:Inter,'Segoe UI',Roboto,'DejaVu Sans',sans-serif;
  color:#fff;background:#030712;--a1:#6d28d9;--a2:#9d174d}
.bg{position:absolute;inset:0;background:radial-gradient(ellipse at top left,var(--a1),transparent 55%),
  radial-gradient(ellipse at bottom right,var(--a2),transparent 50%);opacity:.9}
.blur{position:absolute;inset:-40px;background-size:cover;background-position:center;filter:blur(28px);opacity:.35}
.wrap{position:relative;display:flex;gap:48px;align-items:center;height:100%;padding:64px}
.still{width:520px;height:292px;border-radius:24px;background:#111 center/cover;flex:none;
  box-shadow:0 30px 80px rgba(0,0,0,.55);border:2px solid rgba(255,255,255,.12)}
.text{min-width:0}
.kicker{font-size:26px;line-height:1.25;font-weight:600;color:#c4b5fd;margin-bottom:14px;display:-webkit-box;
  -webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
h1{font-size:64px;line-height:1.06;font-weight:800;letter-spacing:-.02em;display:-webkit-box;-webkit-line-clamp:3;
  -webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
p{margin-top:20px;font-size:26px;line-height:1.35;color:#d1d5db;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.chips{margin-top:26px;display:flex;flex-wrap:wrap;gap:10px;max-height:94px;overflow:hidden}
.chip{font-size:20px;font-weight:600;padding:6px 14px;border-radius:999px;background:rgba(139,92,246,.28);color:#ede9fe;white-space:nowrap;
  max-width:440px;overflow:hidden;text-overflow:ellipsis}
.chip b{color:#f9a8d4;font-weight:800}
.facts{margin-top:18px;font-size:20px;color:#9ca3af;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brand{position:absolute;left:64px;bottom:40px;display:flex;align-items:center;gap:14px;font-size:24px;font-weight:700}
.brand img{width:44px;height:44px}
.host{position:absolute;right:64px;bottom:46px;font-size:20px;color:#9ca3af}
.eq{position:absolute;left:0;right:0;bottom:0;height:120px;display:flex;align-items:flex-end;justify-content:center;gap:6px;opacity:.25}
.eq span{width:10px;border-radius:4px 4px 0 0;background:linear-gradient(#f472b6,#8b5cf6)}
.home .wrap,.coll .wrap{display:flex;flex-direction:column;justify-content:center;align-items:flex-start;padding:40px 64px 96px}
.home .text{width:720px}
.badge{display:inline-flex;align-items:center;gap:12px;font-size:24px;font-weight:700;padding:8px 18px 8px 8px;
  border-radius:999px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.2)}
.badge img{width:40px;height:40px}
.home h1{margin-top:34px;font-size:78px;line-height:1.02;-webkit-line-clamp:4;max-width:640px}
.home h1 em,.coll h1 em{font-style:normal;display:block;background:linear-gradient(90deg,#c4b5fd,#f9a8d4,#fde68a);
  -webkit-background-clip:text;background-clip:text;color:transparent;padding-bottom:6px}
.home .chips{margin-top:30px;flex-wrap:nowrap}
.home .chip,.coll .chip{font-size:20px;padding:7px 14px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.18)}
.wall{position:absolute;top:-120px;right:-150px;width:640px;display:grid;grid-template-columns:repeat(3,196px);gap:16px;
  transform:rotate(-10deg)}
.wall div{position:relative;height:196px;border-radius:22px;background:#111 center/cover;border:2px solid rgba(255,255,255,.12);
  box-shadow:0 20px 50px rgba(0,0,0,.5)}
.wall div:nth-child(3n+2){transform:translateY(60px)}
.wall b,.fan b{position:absolute;left:10px;top:10px;font-size:22px;font-weight:800;padding:2px 10px;border-radius:999px;
  background:rgba(3,7,18,.78);border:1px solid rgba(255,255,255,.25)}
.fade{position:absolute;inset:0;background:linear-gradient(90deg,#030712 38%,rgba(3,7,18,.55) 62%,rgba(3,7,18,0) 82%)}
.home .host,.coll .host{color:#d1d5db}
.coll .text{width:620px}
.coll .wall{top:16px;right:-60px;width:540px;grid-template-columns:repeat(3,170px);gap:14px}
.coll .wall div{height:170px}
.coll .wall div:nth-child(3n+2){transform:translateY(52px)}
.coll .kicker{max-width:660px}
.coll p.def{font-size:24px;line-height:1.4;-webkit-line-clamp:2}
.coll .brand .site{color:#9ca3af;font-size:20px;font-weight:500}
.coll .kicker{display:flex;align-items:center;gap:12px;white-space:nowrap;margin:0;color:#e5e7eb;font-size:24px}
.coll .kicker .pill{flex:none;padding:6px 16px;border-radius:999px;font-weight:800;background:linear-gradient(90deg,var(--a1),var(--a2));color:#fff}
.coll .kicker span+span{overflow:hidden;text-overflow:ellipsis}
.coll h1{margin-top:26px;font-size:84px;line-height:1.04;-webkit-line-clamp:2}
.coll p{margin-top:18px;font-size:27px;color:#e5e7eb}
.fan{position:absolute;right:36px;top:50%;width:430px;height:400px;transform:translateY(-50%)}
.fan div{position:absolute;width:390px;height:219px;border-radius:22px;background:#111 center/cover;
  border:2px solid rgba(255,255,255,.14);box-shadow:0 24px 60px rgba(0,0,0,.55)}
.art{position:absolute;right:70px;top:115px;width:400px;height:400px;border-radius:50%;
  background:repeating-radial-gradient(circle,#0b0f1a 0 6px,#161b2b 6px 8px);box-shadow:0 30px 80px rgba(0,0,0,.6)}
.art::after{content:'';position:absolute;inset:140px;border-radius:50%;background:linear-gradient(135deg,var(--a1),var(--a2))}
.bars{position:absolute;right:64px;top:78px;width:480px;display:flex;flex-direction:column;gap:14px}
.bars div{display:flex;align-items:center;gap:14px;font-size:22px;font-weight:600}
.bars span{flex:none;width:170px;text-align:right;color:#e5e7eb;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.bars i{display:block;height:40px;border-radius:10px;background:linear-gradient(90deg,var(--a1),var(--a2))}
.bars em{font-style:normal;color:#f9a8d4;font-weight:800}
.skip{position:absolute;right:70px;top:115px;width:400px;height:400px}
.skip .art{inset:0;right:auto;top:auto}
.skip svg{position:absolute;inset:0}
.still.none{position:relative;background:linear-gradient(135deg,#7c3aed,#9d174d)}
.still.none::before{content:'';position:absolute;left:50%;top:50%;width:220px;height:220px;margin:-110px;border-radius:50%;
  background:repeating-radial-gradient(circle,#0b0f1a 0 5px,#161b2b 5px 7px);box-shadow:0 20px 50px rgba(0,0,0,.5)}
.still.none::after{content:'';position:absolute;left:50%;top:50%;width:70px;height:70px;margin:-35px;border-radius:50%;
  background:linear-gradient(135deg,#f9a8d4,#c4b5fd)}
`;

function eq() {
  return '<div class="eq">' + Array.from({ length: 64 }, (_, i) =>
    `<span style="height:${20 + Math.round(80 * Math.abs(Math.sin(i * 0.7) * Math.cos(i * 0.23)))}%"></span>`).join('') + '</div>';
}
function accent(kind) {
  const [a1, a2] = ACCENT[kind] || ACCENT.page;
  return `--a1:${a1};--a2:${a2}`;
}
function chipsHtml(chips) {
  return chips.map((c) => `<span class="chip">${c}</span>`).join('');
}
function countChip(lang, n, label) {
  return `<b>${esc(num(lang, n))}</b> ${esc(label)}`;
}
/** A counted phrase ("24 skladeb") with its number in bold. */
function counted(lang, text, n) {
  return esc(text).replace(num(lang, n), `<b>${num(lang, n)}</b>`);
}
/** The brand and the address; `inline` keeps the address beside the brand, clear of a wall. */
function footer(lang, inline = false) {
  return inline ? `<div class="brand"><img src="${icon}">${site}<span class="site">${esc(hostOf(lang))}</span></div>`
    : `<div class="brand"><img src="${icon}">${site}</div><div class="host">${esc(hostOf(lang))}</div>`;
}

// ---- the cards ----------------------------------------------------------------------------
// Each returns { body, data }: the card's HTML and what it shows (the manifest entry's fields).

function trackCard(x, lang) {
  const img = still(x);
  const chips = (x.facets.genre || []).slice(0, 3).map((g) => term(lang, 'genre', g))
    .concat((x.facets.sentiment || []).slice(0, 2).map((g) => term(lang, 'sentiment', g)))
    .map(esc);
  const ex = x.extra || {};
  const facts = [ex.release_year, ex.album, ex.video_duration].filter(Boolean).map(String).join(' · ');
  const body = `<div class="bg"></div>${img ? `<div class="blur" style="background-image:url('${img}')"></div>` : ''}${eq()}
  <div class="wrap">
    <div class="still${img ? '' : ' none'}"${img ? ` style="background-image:url('${img}')"` : ''}></div>
    <div class="text"><div class="kicker" data-fit="2" data-min="20">${esc(x.artist)}</div>
      <h1 data-fit="3" data-min="36">${esc(x.track)}</h1><div class="chips">${chipsHtml(chips)}</div>
      ${facts ? `<div class="facts">${esc(facts)}</div>` : ''}</div>
  </div>${footer(lang)}`;
  return { body, data: { title: x.track, track: x.source, still: img, tracks: [x.source] } };
}

function homeCard(lang) {
  // The pitch in two beats: its first sentence (or clause) plain, the rest in the accent.
  const [lead, rest] = t(lang, 'seo.home_title').split(/(?<=[.,])\s+/, 2);
  const shown = catalog.tracks.filter(playable).slice(0, 15);
  const wall = shown.map((x) => `<div style="background-image:url('${still(x, 'mqdefault')}')"></div>`).join('');
  const chips = [[s.tracks, 'home.stat_tracks'], [s.artists, 'home.stat_artists'], [catalog.concepts.length, 'home.stat_concepts']]
    .map(([n, k]) => `<span class="chip">${countChip(lang, n, t(lang, k))}</span>`).join('');
  const body = `<div class="home"><div class="bg"></div><div class="wall">${wall}</div><div class="fade"></div>${eq()}
  <div class="wrap"><div class="text">
    <div class="badge"><img src="${icon}">${site}</div>
    <h1 data-fit="3" data-min="48">${esc(lead)}${rest ? `<em>${esc(rest)}</em>` : ''}</h1>
    <div class="chips">${chips}</div>
  </div></div>
  <div class="host" style="left:64px;right:auto">${esc(hostOf(lang))}</div></div>`;
  return { body, data: { title: t(lang, 'seo.home_title'), tracks: shown.map((x) => x.source) } };
}

/** The stills of a collection: a tilted wall (six or more), a fan of the few, a record when it
 *  has none. `rank` labels a still (a yearbook's place, the year a song topped). */
function tiles(shown, rank) {
  const label = (x) => (rank(x) ? `<b>${esc(rank(x))}</b>` : '');
  if (shown.length >= 6) {
    const cells = Array.from({ length: 12 }, (_, i) => shown[i % shown.length]);
    return `<div class="wall">${cells.map((x) => `<div style="background-image:url('${still(x, 'mqdefault')}')">${label(x)}</div>`).join('')}</div><div class="fade"></div>`;
  }
  if (shown.length) {
    const n = shown.length;
    // The first still on top, the others fanned out behind it.
    return `<div class="fan">${shown.map((x, i) => {
      const top = n === 1 ? 90 : (i * 180) / (n - 1);
      return `<div style="z-index:${n - i};top:${top}px;left:${i * 12}px;transform:rotate(${(i - (n - 1) / 2) * 5}deg);` +
        `background-image:url('${still(x)}')">${label(x)}</div>`;
    }).join('')}</div>`;
  }
  return '<div class="art"></div>';
}

function collection(o) {
  const shown = o.tracks.filter(playable).slice(0, 12);
  const body = `<div class="coll" style="${accent(o.accent)}"><div class="bg"></div>${tiles(shown, o.rank || (() => ''))}${eq()}
  <div class="wrap"><div class="text">
    <div class="kicker"><span class="pill">${esc(o.pill)}</span>${o.kicker ? `<span>${esc(o.kicker)}</span>` : ''}</div>
    <h1 data-fit="2" data-min="44">${esc(o.title)}</h1>
    ${o.lead ? (o.definition ? `<p class="def">${esc(o.lead)}</p>` : `<p data-fit="3" data-min="20">${esc(o.lead)}</p>`) : ''}
    <div class="chips">${chipsHtml(o.chips)}</div>
  </div></div>${footer(o.lang, true)}</div>`;
  return { body, data: { title: o.title, tracks: shown.map((x) => x.source), ...o.data } };
}

function termCard(c, html) {
  const { lang, facet, entry, page } = c;
  const other = facet === 'genre' ? 'sentiment' : 'genre';
  const fam = facet === 'genre' ? familyOf.get(entry.term) : '';
  const lead = t(lang, 'concept.tracks', { n: entry.count }) +
    (page > 1 ? ' · ' + t(lang, 'tax.page', { i: page, total: pagesOf.get(c.listing) || page }) : '');
  return collection({
    lang, accent: facet, pill: t(lang, `tax.one.${facet}`), kicker: fam ? t(lang, `genre.family.${fam}`) : '',
    title: term(lang, facet, entry.term), lead,
    chips: topTerms(tracksWith(facet, entry.term), other, 4).map(([y, n]) => countChip(lang, n, term(lang, other, y))),
    tracks: ownTracks(html, c.url), data: { facet, term: entry.term, page },
  });
}

function conceptCard(c, html) {
  const { lang, concept, page } = c;
  const all = tracksWith('concept', concept.term);
  const def = concept.definition || {};
  return collection({
    lang, accent: 'concept', pill: t(lang, 'tax.one.concept'), kicker: t(lang, `concept.category.${concept.category}`),
    title: term(lang, 'concept', concept.term), lead: def[lang] || def[i18n.default] || '', definition: true,
    chips: [counted(lang, t(lang, 'concept.tracks', { n: all.length }), all.length)]
      .concat(topTerms(all, 'genre', 3).map(([y]) => esc(term(lang, 'genre', y)))),
    tracks: ownTracks(html, c.url), data: { facet: 'concept', term: concept.term, page },
  });
}

function taxonomyCard(c, html) {
  const { lang, facet } = c;
  const terms = catalog.facets[facet] || [];
  // The stills: the first playable track of each term, most used term first, none twice.
  const firsts = [];
  for (const x of terms) {
    const y = tracksWith(facet, x.term).find((z) => playable(z) && !firsts.includes(z));
    if (y) firsts.push(y);
    if (firsts.length >= 12) break;
  }
  return collection({
    lang, accent: facet, pill: site, title: t(lang, `tax.name.${facet}`), lead: meta(html, 'og:description'),
    chips: terms.slice(0, 4).map((x) => countChip(lang, x.count, term(lang, facet, x.term))), tracks: firsts, data: { facet },
  });
}

function yearbookCard(c, html) {
  const { lang, year: y } = c;
  const rankOf = new Map((y.tracks || []).filter((x) => x.source).map((x) => [x.source, x.n]));
  // The year's artists: each credit cut into its names, a name counted once per recording.
  const count = new Map();
  (y.tracks || []).forEach((x) => artistNames(x.artist).forEach((n) => count.set(n, (count.get(n) || 0) + 1)));
  const artists = ranked(count).slice(0, 2);
  return collection({
    lang, accent: 'yearbook', pill: t(lang, 'yearbook.title'), kicker: t(lang, 'yearbook.one', { year: y.year }),
    title: String(y.year), lead: t(lang, 'yearbook.count', { n: y.items, s: y.songs }),
    chips: artists.map(([a, n]) => countChip(lang, n, a))
      .concat((y.genres || []).slice(0, 2).map((g) => countChip(lang, g.count, term(lang, 'genre', g.term)))),
    tracks: ownTracks(html, c.url), rank: (x) => (rankOf.has(x.source) ? '#' + rankOf.get(x.source) : ''),
    data: { year: y.year, artists },
  });
}

function yearbooksCard(c) {
  const { lang } = c;
  const years = catalog.yearbooks.map((y) => y.year).sort();
  const tops = [];
  const topped = new Map();
  catalog.yearbooks.forEach((y) => {
    const first = (y.tracks || []).map((x) => bySource.get(x.source)).find((x) => playable(x) && !tops.includes(x));
    if (first) { tops.push(first); topped.set(first.source, y.year); }
  });
  return collection({
    lang, accent: 'yearbook', pill: site, kicker: years.length ? `${years[0]}–${years[years.length - 1]}` : '',
    title: t(lang, 'yearbook.title'), lead: t(lang, 'yearbook.lead', { n: years.length, r: s.recurring }),
    chips: [countChip(lang, s.yearbooks, t(lang, 'stat.yearbooks')), countChip(lang, s.recurring, t(lang, 'stat.recurring'))],
    tracks: tops, rank: (x) => String(topped.get(x.source) || ''), data: {},
  });
}

function dateLabel(lang, iso, opts) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat(lang, { ...opts, timeZone: 'UTC' }).format(Date.UTC(y, m - 1, d || 1));
}

function archiveCard(c, html) {
  const { lang } = c;
  const day = { day: 'numeric', month: 'long', year: 'numeric' };
  const months = catalog.months.slice().sort((a, b) => b.month.localeCompare(a.month)).slice(0, 3);
  return collection({
    lang, accent: 'page', pill: site, title: meta(html, 'og:title'),
    lead: t(lang, 'archive.lead', { n: s.tracks, first: dateLabel(lang, s.first, day), last: dateLabel(lang, s.last, day) }),
    chips: months.map((m) => countChip(lang, m.count, dateLabel(lang, m.month, { month: 'long', year: 'numeric' }))),
    tracks: ownTracks(html, c.url), data: {},
  });
}

function welcomeCard(c, html) {
  const { lang } = c;
  return collection({
    lang, accent: 'page', pill: site, kicker: t(lang, 'home.recurring', { n: catalog.recurring.length }),
    title: meta(html, 'og:title'), lead: meta(html, 'og:description'),
    chips: [[s.tracks, 'stat.tracks'], [s.artists, 'stat.artists'], [catalog.concepts.length, 'stat.concepts']]
      .map(([n, k]) => countChip(lang, n, t(lang, k))),
    // The songs back in the most yearbooks first.
    tracks: catalog.recurring.map((x) => bySource.get(x)).filter(Boolean)
      .sort((a, b) => b.yearbooks.length - a.yearbooks.length || a.source.localeCompare(b.source)), data: {},
  });
}

function authorCard(c, html) {
  const { lang } = c;
  // The artists picked most (each credit cut into its names, a name counted once per review),
  // each by a still of one of their own tracks: a name matched exactly, a track used once.
  const count = new Map();
  catalog.tracks.forEach((x) => artistNames(x.artist).forEach((n) => count.set(n, (count.get(n) || 0) + 1)));
  const artists = ranked(count).slice(0, 12);
  const picks = [];
  artists.forEach(([name]) => {
    const x = catalog.tracks.find((y) => playable(y) && !picks.some(([, z]) => z === y.source)
      && artistNames(y.artist).includes(name));
    if (x) picks.push([name, x.source]);
  });
  return collection({
    lang, accent: 'page', pill: site,
    kicker: `${num(lang, s.tracks)} ${t(lang, 'stat.tracks')} · ${num(lang, s.artists)} ${t(lang, 'stat.artists')}`,
    title: meta(html, 'og:title'), lead: meta(html, 'og:description'),
    chips: artists.slice(0, 3).map(([a, n]) => countChip(lang, n, a)), tracks: picks.map(([, x]) => bySource.get(x)),
    data: { artists, picks },
  });
}

function insightsCard(c, html) {
  const { lang } = c;
  const top = (catalog.facets.genre || []).slice(0, 7);
  const max = Math.max(1, ...top.map((x) => x.count));
  const bars = top.map((x) => `<div><span>${esc(term(lang, 'genre', x.term))}</span>` +
    `<i style="width:${Math.round(220 * x.count / max)}px"></i><em>${num(lang, x.count)}</em></div>`).join('');
  const chips = [[s.genre_terms, 'stat.genres'], [s.sentiment_terms, 'stat.feelings'], [s.instrument_terms, 'stat.instruments']]
    .map(([n, k]) => countChip(lang, n, t(lang, k)));
  const title = meta(html, 'og:title');
  const body = `<div class="coll" style="${accent('genre')}"><div class="bg"></div>${eq()}<div class="bars">${bars}</div>
  <div class="wrap"><div class="text" style="width:560px">
    <div class="kicker"><span class="pill">${esc(site)}</span></div>
    <h1 data-fit="2" data-min="44">${esc(title)}</h1>
    <p data-fit="3" data-min="20">${esc(meta(html, 'og:description'))}</p>
    <div class="chips">${chipsHtml(chips)}</div>
  </div></div>${footer(lang)}</div>`;
  return { body, data: { title, tracks: [], genres: top.map((x) => x.term) } };
}

// The visualiser's documentation (/visualizer/): its own numbers, read from the registry and the
// sets the page embeds (#viz-conf, #viz-sets): the modes a reader is offered, the keys, the
// overlays and the sets.
function embedded(html, id) {
  const m = html.match(new RegExp(`<script type="application/json" id="${id}">([\\s\\S]*?)</script>`));
  return m ? JSON.parse(m[1]) : null;
}
function visualizerCard(c, html) {
  const { lang } = c;
  const conf = embedded(html, 'viz-conf');
  const sets = embedded(html, 'viz-sets');
  const withheld = (conf.safety || {}).withheld || {};
  const chips = [[conf.modes.filter((m) => !withheld[m.id]).length, 'vdocs.modes'],
    [Object.keys(conf.keys).length + conf.overlays.length, 'vdocs.keys'], [conf.overlays.length, 'vdocs.overlays'],
    [sets.sets.length, 'vdocs.sets']].map(([n, k]) => countChip(lang, n, t(lang, k)));
  const title = meta(html, 'og:title');
  const body = `<div class="coll" style="${accent('page')}"><div class="bg"></div>${eq()}
  <div class="wrap"><div class="text" style="width:600px">
    <div class="kicker"><span class="pill">${esc(site)}</span></div>
    <h1 data-fit="2" data-min="44">${esc(title)}</h1>
    <p data-fit="3" data-min="20">${esc(meta(html, 'og:description'))}</p>
    <div class="chips">${chipsHtml(chips)}</div>
  </div></div>${footer(lang)}</div>`;
  return { body, data: { title, tracks: [], modes: conf.modes.length } };
}

function notFoundCard(c, html) {
  const { lang } = c;
  const title = meta(html, 'og:title') || t(lang, '404.title');
  const crack = 'M200 20 L230 120 L190 170 L240 230 L205 290 L225 380';
  const body = `<div class="coll" style="${accent('page')}"><div class="bg"></div>${eq()}
  <div class="skip"><div class="art"></div><svg viewBox="0 0 400 400"><path d="${crack}" fill="none" stroke="#030712"
    stroke-width="14" stroke-linejoin="round"/><path d="${crack}" fill="none" stroke="#f9a8d4" stroke-width="4"
    stroke-linejoin="round"/></svg></div>
  <div class="wrap"><div class="text" style="width:600px">
    <div class="kicker"><span class="pill">404</span></div>
    <h1 data-fit="2" data-min="44">${esc(title)}</h1>
    <p data-fit="3" data-min="20">${esc(meta(html, 'og:description') || t(lang, '404.text'))}</p>
  </div></div>${footer(lang)}</div>`;
  return { body, data: { title, tracks: [] } };
}

/** The visualiser's directory and each mode's technical guide (/visualizations/, templates/
 *  visualizer-tech.html and visualizer-directory.html): no songs (a guide is about a picture, not
 *  a track), its own title and lead over the beat bars. */
function guideCard(c, html) {
  const { lang } = c;
  const title = meta(html, 'og:title');
  const body = `<div class="coll" style="${accent('page')}"><div class="bg"></div>${eq()}
  <div class="wrap"><div class="text" style="width:640px">
    <div class="kicker"><span class="pill">${esc(site)}</span><span>${esc(t(lang, 'viztech.landing_kicker'))}</span></div>
    <h1 data-fit="2" data-min="44">${esc(title)}</h1>
    <p data-fit="3" data-min="20">${esc(meta(html, 'og:description'))}</p>
  </div></div>${footer(lang)}</div>`;
  return { body, data: { title, tracks: [], mode: c.mode } };
}

// ---- which card a page gets ---------------------------------------------------------------
// A track (in any language), a facet list, a term, a concept and a yearbook are known from the
// catalogue; a section page by its path. A page none of them claims is an error: give its class
// a card here (a generic card would show songs that have nothing to do with it).
const SECTIONS = { archive: archiveCard, insights: insightsCard, welcome: welcomeCard, author: authorCard, yearbook: yearbooksCard,
  visualizer: visualizerCard };
const CARDS = { track: (c) => trackCard(c.track, c.lang), home: (c) => homeCard(c.lang), taxonomy: taxonomyCard,
  term: termCard, concept: conceptCard, yearbook: yearbookCard, yearbooks: yearbooksCard, archive: archiveCard,
  insights: insightsCard, welcome: welcomeCard, author: authorCard, visualizer: visualizerCard,
  visualizations: guideCard, 404: notFoundCard };

function classify(rel) {
  return Object.assign(kindOf(rel) || { kind: null }, { url: base + (rel === '404' ? '404.html' : rel + (rel ? '/' : '')) });
}
function kindOf(rel) {
  if (rel === '404') return { kind: '404', lang: i18n.default };
  let lang = i18n.default;
  let r = rel;
  const first = r.split('/')[0];
  if (first !== i18n.default && first in i18n.locales) {
    lang = first;
    r = r.slice(first.length + 1);
  }
  if (trackAt.has(rel)) return { kind: 'track', lang, track: trackAt.get(rel) };
  if (r === '') return { kind: 'home', lang };
  const pm = r.match(/^(.*)\/page\/(\d+)$/);
  const page = pm ? Number(pm[2]) : 1;
  const listing = rel.replace(/\/page\/\d+$/, '');
  const [head, slug, ...more] = (pm ? pm[1] : r).split('/');
  if (more.length) return null;
  if (facetNames.has(head) && slug === undefined) return { kind: 'taxonomy', lang, facet: head, page };
  if (head === 'concept' && conceptAt.has(slug)) return { kind: 'concept', lang, concept: conceptAt.get(slug), page, listing };
  if (facetNames.has(head) && termsOf[head].has(slug)) {
    return { kind: 'term', lang, facet: head, entry: termsOf[head].get(slug), page, listing };
  }
  if (head === 'yearbook' && yearAt.has(slug)) return { kind: 'yearbook', lang, year: yearAt.get(slug) };
  if (head === 'visualizations') return { kind: 'visualizations', lang, mode: slug || '' };
  if (slug === undefined && head in SECTIONS) return { kind: head === 'yearbook' ? 'yearbooks' : head, lang };
  return null;
}

function key(rel) {
  if (!rel) return 'home';
  return rel.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

// ---- the stills: each fetched once per run ----------------------------------------------------
/** A JPEG's width and height from its frame header, null when it has none. */
function jpegSize(buf) {
  let i = 2;
  while (i + 9 < buf.length && buf[i] === 0xff) {
    const marker = buf[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}
const stills = new Map(); // URL -> Promise<{ ok, body }>
// The moment every still must be in by (data/media.toml [social] still_deadline_s): an outage
// fails the run then, not after every URL has timed out twice.
let stillDeadline = Infinity;
const left = () => stillDeadline - Date.now();
/** A still, fetched once per run: a timeout (never past the deadline), one retry for an error, a
 *  timeout, a 429 or a 5xx (after the Retry-After it names, else 2 s; 30 s at most); a 404,
 *  YouTube's 120x90 placeholder (what a missing still is) or a body that is no JPEG is final. */
function fetchStill(url) {
  if (!stills.has(url)) {
    stills.set(url, (async () => {
      for (let attempt = 0; attempt < 2 && left() > 0; attempt += 1) {
        let wait = 300;
        try {
          const res = await fetch(url, { signal: AbortSignal.timeout(Math.min(social.still_timeout_ms, left())) });
          const body = Buffer.from(await res.arrayBuffer());
          const size = jpegSize(body);
          const placeholder = !!size && size.width === 120 && size.height === 90;
          if (res.ok && size && !placeholder) return { ok: true, body };
          if (res.status === 404 || placeholder || res.ok) return { ok: false, body };
          if (res.status === 429 || res.status >= 500) {
            const after = Number(res.headers.get('retry-after'));
            wait = Math.min(30000, after > 0 ? after * 1000 : 2000);
          }
        } catch (e) {
          // a timeout or a network error: the retry below
        }
        if (attempt === 0) await new Promise((r) => setTimeout(r, Math.max(0, Math.min(wait, left()))));
      }
      return { ok: false, body: Buffer.alloc(0) };
    })());
  }
  return stills.get(url);
}
/** An outage stops the run at the deadline or at the first failure over the cap, not after
 *  every still has timed out twice. */
function guard() {
  if (left() <= 0) {
    throw new Error(`the stills are past their deadline of ${social.still_deadline_s} s ` +
      `(data/media.toml [social] still_deadline_s), ${stills.size} fetched, ${failedStills.size} failed`);
  }
  if (failedStills.size > social.still_failures_max) {
    throw new Error(`${failedStills.size} still(s) failed to load, over still_failures_max ` +
      `${social.still_failures_max} (data/media.toml [social]): ${[...failedStills].slice(0, 10).join(' ')}`);
  }
}
/** Fetch every still the plans name (sixteen at a time); a video whose still failed is shown
 *  without one, and the plans that showed it are drawn again (which may name new stills). */
async function settleStills(plans, cardOf) {
  stillDeadline = Date.now() + social.still_deadline_s * 1000;
  const pattern = new RegExp(`${STILL_HOST.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/vi/([^/]+)/[a-z]+\\.jpg`, 'g');
  for (let round = 0; round < 4; round += 1) {
    const wanted = new Set(plans.flatMap((p) => [...p.body.matchAll(pattern)].map((m) => m[0])));
    const queue = [...wanted];
    await Promise.all(Array.from({ length: 16 }, async () => {
      while (queue.length) {
        guard();
        const url = queue.shift();
        const r = await fetchStill(url);
        if (!r.ok) failedStills.add(url.match(/\/vi\/([^/]+)\//)[1]);
      }
    }));
    guard();
    const stale = plans.filter((p) => [...p.body.matchAll(pattern)].some((m) => failedStills.has(m[1])));
    if (!stale.length) return;
    stale.forEach(cardOf);
  }
}

(async () => {
  const out = path.join(root, 'og');
  fs.mkdirSync(out, { recursive: true });
  // Every page and what its card shows, decided before a browser starts: an unclassified page
  // fails the run here, whichever cards were asked for.
  const pages = urls.map((u) => strip(new URL(u).pathname.slice(prefix.length))).concat(['404']);
  const plans = [];
  const unknown = [];
  for (const rel of pages) {
    const file = rel === '404' ? path.join(root, '404.html') : path.join(root, rel, 'index.html');
    if (!fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, 'utf8');
    // A redirect stub (a listing's /page/1/) is not a page: no tags, no card.
    if (!html.slice(0, 300).includes('<html')) continue;
    const c = classify(rel);
    if (!c.kind) { unknown.push(rel); continue; }
    const k = key(rel);
    if (only.size && !only.has(k)) continue;
    plans.push({ k, c, html, rel });
  }
  if (unknown.length) {
    console.error(`og: ${unknown.length} page(s) of no card kind (${Object.keys(CARDS).join(', ')}); give their ` +
      `class a card in scripts/og.cjs: ${unknown.slice(0, 10).map((r) => '/' + r).join(' ')}`);
    process.exit(1);
  }
  const cardOf = (p) => {
    const { body, data } = CARDS[p.c.kind](p.c, p.html);
    const own = p.c.kind === 'track' ? p.c.track : null;
    const lost = !!own && !!own.youtube && !own.video_gone && failedStills.has(own.youtube);
    p.body = body;
    p.entry = { kind: p.c.kind, lang: p.c.lang, path: p.rel === '404' || !p.rel ? p.rel : p.rel + '/', ...data,
      ...(own ? { still_ok: !lost } : {}) };
  };
  plans.forEach(cardOf);
  await settleStills(plans, cardOf);
  const failed = [...failedStills].sort();
  const tally = {};
  plans.forEach((p) => { const n = `${p.entry.lang}:${p.entry.kind}`; tally[n] = (tally[n] || 0) + 1; });
  console.log(`og: ${plans.length} card(s) planned (${Object.entries(tally).sort().map(([n, c]) => `${n}=${c}`).join(' ')}); ` +
    `${stills.size} still(s) fetched once each, ${failed.length} failed`);

  /** The plan or the manifest: what every card shows, the entries of a partial run merged in. */
  const write = (name, extra) => {
    const file = path.join(out, name);
    const cards = only.size && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')).cards : {};
    plans.filter((p) => p.entry).forEach((p) => { cards[p.k] = p.entry; });
    const sorted = Object.fromEntries(Object.keys(cards).sort().map((k) => [k, cards[k]]));
    fs.writeFileSync(file, JSON.stringify({ schema: 'sonic-og/v1', generated_by: 'scripts/og.cjs', format: social.format,
      ext, version: social.version, kinds: Object.keys(CARDS), still_failures: failed, cards: sorted, ...extra }) + '\n');
    return Object.keys(sorted).length;
  };
  if (planOnly) {
    write('plan.json', {});
    return;
  }

  let chromium;
  try {
    ({ chromium } = require('playwright-core'));
  } catch (e) {
    console.log(`og: playwright-core not installed (npm ci); skipped (${e.message.split('\n')[0]})`);
    process.exit(3);
  }
  const launch = { headless: true };
  if (process.env.CHROME_PATH) launch.executablePath = process.env.CHROME_PATH;
  const browser = await chromium.launch(launch);
  const context = await browser.newContext({ viewport: { width: 1200, height: 630 } });
  // Every still a card asks for comes from the run's one cache, never from the network again.
  await context.route(`${STILL_HOST}/**`, async (route) => {
    const r = await fetchStill(route.request().url());
    await route.fulfill(r.ok ? { status: 200, contentType: 'image/jpeg', body: r.body } : { status: 404, body: '' });
  });
  const started = Date.now();
  let next = 0;
  const broken = [];
  async function render(page, p) {
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>${STYLE}</style><body>${p.body}</body>`,
      { waitUntil: 'load', timeout: 30000 });
    // Every text keeps to its lines whatever font the machine has: shrink it until it does. The
    // sizes it settles on are recorded (the smoke test checks a long title was shrunk).
    const fit = await page.evaluate(() => {
      // untested-begin: runs inside the card's page (page.evaluate), out of Node's coverage; the smoke test checks its effect
      const sizes = {};
      document.querySelectorAll('[data-fit]').forEach((el) => {
        const e = /** @type {HTMLElement} */ (el);
        const lines = Number(e.dataset.fit);
        const min = Number(e.dataset.min);
        let size = parseFloat(getComputedStyle(e).fontSize);
        const ratio = parseFloat(getComputedStyle(e).lineHeight) / size;
        while (e.scrollHeight > size * ratio * lines + 6 && size > min) {
          size -= 2;
          e.style.fontSize = size + 'px';
        }
        sizes[e.tagName.toLowerCase()] = size;
      });
      return sizes;
      // untested-end
    });
    const buf = await page.screenshot({ type: social.format, ...(social.format === 'jpeg' ? { quality: social.quality } : {}) });
    fs.writeFileSync(path.join(out, p.k + '.' + ext), buf);
    Object.assign(p.entry, { fit, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') });
  }
  async function worker() {
    const page = await context.newPage();
    while (next < plans.length) {
      const p = plans[next++];
      // One card that will not render is tried once more, then reported; it never stops the rest.
      await render(page, p).catch(() => render(page, p)).catch((e) => { broken.push(`${p.k}: ${e.message.split('\n')[0]}`); });
    }
    await page.close();
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  await browser.close();
  const written = plans.filter((p) => p.entry.sha256);
  plans.forEach((p) => { if (!p.entry.sha256) p.entry = null; });
  const total = write('manifest.json', {});
  console.log(`og: ${written.length} social card(s) in ${Math.round((Date.now() - started) / 1000)} s, manifest of ${total} ` +
    `in ${path.relative(process.cwd(), out) || out}`);
  if (broken.length) {
    // untested-begin: a card that fails twice is a browser fault no fixture reproduces; check-built refuses its missing entry
    console.error(`og: ${broken.length} card(s) did not render: ${broken.slice(0, 5).join(' | ')}`);
    process.exit(1);
    // untested-end
  }
})().catch((e) => { console.error('og:', e.message); process.exit(1); });
