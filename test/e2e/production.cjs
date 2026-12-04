// Production checks of the visualiser's safety, run by the Verify production job after each
// deploy (plan issue I0003; until 2026-12-04 these lived in a session's temporary folder):
//   - production serves the expected revision (revision.txt), when one is given;
//   - the served safety (#viz-conf, embedded in every page) equals the deployed commit's
//     data/visualizer.json: the same withheld map, react_max and density_max;
//   - every offered mode opens itself by ?viz=, is drawn as itself and is a chip;
//   - every withheld mode, and every old name (alias) of one, opens its safe target;
//   - a group whose modes are all withheld has no heading, every other group has one;
//   - H opens and closes the HUD on /visualizer/;
//   - zero console errors from the site's own origin.
// Each in English on a desktop and in Czech on a phone.
// usage: node test/e2e/production.cjs --url <base> [--revision <sha>] [--expect <visualizer.json>]
//        [--out <dir>]   (REVISION in the environment stands for --revision)
// Exit 0 pass, 1 fail, 2 usage, 3 skipped (playwright-core not installed).
'use strict';
const fs = require('node:fs');
const path = require('node:path');

let chromium;
try {
  ({ chromium } = require('playwright-core'));
} catch (e) {
  console.log('production: playwright-core not installed (npm ci); skipped');
  process.exit(3);
}

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
if (!flag('--url')) {
  console.error('usage: node test/e2e/production.cjs --url <base> [--revision <sha>] [--expect <file>] [--out <dir>]');
  process.exit(2);
}
const base = flag('--url').replace(/\/?$/, '/');
const rev = flag('--revision') || process.env.REVISION || '';
const expectFile = flag('--expect') || path.join(__dirname, '..', '..', 'data', 'visualizer.json');
const out = flag('--out');
if (out) fs.mkdirSync(out, { recursive: true });
const want = JSON.parse(fs.readFileSync(expectFile, 'utf8'));
const origin = new URL(base).origin;

let fails = 0, passes = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (ok) passes++; else fails++; };
const at = (rel, q) => {
  const u = new URL(rel, base);
  if (rev) u.searchParams.set('v', rev);
  for (const [k, v] of Object.entries(q || {})) u.searchParams.set(k, v);
  return u.toString();
};
const sorted = (o) => JSON.stringify(Object.entries(o || {}).sort());
const VIEWS = [
  { lang: 'en', pre: '', name: 'en desktop', ctx: { viewport: { width: 1440, height: 900 } } },
  { lang: 'cs', pre: 'cs/', name: 'cs phone',
    ctx: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
];

async function opens(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForFunction(() => window.SonicVisualizer && !!window.SonicVisualizer.mode(), null,
    { timeout: 15000 }).catch(() => {});
  return page.evaluate(() => ({ mode: window.SonicVisualizer.mode(), shown: window.SonicVisualizer.shown(),
    offered: window.SonicVisualizer.modes(),
    chips: [...document.querySelectorAll('[data-viz-mode]')].map((b) => b.dataset.vizMode) }));
}

(async () => {
  if (rev) {
    const served = (await (await fetch(`${base}revision.txt?nocache=${Date.now()}`)).text()).trim();
    check(served === rev, `production serves ${rev} (${served})`);
  }
  const html = await (await fetch(at('visualizer/'))).text();
  const m = html.match(/<script[^>]*id="viz-conf"[^>]*>([\s\S]*?)<\/script>/);
  check(!!m, 'the visualiser page embeds its configuration (#viz-conf)');
  if (!m) { console.log(`production: ${passes} passed, ${fails} failed`); process.exit(1); }
  const conf = JSON.parse(m[1]);
  const W = conf.safety.withheld;
  const ids = Object.keys(W);
  check(sorted(W) === sorted(want.safety.withheld),
    `the served withheld map equals ${path.basename(expectFile)}'s (${ids.length} served, `
    + `${Object.keys(want.safety.withheld).length} expected)`);
  check(conf.safety.react_max === want.safety.react_max && conf.safety.density_max === want.safety.density_max,
    `react_max ${conf.safety.react_max} (want ${want.safety.react_max}), `
    + `density_max ${conf.safety.density_max} (want ${want.safety.density_max})`);
  const offered = conf.modes.map((x) => x.id).filter((x) => !ids.includes(x));
  const aliases = conf.aliases || {};
  const viaAlias = Object.keys(aliases).filter((a) => ids.includes(aliases[a]));
  const empty = conf.groups.filter((g) => !conf.modes.some((x) => x.group === g && !ids.includes(x.id)));
  console.log(`production: ${offered.length} offered, ${ids.length} withheld, ${viaAlias.length} old names of `
    + `withheld modes; groups with nothing offered: ${empty.join(', ') || 'none'}`);

  const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || undefined });
  for (const view of VIEWS) {
    const ctx = await browser.newContext(view.ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(`uncaught: ${e}`));
    page.on('console', (x) => {
      if (x.type() !== 'error' || x.text().startsWith('Failed to load resource') || /GPU stall/.test(x.text())) return;
      const from = (x.location() || {}).url || '';
      if (!from || from.startsWith(origin)) errors.push(`console: ${x.text()}`);
    });
    // A view that throws (a timeout, a missing API) is one failure, and the next view still runs.
    try {
    const bad = [];
    for (const id of offered) {
      const g = await opens(page, at(view.pre, { viz: id }));
      if (!(g.mode === id && g.shown === id && g.offered.includes(id) && g.chips.includes(id))) {
        bad.push(`${id}->${g.mode}/${g.shown}${g.chips.includes(id) ? '' : ' no chip'}`);
      }
    }
    check(bad.length === 0, `${view.name}: all ${offered.length} offered modes open themselves by ?viz=`
      + `${bad.length ? ': ' + bad.join(', ') : ''}`);

    const wrong = [];
    for (const id of [...ids, ...viaAlias]) {
      const target = W[id] || W[aliases[id]];
      const g = await opens(page, at(view.pre, { viz: id }));
      if (!(g.mode === target && g.shown === target && !g.offered.includes(id) && !g.chips.includes(id))) {
        wrong.push(`${id}->${g.mode}/${g.shown} (want ${target})`);
      }
    }
    check(wrong.length === 0, `${view.name}: all ${ids.length + viaAlias.length} withheld modes and their old `
      + `names open their safe target and are offered nowhere${wrong.length ? ': ' + wrong.join(', ') : ''}`);

    // An old name of an offered mode opens that mode.
    const toOffered = Object.keys(aliases).filter((a) => offered.includes(aliases[a]));
    const lost = [];
    for (const id of toOffered) {
      const g = await opens(page, at(view.pre, { viz: id }));
      if (!(g.mode === aliases[id] && g.shown === aliases[id])) lost.push(`${id}->${g.mode} (want ${aliases[id]})`);
    }
    check(lost.length === 0, `${view.name}: all ${toOffered.length} old names of offered modes open them`
      + `${lost.length ? ': ' + lost.join(', ') : ''}`);

    const heads = await page.evaluate((gs) => gs.map((g) => !!document.getElementById('viz-group-' + g)), conf.groups);
    const headless = conf.groups.filter((g, i) => heads[i] === empty.includes(g));
    check(headless.length === 0, `${view.name}: a group has a heading exactly when it offers a mode`
      + `${headless.length ? ': wrong for ' + headless.join(', ') : ''}`);

    // The HUD on /visualizer/: open the picture, H shows the HUD, H again hides it.
    await page.goto(at(view.pre + 'visualizer/'), { waitUntil: 'load' });
    await page.waitForFunction(() => window.SonicVisualizer, null, { timeout: 15000 }).catch(() => {});
    await page.locator('[data-visualizer-open]:visible').first().click();
    await page.waitForFunction(() => { const f = document.getElementById('visualizer-full'); return f && !f.hidden; },
      null, { timeout: 10000 }).catch(() => {});
    await page.evaluate(() => document.getElementById('visualizer-full').focus());
    const hud = () => page.evaluate(() => {
      const h = document.getElementById('visualizer-hud');
      return { hidden: h ? h.hidden : null, display: h ? getComputedStyle(h).display : null,
        api: window.SonicVisualizer.hud() };
    });
    const before = await hud();
    await page.keyboard.press('h');
    await page.waitForFunction(() => { const h = document.getElementById('visualizer-hud');
      return h && !h.hidden && getComputedStyle(h).display !== 'none'; }, null, { timeout: 10000 }).catch(() => {});
    const shown = await hud();
    if (out) await page.screenshot({ path: path.join(out, `${view.lang}-hud.png`) });
    await page.keyboard.press('h');
    await page.waitForTimeout(500);
    const hidden = await hud();
    check(before.hidden && !before.api && !shown.hidden && shown.display !== 'none' && shown.api
      && hidden.hidden && !hidden.api,
    `${view.name}: H opens the HUD on /${view.pre}visualizer/ and H closes it (${JSON.stringify([before, shown, hidden])})`);
    check(errors.length === 0, `${view.name}: zero console errors`
      + `${errors.length ? ': ' + [...new Set(errors)].slice(0, 5).join(' | ') : ''}`);
    } catch (e) {
      check(false, `${view.name}: the checks stopped: ${String(e && e.message || e).split('\n')[0]}`);
    }
    await ctx.close();
  }
  await browser.close();
  console.log(`production: ${passes} passed, ${fails} failed`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
