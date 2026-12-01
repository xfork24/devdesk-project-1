'use strict';

const assert = require('node:assert/strict');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {createScreenshotServer} = require('../../../server.cjs');

const ioTimeout = 5000;
const testOptions = {timeout: 20000};

async function startService(t) {
  const storageDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'screenshot-healthz-'));
  let server;
  t.after(async () => {
    if (server) {
      const closed = new Promise((resolve, reject) => {
        server.close(error => {
          if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
          else resolve();
        });
      });
      server.closeAllConnections();
      await closed;
    }
    await fs.rm(storageDirectory, {recursive: true, force: true});
  });

  let captureCalls = 0;
  let rootReaddirCalls = 0;
  ({server} = await createScreenshotServer({
    storageDirectory,
    captureRegion: async () => {
      captureCalls += 1;
      return {status: 'cancelled'};
    },
    fs: {
      ...fs,
      readdir(directory, ...options) {
        if (directory === storageDirectory) rootReaddirCalls += 1;
        return fs.readdir(directory, ...options);
      }
    }
  }));

  server.listen(0, '127.0.0.1');
  await once(server, 'listening', {signal: AbortSignal.timeout(ioTimeout)});
  const {port} = server.address();
  const baseline = {captureCalls, rootReaddirCalls};

  return {
    port,
    request(host, {method = 'GET', headers = {}} = {}) {
      return requestHealthz(port, method, {Host: host, ...headers});
    },
    assertNoProbeSideEffects() {
      assert.deepEqual(
        {captureCalls, rootReaddirCalls},
        baseline,
        '/healthz must not invoke capture or enumerate the screenshot directory'
      );
    }
  };
}

function requestHealthz(port, method, headers) {
  return new Promise((resolve, reject) => {
    const request = http.request({
      hostname: '127.0.0.1',
      port,
      path: '/healthz',
      method,
      headers,
      agent: false,
      signal: AbortSignal.timeout(ioTimeout)
    }, async response => {
      try {
        response.setEncoding('utf8');
        let body = '';
        for await (const chunk of response) body += chunk;
        resolve({status: response.statusCode, headers: response.headers, body});
      } catch (error) {
        reject(error);
      }
    });
    request.once('error', reject);
    request.end();
  });
}

function assertHealthy(response, description) {
  assert.equal(response.status, 200, description + ' must return HTTP 200');
  const contentType = response.headers['content-type'] ?? '';
  assert.deepEqual(
    contentType.toLowerCase().split(';').map(part => part.trim()),
    ['application/json', 'charset=utf-8']
  );
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.deepEqual(JSON.parse(response.body), {status: 'ok'});
  assert.equal(response.body, '{"status":"ok"}');
}

function assertForbidden(response, description) {
  assert.equal(response.status, 403, description);
  assert.deepEqual(JSON.parse(response.body), {error: {code: 'FORBIDDEN'}});
}

test('GET /healthz returns the fixed JSON on an empty store and on repeat', testOptions, async t => {
  const service = await startService(t);
  const host = '127.0.0.1:' + service.port;
  const first = await service.request(host);
  const second = await service.request(host);
  service.assertNoProbeSideEffects();
  assertHealthy(first, 'first sessionless loopback probe');
  assertHealthy(second, 'repeated sessionless loopback probe');
});

test('GET /healthz accepts localhost with the listening port', testOptions, async t => {
  const service = await startService(t);
  const response = await service.request('localhost:' + service.port);
  service.assertNoProbeSideEffects();
  assertHealthy(response, 'sessionless localhost probe');
});

test('GET /healthz rejects invalid Host and cross-site requests', testOptions, async t => {
  const service = await startService(t);
  const invalidHost = await service.request('invalid.example:' + service.port);
  const wrongPort = await service.request('127.0.0.1:0');
  const crossSite = await service.request('localhost:' + service.port, {
    headers: {'Sec-Fetch-Site': 'cross-site'}
  });
  service.assertNoProbeSideEffects();
  assertForbidden(invalidHost, 'invalid Host must be rejected');
  assertForbidden(wrongPort, 'loopback Host with the wrong port must be rejected');
  assertForbidden(crossSite, 'cross-site request with an allowed Host must be rejected');
});

test('/healthz keeps the existing fallback and write checks for other methods', testOptions, async t => {
  const service = await startService(t);
  const host = '127.0.0.1:' + service.port;
  const options = await service.request(host, {method: 'OPTIONS'});
  const post = await service.request(host, {method: 'POST'});
  service.assertNoProbeSideEffects();
  assert.equal(options.status, 404);
  assert.deepEqual(JSON.parse(options.body), {error: {code: 'NOT_FOUND'}});
  assertForbidden(post, 'POST without write credentials must be rejected');
});
