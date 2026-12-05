'use strict';
/**
 * Independent workflow verification for Task welcome-head-healthz.
 *
 * Scope: HEAD /healthz must return 200 with exactly four contract headers and an
 * empty body; GET /healthz must keep its exact byte-level JSON contract; every
 * other (route x method) combination must keep its baseline behaviour.
 *
 * This file lives under tests/.devdesk/<Task UUID>/ for workflow verification only.
 * It is NOT part of the main PR change set and must never be edited by the
 * implementation step. The same file is executed for the baseline Red run and
 * for the implementation Green run.
 *
 * Constraints: Node built-ins only (node:test, node:assert, node:http,
 * node:fs/promises, node:os, node:path, node:crypto). No external API, no
 * network egress beyond loopback, temporary state under os.tmpdir().
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

const {createScreenshotServer} = require('../../../server.cjs');

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
  'base64'
);

/** Baseline GET /healthz body, byte-for-byte. */
const GET_BODY = '{"status":"ok","service":"welcometabs"}';

/**
 * Raw loopback request using node:http so that raw header multiplicity and
 * body framing stay observable (fetch() normalises some of both).
 * For HEAD, Node never surfaces a payload, so body emptiness is asserted
 * through the absence of body framing headers rather than body length.
 */
function rawRequest(base, method, route, {headers = {}, timeoutMs = 2000} = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(base + route, {method, headers: {Host: new URL(base).host, ...headers}, timeout: timeoutMs}, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve({
          status: res.statusCode,
          headers: res.headers,
          rawHeaders: res.rawHeaders,
          body,
          text: body.toString('utf8')
        });
      });
    });
    request.on('timeout', () => request.destroy(Error('timeout')));
    request.on('error', reject);
    request.end();
  });
}

/** All values for a header name, preserving multiplicity (duplicate detection). */
function headerValues(response, name) {
  const wanted = name.toLowerCase();
  const values = [];
  for (let i = 0; i < response.rawHeaders.length; i += 2) {
    if (String(response.rawHeaders[i]).toLowerCase() === wanted) values.push(response.rawHeaders[i + 1]);
  }
  return values;
}

/**
 * Parse a JSON response body only when one was actually received.
 *
 * A HEAD response never carries a payload, so `text` is '' and `JSON.parse('')`
 * throws SyntaxError. That is a client-side parsing fault, not a product
 * behaviour, so it must never be allowed to surface as a test failure. For
 * HEAD requests this helper reports the absence of a body instead of throwing.
 */
function parseBody(response) {
  if (response.text === '') return {empty: true, value: undefined};
  return {empty: false, value: JSON.parse(response.text)};
}

/** Temporary storage dir + loopback server lifecycle, closed in the test hook. */
async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'welcometabs-devdesk-head-healthz-'));
  const servers = [];
  t.after(async () => {
    for (const server of servers) {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
    await fs.rm(directory, {recursive: true, force: true});
  });

  const app = await createScreenshotServer({
    storageDirectory: directory,
    platform: 'darwin',
    captureTimeoutMs: 30,
    captureRegion: async ({destination}) => {
      await fs.writeFile(destination, PNG);
      return {status: 'captured'};
    }
  });
  servers.push(app.server);
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  return {base, directory};
}

/** Session bootstrap so authenticated routes can be exercised. */
async function session(base) {
  const page = await fetch(base, {signal: AbortSignal.timeout(2000)});
  const html = await page.text();
  const csrfToken = /name="csrf-token" content="([^"]+)"/.exec(html)?.[1];
  assert.ok(csrfToken, 'session bootstrap must expose a csrf-token meta tag');
  const cookie = page.headers.getSetCookie()[0].split(';')[0];
  return {Origin: base, 'X-CSRF-Token': csrfToken, Cookie: cookie};
}

test('independent: HEAD /healthz returns 200 with exactly four contract headers and an empty body', {timeout: 10000}, async (t) => {
  const {base} = await fixture(t);
  const response = await rawRequest(base, 'HEAD', '/healthz');

  assert.equal(response.status, 200, `HEAD /healthz must return 200, got ${response.status}`);
  assert.equal(response.text, '', 'HEAD /healthz body must be an empty string');

  assert.equal(response.headers['content-type'], 'application/json');
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['x-welcometabs-health'], 'ready');
  assert.equal(response.headers['x-welcometabs-health-version'], '1');
});

test('independent: HEAD /healthz declares no response body framing', {timeout: 10000}, async (t) => {
  const {base} = await fixture(t);
  const response = await rawRequest(base, 'HEAD', '/healthz');

  assert.equal(response.status, 200);
  // The server must not advertise or frame a payload for HEAD: no chunked
  // transfer encoding, and no positive content-length.
  assert.equal(response.headers['transfer-encoding'], undefined, 'HEAD /healthz must not use chunked transfer encoding');
  const contentLength = response.headers['content-length'];
  assert.ok(contentLength === undefined || contentLength === '0', `HEAD /healthz must not declare a body length, got ${contentLength}`);
});

test('independent: HEAD /healthz emits no duplicate WelcomeTabs health headers', {timeout: 10000}, async (t) => {
  const {base} = await fixture(t);
  const response = await rawRequest(base, 'HEAD', '/healthz');

  assert.deepEqual(headerValues(response, 'x-welcometabs-health'), ['ready']);
  assert.deepEqual(headerValues(response, 'x-welcometabs-health-version'), ['1']);
  assert.deepEqual(headerValues(response, 'content-type'), ['application/json']);
  assert.deepEqual(headerValues(response, 'cache-control'), ['no-store']);
});

test('independent: GET /healthz keeps its exact status, headers and byte-level JSON contract', {timeout: 10000}, async (t) => {
  const {base} = await fixture(t);
  const response = await rawRequest(base, 'GET', '/healthz');

  assert.equal(response.status, 200);
  assert.equal(response.text, GET_BODY, 'GET /healthz body must stay byte-identical to the baseline contract');
  assert.equal(response.body.length, Buffer.byteLength(GET_BODY));
  assert.deepEqual(JSON.parse(response.text), {status: 'ok', service: 'welcometabs'});
  assert.equal(response.headers['content-type'], 'application/json');
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['x-welcometabs-health'], 'ready');
  assert.equal(response.headers['x-welcometabs-health-version'], '1');
});

test('independent: HEAD and GET /healthz agree on status and health headers while differing on body', {timeout: 10000}, async (t) => {
  const {base} = await fixture(t);
  const head = await rawRequest(base, 'HEAD', '/healthz');
  const get = await rawRequest(base, 'GET', '/healthz');

  assert.equal(head.status, get.status, 'HEAD and GET must share the same status code');
  for (const name of ['content-type', 'cache-control', 'x-welcometabs-health', 'x-welcometabs-health-version']) {
    assert.equal(head.headers[name], get.headers[name], `HEAD and GET must agree on ${name}`);
  }
  assert.equal(head.headers['transfer-encoding'], undefined, 'HEAD must not frame a chunked body');
  assert.equal(get.body.length, Buffer.byteLength(GET_BODY), 'GET must still carry the full JSON payload');
});

test('independent: HEAD /healthz is repeatable and side-effect free', {timeout: 10000}, async (t) => {
  const {base, directory} = await fixture(t);
  // The store creates its .pending/.trash scaffolding at startup, so the
  // side-effect check compares the directory against the pre-probe snapshot
  // rather than against an empty directory.
  const before = await fs.readdir(directory);
  const first = await rawRequest(base, 'HEAD', '/healthz');
  const second = await rawRequest(base, 'HEAD', '/healthz');

  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal(first.headers['transfer-encoding'], undefined, 'repeated HEAD probes must not frame a body');
  assert.equal(second.headers['transfer-encoding'], undefined, 'repeated HEAD probes must not frame a body');
  assert.equal(first.headers['x-welcometabs-health'], second.headers['x-welcometabs-health']);
  assert.equal(first.headers['x-welcometabs-health-version'], second.headers['x-welcometabs-health-version']);
  assert.deepEqual(await fs.readdir(directory), before, 'HEAD /healthz must not write to storage');
});

test('independent: HEAD /healthz is the only route/method change; other combinations keep baseline behaviour', {timeout: 15000}, async (t) => {
  const {base} = await fixture(t);
  const headers = await session(base);

  // Baseline: an unmatched (route x method) combination answers 404 NOT_FOUND.
  // HEAD never carries a payload, so the NOT_FOUND envelope is verified on the
  // matching GET instead of parsing an empty HEAD body.
  const unknownGet = await rawRequest(base, 'GET', '/api/does-not-exist');
  assert.equal(unknownGet.status, 404, 'unknown routes must keep the baseline 404');
  assert.deepEqual(JSON.parse(unknownGet.text), {error: {code: 'NOT_FOUND'}});

  // The same unknown route under HEAD must keep answering 404 with an empty body.
  const unknown = await rawRequest(base, 'HEAD', '/api/does-not-exist');
  assert.equal(unknown.status, 404, 'unknown routes must keep the baseline 404 for HEAD');
  const unknownBody = parseBody(unknown);
  assert.equal(unknownBody.empty, true, 'HEAD on an unknown route must not carry a body');
  assert.equal(unknown.headers['transfer-encoding'], undefined, 'HEAD on an unknown route must not frame a body');

  const unknownPost = await rawRequest(base, 'POST', '/api/does-not-exist', {
    headers: {...headers, 'Content-Type': 'application/json'}
  });
  assert.equal(unknownPost.status, 404, 'unknown routes must keep the baseline 404 for POST');

  // Baseline: HEAD on a non-healthz known route is still 404 (only /healthz changes).
  const headList = await rawRequest(base, 'HEAD', '/api/screenshots', {headers});
  assert.equal(headList.status, 404, 'HEAD /api/screenshots must keep the baseline 404');

  // Baseline: GET on a known collection route still answers 200 with the item list.
  const list = await rawRequest(base, 'GET', '/api/screenshots', {headers});
  assert.equal(list.status, 200, 'GET /api/screenshots must keep the baseline 200');
  assert.deepEqual(JSON.parse(list.text), {items: []});

  // Baseline: the static allowlist still serves index.html on GET.
  const page = await rawRequest(base, 'GET', '/');
  assert.equal(page.status, 200);
  assert.equal(page.headers['content-type'], 'text/html; charset=utf-8');

  // Baseline: the one changed combination.
  const head = await rawRequest(base, 'HEAD', '/healthz');
  assert.equal(head.status, 200, 'HEAD /healthz is the single combination allowed to move from 404 to 200');
});

test('independent: HEAD /healthz does not leak a session cookie or CSRF token header', {timeout: 10000}, async (t) => {
  const {base} = await fixture(t);
  const response = await rawRequest(base, 'HEAD', '/healthz');

  assert.equal(response.status, 200);
  assert.equal(response.headers['set-cookie'], undefined, 'HEAD /healthz must not set a session cookie');
  assert.equal(response.headers['x-csrf-token'], undefined, 'HEAD /healthz must not expose a CSRF token');
});

test('independent: HEAD /healthz stays reachable without session credentials', {timeout: 10000}, async (t) => {
  const {base} = await fixture(t);
  const anonymous = await rawRequest(base, 'HEAD', '/healthz');
  assert.equal(anonymous.status, 200, 'the health probe must not require authentication');
  assert.equal(anonymous.headers['transfer-encoding'], undefined, 'HEAD /healthz must not frame a body');
});
