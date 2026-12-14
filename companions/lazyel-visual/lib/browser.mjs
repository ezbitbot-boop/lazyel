import { createRequire } from 'node:module';
import { resolve } from 'node:path';

// Operator-selected, already installed Playwright; no downloads or remote connections.
export function runtime() {
  const require = process.env.LAZYEL_VISUAL_PLAYWRIGHT
    ? createRequire(resolve(process.env.LAZYEL_VISUAL_PLAYWRIGHT, 'package.json')) : createRequire(import.meta.url);
  return { chromium: require('playwright-core').chromium, png: () => require('playwright-core/lib/utilsBundle').PNG };
}

export async function launch(chromium) {
  if (process.env.SELENIUM_REMOTE_URL || process.env.PW_TEST_CONNECT_WS_ENDPOINT) throw Error('Remote browser not allowed');
  return chromium.launch({ headless: true, chromiumSandbox: true, timeout: 8000,
    executablePath: process.env.LAZYEL_VISUAL_CHROMIUM || undefined,
    args: ['--proxy-server=http://127.0.0.1:9', '--proxy-bypass-list=<-loopback>', '--host-resolver-rules=MAP * ~NOTFOUND', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-quic'] });
}

// Intercept a synthetic origin to allow isolated storage across reloads. Never fetch a URL or expose the filesystem.
export async function withPage(browser, html, { width = 1280, theme = 'light' }, observe) {
  const url = 'https://fixture.invalid/', context = await browser.newContext({ viewport: { width, height: 800 }, deviceScaleFactor: 1,
    colorScheme: theme, reducedMotion: 'reduce', offline: true, serviceWorkers: 'block', acceptDownloads: false });
  try {
    const page = await context.newPage(); let blocked = false;
    page.setDefaultTimeout(2500);
    context.on('page', p => { blocked = true; void p.close().catch(() => {}); });
    await context.routeWebSocket(/.*/, ws => { blocked = true; return ws.close(); });
    await context.route(/.*/, route => {
      const req = route.request();
      if (req.url() !== url || req.method() !== 'GET' || req.resourceType() !== 'document' || req.frame() !== page.mainFrame()) {
        blocked = true; return route.abort();
      }
      return route.fulfill({ body: html, headers: { 'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; sandbox allow-scripts allow-same-origin" } });
    });
    await page.goto(url, { waitUntil: 'load' });
    const result = await observe(page);
    if (blocked || page.url() !== url) throw Error('Unapproved resource or navigation');
    return result;
  } finally { await context.close(); }
}
