import { expect, test } from '@playwright/test';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer as createHttpServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer as createPortProbe } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

let scratch;
let collector;
let collectorOrigin;
let appServer;
let appOrigin;

async function availablePort() {
  const probe = createPortProbe();
  await new Promise((resolvePromise, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolvePromise);
  });
  const port = probe.address().port;
  await new Promise(resolvePromise => probe.close(resolvePromise));
  return port;
}

async function receivedEvents(environment) {
  const response = await fetch(`${collectorOrigin}/api/events?project=csp-test&environment=${environment}`);
  expect(response.ok, `Collector query returned HTTP ${response.status}`).toBe(true);
  return (await response.json()).events;
}

test.beforeAll(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'browser-csp-'));
  const collectorPort = await availablePort();
  const appPort = await availablePort();
  collectorOrigin = `http://127.0.0.1:${collectorPort}`;
  appOrigin = `http://127.0.0.1:${appPort}`;

  const [fullSdk, liteSdk] = await Promise.all([
    readFile(resolve('packages/browser/dist/index.js'), 'utf8'),
    readFile(resolve('packages/browser/dist/lite.js'), 'utf8'),
  ]);

  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('MICRO_')));
  collector = spawn(process.execPath, [resolve('dist/micro-server/server.mjs')], {
    env: {
      ...env,
      MICRO_HOST: '127.0.0.1',
      MICRO_PORT: String(collectorPort),
      MICRO_PROJECTS: 'csp-test',
      MICRO_ALLOWED_ORIGINS: appOrigin,
      MICRO_STORAGE: 'sqlite',
      MICRO_DATA_DIR: join(scratch, 'data'),
    },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let diagnostics = '';
  collector.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-2000); });
  for (let attempt = 0; attempt < 50; attempt++) {
    if (collector.exitCode !== null) throw new Error(`Collector exited: ${diagnostics}`);
    try { if ((await fetch(`${collectorOrigin}/api/health`)).ok) break; } catch { /* waiting for listener */ }
    await delay(100);
    if (attempt === 49) throw new Error(`Collector did not start: ${diagnostics}`);
  }

  appServer = createHttpServer((req, res) => {
    const url = new URL(req.url ?? '/', appOrigin);
    if (url.pathname === '/sdk-full.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(fullSdk);
      return;
    }
    if (url.pathname === '/sdk-lite.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(liteSdk);
      return;
    }
    if (url.pathname === '/app-full.js' || url.pathname === '/app-lite.js') {
      const variant = url.pathname === '/app-full.js' ? 'full' : 'lite';
      const sdkPath = variant === 'full' ? '/sdk-full.js' : '/sdk-lite.js';
      const environment = `strict-csp-${variant}`;
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      res.end(`
        import { init } from '${sdkPath}';
        const violations = [];
        document.addEventListener('securitypolicyviolation', event => {
          violations.push({
            violatedDirective: event.violatedDirective,
            effectiveDirective: event.effectiveDirective,
            blockedURI: event.blockedURI,
          });
        });

        const client = init({
          project: 'csp-test',
          environment: '${environment}',
          endpoint: '${collectorOrigin}/api/events',
          deliveryStatusLimit: 10,
          ...( ${JSON.stringify(variant === 'full')} ? { preset: 'detailed' } : {} ),
        });

        const ref = client.captureExceptionWithReference(new Error('strict csp ${variant} failure'), {
          context: { variant: '${variant}', token: 'must-strip' },
        });
        const flushResult = await client.flushWithResult();
        const deliveryStatus = ref ? client.getDeliveryStatus(ref.eventId) : { state: 'unknown' };
        client.destroy();

        const output = document.getElementById('result');
        output.textContent = JSON.stringify({ ref, flushResult, deliveryStatus, violations });
        document.body.dataset.done = 'true';
      `);
      return;
    }
    if (url.pathname === '/full' || url.pathname === '/lite') {
      const nonce = randomBytes(16).toString('base64');
      const scriptSrc = url.pathname === '/full' ? '/app-full.js' : '/app-lite.js';
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': [
          "default-src 'none'",
          `script-src 'nonce-${nonce}' 'strict-dynamic'`,
          `connect-src ${collectorOrigin}`,
          "base-uri 'none'",
          "object-src 'none'",
        ].join('; '),
      });
      res.end(`<!doctype html>
<html>
  <head><meta charset="utf-8"><title>Strict CSP ${url.pathname}</title></head>
  <body>
    <pre id="result"></pre>
    <script type="module" nonce="${nonce}" src="${scriptSrc}"></script>
  </body>
</html>`);
      return;
    }
    res.writeHead(404).end('not found');
  });
  await new Promise(resolvePromise => appServer.listen(appPort, '127.0.0.1', resolvePromise));
});

test.afterAll(async () => {
  if (appServer) await new Promise(resolvePromise => appServer.close(resolvePromise));
  if (collector && collector.exitCode === null && collector.signalCode === null) {
    const closed = once(collector, 'exit');
    collector.kill('SIGTERM');
    const timeout = setTimeout(() => collector.kill('SIGKILL'), 10_000);
    try { await closed; } finally { clearTimeout(timeout); }
  }
  if (scratch) await rm(scratch, { recursive: true, force: true });
});

for (const variant of ['full', 'lite']) {
  test(`delivers events under strict nonce + strict-dynamic CSP with zero violations (${variant})`, async ({ page }) => {
    const pageErrors = [];
    const cspConsoleMessages = [];
    page.on('pageerror', error => pageErrors.push(String(error)));
    page.on('console', msg => {
      if (/content security policy/i.test(msg.text())) cspConsoleMessages.push(msg.text());
    });

    const response = await page.goto(`${appOrigin}/${variant}?token=synthetic-secret`);
    expect(response?.ok()).toBe(true);
    const cspHeader = response?.headers()['content-security-policy'] ?? '';
    expect(cspHeader).toMatch(/script-src 'nonce-[^']+' 'strict-dynamic'/);
    expect(cspHeader).not.toContain('unsafe-inline');
    expect(cspHeader).not.toContain('unsafe-eval');

    await page.locator('body[data-done="true"]').waitFor({ timeout: 10_000 });
    const result = JSON.parse(await page.locator('#result').textContent() ?? '{}');

    expect(result.violations).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(cspConsoleMessages).toEqual([]);
    expect(result.ref).toEqual({ project: 'csp-test', eventId: expect.any(String) });
    expect(result.flushResult).toEqual({ accepted: 1, dropped: 0, pending: 0, beaconQueued: 0 });
    expect(result.deliveryStatus).toEqual({ state: 'transport-accepted' });

    const environment = `strict-csp-${variant}`;
    await expect.poll(async () => (await receivedEvents(environment)).length).toBe(1);
    const [stored] = await receivedEvents(environment);
    expect(stored.eventId).toBe(result.ref.eventId);
    expect(stored.message).toBe(`strict csp ${variant} failure`);
    expect(stored.page).toBe(`${appOrigin}/${variant}`);
    expect(stored.context).toEqual({ variant });
    expect(JSON.stringify(stored)).not.toContain('synthetic-secret');
    expect(JSON.stringify(stored)).not.toContain('must-strip');
  });
}
