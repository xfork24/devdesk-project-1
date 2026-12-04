'use strict';
// Independent verification of .env loading, key priority and key rotation for task chat-backend.
// Uses an isolated temporary application copy so the repository tree is never mutated.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {CHAT_LIMIT, upstreamRecorder, isolatedCopy, startIsolated} = require('./chat-backend.helpers.cjs');

const ROOT = path.resolve(__dirname, '../../..');
const CHAT = '/api/chat';
const VALID = {messages: [{role: 'user', content: 'hello'}]};

const bearer = call => call.headers.Authorization || call.headers.authorization;

// Reads the bearer header of the single recorded upstream call, asserting the call happened.
function bearerOf(recorder) {
  assert.equal(recorder.calls.length, 1, 'the chat route must reach upstream exactly once');
  return bearer(recorder.calls[0]);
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

test('AC-5: a .env file without the key entry yields 500 NO_API_KEY', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  await fs.writeFile(path.join(directory, '.env'), 'SOME_OTHER_KEY=value\n', 'utf8');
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
  assert.equal(bearerOf(upstream), 'Bearer sk-from-env-file');
  assert.equal((await response.text()).includes('sk-from-env-file'), false);
});

test('AC-4/AC-5: a single-quoted .env value is loaded without the quotes', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  await fs.writeFile(path.join(directory, '.env'), "MINIMAX_API_KEY='sk-single-quoted'\n", 'utf8');
  const upstream = upstreamRecorder();
  const a = await startIsolated(t, directory, {minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 200);
  assert.equal(bearerOf(upstream), 'Bearer sk-single-quoted');
});

test('AC-4/AC-5: a .env value with surrounding whitespace is trimmed', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  await fs.writeFile(path.join(directory, '.env'), 'MINIMAX_API_KEY=   sk-padded   \n', 'utf8');
  const upstream = upstreamRecorder();
  const a = await startIsolated(t, directory, {minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 200);
  assert.equal(bearerOf(upstream), 'Bearer sk-padded');
});

test('AC-4/AC-5: comment and blank lines in .env are ignored', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  await fs.writeFile(path.join(directory, '.env'),
    '# a comment\n\n   \nMINIMAX_API_KEY=sk-after-noise\n# trailing comment\n', 'utf8');
  const upstream = upstreamRecorder();
  const a = await startIsolated(t, directory, {minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 200);
  assert.equal(bearerOf(upstream), 'Bearer sk-after-noise');
});

test('AC-4: an injected apiKey takes priority over the .env value', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  await fs.writeFile(path.join(directory, '.env'), 'MINIMAX_API_KEY=sk-from-env-file\n', 'utf8');
  const upstream = upstreamRecorder();
  const a = await startIsolated(t, directory, {apiKey: 'sk-injected', minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 200);
  assert.equal(bearerOf(upstream), 'Bearer sk-injected');
});

test('AC-4: replacing the .env value and restarting the instance uses the new key', {timeout: 20000}, async t => {
  const directory = await isolatedCopy(t);
  const envPath = path.join(directory, '.env');
  await fs.writeFile(envPath, 'MINIMAX_API_KEY=sk-first-value\n', 'utf8');
  const firstUpstream = upstreamRecorder();
  const first = await startIsolated(t, directory, {minimaxFetch: firstUpstream.fetch});
  const firstResponse = await first.request('POST', CHAT, VALID);
  assert.equal(firstResponse.status, 200);
  assert.equal(bearerOf(firstUpstream), 'Bearer sk-first-value');

  await fs.writeFile(envPath, 'MINIMAX_API_KEY=sk-second-value\n', 'utf8');
  const secondUpstream = upstreamRecorder();
  const second = await startIsolated(t, directory, {minimaxFetch: secondUpstream.fetch});
  const secondResponse = await second.request('POST', CHAT, VALID);
  assert.equal(secondResponse.status, 200);
  assert.equal(bearerOf(secondUpstream), 'Bearer sk-second-value');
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
    assert.equal(bearer(call), 'Bearer sk-original');
  }
});

test('AC-4: an upstream 401 after a valid key maps to 502 UPSTREAM_AUTH_FAILED', {timeout: 15000}, async t => {
  const directory = await isolatedCopy(t);
  await fs.writeFile(path.join(directory, '.env'), 'MINIMAX_API_KEY=sk-rejected\n', 'utf8');
  const upstream = upstreamRecorder({status: 401, payload: {error: {message: 'unauthorized'}}});
  const a = await startIsolated(t, directory, {minimaxFetch: upstream.fetch});
  const response = await a.request('POST', CHAT, VALID);
  assert.equal(response.status, 502);
  // The response body is a single-use stream: read it once as text and assert both the
  // JSON error object and the absence of the key against that one reading.
  const body = await response.text();
  assert.deepEqual(JSON.parse(body), {error: {code: 'UPSTREAM_AUTH_FAILED'}});
  assert.equal(body.includes('sk-rejected'), false);
});

test('AC-4: restoring a valid key and restarting recovers the chat route', {timeout: 20000}, async t => {
  const directory = await isolatedCopy(t);
  const envPath = path.join(directory, '.env');
  await fs.writeFile(envPath, 'MINIMAX_API_KEY=sk-broken\n', 'utf8');
  const failing = upstreamRecorder({status: 401, payload: {error: {message: 'unauthorized'}}});
  const first = await startIsolated(t, directory, {minimaxFetch: failing.fetch});
  const failed = await first.request('POST', CHAT, VALID);
  assert.equal(failed.status, 502);
  assert.deepEqual(await failed.json(), {error: {code: 'UPSTREAM_AUTH_FAILED'}});

  await fs.writeFile(envPath, 'MINIMAX_API_KEY=sk-restored\n', 'utf8');
  const working = upstreamRecorder();
  const second = await startIsolated(t, directory, {minimaxFetch: working.fetch});
  const recovered = await second.request('POST', CHAT, VALID);
  assert.equal(recovered.status, 200);
  assert.equal((await recovered.json()).reply, 'hello from upstream');
  assert.equal(bearerOf(working), 'Bearer sk-restored');
});

test('the repository .gitignore excludes the local .env file', {timeout: 10000}, async t => {
  const content = await fs.readFile(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(content, /^\.env$/m, '.gitignore must list .env so local keys stay out of version control');
});
