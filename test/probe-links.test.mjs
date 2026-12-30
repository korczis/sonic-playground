// The weekly link probe asks every cited source (scripts/probe-links.mjs), and one broken host
// never hides the verdict on another link. An independent review (2026-11-14) found it read only
// the links of the review bodies: 8 of the 808 external URLs of content/, while the 800 cited
// sources in extra.sources were never asked. Run by test/cases/73_probe_links.sh.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
  PACE_MS, RETRIES, RETRY_CAP_MS, SECOND_LOOK_MS, SLOW_PACE_MS, ask, frontUrls, hostOf, judge, links, main,
  patient, probeAll, render, verdict,
} from '../scripts/probe-links.mjs';

const ROOT = join(fileURLToPath(import.meta.url), '..', '..');
const SCRIPT = join(ROOT, 'scripts', 'probe-links.mjs');

// A host with every behaviour the probe has met. HEAD and GET are counted per path.
const asked = [];
const server = createServer((request, response) => {
  asked.push(`${request.method} ${request.url}`);
  const { pathname } = new URL(request.url, 'http://x');
  if (pathname === '/hangs-up') return void request.socket.destroy();
  if (pathname === '/silent') return undefined;
  if (pathname === '/no-head' && request.method === 'HEAD') return void response.writeHead(404).end();
  if (pathname === '/moved') return void response.writeHead(301, { Location: '/ok' }).end();
  if (pathname === '/busy') return void response.writeHead(429, { 'Retry-After': '7' }).end();
  if (pathname === '/busy-date') {
    return void response.writeHead(429, { 'Retry-After': 'Wed, 30 Dec 2026 07:28:00 GMT' }).end();
  }
  if (pathname === '/early') response.writeEarlyHints({ link: '</a.css>; rel=preload' });
  const code = Number(/^\/(\d{3})$/.exec(pathname)?.[1] || 200);
  return void response.writeHead(code).end('body');
});
let base;
const dirs = [];
before(async () => {
  await new Promise((done) => { server.listen(0, '127.0.0.1', () => done()); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A tree whose content/ holds the files given. */
function tree(files) {
  const root = mkdtempSync(join(tmpdir(), 'probe-links-'));
  dirs.push(root);
  mkdirSync(join(root, 'content', 'more'), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(root, 'content', name), text);
  return root;
}
const review = (source, body) => `+++
title = "Artist - Track"
date = 2026-11-14
[extra]
youtube = "https://www.youtube.com/watch?v=abcdefghijk"
[[extra.sources]]
title = "A review"
url = "${source}"
+++
${body}
`;
/** main() without waiting: its exit code, its report and the waits it asked for. */
async function run(root, ...args) {
  const waits = [];
  const lines = [];
  const code = await main(['--root', root, ...args], {
    log: (line) => lines.push(line),
    sleep: async (ms) => { waits.push(ms); },
  });
  return { code, text: lines.join('\n'), waits };
}
/** Answers each question with the next of a list, and records the waits between them. */
function script(...answers) {
  const waits = [];
  const urls = [];
  return {
    waits,
    urls,
    askOne: async (url) => { urls.push(url); return answers.length > 1 ? answers.shift() : answers[0]; },
    sleep: async (ms) => { waits.push(ms); },
  };
}

test('every cited source of the content is probed', () => {
  const found = links();
  const cited = new Set();
  for (const file of readdirSync(join(ROOT, 'content'), { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.md')) continue;
    const [, front = ''] = readFileSync(join(ROOT, 'content', file), 'utf8').split('+++');
    for (const block of front.split('[[extra.sources]]').slice(1)) {
      const url = /^url\s*=\s*"([^"]+)"/m.exec(block.split('\n[')[0]);
      if (url) cited.add(url[1]);
    }
  }
  assert.ok(cited.size > 100, `${cited.size} cited sources`);
  assert.deepEqual([...cited].filter((url) => !found.has(url)), []);
});

test('links come from the front matter and the body, each with every file that carries it', () => {
  const root = tree({
    'a.md': review('https://example.org/cited',
      '[a](https://example.org/body) <a href="https://example.org/html">x</a>\n'
      + '[//]: # (a comment: [no](https://example.org/comment))'),
    'more/b.md': 'No front matter, [a](https://example.org/body).',
  });
  assert.deepEqual(Object.fromEntries(links(root)), {
    'https://example.org/cited': ['content/a.md'],
    'https://example.org/body': ['content/a.md', 'content/more/b.md'],
    'https://example.org/html': ['content/a.md'],
  });
});

test('the video is left to probe-videos.py', () => {
  assert.deepEqual(frontUrls({ extra: { youtube: 'https://y.example/', n: 1, on: new Date(),
    sources: [{ url: 'https://s.example/' }, { title: 'no url' }] } }), ['https://s.example/']);
});

test('what a removed page answers is dead, what a bot wall answers is a refusal', () => {
  for (const code of [0, 400, 404, 410, 500, 503]) assert.equal(verdict(code), 'dead', String(code));
  for (const code of [401, 403, 406, 429]) assert.equal(verdict(code), 'refused', String(code));
  for (const code of [200, 204, 301, 302]) assert.equal(verdict(code), 'ok', String(code));
});

test('a dropped connection is that link\'s answer, never an exception', async () => {
  assert.deepEqual(await ask(`${base}/hangs-up`), { code: 0, reason: 'UND_ERR_SOCKET' });
  assert.deepEqual(await ask(`${base}/silent`, 50), { code: 0, reason: 'TimeoutError' });
  assert.equal((await ask('https://no-such-host.invalid/')).code, 0);
  assert.deepEqual(await ask('https://'), { code: 0, reason: 'ERR_INVALID_URL' });
});

test('a verdict never rests on a server that mishandles HEAD', async () => {
  assert.equal((await ask(`${base}/no-head`)).code, 200);
  assert.equal((await ask(`${base}/404`)).code, 404);
  asked.length = 0;
  assert.equal((await ask(`${base}/ok`)).code, 200);
  assert.deepEqual(asked, ['HEAD /ok']);
});

test('redirects are followed and early hints are not the answer', async () => {
  // earone.com sends 103 first; the Python probe read it as the status and called it dead.
  assert.equal((await ask(`${base}/moved`)).code, 200);
  assert.equal((await ask(`${base}/early`)).code, 200);
});

test('a Retry-After is read in seconds, and another form of it is left to the default', async () => {
  assert.deepEqual(await ask(`${base}/busy`), { code: 429, after: 7000 });
  assert.deepEqual(await ask(`${base}/busy-date`), { code: 429, after: null });
});

test('a 429 is asked again after its Retry-After, bounded in time and in number', async () => {
  const passing = script({ code: 429, after: 7000 }, { code: 429 }, { code: 200 });
  assert.equal((await patient('https://x.example/', passing)).code, 200);
  assert.deepEqual(passing.waits, [7000, 4000]);
  const lasting = script({ code: 429, after: 3_600_000 });
  assert.equal((await patient('https://x.example/', lasting)).code, 429);
  assert.deepEqual(lasting.waits, Array(RETRIES).fill(RETRY_CAP_MS));
});

test('a host that keeps refusing is waited for once, and its other links are still asked', async () => {
  const answers = { 1: 200, 2: 429, 3: 429, 4: 404, 5: 429 };
  const urls = Object.keys(answers).map((n) => `https://wall.example/${n}`);
  const waits = [];
  const got = await probeAll(urls, {
    sleep: async (ms) => { waits.push(ms); },
    askOne: async (url) => ({ code: answers[url.at(-1)], after: 7000 }),
  });
  assert.deepEqual([...got.values()].map((a) => a.code), Object.values(answers));
  const patience = Array(RETRIES).fill(7000);
  // 3 is asked once; 4 answers, so 5 is waited for again.
  assert.deepEqual(waits, [PACE_MS, ...patience, SLOW_PACE_MS, SLOW_PACE_MS, PACE_MS, ...patience]);
});

test('the Wayback Machine is asked slowly from its first link', async () => {
  const s = script({ code: 200 });
  await probeAll(['https://web.archive.org/web/1/a', 'https://web.archive.org/web/2/b'], s);
  assert.deepEqual(s.waits, [SLOW_PACE_MS]);
});

test('a passing 5xx or silence gets a second look, a removed page does not', async () => {
  for (const first of [0, 500, 502]) {
    const s = script({ code: first }, { code: 503, after: 5000 }, { code: 200 });
    const answers = await probeAll(['https://x.example/a'], s);
    assert.equal(answers.get('https://x.example/a').code, 200, String(first));
    assert.deepEqual(s.waits, [SECOND_LOOK_MS, 5000], String(first));
  }
  const lasting = script({ code: 500 });
  assert.equal((await probeAll(['https://x.example/a'], lasting)).get('https://x.example/a').code, 500);
  assert.equal(lasting.urls.length, 2);
  for (const gone of [404, 410]) {
    const s = script({ code: gone });
    assert.equal((await probeAll(['https://x.example/a'], s)).get('https://x.example/a').code, gone);
    assert.equal(s.urls.length, 1);
  }
});

test('one host is asked one request at a time, hosts in parallel, the longest queue first', async () => {
  const active = new Map();
  const order = [];
  let mostHosts = 0;
  const waits = [];
  const urls = ['https://b.example/', ...Array.from({ length: 6 }, (_, i) => `https://a.example/${i}`),
    'https://c.example/'];
  await probeAll(urls, {
    hosts: 2,
    sleep: async (ms) => { waits.push(ms); },
    askOne: async (url) => {
      const host = hostOf(url);
      assert.equal(active.get(host) || 0, 0, `two requests to ${host}`);
      active.set(host, 1);
      order.push(url);
      mostHosts = Math.max(mostHosts, [...active.values()].reduce((a, b) => a + b));
      await new Promise((done) => { setTimeout(done, 2); });
      active.set(host, 0);
      return { code: 200 };
    },
  });
  assert.equal(order.length, urls.length);
  assert.equal(order[0], 'https://a.example/0');
  assert.equal(mostHosts, 2);
  assert.deepEqual(waits, Array(5).fill(PACE_MS));
});

test('the report names dead links with their files and counts refusals by host and status', () => {
  const found = new Map([['https://b.example/2', ['b.md']], ['https://b.example/1', ['a.md', 'b.md']],
    ['https://a.example/', ['a.md']], ['https://b.example/3', ['c.md']], ['https://b.example/4', ['c.md']],
    ['not a url', ['d.md']]]);
  const answers = new Map([['https://b.example/2', { code: 403 }], ['https://b.example/1', { code: 404 }],
    ['https://a.example/', { code: 429 }], ['https://b.example/3', { code: 401 }],
    ['https://b.example/4', { code: 403 }], ['not a url', { code: 0, reason: 'ERR_INVALID_URL' }]]);
  assert.equal(render(judge(found, answers)), [
    'dead (404): https://b.example/1  in a.md, b.md',
    'dead (unreachable: ERR_INVALID_URL): not a url  in d.md',
    'refused (429) by a.example: 1 link(s), the host turns automated clients away',
    'refused (401) by b.example: 1 link(s), the host turns automated clients away',
    'refused (403) by b.example: 2 link(s), the host turns automated clients away',
    'probe-links: 6 external links, 2 dead, 4 refused',
  ].join('\n'));
});

test('a host that hangs up is reported and hides neither a 404 nor a 410', async () => {
  const root = tree({
    'a.md': review(`${base}/hangs-up`, `[gone](${base}/404) [ok](${base}/ok)`),
    'more/b.md': `[removed](${base.replace('127.0.0.1', 'localhost')}/410)`,
  });
  const { code, text, waits } = await run(root);
  assert.equal(code, 1);
  assert.match(text, /^dead \(404\): \S+\/404 {2}in content\/a\.md$/m);
  assert.match(text, /^dead \(410\): \S+\/410 {2}in content\/more\/b\.md$/m);
  assert.match(text, /^dead \(unreachable: UND_ERR_SOCKET\): \S+\/hangs-up {2}in content\/a\.md$/m);
  assert.match(text, /^probe-links: 4 external links, 3 dead, 0 refused$/m);
  assert.ok(waits.includes(SECOND_LOOK_MS));
});

test('a refusal fails nothing, and --json carries the same report', async () => {
  const root = tree({ 'a.md': `[wall](${base}/403) [ok](${base}/ok)` });
  const { code, text } = await run(root, '--json');
  assert.equal(code, 0);
  assert.deepEqual(JSON.parse(text), {
    probed: 2, dead: [], refused: [{ host: '127.0.0.1', status: 403, links: 1 }],
  });
});

test('the command exits 0 on sound links and 1 on a dead one', async () => {
  const command = (path) => promisify(execFile)(process.execPath,
    [SCRIPT, '--root', tree({ 'a.md': `[x](${base}${path})` })]);
  assert.match((await command('/ok')).stdout, /1 external links, 0 dead, 0 refused/);
  await assert.rejects(command('/410'), (error) => error.code === 1 && /dead \(410\)/.test(error.stdout));
});
