'use strict';
// Shared helpers for the frozen independent chat-backend test suite.
// These tests are workflow verification artifacts; they live under tests/.devdesk/<task uuid>/
// and are not part of the project's formal regression suite.
//
// Frozen inputs this suite asserts against:
//   design  60c7401c-509a-0caf-38b6-0f3f4233fa88 (value_digest 0cca536d...)
//   task    d5defc4b-95bd-5071-9aa9-da2d5fa21a1a (chat-backend)
//   ACs    AC-4 (key rotation / upstream auth), AC-5 (missing key), B1-B2 (session + byte budget)
const fs = require('node:fs/promises');
const fsSync = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
// The only project module this suite imports. The static require points at the declared
// interface path so the import resolves to the declared export.
const {createScreenshotServer} = require('../../../server.cjs');

// __dirname is <root>/tests/.devdesk/<task uuid>/, so the project root is three levels up.
const ROOT = path.resolve(__dirname, '../../..');
// The frozen byte budget: the UTF-8 length of the complete {"messages":[...]} request body.
const CHAT_LIMIT = 131072;
// The frozen upstream endpoint and model identifier mapping.
const UPSTREAM_PATH = '/v1/chat/completions';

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

// Copies the application into an isolated directory so the .env read path (relative to the
// application root) is exercised without touching the repository tree.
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
  // public/chat.js is part of the delivered chat front end; the isolated copy must have it
  // so the static allowlist and the page markup behave like production.
  const chatScript = path.join(ROOT, 'public/chat.js');
  if (fsSync.existsSync(chatScript)) await fs.copyFile(chatScript, path.join(directory, 'public/chat.js'));
  t.after(async () => { await fs.rm(directory, {recursive: true, force: true}); });
  return directory;
}

// Starts the isolated server and establishes a browser-like session.
// The isolated copy's own server.cjs is loaded from its temporary directory, because the .env
// read path is resolved relative to the application root. The export used is the same
// createScreenshotServer entry as the declared interface.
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
  const html = await page.text();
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
  return {app, base, html, headers, request};
}

// Reads the source of server.cjs so a case can assert on the shared status code table
// without depending on the module's internal shape.
function serverSource() {
  return fsSync.readFileSync(path.join(ROOT, 'server.cjs'), 'utf8');
}

module.exports = {
  ROOT, CHAT_LIMIT, UPSTREAM_PATH,
  upstreamRecorder, startServer, rawRequest,
  bodyOfExactBytes, multibyteBodyOfExactBytes,
  isolatedCopy, startIsolated, serverSource
};
