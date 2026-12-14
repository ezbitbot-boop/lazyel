import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { localUrl, permittedRead, runWebScenario } from '../lib/scenario-browser.mjs';

const input = { url: 'http://127.0.0.1:8000/', clicks: [], expected: 'Ready' };

test('routing only permits bodyless reads of the pinned literal origin', () => {
  for (const addr of ['http://localhost:80', 'http://[::1]:81', 'http://127.0.0.1:82']) {
    const start = localUrl(addr);
    if (addr.includes('localhost')) assert.equal(start.hostname, '127.0.0.1');
    const path = new URL('/read', start);
    for (const method of ['HEAD', 'GET']) assert.equal(permittedRead(start, path, method, null), true);
    assert.equal(permittedRead(start, path, 'GET', Buffer.from('payload')), false);
    assert.equal(permittedRead(start, path, 'POST', null), false);
    for (const url of ['ws://127.0.0.1/', 'http://127.0.0.1:1234/', 'http://example.org:80/', `blob:${start.origin}/id`]) {
      assert.equal(permittedRead(start, new URL(url), 'GET', null), false);
    }
    path.username = 'alice';
    assert.equal(permittedRead(start, path, 'GET', null), false);
  }
});

test('rejects unsafe or implicit origins before trying a browser', async () => {
  for (const url of ['http://localhost', 'https://localhost:123/', 'http://localhost.:123',
    'http://2130706433:123', 'http://127.1:123', 'http://127.0.0.2:123', 'http://example.org:123',
    'http://user:pass@localhost:123', 'http://localhost:80@host:80', 'file:///etc/passwd',
    'http://localhost:123\\@example.org', 'http://localhost:0', 'http://localhost:65536']) {
    const result = await runWebScenario({ ...input, url });
    assert.equal(result.verdict, 'inconclusive', url);
    assert.match(result.reason, /url/i);
  }
});

test('rejects executable, complex or unbounded instructions', async () => {
  for (const bad of [{ clicks: ['xpath=//*'] }, { clicks: [':has-text("run")'] },
    { clicks: ['button >> nth=0'] }, { clicks: ['a, span'] }, { clicks: Array(40).fill('button') },
    { expected: '' }, { expected: 'a'.repeat(5000) }]) {
    const result = await runWebScenario({ ...input, ...bad });
    assert.equal(result.verdict, 'inconclusive');
    assert.match(result.reason, /instruction/i);
  }
});

async function listen(t, handler) {
  const server = createServer(handler);
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }));
  return `http://127.0.0.1:${server.address().port}`;
}

test('installed headless browser verifies actual clicks/text and cannot reach an adjacent origin or submit forms', async t => {
  let escaped = 0, posts = 0;
  const other = await listen(t, (_req, res) => { escaped++; res.end('Ready'); });
  const here = await listen(t, (req, res) => {
    if (req.method === 'POST') posts++;
    res.setHeader('content-type', 'text/html');
    if (req.url === '/redirect') { res.writeHead(302, { location: other }); return res.end(); }
    if (req.url === '/leak') return res.end(`<img src="${other}/image" onerror="document.body.append('Ready')">`);
    if (req.url === '/form') return res.end('<form method="post"><button>Send</button></form>');
    res.end('<button id="go" onclick="document.querySelector(\'p\').hidden=false">Show</button><p hidden>Ready</p>');
  });
  const run = (path, clicks = [], url = here) => runWebScenario({ url: url + path, clicks, expected: 'Ready' });
  const positive = await run('/', ['#go'], here.replace('127.0.0.1', 'localhost'));
  if (positive.verdict === 'inconclusive' && /playwright not installed|headless chromium unavailable/i.test(positive.reason)) {
    t.skip(positive.reason); return;
  }
  assert.equal(positive.verdict, 'verified', positive.reason);
  assert.equal((await run('/')).verdict, 'failed');
  for (const [path, clicks] of [['/redirect', []], ['/leak', []], ['/form', ['button']]]) {
    assert.notEqual((await run(path, clicks)).verdict, 'verified');
  }
  assert.equal(escaped, 0);
  assert.equal(posts, 0);
});
