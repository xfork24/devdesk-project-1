'use strict';
/**
 * Independent Red/Green verification for the WelcomeTabs /healthz response header.
 *
 * Frozen Task: 5c349a39-fe8c-53d6-8fd9-b0795d929c9f (task-healthz-header)
 * Covers: AC-1 (new X-WelcomeTabs-Health: ready header), AC-2 (status 200 +
 * Content-Type application/json unchanged), AC-3 (JSON body deeply equal to
 * {"status":"ok","service":"welcometabs"}), AC-5 (real business Red before the
 * implementation change, Green after it).
 *
 * Scope discipline: this file only observes the /healthz contract over loopback
 * against the real project server module. It never modifies server.cjs or the
 * formal project regression tests under test/ and tests/.
 *
 * Isolation: the server is started on an ephemeral 127.0.0.1 port, storage is
 * created under the system temp directory, and the server is always closed in
 * the cleanup hook. No external network is used.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

// Relative import resolved from this test file's directory to the real project
// server module (../../../server.cjs from tests/.devdesk/<task-uuid>/).
const { createScreenshotServer } = require('../../../server.cjs');

const REQUEST_TIMEOUT_MS = 3000;

async function startServer(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'welcometabs-independent-'));
  t.after(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  const app = await createScreenshotServer({ storageDirectory: directory });
  t.after(async () => {
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
  });

  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;

  return {
    base,
    get: route =>
      fetch(base + route, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
  };
}

test('healthz: responds 200 with application/json and the unchanged status body', { timeout: 8000 }, async t => {
  const app = await startServer(t);

  const response = await app.get('/healthz');

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'application/json');
  assert.deepEqual(await response.json(), { status: 'ok', service: 'welcometabs' });
});

test('healthz: exposes X-WelcomeTabs-Health: ready', { timeout: 8000 }, async t => {
  const app = await startServer(t);

  const response = await app.get('/healthz');

  // HTTP header names are case-insensitive; the fixed contract value is 'ready'.
  assert.equal(response.headers.get('x-welcometabs-health'), 'ready');
});

test('healthz: keeps the response body byte-identical while adding the health header', { timeout: 8000 }, async t => {
  const app = await startServer(t);

  const response = await app.get('/healthz');
  const raw = await response.text();

  assert.equal(raw, '{"status":"ok","service":"welcometabs"}');
  assert.equal(response.headers.get('x-welcometabs-health'), 'ready');
});
