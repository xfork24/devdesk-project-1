'use strict';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createScreenshotServer } = require('../../../server.cjs');

const startupTimeoutMs = 5_000;
const requestTimeoutMs = 3_000;
const testOptions = { timeout: 20_000 };

async function startService(t) {
  const storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'welcometabs-healthz-'));
  let server;
  t.after(async () => {
    try {
      if (server?.listening) {
        const closed = new Promise((resolve, reject) => {
          server.close(error => error ? reject(error) : resolve());
        });
        server.closeAllConnections();
        await closed;
      }
    } finally {
      await fs.rm(storageDirectory, { recursive: true, force: true });
    }
  });

  let captureCalls = 0;
  ({ server } = await createScreenshotServer({
    storageDirectory,
    captureRegion: async () => {
      captureCalls++;
      return { status: 'cancelled' };
    },
  }));
  t.signal.throwIfAborted();

  const startup = new AbortController();
  const timer = setTimeout(() => startup.abort(), startupTimeoutMs);
  try {
    server.listen({ port: 0, host: '127.0.0.1', signal: startup.signal });
    await once(server, 'listening', { signal: startup.signal });
  } finally {
    clearTimeout(timer);
  }
  return { port: server.address().port, captureCalls: () => captureCalls };
}

async function request(port, { method = 'GET', target = '/healthz', headers = {} } = {}) {
  const response = await new Promise((resolve, reject) => {
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: target,
      method,
      headers,
      agent: false,
      signal: AbortSignal.timeout(requestTimeoutMs),
    }, resolve);
    req.once('error', reject);
    req.end();
  });
  response.setEncoding('utf8');
  let body = '';
  for await (const chunk of response) {
    body += chunk;
  }
  return { status: response.statusCode, headers: response.headers, body };
}

test('allowed GET health probes return fixed JSON without creating a session or capturing', testOptions, async t => {
  const { port, captureCalls } = await startService(t);
  assert.equal(captureCalls(), 0);

  const probes = [
    { target: '/healthz', headers: { Host: `127.0.0.1:${port}` } },
    { target: '/healthz?probe=readiness', headers: { Host: `localhost:${port}` } },
  ];
  for (const probe of probes) {
    const { status, headers, body } = await request(port, probe);
    assert.equal(status, 200, `GET ${probe.target} must report readiness`);
    assert.equal(headers['content-type'], 'application/json');
    assert.deepEqual(JSON.parse(body), { status: 'ok' });
    assert.equal(headers['cache-control'], 'no-store');
    assert.equal(headers['x-content-type-options'], 'nosniff');
    assert.equal(headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(headers['set-cookie'], undefined);
    assert.equal(headers['x-csrf-token'], undefined);
    assert.equal(captureCalls(), 0);
  }
});

test('GET /healthz rejects an invalid Host', testOptions, async t => {
  const { port } = await startService(t);
  const { status, body } = await request(port, { headers: { Host: 'invalid.example' } });
  assert.equal(status, 403);
  assert.deepEqual(JSON.parse(body), { error: { code: 'FORBIDDEN' } });
});

test('GET /healthz rejects a cross-site request with a valid Host', testOptions, async t => {
  const { port } = await startService(t);
  const { status, body } = await request(port, {
    headers: { Host: `127.0.0.1:${port}`, 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(status, 403);
  assert.deepEqual(JSON.parse(body), { error: { code: 'FORBIDDEN' } });
});

test('the health route preserves write checks and excludes neighboring paths', testOptions, async t => {
  const { port } = await startService(t);
  const write = await request(port, { method: 'POST' });
  assert.equal(write.status, 403);
  assert.deepEqual(JSON.parse(write.body), { error: { code: 'FORBIDDEN' } });

  const otherPath = await request(port, { target: '/healthz/' });
  assert.equal(otherPath.status, 404);
  assert.deepEqual(JSON.parse(otherPath.body), { error: { code: 'NOT_FOUND' } });
});
