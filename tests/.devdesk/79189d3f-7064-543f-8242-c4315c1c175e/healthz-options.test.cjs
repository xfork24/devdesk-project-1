'use strict';
// Independent assertions for Task healthz-options (AC-1..AC-4).
// Runs against the actual workspace snapshot via createScreenshotServer,
// isolated storage under os.tmpdir(), bound to 127.0.0.1 on an ephemeral port.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');
const { createScreenshotServer } = require('../../../server.cjs');

const HEALTH_JSON = '{"status":"ok","service":"welcometabs"}';
const HEALTH_BYTES = Buffer.byteLength(HEALTH_JSON, 'utf8');

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'welcometabs-healthz-options-'));
  const servers = [];
  t.after(async () => {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await fs.rm(directory, { recursive: true, force: true });
  });
  const app = await createScreenshotServer({ storageDirectory: directory, platform: 'darwin', captureTimeoutMs: 30, captureRegion: async () => { throw new Error('capture not used by these tests'); } });
  servers.push(app.server);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const request = (method, routePath, extraHeaders = {}) =>
    fetch(base + routePath, { method, headers: { Host: `127.0.0.1:${app.server.address().port}`, ...extraHeaders }, signal: AbortSignal.timeout(2000) });
  return { base, request };
}

// Read raw response bytes (headers + body) over node:net so 204/HEAD payloads
// are observed on the wire, not just through the fetch client.
function rawResponse(host, port, requestTarget, method, { hostHeader, extraHeaders = '' } = {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, host);
    socket.setTimeout(2000);
    let data = '';
    socket.on('connect', () => {
      socket.write(`${method} ${requestTarget} HTTP/1.1\r\nHost: ${hostHeader ?? `${host}:${port}`}\r\nConnection: close\r\n${extraHeaders}\r\n`);
    });
    socket.on('data', (chunk) => { data += chunk.toString('utf8'); });
    socket.on('end', () => {
      const index = data.indexOf('\r\n\r\n');
      const head = index === -1 ? data : data.slice(0, index);
      let body = index === -1 ? '' : data.slice(index + 4);
      if (/transfer-encoding:\s*chunked/i.test(head)) body = decodeChunked(body);
      resolve({ head, body });
    });
    socket.on('timeout', () => socket.destroy(new Error('timeout')));
    socket.on('error', reject);
  });
}

function decodeChunked(input) {
  let out = '';
  let rest = input;
  for (;;) {
    const lineEnd = rest.indexOf('\r\n');
    if (lineEnd === -1) break;
    const size = parseInt(rest.slice(0, lineEnd).split(';')[0], 16);
    if (!Number.isFinite(size) || size === 0) break;
    out += rest.slice(lineEnd + 2, lineEnd + 2 + size);
    rest = rest.slice(lineEnd + 2 + size + 2);
  }
  return out;
}

test('OPTIONS /healthz with valid Host and same-site request returns 204, Allow and empty body (AC-1)', { timeout: 8000 }, async (t) => {
  const { base, request } = await fixture(t);
  const port = new URL(base).port;
  const response = await request('OPTIONS', '/healthz');
  assert.equal(response.status, 204);
  const allow = response.headers.get('allow') ?? '';
  const methods = allow.split(',').map((m) => m.trim()).filter(Boolean);
  assert.deepEqual(methods.slice().sort(), ['GET', 'HEAD', 'OPTIONS'].sort());
  assert.equal(await response.arrayBuffer().then((b) => b.byteLength), 0);
  const raw = await rawResponse('127.0.0.1', Number(port), '/healthz', 'OPTIONS');
  assert.match(raw.head, /HTTP\/1\.1 204/);
  assert.match(raw.head, /Allow: GET, HEAD, OPTIONS/);
  assert.equal(raw.body, '');
  assert.ok(!/transfer-encoding/i.test(raw.head));
});

test('OPTIONS /healthz with invalid Host or cross-site request keeps existing 403 FORBIDDEN without Allow (AC-1)', { timeout: 8000 }, async (t) => {
  const { base } = await fixture(t);
  const url = new URL(base);
  // invalid Host
  const badHost = await rawResponse('127.0.0.1', Number(url.port), '/healthz', 'OPTIONS', { hostHeader: 'evil.invalid' });
  assert.match(badHost.head, /HTTP\/1\.1 403/);
  assert.equal(JSON.parse(badHost.body).error.code, 'FORBIDDEN');
  assert.ok(!/allow:/i.test(badHost.head));
  // cross-site request via explicit Sec-Fetch-Site header
  const cross = await fetch(base + '/healthz', { method: 'OPTIONS', headers: { Host: `127.0.0.1:${url.port}`, 'Sec-Fetch-Site': 'cross-site' }, signal: AbortSignal.timeout(2000) });
  assert.equal(cross.status, 403);
  assert.deepEqual(await cross.json(), { error: { code: 'FORBIDDEN' } });
  assert.equal(cross.headers.get('allow'), null);
});

test('GET /healthz contract unchanged: 200, exact JSON, byte Content-Length, health headers (AC-2)', { timeout: 8000 }, async (t) => {
  const { request } = await fixture(t);
  const response = await request('GET', '/healthz');
  assert.equal(response.status, 200);
  assert.equal(await response.text(), HEALTH_JSON);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.equal(response.headers.get('content-length'), String(HEALTH_BYTES));
  assert.equal(response.headers.get('x-welcometabs-health'), 'ready');
  assert.equal(response.headers.get('x-welcometabs-health-version'), '1');
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('cross-origin-resource-policy'), 'same-origin');
});

test('HEAD /healthz matches GET status and stable headers, empty body, no chunked encoding (AC-3)', { timeout: 8000 }, async (t) => {
  const { base, request } = await fixture(t);
  const port = Number(new URL(base).port);
  const response = await request('HEAD', '/healthz');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.equal(response.headers.get('content-length'), String(HEALTH_BYTES));
  assert.equal(response.headers.get('x-welcometabs-health'), 'ready');
  assert.equal(response.headers.get('x-welcometabs-health-version'), '1');
  assert.equal(await response.arrayBuffer().then((b) => b.byteLength), 0);
  assert.equal(response.headers.get('transfer-encoding'), null);
  const raw = await rawResponse('127.0.0.1', port, '/healthz', 'HEAD');
  assert.match(raw.head, /HTTP\/1\.1 200/);
  assert.match(raw.head, /Content-Length: (\d+)/);
  assert.equal(raw.body, '');
  assert.ok(!/transfer-encoding/i.test(raw.head));
});

test('OPTIONS on non-healthz paths keeps baseline behavior with no Allow header (AC-4)', { timeout: 8000 }, async (t) => {
  const { request } = await fixture(t);
  // Ordinary unmatched path keeps the baseline 404 NOT_FOUND JSON.
  const unmatched = await request('OPTIONS', '/definitely-not-a-path');
  assert.equal(unmatched.status, 404);
  assert.deepEqual(await unmatched.json(), { error: { code: 'NOT_FOUND' } });
  assert.equal(unmatched.headers.get('allow'), null);
  // Trailing slash /healthz/ still follows the existing dispatch, not the new capability branch.
  const trailing = await request('OPTIONS', '/healthz/');
  assert.equal(trailing.status, 404);
  assert.deepEqual(await trailing.json(), { error: { code: 'NOT_FOUND' } });
  assert.equal(trailing.headers.get('allow'), null);
});
