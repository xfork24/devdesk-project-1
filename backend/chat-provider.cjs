'use strict';
// Shared plumbing for the chat routes: user-selected provider endpoints are
// normalized and validated once, then reused by both POST /api/chat/models and
// POST /api/chat. Node built-ins only; fetch is injectable so tests can record
// upstream calls against a stub or an explicitly allowed loopback mock.

const CHAT_PROVIDER_TIMEOUT_MS = 30000;
// Response size cap for user-selected providers, applied while reading the
// upstream body (covers the response-read phase together with the timeout).
const CHAT_PROVIDER_MAX_RESPONSE_CHARS = 200000;

const fail = code => Object.assign(new Error(code), {code});

// HTTP is only acceptable for explicitly allowed loopback targets; public
// providers must use HTTPS.
function isLoopbackHost(hostname) {
  const host = String(hostname).toLowerCase();
  return host === 'localhost' || host.endsWith('.localhost') ||
    host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

function isPrivateHost(hostname) {
  const host = String(hostname).toLowerCase().replace(/^\[|\]$/g, '');
  if (isLoopbackHost(host)) return true;
  // Private and link-local IPv4 ranges.
  if (/^(?:0\.|10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host)) return true;
  if (host.includes(':')) {
    // IPv4-mapped addresses keep their IPv4 semantics.
    const mapped = host.match(/^(?:::ffff:)(.+)$/);
    if (mapped) return isPrivateHost(mapped[1]);
    // Loopback, unique-local (fc00::/7) and link-local (fe80::/10) IPv6.
    if (host === '::1' || /^f[cd]/.test(host) || /^fe[89ab]/.test(host)) return true;
  }
  return false;
}

/** Normalizes an API base URL: trims surrounding whitespace and trailing
 * path slashes while keeping the provider prefix, so /models and
 * /chat/completions can be appended deterministically. Rejects unusable
 * targets with correctable errors: unparseable input, missing host, embedded
 * credentials, query parameters, fragments, complete operation routes, and
 * non-HTTPS public hosts (HTTP is only valid for loopback targets, which the
 * local service must additionally allow explicitly). */
function normalizeEndpoint(value) {
  if (typeof value !== 'string') throw fail('CHAT_INVALID_ENDPOINT');
  const trimmed = value.trim();
  let url;
  try { url = new URL(trimmed); } catch { throw fail('CHAT_INVALID_ENDPOINT'); }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw fail('CHAT_INVALID_ENDPOINT');
  if (!url.hostname) throw fail('CHAT_INVALID_ENDPOINT');
  if (url.protocol === 'http:' && !isLoopbackHost(url.hostname)) throw fail('CHAT_INVALID_ENDPOINT');
  if (url.username || url.password || url.search || url.hash) throw fail('CHAT_INVALID_ENDPOINT');
  const path = url.pathname.replace(/\/+$/, '');
  if (/(?:^|\/)(?:models|chat\/completions)$/i.test(path)) throw fail('CHAT_INVALID_ENDPOINT');
  return url.origin + path;
}

// Reads the upstream body with the response size cap applied to the text.
async function readBody(response) {
  const text = await response.text();
  if (typeof text !== 'string' || text.length > CHAT_PROVIDER_MAX_RESPONSE_CHARS) throw fail('CHAT_PROVIDER_RESPONSE');
  return text;
}

async function parsePayload(response, errorCode) {
  let payload;
  try { payload = JSON.parse(await readBody(response)); } catch (error) {
    if (error && error.code === 'CHAT_PROVIDER_RESPONSE') throw error;
    throw fail(errorCode);
  }
  return payload;
}

function requestSignal(options) {
  return options && typeof options.signal === 'object' && options.signal !== null
    ? options.signal
    : AbortSignal.timeout((options && options.timeoutMs) ?? CHAT_PROVIDER_TIMEOUT_MS);
}

async function sendUpstream(upstream, url, init, listError) {
  let response;
  try {
    response = await upstream(url, {...init, redirect: 'error'});
  } catch (error) {
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw fail('CHAT_TIMEOUT');
    throw fail(listError);
  }
  if (!response || !response.ok || response.redirected) throw fail(listError);
  return response;
}

/** Lists the models of a normalized provider endpoint: GET {endpoint}/models,
 * reads {data:[{id}]}, preserves the provider order, dedupes by non-empty
 * string id and returns {endpoint, models:[{id}]} with the normalized
 * endpoint echoed. An empty data array is a successful empty list; a missing
 * or non-array data field, a non-2xx response and redirects are list errors. */
async function listModels(endpoint, options = {}) {
  const base = normalizeEndpoint(endpoint);
  const upstream = options.fetch || fetch;
  const response = await sendUpstream(upstream, `${base}/models`, {
    method: 'GET',
    headers: acceptHeaders(options, base),
    signal: requestSignal(options),
  }, 'CHAT_LIST_FAILED');
  const payload = await parsePayload(response, 'CHAT_LIST_FAILED');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || !Array.isArray(payload.data)) {
    throw fail('CHAT_LIST_FAILED');
  }
  const models = [], seen = new Set();
  for (const item of payload.data) {
    const id = item && typeof item === 'object' ? item.id : undefined;
    if (typeof id !== 'string' || id.length === 0 || seen.has(id)) continue;
    seen.add(id);
    models.push({id});
  }
  return {endpoint: base, models};
}

// The optional Bearer credential is looked up by the exact normalized base
// URL; selected providers never inherit the default MiniMax credential.
function acceptHeaders(options, base) {
  const headers = {'Accept': 'application/json'};
  const keys = options && options.apiKeys;
  const key = keys && typeof keys === 'object' ? keys[base] : undefined;
  if (typeof key === 'string' && key.length > 0) headers.Authorization = `Bearer ${key}`;
  return headers;
}

/** Sends one non-streaming chat completion to a normalized provider endpoint:
 * POST {endpoint}/chat/completions with {model, stream:false, messages},
 * extracting a non-empty reply from choices[0].message.content. The endpoint,
 * model and messages are validated before any upstream request, so invalid
 * configurations fail with zero upstream calls. */
async function chatCompletion(request, options = {}) {
  const config = request && typeof request === 'object' ? request : {};
  const base = normalizeEndpoint(config.endpoint);
  const {model, messages} = config;
  if (typeof model !== 'string' || model.length === 0) throw fail('CHAT_INVALID_INPUT');
  if (!Array.isArray(messages) || messages.length === 0) throw fail('CHAT_INVALID_INPUT');
  for (const item of messages) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.role !== 'string' || item.role.length === 0 ||
        typeof item.content !== 'string' || item.content.length === 0) {
      throw fail('CHAT_INVALID_INPUT');
    }
  }
  const upstream = options.fetch || fetch;
  const response = await sendUpstream(upstream, `${base}/chat/completions`, {
    method: 'POST',
    headers: {...acceptHeaders(options, base), 'Content-Type': 'application/json'},
    body: JSON.stringify({model, stream: false, messages}),
    signal: requestSignal(options),
  }, 'CHAT_FAILED');
  const payload = await parsePayload(response, 'CHAT_FAILED');
  const reply = payload && typeof payload === 'object' &&
    payload.choices && typeof payload.choices === 'object' &&
    payload.choices[0] && typeof payload.choices[0] === 'object' &&
    payload.choices[0].message && typeof payload.choices[0].message === 'object'
    ? payload.choices[0].message.content : undefined;
  if (typeof reply !== 'string' || reply.length === 0) throw fail('CHAT_FAILED');
  return {reply};
}

module.exports = {normalizeEndpoint, listModels, chatCompletion, isPrivateHost, isLoopbackHost};
