'use strict';
// Independent behavior test for Task 97123c84-617a-5f8e-81ff-e36f700e400b (AC-1).
// Verifies the normal startup path forwards chat to the new MiniMax endpoint,
// even when the legacy MINIMAX_CHAT_ENDPOINT override is present in the
// environment. Only explicit factory injection (chatFetch + test credentials)
// is used; no explicit endpoint option is passed. Node built-ins, loopback HTTP
// and a system temp directory only.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createScreenshotServer} = require('../../../server.cjs');

const NEW_ENDPOINT = 'https://api.minimaxi.com/v1/chat/completions';

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server.address().port));
  });
}

test('chat forwards to the fixed MiniMax endpoint despite legacy MINIMAX_CHAT_ENDPOINT', {timeout: 15000}, async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-endpoint-'));
  t.after(() => fs.rmSync(directory, {recursive: true, force: true}));
  const observed = [];
  const chatFetch = async (url, init) => {
    observed.push({url: String(url), method: init.method});
    return {ok: true, json: async () => ({choices: [{message: {content: 'stub reply'}}]})};
  };
  const previous = process.env.MINIMAX_CHAT_ENDPOINT;
  process.env.MINIMAX_CHAT_ENDPOINT = 'https://api.minimax.io/v1/text/chatcompletion_v2';
  t.after(() => {
    if (previous === undefined) delete process.env.MINIMAX_CHAT_ENDPOINT;
    else process.env.MINIMAX_CHAT_ENDPOINT = previous;
  });
  const app = await createScreenshotServer({storageDirectory: directory, chatFetch, chatApiKey: 'test-key'});
  const port = await listen(app.server);
  t.after(() => new Promise(resolve => app.server.close(resolve)));
  const base = `http://127.0.0.1:${port}`;
  const sessionCookie = await new Promise((resolve, reject) => {
    http.get(`${base}/`, {headers: {Host: `127.0.0.1:${port}`}}, res => {
      const cookie = (res.headers['set-cookie'] || []).find(c => c.startsWith('welcometabs_session='));
      res.resume();
      cookie ? resolve(cookie.split(';')[0]) : reject(new Error('no session cookie'));
    }).on('error', reject);
  });
  const response = await fetch(`${base}/api/chat`, {
    method: 'POST',
    headers: {Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': app.csrfToken, Cookie: sessionCookie},
    body: JSON.stringify({messages: [{role: 'user', content: 'hello'}]})
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {reply: 'stub reply'});
  assert.equal(observed.length, 1);
  assert.equal(observed[0].url, NEW_ENDPOINT);
  assert.equal(observed[0].method, 'POST');
});
