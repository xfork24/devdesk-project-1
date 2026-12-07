'use strict';
// Independent test — Task tab-integration (AC-3-load): server.cjs static allowlist route.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', '..', '..', 'server.cjs')], {
      cwd: path.join(__dirname, '..', '..', '..'),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error('server did not announce port in 5s: ' + out)), 5000);
    const onData = (d) => {
      out += d.toString();
      const m = out.match(/127\.0\.0\.1:(\d+)/);
      if (m) { clearTimeout(timer); resolve({ child, port: Number(m[1]) }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error('server exited early code=' + code + ' ' + out)); });
  });
}

function get(port, route) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: route }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, contentType: res.headers['content-type'] || '', body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.setTimeout(3000, () => { req.destroy(new Error('request timeout')); });
  });
}

test('server allowlist serves snake.js and keeps existing entries byte-compatible', async () => {
  const { child, port } = await startServer();
  try {
    const snake = await get(port, '/public/snake.js');
    // Business assertion (AC-3-load): the route must be allowlisted — NOT a 404 NOT_FOUND
    // (which is what the pre-change baseline returns). 200 with text/javascript when the
    // file is present; 500 (readFile failure) is tolerated only while the parallel
    // game-logic task has not yet delivered public/snake.js.
    assert.notEqual(snake.status, 404, '/public/snake.js must not be 404 NOT_FOUND — allowlist entry missing');
    if (snake.status === 200) {
      assert.match(snake.contentType, /text\/javascript/, 'snake.js content-type must be text/javascript');
    } else {
      assert.equal(snake.status, 500, 'unexpected status for allowlisted route; snake.js should exist or fail as readFile 500');
    }

    const rootRoute = await get(port, '/');
    assert.equal(rootRoute.status, 200);
    assert.match(rootRoute.contentType, /text\/html/, 'index content-type must be unchanged');

    const chatJs = await get(port, '/public/chat.js');
    assert.equal(chatJs.status, 200);
    assert.match(chatJs.contentType, /text\/javascript/, 'chat.js content-type must be unchanged');

    const missing = await get(port, '/public/not-allowlisted.js');
    assert.equal(missing.status, 404, 'non-allowlisted static path must stay 404');
    assert.match(missing.body, /NOT_FOUND/, 'non-allowlisted static path body must stay NOT_FOUND');
  } finally {
    child.kill('SIGTERM');
  }
});
