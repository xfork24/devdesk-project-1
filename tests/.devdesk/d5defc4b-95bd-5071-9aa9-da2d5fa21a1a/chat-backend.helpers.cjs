'use strict';
// Shared helpers for the frozen independent chat-backend test suite.
// These tests are workflow verification artifacts; they live under tests/.devdesk/<task uuid>/
// and are not part of the project's formal regression suite.
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');

// __dirname is <root>/tests/.devdesk/<task uuid>/, so the project root is three levels up.
const ROOT = path.resolve(__dirname, '../../..');
const CHAT_LIMIT = 131072;

// A deterministic stand-in for the upstream MiniMax endpoint. It records every call so
// tests can assert that the server did (or did not) reach upstream, and it never sees a real key.
function upstreamRecorder(behaviour = {}) {
  const calls = [];
  const fetchStub = async (url, options = {}) => {
    const call = {
      url: String(url),
      method: options.method,
      headers: options.headers || {},
      body: options.body,
      bodyBytes: typeof options.body === 'string' ? Buffer.byteLength(options.body, 'utf8') : null
    };
    calls.push(call);
    if (behaviour.networkError) throw Object.assign(new Error('socket hang up'), {name: 'TypeError'});
    if (behaviour.timeout) {
      return new Promise((resolve, reject) => {
        const signal = options.signal;
        if (!signal) return;
        signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), {name: 'AbortError'})), {once: true});
      });
    }
    const status = behaviour.status ?? 200;
    const payload = behaviour.payload ?? {choices: [{message: {content: 'hello from upstream'}}]};
    return {
      ok: status < 400,
      status,
      async json() { return payload; },
      async text() { return JSON.stringify(payload); }
    };
  };
  return {calls, fetch: fetchStub};
}

async function startServer(t, options = {}) {
  const {createScreenshotServer} = require(path.join(ROOT, 'server.cjs'));
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'chat-backend-independent-'));
  const app = await createScreenshotServer({storageDirectory: directory, ...options});
  await new Promise((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(0, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => {
    app.server.closeAllConnections();
    await new Promise(resolve => app.server.close(resolve));
    await fs.rm(directory, {recursive: true, force: true});
  });

  // Establish the page session exactly as a browser would: GET / gives the CSRF meta tag,
  // the X-CSRF-Token header and the session cookie.
  const page = await fetch(base, {signal: AbortSignal.timeout(5000)});
  const html = await page.text();
  const token = page.headers.get('x-csrf-token');
  const cookie = (page.headers.getSetCookie()[0] || '').split(';')[0];
  const headers = {
    Origin: base,
    'Content-Type': 'application/json',
    'X-CSRF-Token': token,
    Cookie: cookie
  };
  const request = (method, route, body, extra = {}) => fetch(base + route, {
    method,
    headers: {...headers, ...extra},
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    signal: AbortSignal.timeout(10000)
  });
  return {app, base, html, token, cookie, headers, request};
}

// Sends a raw request so the caller controls the exact byte stream written to the socket.
// `chunks` lets a case split a multibyte UTF-8 sequence across TCP writes.
function rawRequest(base, route, {headers = {}, chunks = [], method = 'POST', host} = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(base + route, {
      method,
      headers: {
        Host: host || new URL(base).host,
        ...headers
      },
      timeout: 10000
    }, response => {
      const parts = [];
      response.on('data', chunk => parts.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(parts).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* keep raw text for non-JSON bodies */ }
        resolve({status: response.statusCode, headers: response.headers, text, json});
      });
    });
    request.on('timeout', () => request.destroy(Error('timeout')));
    request.on('error', reject);
    for (const chunk of chunks) request.write(chunk);
    request.end();
  });
}

// Builds a chat request body whose serialized UTF-8 length is exactly `target` bytes.
// The body is the full {"messages":[...]} envelope, matching the frozen measurement object.
function bodyOfExactBytes(target) {
  const envelope = {messages: [{role: 'user', content: ''}]};
  const overhead = Buffer.byteLength(JSON.stringify(envelope), 'utf8');
  if (target < overhead) throw new Error(`target ${target} is below the minimum envelope size ${overhead}`);
  const content = 'a'.repeat(target - overhead);
  const body = JSON.stringify({messages: [{role: 'user', content}]});
  const bytes = Buffer.byteLength(body, 'utf8');
  if (bytes !== target) throw new Error(`built ${bytes} bytes, wanted ${target}`);
  return {body, bytes};
}

// Builds a multibyte body of exactly `target` bytes using 3-byte CJK characters.
function multibyteBodyOfExactBytes(target) {
  const envelope = {messages: [{role: 'user', content: ''}]};
  const overhead = Buffer.byteLength(JSON.stringify(envelope), 'utf8');
  const perChar = Buffer.byteLength('中', 'utf8');
  const remaining = target - overhead;
  const count = Math.floor(remaining / perChar);
  const remainder = remaining - count * perChar;
  const content = '中'.repeat(count) + (remainder > 0 ? 'a'.repeat(remainder) : '');
  const body = JSON.stringify({messages: [{role: 'user', content}]});
  const bytes = Buffer.byteLength(body, 'utf8');
  if (bytes !== target) throw new Error(`built ${bytes} bytes, wanted ${target}`);
  return {body, bytes};
}

module.exports = {ROOT, CHAT_LIMIT, upstreamRecorder, startServer, rawRequest, bodyOfExactBytes, multibyteBodyOfExactBytes};
