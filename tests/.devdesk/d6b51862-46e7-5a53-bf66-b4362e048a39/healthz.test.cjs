'use strict';

const assert = require('node:assert/strict');
const {once} = require('node:events');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {createScreenshotServer} = require('../../../server.cjs');

const IO_TIMEOUT_MS = 2_000;
const TEST_TIMEOUT_MS = 12_000;
const SCREENSHOT_ID = '13061901-44b6-4a51-80dc-36a0f00381ca';
// Same valid 1×1 PNG as the repository's HTTP integration test.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==',
  'base64'
);

async function seedScreenshot(directory) {
  const folder = path.join(directory, SCREENSHOT_ID);
  const metadata = {
    id: SCREENSHOT_ID,
    requestId: '9b78c482-7720-4d03-9dcb-d3c164c7e2c4',
    createdAt: '2025-01-01T00:00:00.000Z',
    width: 1,
    height: 1,
    url: '/api/screenshots/' + SCREENSHOT_ID + '/image'
  };
  await fs.mkdir(folder, {mode: 0o700});
  await fs.writeFile(path.join(folder, 'metadata.json'), JSON.stringify(metadata), {mode: 0o600});
  await fs.writeFile(path.join(folder, 'image.png'), PNG, {mode: 0o600});
}

async function snapshotStorage(directory) {
  const entries = (await fs.readdir(directory, {recursive: true})).sort();
  return Promise.all(entries.map(async name => {
    const entry = path.join(directory, name);
    const info = await fs.lstat(entry);
    const bytes = info.isFile() ? await fs.readFile(entry) : null;
    return {name, mode: info.mode, bytes};
  }));
}

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close(error => {
      if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
      else resolve();
    });
    server.closeAllConnections();
  });
}

async function withServer(run, {populated = false} = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'screenshot-healthz-'));
  const storageCalls = [];
  let captureCalls = 0;
  let server;
  const observedFs = new Proxy(fs, {
    get(target, method) {
      const operation = target[method];
      if (typeof operation !== 'function') return operation;
      return (...args) => {
        storageCalls.push(method);
        return Reflect.apply(operation, target, args);
      };
    }
  });

  try {
    if (populated) await seedScreenshot(directory);
    ({server} = await createScreenshotServer({
      storageDirectory: directory,
      fs: observedFs,
      captureRegion: async () => {
        captureCalls++;
        return {status: 'cancelled'};
      }
    }));
    const listening = once(server, 'listening', {signal: AbortSignal.timeout(IO_TIMEOUT_MS)});
    server.listen(0, '127.0.0.1');
    await listening;

    // Exclude store initialization from the request observations.
    storageCalls.length = 0;
    captureCalls = 0;
    await run({port: server.address().port, directory, storageCalls, getCaptureCalls: () => captureCalls});
  } finally {
    try {
      if (server) await closeServer(server);
    } finally {
      await fs.rm(directory, {recursive: true, force: true});
    }
  }
}

function probe(port, headers, route = '/healthz') {
  return new Promise((resolve, reject) => {
    const request = http.request({
      hostname: '127.0.0.1',
      port,
      method: 'GET',
      path: route,
      headers,
      agent: false,
      signal: AbortSignal.timeout(IO_TIMEOUT_MS)
    }, response => {
      response.setEncoding('utf8');
      let body = '';
      response.on('data', chunk => { body += chunk; });
      response.once('error', reject);
      response.once('end', () => {
        resolve({status: response.statusCode, headers: response.headers, body});
      });
    });
    request.once('error', reject);
    request.end();
  });
}

function assertHealthy(response) {
  assert.equal(response.status, 200, 'a permitted GET /healthz must return HTTP 200');
  assert.equal(response.headers['content-type'], 'application/json');
  assert.equal(response.headers['cache-control'], 'no-store');
  assert.equal(response.headers['x-content-type-options'], 'nosniff');
  assert.equal(response.headers['cross-origin-resource-policy'], 'same-origin');
  assert.equal(response.headers['set-cookie'], undefined);
  assert.equal(response.headers['x-csrf-token'], undefined);
  assert.equal(response.body, '{"status":"ok"}');
  assert.deepEqual(JSON.parse(response.body), {status: 'ok'});
}

for (const populated of [false, true]) {
  const storage = populated ? 'populated' : 'empty';
  test('GET /healthz is ready without storage or capture activity (' + storage + ' storage)',
    {timeout: TEST_TIMEOUT_MS}, async () => {
      await withServer(async ({port, directory, storageCalls, getCaptureCalls}) => {
        const before = await snapshotStorage(directory);
        const direct = await probe(port, {Host: '127.0.0.1:' + port});
        const withQuery = await probe(port, {Host: 'localhost:' + port}, '/healthz?probe=ready');

        assert.equal(getCaptureCalls(), 0, 'health probes must not call captureRegion');
        assert.deepEqual(storageCalls, [], 'health probes must not access screenshot storage');
        assert.deepEqual(await snapshotStorage(directory), before, 'health probes must preserve stored data');
        assertHealthy(direct);
        assertHealthy(withQuery);
      }, {populated});
    });
}

test('GET /healthz enforces the existing Host and cross-site checks',
  {timeout: TEST_TIMEOUT_MS}, async t => {
    await withServer(async ({port}) => {
      const rejected = [
        ['foreign Host with the actual port', {Host: 'example.invalid:' + port}],
        ['loopback Host with the wrong port', {Host: '127.0.0.1:0'}],
        ['cross-site request with an allowed Host', {
          Host: '127.0.0.1:' + port,
          'Sec-Fetch-Site': 'cross-site'
        }]
      ];
      for (const [name, headers] of rejected) {
        await t.test(name, async () => {
          const response = await probe(port, headers);
          assert.equal(response.status, 403);
          assert.deepEqual(JSON.parse(response.body), {error: {code: 'FORBIDDEN'}});
        });
      }
    });
  });
