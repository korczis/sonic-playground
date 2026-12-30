// Probe every external link of the content (network; never part of the deploy gate).
//
// Internal links are proved offline on every build (Zola's link checker, scripts/check-built.py);
// external ones can only be proved by asking the web, which changes on its own. This asks every
// http(s) URL of content/: the links of the bodies and every URL of the front matter (the cited
// sources, extra.sources[].url, are most of them; extra.youtube is probe-videos.py's), and
// reports the ones that do not answer (a host that turns automated clients away is listed apart
// and fails nothing; see REFUSED), so a dead or invented link (two were found on 2026-11-12:
// codecandflexor.com, northernlite.com/remix) is fixed instead of shipped. Runs weekly in
// .github/workflows/content-health.yml, beside probe-videos.py.
//
//   node scripts/probe-links.mjs                 report; exit 1 when a link is dead
//   node scripts/probe-links.mjs --json
//   node scripts/probe-links.mjs --root <dir>    the content/ of another tree
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parse } from 'smol-toml';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const LINK = /\]\((https?:\/\/[^)\s]+)\)|href="(https?:\/\/[^"]+)"/g;
const FRONT = /^\+\+\+\r?\n([\s\S]*?)\r?\n\+\+\+\r?\n?([\s\S]*)$/;
// Front matter keys whose URLs another probe owns.
const OWNED_ELSEWHERE = new Set(['extra.youtube']); // scripts/probe-videos.py
// What an answer proves about the page. A refusal (401, 403, a 429 that outlives its retries) is
// about the client, not the page: bot walls answer it to CI's addresses for pages that people
// read (earmilk.com, qobuz.com, traxsource.com on 2026-11-15), so it is reported by host and
// never fails the probe. Dead is what a removed page or domain answers: 404, 410, any other
// 4xx, a 5xx, or nothing at all. The first run on CI (43655799611) found 141 "dead" of 1960:
// 104 were Wikipedia's 429 to eight parallel requests, about 30 were bot walls' 403.
// last.fm answers 406 to CI's addresses (run 43899814144, five pages) and 200 to this same probe
// from a home address, so 406 is a refusal too.
const REFUSED = new Set([401, 403, 406, 429]);
const TIMEOUT_MS = 20_000;
// Requests to one host go one at a time with this gap; hosts are asked in parallel, the ones
// with the most links first, so the longest queue decides how long the probe takes. With 8
// hosts at a time, 1154 hosts and 6962 links outgrew the job's 30 minutes (run 52338702523).
export const PACE_MS = 300;
// The gap for a host that has just refused with a 429 or 503, and from the start for one known
// to count: at PACE_MS the Wayback Machine answered 429 to the first links and then closed the
// connection on the rest, which read as 17 dead archive copies (2026-12-30). Asking slower is
// what it wants; calling its silence something other than dead would hide a real one.
export const SLOW_PACE_MS = 4000;
const COUNTS_REQUESTS = new Set(['web.archive.org']);
const HOSTS = 32;
// A 429 or 503 is asked again after its Retry-After (bounded), this many times. A host whose
// refusal outlived that is turning the client away, not pausing it: its next links are asked once
// each, until one gets another answer. Waiting for every one of www.qobuz.com's 35 links took
// 90 s apiece, 52 minutes, on 2026-12-30; each link is still asked, so a removed page still shows.
export const RETRIES = 3;
export const RETRY_CAP_MS = 30_000;
// Any other 5xx, or no answer at all, is asked once more after every other link had its turn and
// this pause passed, before it counts as dead: in run 43899814144 cultureaddicts.com answered
// 500 and lunakafe.com nothing, and both answered 200 to the same probe minutes later. A 404 or
// 410 is a removed page and is not asked.
export const SECOND_LOOK_MS = 15_000;

/** @typedef {{ code: number, after?: number | null, reason?: string }} Answer code 0: none came */

/** @param {number} code @returns {'ok' | 'refused' | 'dead'} */
export function verdict(code) {
  if (code >= 200 && code < 400) return 'ok';
  return REFUSED.has(code) ? 'refused' : 'dead';
}

/** Every http(s) string of a parsed front matter, without the keys another probe owns. */
export function frontUrls(value, key = '') {
  if (Array.isArray(value)) return value.flatMap((v) => frontUrls(v, key));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => frontUrls(v, key ? `${key}.${k}` : k));
  }
  return typeof value === 'string' && /^https?:\/\//.test(value) && !OWNED_ELSEWHERE.has(key)
    ? [value] : [];
}

/** Every external URL of content/ and the files that carry it. @returns {Map<string, string[]>} */
export function links(root = ROOT) {
  const found = new Map();
  const add = (url, where) => found.set(url, [...(found.get(url) || []), where]);
  const files = readdirSync(join(root, 'content'), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.md')).sort();
  for (const file of files) {
    const path = join(root, 'content', file);
    const where = relative(root, path).split(sep).join('/');
    const text = readFileSync(path, 'utf8');
    const [, front, rest] = FRONT.exec(text) || [null, '', text];
    for (const url of frontUrls(parse(front))) add(url, where);
    const body = rest.split('\n').filter((l) => !l.startsWith('[//]: #')).join('\n');
    for (const [, markdown, html] of body.matchAll(LINK)) add(markdown || html, where);
  }
  return found;
}

/** The host a URL is asked of; '' for one no browser could open. */
export function hostOf(url) {
  return URL.canParse(url) ? new URL(url).hostname : '';
}

/**
 * What one look at the URL gets: HEAD, and GET where HEAD does not settle it, so no verdict
 * rests on a server that mishandles HEAD. Whatever goes wrong with one link (a name that does
 * not resolve, a time limit, a certificate, a connection closed without a response) is that
 * link's answer, never an exception: on 2026-12-21 one host that hung up ended the Python probe
 * with a traceback, and the verdicts on 6962 links were lost with it (run 50832212242).
 * @param {string} url @returns {Promise<Answer>}
 */
export async function ask(url, timeout = TIMEOUT_MS) {
  let answer = { code: 0, reason: 'not asked' };
  for (const method of ['HEAD', 'GET']) {
    try {
      const response = await fetch(url, {
        method,
        headers: { 'User-Agent': 'Mozilla/5.0 (sonic-playground link probe)' },
        signal: AbortSignal.timeout(timeout),
      });
      await response.body?.cancel();
      const after = response.headers.get('retry-after')?.trim() || '';
      answer = { code: response.status, after: /^\d+$/.test(after) ? Number(after) * 1000 : null };
    } catch (error) {
      const cause = error.cause || error;
      answer = { code: 0, reason: typeof cause.code === 'string' ? cause.code : cause.name };
    }
    if (verdict(answer.code) === 'ok' || busy(answer)) break;
  }
  return answer;
}

const busy = ({ code }) => code === 429 || code === 503;

/** One answer, a 429 or 503 asked again after its Retry-After (bounded). */
export async function patient(url, { askOne = ask, sleep = wait, retries = RETRIES } = {}) {
  let answer = await askOne(url);
  for (let i = 0; i < retries && busy(answer); i++) {
    await sleep(Math.min(answer.after ?? 2000 * 2 ** i, RETRY_CAP_MS));
    answer = await askOne(url);
  }
  return answer;
}

/** Every URL's answer: hosts in parallel, the URLs of one host one at a time, a gap apart. */
async function pass(urls, options) {
  const { sleep = wait, hosts = HOSTS } = options;
  const byHost = Map.groupBy(urls, hostOf);
  const queue = [...byHost.values()].sort((a, b) => b.length - a.length);
  const answers = new Map();
  const walk = async () => {
    for (let group = queue.shift(); group; group = queue.shift()) {
      const usual = COUNTS_REQUESTS.has(hostOf(group[0])) ? SLOW_PACE_MS : PACE_MS;
      let refusing = false;
      for (const [i, url] of group.entries()) {
        if (i) await sleep(refusing ? SLOW_PACE_MS : usual);
        const answer = await patient(url, { ...options, retries: refusing ? 0 : RETRIES });
        refusing = busy(answer);
        answers.set(url, answer);
      }
    }
  };
  await Promise.all(Array.from({ length: hosts }, walk));
  return answers;
}

/**
 * Every URL's answer, with a second look at each silence and each 5xx.
 * @returns {Promise<Map<string, Answer>>}
 */
export async function probeAll(urls, options = {}) {
  const { sleep = wait } = options;
  const answers = await pass(urls, options);
  const again = [...answers].filter(([, { code }]) => code === 0 || code >= 500).map(([u]) => u);
  if (again.length) {
    await sleep(SECOND_LOOK_MS);
    for (const [url, answer] of await pass(again, options)) answers.set(url, answer);
  }
  return answers;
}

/** The report's data: the dead links with their files, and the refusals counted by host. */
export function judge(found, answers) {
  const dead = [];
  const refused = new Map();
  for (const url of [...found.keys()].sort()) {
    const { code, reason } = answers.get(url);
    const what = verdict(code);
    if (what === 'dead') dead.push({ url, status: code, reason, in: found.get(url) });
    if (what === 'refused') {
      const key = `${hostOf(url)} ${code}`;
      const row = refused.get(key) || { host: hostOf(url), status: code, links: 0 };
      refused.set(key, { ...row, links: row.links + 1 });
    }
  }
  const byHost = (a, b) => (a.host < b.host ? -1 : Number(a.host > b.host)) || a.status - b.status;
  return { probed: found.size, dead, refused: [...refused.values()].sort(byHost) };
}

export function render({ probed, dead, refused }) {
  const total = refused.reduce((n, r) => n + r.links, 0);
  return [
    ...dead.map((d) => `dead (${d.status || `unreachable: ${d.reason}`}): ${d.url}  in ${d.in.join(', ')}`),
    ...refused.map((r) => `refused (${r.status}) by ${r.host}: ${r.links} link(s), `
      + 'the host turns automated clients away'),
    `probe-links: ${probed} external links, ${dead.length} dead, ${total} refused`,
  ].join('\n');
}

/** @returns {Promise<number>} the exit code */
export async function main(args, { log = console.log, ...options } = {}) {
  const at = args.indexOf('--root');
  const found = links(at < 0 ? ROOT : args[at + 1]);
  const report = judge(found, await probeAll([...found.keys()], options));
  log(args.includes('--json') ? JSON.stringify(report, null, 1) : render(report));
  return report.dead.length ? 1 : 0;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
