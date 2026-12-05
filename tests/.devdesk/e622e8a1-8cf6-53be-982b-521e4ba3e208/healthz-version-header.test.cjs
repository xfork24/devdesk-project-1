'use strict';
// Independent verification for Task e622e8a1-8cf6-53be-982b-521e4ba3e208
// GET /healthz must expose X-WelcomeTabs-Health-Version: 1 while preserving the
// existing contract (200, application/json, X-WelcomeTabs-Health: ready and the
// byte-exact JSON body). Self-contained: Node builtins only, loopback only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const {createScreenshotServer} = require('../../../server.cjs');

const HEALTH_BODY = '{"status":"ok","service":"welcometabs"}';

// Starts the real server on an ephemeral loopback port with an isolated temp
// storage directory. captureRegion is never invoked by these assertions.
async function startServer(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'welcometabs-healthz-independent-'));
  const app = await createScreenshotServer({storageDirectory: directory});
  t.after(async () => {
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
    await fs.rm(directory, {recursive: true, force: true});
  });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return {base, request: (method, route) => fetch(base + route, {method, signal: AbortSignal.timeout(5000)})};
}

test('healthz exposes the contract version header with value 1', {timeout: 15000}, async t => {
  const {request} = await startServer(t);
  const response = await request('GET', '/healthz');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-welcometabs-health-version'), '1');
});

test('healthz keeps the pre-existing contract intact alongside the new header', {timeout: 15000}, async t => {
  const {request} = await startServer(t);
  const response = await request('GET', '/healthz');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.equal(response.headers.get('x-welcometabs-health'), 'ready');
  const body = await response.text();
  assert.equal(body, HEALTH_BODY);
  assert.deepEqual(JSON.parse(body), {status: 'ok', service: 'welcometabs'});
});

test('every repeated healthz request independently carries the version header', {timeout: 15000}, async t => {
  const {request} = await startServer(t);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await request('GET', '/healthz');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-welcometabs-health-version'), '1',
      `request ${attempt + 1} must report the healthz contract version`);
  }
});

test('the version header does not leak to other routes or non-GET healthz methods', {timeout: 15000}, async t => {
  const {request} = await startServer(t);
  for (const route of ['/', '/index.html', '/api/screenshots', '/not-a-route']) {
    const response = await request('GET', route);
    assert.equal(response.headers.get('x-welcometabs-health-version'), null,
      `route ${route} must not expose the healthz version header`);
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH']) {
    const response = await request(method, '/healthz');
    assert.equal(response.headers.get('x-welcometabs-health-version'), null,
      `method ${method} /healthz must not expose the healthz version header`);
  }
});
