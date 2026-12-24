import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, copyFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { once } from 'node:events';

const scratch = await mkdtemp(join(tmpdir(), 'micro-server-smoke-'));
const password = randomBytes(24).toString('hex'); // Ephemeral, never printed or persisted.
const auth = { Authorization: `Basic ${Buffer.from(`viewer:${password}`).toString('base64')}` };
const origin = 'http://127.0.0.1:5173';
const event = {
  schemaVersion: 1, eventId: randomUUID(), project: 'my-web', environment: 'test',
  release: 'micro-smoke', sdkVersion: '0.1.0', occurredAt: new Date().toISOString(),
  viewId: 'synthetic-view', sequence: 1, elapsedMs: 0, type: 'manual',
  message: 'Synthetic micro server persistence check', page: `${origin}/`, runtime: 'browser',
  breadcrumbs: [{ occurredAt: new Date().toISOString(), category: 'action', message: 'Synthetic checkout opened', data: { attempt: 1 } }],
};
let child;
let address;

async function stop() {
  if (!child) return;
  const processToStop = child;
  child = undefined;
  if (processToStop.exitCode === null && processToStop.signalCode === null) {
    const closed = once(processToStop, 'exit');
    processToStop.kill('SIGTERM');
    const deadline = setTimeout(() => processToStop.kill('SIGKILL'), 12_000);
    try { await closed; } finally { clearTimeout(deadline); }
  }
}

async function start(mode) {
  const probe = createServer();
  await new Promise((done, fail) => { probe.once('error', fail); probe.listen(0, '127.0.0.1', done); });
  const port = probe.address().port;
  await new Promise(done => probe.close(done));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('MICRO_')));
  child = spawn(process.execPath, [resolve('dist/micro-server/server.mjs')], {
    env: { ...env, MICRO_HOST: '127.0.0.1', MICRO_PORT: String(port), MICRO_STORAGE: mode,
      MICRO_DATA_DIR: join(scratch, mode), MICRO_PROJECTS: 'my-web',
      MICRO_ALLOWED_ORIGINS: origin, MICRO_VIEWER_PASSWORD: password },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let diagnostics = '';
  child.stderr.on('data', data => { diagnostics = (diagnostics + data).slice(-2000); });
  address = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (child.exitCode !== null) throw new Error(`Server exited before ready: ${diagnostics}`);
    try { if ((await fetch(`${address}/api/health`)).ok) return; } catch { /* Wait for listening. */ }
    await delay(100);
  }
  throw new Error('Server did not become ready within 5 seconds');
}

async function send() {
  const response = await fetch(`${address}/api/events`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ schemaVersion: 1, events: [event] }),
  });
  assert.equal(response.status, 200);
  return response.json();
}

try {
  await start('sqlite');
  assert.equal((await fetch(`${address}/api/events`)).status, 401);
  assert.equal((await fetch(address)).status, 401);
  const viewer = await fetch(address, { headers: auth });
  assert.equal(viewer.status, 200);
  assert.equal(viewer.headers.get('permissions-policy'), 'camera=(), geolocation=(), microphone=()');
  assert.equal(viewer.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(viewer.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(viewer.headers.get('x-frame-options'), 'DENY');
  assert.match(viewer.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await viewer.text(), /<script src="\/api\/viewer-config\.js"><\/script>/);
  const configScript = await fetch(`${address}/api/viewer-config.js`, { headers: auth });
  assert.equal(configScript.status, 200);
  assert.match(await configScript.text(), /"mode"\s*:\s*"live"/);
  const malformed = await fetch(`${address}/api/events`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ schemaVersion: 1, events: [{ ...event, breadcrumbs: Array(21).fill(event.breadcrumbs[0]) }] }) });
  assert.equal(malformed.status, 400);
  assert.deepEqual(await send(), { accepted: 1, stored: 1, duplicates: 0 });
  assert.deepEqual(await send(), { accepted: 1, stored: 0, duplicates: 1 });
  await stop();
  const sqliteFile = join(scratch, 'sqlite', 'events.sqlite');
  const sqliteHash = () => readFile(sqliteFile).then(bytes => createHash('sha256').update(bytes).digest('hex'));
  const beforeExport = await sqliteHash();
  const sqliteDestination = join(scratch, 'sqlite-export.json');
  execFileSync(process.execPath, [resolve('dist/micro-server/export.mjs'), join(scratch, 'sqlite'), sqliteDestination], { stdio: 'pipe' });
  const sqliteExport = JSON.parse(await readFile(sqliteDestination, 'utf8'));
  assert.equal(sqliteExport.schemaVersion, 1);
  assert.equal(sqliteExport.partial, true);
  assert.equal(sqliteExport.events.length, 1);
  assert.equal(sqliteExport.events[0].eventId, event.eventId);
  const sharedBreadcrumbs = event.breadcrumbs.map(({ occurredAt, category, message }) => ({ occurredAt, category, message }));
  assert.deepEqual(sqliteExport.events[0].breadcrumbs, sharedBreadcrumbs);
  assert.equal(await sqliteHash(), beforeExport, 'Read-only export must not change the source database.');
  await start('sqlite');
  const persisted = await (await fetch(`${address}/api/events?project=my-web`, { headers: auth })).json();
  assert.equal(persisted.events.length, 1);
  assert.equal(persisted.events[0].eventId, event.eventId);
  assert.deepEqual(persisted.events[0].breadcrumbs, event.breadcrumbs);
  assert.equal((await fetch(`${address}/events.sqlite`, { headers: auth })).status, 404);
  await stop();

  await start('jsonl');
  const installPage = await fetch(`${address}/install.html`, { headers: auth });
  assert.equal(installPage.status, 200);
  assert.match(await installPage.text(), /src="\/install.js"/);
  const installScript = await fetch(`${address}/install.js`, { headers: auth });
  assert.equal(installScript.status, 200);
  assert.match(installScript.headers.get('content-type'), /javascript/);
  assert.match(await installScript.text(), /browser-error-log.language/);
  await send();
  await send();
  assert.equal((await fetch(`${address}/api/events`, { headers: auth })).status, 501);
  await stop();
  const lines = (await readFile(join(scratch, 'jsonl', 'events.jsonl'), 'utf8')).trim().split(/\r?\n/);
  assert.equal(lines.length, 2);
  const destination = join(scratch, 'export.json');
  execFileSync(process.execPath, [resolve('dist/micro-server/export.mjs'), join(scratch, 'jsonl'), destination], { stdio: 'pipe' });
  const imported = JSON.parse(await readFile(destination, 'utf8'));
  assert.equal(imported.schemaVersion, 1);
  assert.equal(imported.partial, true);
  assert.equal(imported.events.length, 1);
  assert.equal(imported.events[0].eventId, event.eventId);
  assert.deepEqual(imported.events[0].breadcrumbs, sharedBreadcrumbs);
  await mkdir('output/micro-server-smoke', { recursive: true });
  await copyFile(destination, 'output/micro-server-smoke/events.json');
  console.log('Built-server smoke PASS: authenticated viewer, credentialless CORS ingest, SQLite read-only export/hash/restart, JSONL-only storage, viewer-compatible export.');
} finally {
  await stop();
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
