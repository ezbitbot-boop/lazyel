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

if (process.env.LAZYEL_TEST_LIVE === '1') test('installed headless browser verifies actual clicks/text and cannot reach an adjacent origin or submit forms', async t => {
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
  assert.equal(positive.verdict, 'verified', positive.reason);
  assert.equal((await run('/')).verdict, 'failed');
  for (const [path, clicks] of [['/redirect', []], ['/leak', []], ['/form', ['button']]]) {
    assert.notEqual((await run(path, clicks)).verdict, 'verified');
  }
  assert.equal(escaped, 0);
  assert.equal(posts, 0);
});

test('browserless driver traverses routing, clicks, visible text and cleanup', async () => {
  for (const [mode, verdict] of [['match', 'verified'], ['missing', 'failed'], ['blocked', 'inconclusive']]) {
    const calls = [];
    let intercept, clicked = false;
    const node = {
      first: () => node, and: () => node,
      waitFor: async () => {
        if (mode === 'missing') throw Object.assign(new Error('missing'), {name: 'TimeoutError'});
      },
      innerText: async () => clicked ? 'Ready' : '',
    };
    const page = {
      on() {}, url: () => 'http://127.0.0.1:1234/',
      goto: async url => {
        await intercept({
          request: () => ({url: () => url, method: () => mode === 'blocked' ? 'POST' : 'GET', postDataBuffer: () => null}),
          fulfill: async reply => { calls.push('fulfill'); assert.match(reply.headers['content-security-policy'], /sandbox/); },
          abort: async () => { calls.push('abort'); },
        });
        return {ok: () => true};
      },
      locator: selector => ({click: async () => { assert.equal(selector, 'css=#go'); clicked = true; }}),
      getByText: () => node,
    };
    const context = {routeWebSocket: async () => {}, newPage: async () => page, on() {},
      route: async (_pattern, handler) => { intercept = handler; }};
    const pw = {
      chromium: {launch: async () => ({newContext: async () => context, close: async () => {calls.push('close');}})},
      request: {newContext: async () => ({
        get: async (_url, options) => {
          calls.push('get');
          assert.equal(options.maxRedirects, 0);
          assert.equal(options.headers.cookie, '');
          return {status: () => 200, headers: () => ({}), body: async () => Buffer.from('fixture'), dispose: async () => {}};
        },
        dispose: async () => { calls.push('dispose'); },
      })},
    };
    const result = await runWebScenario({url: page.url(), clicks: ['#go'], expected: 'Ready'}, async () => pw);
    assert.equal(result.verdict, verdict, result.reason);
    assert.deepEqual(calls, mode === 'blocked' ? ['abort', 'close', 'dispose'] : ['get', 'fulfill', 'close', 'dispose']);
  }
});
