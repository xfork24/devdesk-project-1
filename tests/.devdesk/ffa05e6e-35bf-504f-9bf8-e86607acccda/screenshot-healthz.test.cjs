'use strict';

const assert = require('node:assert/strict');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {createScreenshotServer} = require('../../../server.cjs');

const host = '127.0.0.1';
const testOptions = {timeout: 8000};

async function startServer(t) {
  const storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'screenshot-healthz-'));
  let server;
  t.after(async () => {
    try {
      if (server) {
        await new Promise((resolve, reject) => {
          server.close(error => {
            if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') {
              reject(error);
            } else {
              resolve();
            }
          });
          server.closeAllConnections();
        });
      }
    } finally {
      await fs.rm(storageDirectory, {recursive: true, force: true});
    }
  });

  let captureCalls = 0;
  let rootReads = 0;
  let listening = false;
  ({server} = await createScreenshotServer({
    storageDirectory,
    captureRegion: async () => {
      captureCalls += 1;
      return {status: 'cancelled'};
    },
    fs: {
      ...fs,
      readdir(directory, ...args) {
        if (listening && directory === storageDirectory) rootReads += 1;
        return fs.readdir(directory, ...args);
      },
    },
  }));

  t.signal.throwIfAborted();
  server.listen(0, host);
  await once(server, 'listening', {signal: AbortSignal.timeout(3000)});
  listening = true;

  return {
    port: server.address().port,
    activity: () => ({captureCalls, rootReads}),
  };
}

async function requestHealth(port, {method = 'GET', headers} = {}) {
  const response = await new Promise((resolve, reject) => {
    const request = http.request({
      host,
      port,
      path: '/healthz',
      method,
      headers,
      agent: false,
      signal: AbortSignal.timeout(2000),
    }, resolve);
    request.once('error', reject);
    request.end();
  });

  const chunks = [];
  for await (const chunk of response) chunks.push(chunk);
  return {
    status: response.statusCode,
    headers: response.headers,
    body: Buffer.concat(chunks).toString('utf8'),
  };
}

test('GET /healthz reports readiness without capture or storage enumeration', testOptions, async t => {
  const {port, activity} = await startServer(t);
  const {status, headers, body} = await requestHealth(port);

  assert.equal(status, 200, 'GET /healthz should return 200 after the local service starts');
  assert.equal(headers['content-type']?.split(';')[0].trim().toLowerCase(), 'application/json');
  assert.deepEqual(JSON.parse(body), {status: 'ok'});
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['cross-origin-resource-policy'], 'same-origin');
  assert.deepEqual(activity(), {captureCalls: 0, rootReads: 0});
});

test('GET /healthz rejects a Host outside the local allowlist', testOptions, async t => {
  const {port} = await startServer(t);
  const {status, body} = await requestHealth(port, {headers: {Host: `untrusted.invalid:${port}`}});

  assert.equal(status, 403);
  assert.deepEqual(JSON.parse(body), {error: {code: 'FORBIDDEN'}});
});

test('GET /healthz rejects cross-site requests with an allowed Host', testOptions, async t => {
  const {port} = await startServer(t);
  const {status, body} = await requestHealth(port, {headers: {'Sec-Fetch-Site': 'cross-site'}});

  assert.equal(status, 403);
  assert.deepEqual(JSON.parse(body), {error: {code: 'FORBIDDEN'}});
});

test('OPTIONS /healthz retains the normal unmatched-route response', testOptions, async t => {
  const {port} = await startServer(t);
  const {status, body} = await requestHealth(port, {method: 'OPTIONS'});

  assert.equal(status, 404);
  assert.deepEqual(JSON.parse(body), {error: {code: 'NOT_FOUND'}});
});
