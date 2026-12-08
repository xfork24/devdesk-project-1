'use strict';
// Independent tests for Task T1-add-liveness-header (task id 647846d1-77d5-55dc-80ea-a7e727d367b8).
// Named cases: GET /healthz and HEAD /healthz, sharing this one test file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { createScreenshotServer } = require('../../../server.cjs');

async function startServer(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'welcometabs-healthz-'));
  const app = await createScreenshotServer({
    storageDirectory: directory,
    platform: 'darwin',
    captureTimeoutMs: 30,
    captureRegion: async () => { throw new Error('not used'); },
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => {
    app.server.closeAllConnections();
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(directory, { recursive: true, force: true });
  });
  return base;
}

// Raw HEAD request via node:http to observe the real header framing
// (no body, no Transfer-Encoding), mirroring tests/screenshots-backend.test.cjs.
function rawHead(base, route) {
  return new Promise((resolve, reject) => {
    const req = http.request(base + route, { method: 'HEAD', timeout: 5000 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('timeout', () => { req.destroy(new Error('timeout')); });
    req.on('error', reject);
    req.end();
  });
}

const EXPECTED_JSON = '{"status":"ok","service":"welcometabs"}';

test('GET /healthz 新增 X-WelcomeTabs-Health-Check: liveness 头（AC-1）', async (t) => {
  const base = await startServer(t);
  const res = await fetch(base + '/healthz', { signal: AbortSignal.timeout(5000) });
  // New header, name case-insensitive, value exactly 'liveness'.
  assert.equal(res.headers.get('x-welcometabs-health-check'), 'liveness');
});

test('GET /healthz 既有行为保持不变（AC-3）', async (t) => {
  const base = await startServer(t);
  const res = await fetch(base + '/healthz', { signal: AbortSignal.timeout(5000) });
  const body = await res.text();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/json');
  assert.equal(res.headers.get('content-length'), String(Buffer.byteLength(EXPECTED_JSON, 'utf8')));
  assert.equal(res.headers.get('x-welcometabs-health'), 'ready');
  assert.equal(res.headers.get('x-welcometabs-health-version'), '1');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(body, EXPECTED_JSON);
});

test('HEAD /healthz 新增 X-WelcomeTabs-Health-Check: liveness 头（AC-2）', async (t) => {
  const base = await startServer(t);
  const res = await rawHead(base, '/healthz');
  // New header, name case-insensitive, value exactly 'liveness'.
  const headerName = Object.keys(res.headers).find((h) => h.toLowerCase() === 'x-welcometabs-health-check');
  assert.ok(headerName, 'HEAD 响应应包含 X-WelcomeTabs-Health-Check 头');
  assert.equal(res.headers[headerName], 'liveness');
});

test('HEAD /healthz 既有行为保持不变（AC-4）', async (t) => {
  const base = await startServer(t);
  const res = await rawHead(base, '/healthz');
  assert.equal(res.status, 200);
  assert.equal(res.headers['content-type'], 'application/json');
  assert.equal(res.headers['content-length'], String(Buffer.byteLength(EXPECTED_JSON, 'utf8')));
  assert.equal(res.headers['x-welcometabs-health'], 'ready');
  assert.equal(res.headers['x-welcometabs-health-version'], '1');
  assert.equal(res.headers['x-content-type-options'], 'nosniff');
  assert.equal(res.headers['transfer-encoding'], undefined);
  assert.equal(res.body, '');
});
