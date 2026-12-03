'use strict';
// Independent verification of .env loading, key priority and key rotation for task chat-backend.
// Uses an isolated temporary application copy so the repository tree is never mutated.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {CHAT_LIMIT, upstreamRecorder, rawRequest} = require('./chat-backend.helpers.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const CHAT = '/api/chat';
const VALID = {messages: [{role: 'user', content: 'hello'}]};

// Copies the application into an isolated directory so the .env read path (relative to the
// application root) is exercised without touching /work. The static assets are required:
// the server resolves index.html and public/*.js relative to its own directory, and the page
// GET is what establishes the CSRF token and session cookie used by the chat route.
async function isolatedCopy(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-env-independent-'));
  await fs.mkdir(path.join(directory, 'backend'), {recursive: true});
  await fs.mkdir(path.join(directory, 'public'), {recursive: true});
  for (const file of ['server.cjs', 'index.html']) {
    await fs.copyFile(path.join(ROOT, file), path.join(directory, file));
  }
  for (const file of ['backend/capture.cjs', 'backend/store.cjs', 'public/screenshots.js']) {
    await fs.copyFile(path.join(ROOT, file), path.join(directory, file));
  }
  t.after(async () => { await fs.rm(directory, {recursive: true, force: true}); });
  return directory;
}

// Starts the isolated server and establishes a browser-like session.
async function startIsolated(t, directory, options = {}) {
  const {createScreenshotServer} = require(path.join(directory, 'server.cjs'));
  const storage = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-env-storage-'));
  const app = await createScreenshotServer({storageDirectory: storage, ...options});
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(0, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => {
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
    await fs.rm(storage, {recursive: true, force: true});
  });
  const page = await fetch(base, {signal: AbortSignal.timeout(5000)});
  await page.text();
  const headers = {
    Origin: base,
    'Content-Type': 'application/json',
    'X-CSRF-Token': page.headers.get('x-csrf-token'),
    Cookie: (page.headers.getSetCookie()[0] || '').split(';')[0]
  };
  const request = (method, route, body) => fetch(base + route, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000)
  });
  return {app, base, headers, request};
}

test('AC-5: a missing .env file yields 500 NO_API_KEY and zero upstream calls', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  const upstream = upstreamRecorder();
  const a = await startIsolated(t, directory, {minimaxFetch: upstream.fetch});
  assert.equal(await fs.access(path.join(directory, '.env')).then(() => true, () => false), false);
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {error: {code: 'NO_API_KEY'}});
  assert.equal(upstream.calls.length, 0);
});

test('AC-5: an empty .env value yields 500 NO_API_KEY', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  await fs.writeFile(path.join(directory, '.env'), 'MINIMAX_API_KEY=\n', 'utf8');
  const upstream = upstreamRecorder();
  const a = await startIsolated(t, directory, {minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {error: {code: 'NO_API_KEY'}});
  assert.equal(upstream.calls.length, 0);
});

test('AC-4/AC-5: a quoted .env value is loaded and used as the bearer key', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  await fs.writeFile(path.join(directory, '.env'), '# comment\nMINIMAX_API_KEY="sk-from-env-file"\n', 'utf8');
  const upstream = upstreamRecorder();
  const a = await startIsolated(t, directory, {minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 200);
  const call = upstream.calls[0];
  assert.equal(call.headers.Authorization || call.headers.authorization, 'Bearer sk-from-env-file');
  assert.equal((await response.text()).includes('sk-from-env-file'), false);
});

test('AC-4: an injected apiKey takes priority over the .env value', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  await fs.writeFile(path.join(directory, '.env'), 'MINIMAX_API_KEY=sk-from-env-file\n', 'utf8');
  const upstream = upstreamRecorder();
  const a = await startIsolated(t, directory, {apiKey: 'sk-injected', minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 200);
  assert.equal(upstream.calls[0].headers.Authorization || upstream.calls[0].headers.authorization, 'Bearer sk-injected');
});

test('AC-4: replacing the .env value and restarting the instance uses the new key', {timeout: 20000}, async t => {
  const directory = await isolatedCopy(t);
  const envPath = path.join(directory, '.env');
  await fs.writeFile(envPath, 'MINIMAX_API_KEY=sk-first-value\n', 'utf8');
  const firstUpstream = upstreamRecorder();
  const first = await startIsolated(t, directory, {minimaxFetch: firstUpstream.fetch});
  const firstResponse = await first.request('POST', CHAT, VALID);
  assert.equal(firstResponse.status, 200);
  assert.equal(firstUpstream.calls[0].headers.Authorization || firstUpstream.calls[0].headers.authorization, 'Bearer sk-first-value');

  await fs.writeFile(envPath, 'MINIMAX_API_KEY=sk-second-value\n', 'utf8');
  const secondUpstream = upstreamRecorder();
  const second = await startIsolated(t, directory, {minimaxFetch: secondUpstream.fetch});
  const secondResponse = await second.request('POST', CHAT, VALID);
  assert.equal(secondResponse.status, 200);
  assert.equal(secondUpstream.calls[0].headers.Authorization || secondUpstream.calls[0].headers.authorization, 'Bearer sk-second-value');
});

test('AC-4: a running instance keeps its key when .env changes underneath it', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  const envPath = path.join(directory, '.env');
  await fs.writeFile(envPath, 'MINIMAX_API_KEY=sk-original\n', 'utf8');
  const upstream = upstreamRecorder();
  const a = await startIsolated(t, directory, {minimaxFetch: upstream.fetch});
  await a.request('POST', CHAT, VALID);
  await fs.writeFile(envPath, 'MINIMAX_API_KEY=sk-changed-underneath\n', 'utf8');
  await a.request('POST', CHAT, VALID);
  assert.equal(upstream.calls.length, 2);
  for (const call of upstream.calls) {
    assert.equal(call.headers.Authorization || call.headers.authorization, 'Bearer sk-original');
  }
});

test('AC-4: an upstream 401 after a valid key maps to 502 UPSTREAM_AUTH_FAILED', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  await fs.writeFile(path.join(directory, '.env'), 'MINIMAX_API_KEY=sk-rejected\n', 'utf8');
  const upstream = upstreamRecorder({status: 401, payload: {error: {message: 'unauthorized'}}});
  const a = await startIsolated(t, directory, {minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), {error: {code: 'UPSTREAM_AUTH_FAILED'}});
  assert.equal((await response.text()).includes('sk-rejected'), false);
});

test('the repository .gitignore excludes the local .env file', {timeout: 10000}, async t => {
  const content = await fs.readFile(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(content, /^\.env$/m, '.gitignore must list .env so local keys stay out of version control');
});
