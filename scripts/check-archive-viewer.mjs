// Keep the old Pages address usable until the protected archive viewer is live.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const url = new URL('https://logs.hyeonse.dev/');
const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
assert.equal(response.status, 200);
const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
for (const { key, value } of config.headers.find(route => route.source === '/(.*)').headers) {
  assert.equal(response.headers.get(key), value, key);
}
assert.match(response.headers.get('strict-transport-security') ?? '', /max-age=[1-9]\d*/i);
const page = await response.text();
assert.match(page, /<title>Browser Error Log<\/title>/);
assert.match(page, /src="\/assets\/[^"]+\.js"/);
for (const path of ['source-map-example.zip', 'history-example.json']) {
  const result = await fetch(new URL(path, url), { method: 'HEAD', redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.equal(result.status, 200, path);
}
