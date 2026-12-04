'use strict';
// Chat panel client for the WelcomeTabs welcome page.
// Implements the frozen front-end contract from the design: panel UI, message list,
// request construction (CSRF meta token, JSON content type, same-origin credentials),
// the 128 KiB whole-body byte budget with whole-round trimming, and localized error
// status. The conversation lives only in page memory; switching tabs never clears it.
// The module is a no-op when the page does not (yet) contain the chat markup, and it
// never exposes or displays the API key: the key stays on the server side.
(() => {
  const app = window.welcomeTabs;
  if (!app) return;
  const $ = id => document.getElementById(id);
  const panel = $('chat-panel'), list = $('chat-messages'), status = $('chat-status');
  const input = $('chat-input'), sendButton = $('chat-send');
  if (!panel || !list || !status || !input || !sendButton) return;

  const CHAT_LIMIT = 131072;        // UTF-8 bytes of the complete {"messages":[...]} body
  const CLIENT_TIMEOUT_MS = 12000;  // kept above the server's upstream abort window

  const texts = {
    zh: {
      send: '发送', placeholder: '输入消息…', pending: '正在思考…',
      roleUser: '你', roleAssistant: '助手',
      trimNotice: '部分较早的对话未随本条消息发送',
      contextLimit: '本条消息过长，请缩短后重试',
      noKey: '未配置 API 密钥，请在本地 .env 中设置 MINIMAX_API_KEY 后重启',
      authFailed: '认证失败：API 密钥无效或未授权',
      timeout: '模型响应超时，请重试',
      upstreamInvalid: '模型响应异常',
      upstreamFailed: '模型服务暂时不可用，请重试',
      payloadTooLarge: '请求内容过大',
      network: '网络错误，请重试',
      generic: '发送失败，请重试'
    },
    en: {
      send: 'Send', placeholder: 'Type a message…', pending: 'Thinking…',
      roleUser: 'You', roleAssistant: 'Assistant',
      trimNotice: 'Some earlier conversation was not sent with this message',
      contextLimit: 'This message is too long; shorten it and try again',
      noKey: 'No API key configured. Set MINIMAX_API_KEY in the local .env file and restart',
      authFailed: 'Authentication failed: the API key is invalid or unauthorized',
      timeout: 'The model response timed out; please retry',
      upstreamInvalid: 'The model response was invalid',
      upstreamFailed: 'The model service is temporarily unavailable; please retry',
      payloadTooLarge: 'The request content is too large',
      network: 'Network error; please retry',
      generic: 'Sending failed; please retry'
    }
  };
  const codes = {
    CHAT_CONTEXT_LIMIT: 'contextLimit', NO_API_KEY: 'noKey',
    UPSTREAM_AUTH_FAILED: 'authFailed', UPSTREAM_TIMEOUT: 'timeout',
    UPSTREAM_INVALID: 'upstreamInvalid', UPSTREAM_FAILED: 'upstreamFailed',
    PAYLOAD_TOO_LARGE: 'payloadTooLarge', NETWORK: 'network'
  };
  const language = () => (app.language === 'en' ? 'en' : 'zh');
  const t = code => texts[language()][Object.hasOwn(codes, code) ? codes[code] : 'generic'];

  const history = [];          // {role:'user'|'assistant', content:string}, page memory only
  let sending = false;
  let trimNotice = false;      // re-inserted each time a send actually trims history

  const encoder = new TextEncoder();
  const byteLength = value => encoder.encode(value).byteLength;

  // Builds the complete request body {"messages":[...]} and measures its UTF-8 bytes.
  // Over-budget histories lose whole oldest rounds (user+assistant pairs) until the body
  // fits; the current user message is always kept. A single message that alone exceeds
  // the budget returns null so the caller can refuse to send without losing the text.
  function buildRequestBody(current) {
    let messages = [...history, current];
    const original = messages.length;
    let body = JSON.stringify({messages});
    while (byteLength(body) > CHAT_LIMIT && messages.length > 1) {
      const drop = messages[0].role === 'assistant' ? 1 : 2;
      if (messages.length - drop < 1) break;
      messages = messages.slice(drop);
      body = JSON.stringify({messages});
    }
    if (byteLength(body) > CHAT_LIMIT) return null;
    return {body, trimmed: messages.length < original};
  }

  function render() {
    const lang = language();
    list.textContent = '';
    if (trimNotice) {
      const notice = document.createElement('div');
      notice.className = 'chat-trim-notice';
      notice.textContent = texts[lang].trimNotice;
      list.appendChild(notice);
    }
    for (const message of history) {
      const bubble = document.createElement('div');
      bubble.className = 'chat-message';
      bubble.dataset.role = message.role;
      bubble.textContent = message.content;
      list.appendChild(bubble);
    }
    if (status.dataset.pending === 'true') status.textContent = texts[lang].pending;
    else if (status.dataset.code) status.textContent = t(status.dataset.code);
    else status.textContent = '';
    input.placeholder = texts[lang].placeholder;
    sendButton.textContent = texts[lang].send;
  }

  function setControls(disabled) {
    sending = disabled;
    input.disabled = disabled;
    sendButton.disabled = disabled || !input.value.trim();
    if (disabled) panel.setAttribute('aria-busy', 'true');
    else panel.removeAttribute('aria-busy');
  }

  async function sendCurrent() {
    const content = input.value;
    if (sending || !content.trim()) return;
    const token = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content');
    if (!token) { status.dataset.pending = 'false'; status.dataset.code = 'NETWORK'; render(); return; }
    const built = buildRequestBody({role: 'user', content});
    if (!built) {
      // A single over-limit message is refused without a request; the text stays editable.
      status.dataset.pending = 'false';
      status.dataset.code = 'CHAT_CONTEXT_LIMIT';
      render();
      return;
    }
    trimNotice = built.trimmed;
    status.dataset.code = '';
    status.dataset.pending = 'true';
    history.push({role: 'user', content});
    setControls(true);
    render();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CLIENT_TIMEOUT_MS);
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': token},
        body: built.body,
        signal: controller.signal
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || typeof payload?.reply !== 'string' || !payload.reply) {
        status.dataset.code = payload?.error?.code || 'NETWORK';
      } else {
        history.push({role: 'assistant', content: payload.reply});
        input.value = '';
        trimNotice = false;
        status.dataset.code = '';
      }
    } catch (error) {
      status.dataset.code = 'NETWORK';
    } finally {
      clearTimeout(timer);
      status.dataset.pending = 'false';
      setControls(false);
      render();
    }
  }

  sendButton.disabled = true;
  input.addEventListener('input', () => { sendButton.disabled = sending || !input.value.trim(); });
  input.addEventListener('keydown', event => {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendCurrent(); }
  });
  sendButton.addEventListener('click', sendCurrent);

  // Language switches re-render the chat UI alongside the rest of the page.
  const originalRenderLanguage = app.renderLanguage;
  app.renderLanguage = function () {
    if (typeof originalRenderLanguage === 'function') originalRenderLanguage.apply(this, arguments);
    render();
  };
  render();
})();
