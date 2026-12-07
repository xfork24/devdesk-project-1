'use strict';
// Shared plumbing for the chat routes: the two supported China providers are
// fixed here once and reused by both POST /api/chat/models and POST /api/chat.
// The caller-supplied API key travels only in the upstream Authorization
// header. Node built-ins only; fetch is injectable so tests can record
// upstream calls against a stub without external network.

const CHAT_PROVIDER_TIMEOUT_MS = 30000;
// Response size cap for provider calls, applied while reading the upstream
// body (covers the response-read phase together with the timeout).
const CHAT_PROVIDER_MAX_RESPONSE_CHARS = 200000;

// Fixed provider mapping: ids are the only accepted provider enum values and
// every upstream URL derives from these bases (no client-selected addresses).
const CHAT_PROVIDERS = Object.freeze({
  'zhipu-cn': Object.freeze({base: 'https://open.bigmodel.cn/api/paas/v4'}),
  'minimax-cn': Object.freeze({base: 'https://api.minimax.cn/v1'})
});

const fail = code => Object.assign(new Error(code), {code});

/** Resolves the fixed base URL for a provider id. Unknown ids are rejected
 * with a correctable error before any outbound work. */
function providerBase(providerId) {
  const provider = providerId && typeof providerId === 'string' ? CHAT_PROVIDERS[providerId] : undefined;
  if (!provider) throw fail('CHAT_INVALID_INPUT');
  return provider.base;
}

/** The API key is mandatory for both hops and must be a non-empty string;
 * invalid keys fail before any upstream request is attempted. */
function requireApiKey(options) {
  const key = options && options.apiKey;
  if (typeof key !== 'string' || key.length === 0) throw fail('CHAT_INVALID_INPUT');
  return key;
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

/** Sends one upstream request and classifies the outcome: upstream 401/403
 * map to the dedicated auth code, timeouts to CHAT_TIMEOUT, redirects and
 * other non-2xx responses to the route-specific failure code. */
async function sendUpstream(upstream, url, init, failureCode) {
  let response;
  try {
    response = await upstream(url, {...init, redirect: 'error'});
  } catch (error) {
    if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) throw fail('CHAT_TIMEOUT');
    throw fail(failureCode);
  }
  if (response && response.redirected) throw fail(failureCode);
  if (!response || !response.ok) {
    throw fail(response && (response.status === 401 || response.status === 403)
      ? 'CHAT_AUTH_FAILED' : failureCode);
  }
  return response;
}

/** Lists the models of a fixed provider: GET {base}/models with the caller's
 * key as the only credential, reads {data:[{id}]}, preserves the provider
 * order, dedupes by non-empty string id and returns {providerId, models:[{id}]}.
 * An empty data array is a successful empty list; a missing or non-array data
 * field, a non-2xx response and redirects are list errors. Invalid input
 * (unknown provider id, missing key) never reaches the upstream call. */
async function listModels(providerId, options = {}) {
  const base = providerBase(providerId);
  const apiKey = requireApiKey(options);
  const upstream = options.fetch || fetch;
  const response = await sendUpstream(upstream, `${base}/models`, {
    method: 'GET',
    headers: {'Accept': 'application/json', Authorization: `Bearer ${apiKey}`},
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
  return {providerId, models};
}

/** Sends one non-streaming chat completion to a fixed provider:
 * POST {base}/chat/completions with exactly {model, stream:false, messages},
 * extracting a non-empty reply from choices[0].message.content. The provider,
 * model, messages and key are validated before any upstream request, so
 * invalid configurations fail with zero upstream calls. */
async function chatCompletion(request, options = {}) {
  const config = request && typeof request === 'object' ? request : {};
  const base = providerBase(config.providerId);
  const apiKey = requireApiKey(options);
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
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({model, stream: false, messages}),
    signal: requestSignal(options),
  }, 'CHAT_FAILED');
  const payload = await parsePayload(response, 'CHAT_FAILED');
  const reply = payload && typeof payload === 'object' &&
    payload.choices && typeof payload.choices === 'object' &&
    payload.choices[0] && typeof payload.choices[0].message === 'object' &&
    payload.choices[0].message !== null
    ? payload.choices[0].message.content : undefined;
  if (typeof reply !== 'string' || reply.length === 0) throw fail('CHAT_FAILED');
  return {reply};
}

module.exports = {CHAT_PROVIDERS, listModels, chatCompletion};
