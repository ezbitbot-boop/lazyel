// The browser never gets a direct network connection. Only intercepted read requests
// can be fulfilled, from the pinned literal origin, without redirect or cookie replay.
const ORIGIN = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):([1-9]\d{0,4})(?=[/?#]|$)/;
const SELECTOR = /^(?:[a-zA-Z][\w-]*(?:[.#][a-zA-Z_][\w-]*)?|[.#][a-zA-Z_][\w-]*)$/;
const POLICY = "base-uri 'none'; object-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'self'; sandbox allow-same-origin allow-scripts allow-forms";
const inconclusive = reason => ({ verdict: 'inconclusive', reason });

export function localUrl(value) {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
  const match = ORIGIN.exec(value);
  if (!match || Number(match[2]) > 65535) return null;
  const url = new URL(value);
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  return url;
}

export function permittedRead(start, target, method, body) {
  return target.protocol === 'http:' && target.origin === start.origin && !target.username && !target.password &&
    (method === 'GET' || method === 'HEAD') && body === null;
}

export function validateWebStep({ url, clicks, expected } = {}) {
  const start = localUrl(url);
  if (!start) return inconclusive('URL은 명시적인 로컬 HTTP 주소와 포트가 필요하다');
  if (!Array.isArray(clicks) || clicks.length > 16 || [...clicks].some(s => typeof s !== 'string' || s.length > 128 || !SELECTOR.test(s) || /\s/.test(s)) ||
      typeof expected !== 'string' || !expected.trim() || expected.length > 2048 || /[\x00-\x1f\x7f]/.test(expected)) {
    return inconclusive('지원하지 않거나 너무 큰 시나리오 지시다');
  }
  return { start };
}

export async function runWebScenario({ url, clicks, expected } = {}, loadBrowser = () => import('playwright')) {
  const validation = validateWebStep({ url, clicks, expected });
  if (!validation.start) return validation;
  const { start } = validation;
  if (process.env.SELENIUM_REMOTE_URL || process.env.PW_TEST_CONNECT_WS_ENDPOINT) return inconclusive('원격 브라우저 설정은 지원하지 않는다');
  let pw;
  try { pw = await loadBrowser(); }
  catch (error) { return inconclusive(error.code === 'ERR_MODULE_NOT_FOUND' ? 'Playwright가 설치되지 않았다' : 'Playwright를 쓸 수 없다'); }
  let browser, reader, blocked = false, requests = 0, stage = 'launch';
  try {
    browser = await pw.chromium.launch({ headless: true, chromiumSandbox: true, timeout: 5000,
      args: ['--proxy-server=http://scenario-proxy.invalid:9', '--proxy-bypass-list=<-loopback>',
        '--host-resolver-rules=MAP * ~NOTFOUND', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-quic'] });
    stage = 'setup';
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: false, permissions: [] });
    reader = await pw.request.newContext({ timeout: 2500 });
    await context.routeWebSocket(/.*/, socket => { blocked = true; return socket.close(); });
    const page = await context.newPage();
    context.on('page', popup => { blocked = true; void popup.close().catch(() => {}); });
    page.on('download', download => { blocked = true; void download.cancel().catch(() => {}); });
    await context.route(/.*/, async route => {
      let response;
      try {
        const req = route.request(), target = new URL(req.url()), method = req.method();
        if (++requests > 96 || !permittedRead(start, target, method, req.postDataBuffer())) throw new Error();
        // No browser headers, client certificates, authentication or cookies forwarded.
        const options = { maxRedirects: 0, headers: { cookie: '' } };
        response = method === 'GET' ? await reader.get(target.href, options) : await reader.head(target.href, options);
        const status = response.status(), headers = response.headers();
        if ((status >= 300 && status < 400) || headers['content-disposition'] || status === 401 || status === 407) throw new Error();
        const safeHeaders = { 'content-type': headers['content-type'] || 'application/octet-stream',
          'content-security-policy': [headers['content-security-policy'], POLICY].filter(Boolean).join(', '),
          'x-dns-prefetch-control': 'off', 'x-content-type-options': 'nosniff' };
        await route.fulfill({ status, headers: safeHeaders, body: await response.body() });
      } catch {
        blocked = true;
        await route.abort().catch(() => {});
      } finally { if (response) await response.dispose().catch(() => {}); }
    });
    stage = 'navigation';
    const loaded = await page.goto(start.href, { waitUntil: 'load', timeout: 5000 });
    if (!loaded?.ok() || blocked) return inconclusive('로컬 페이지를 열 수 없거나 요청이 막혔다');
    const deadline = Date.now() + 5000;
    const timeout = () => Math.max(1, Math.min(1800, deadline - Date.now()));
    stage = 'assertion';
    for (const selector of clicks) {
      if (blocked || Date.now() >= deadline) return inconclusive('시나리오가 막혔거나 시간 초과됐다');
      await page.locator(`css=${selector}`).click({ timeout: timeout() });
    }
    const node = page.getByText(expected, { exact: true }).and(page.locator(':visible')).first();
    await node.waitFor({ state: 'visible', timeout: timeout() });
    const normalize = text => text.trim().replace(/\s+/g, ' ');
    // What `<input type="submit" value="Save">` shows is its value; it has no text.
    const shown = await node.innerText({ timeout: timeout() }) || await node.inputValue({ timeout: timeout() }).catch(() => '');
    const matches = normalize(shown) === normalize(expected);
    const final = new URL(page.url());
    if (blocked || final.protocol !== 'http:' || final.origin !== start.origin) return inconclusive('시나리오가 막힌 동작을 시도했다');
    return matches ? { verdict: 'verified', reason: '요청한 클릭 뒤 기대 텍스트가 보인다' } :
      { verdict: 'failed', reason: '보이는 텍스트가 기대와 다르다' };
  } catch (error) {
    if (stage === 'launch') return inconclusive('Headless Chromium을 쓸 수 없다');
    if (!blocked && stage === 'assertion' && error.name === 'TimeoutError') return { verdict: 'failed', reason: '클릭 대상이나 기대 텍스트를 찾지 못했다' };
    return inconclusive(blocked ? '시나리오가 막힌 동작을 시도했다' : '로컬 브라우저 시나리오를 끝내지 못했다');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (reader) await reader.dispose().catch(() => {});
  }
}
