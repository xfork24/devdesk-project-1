'use strict';
(() => {
  const app = window.welcomeTabs;
  if (!app) return;
  const $ = id => document.getElementById(id);
  const chatTab = $('chat-tab'), chatPanel = $('chat-panel');
  // Same pairing probe as screenshots.js: only bind when the markup wiring is intact.
  const wired = chatTab && chatPanel &&
    chatTab.getAttribute('aria-controls') === chatPanel.id &&
    chatPanel.getAttribute('aria-labelledby') === chatTab.id;
  if (!wired) return;
  const status = chatPanel.querySelector('[role="status"]');
  const list = $('chat-messages'), input = $('chat-input');
  const sendButton = $('chat-send'), heading = $('chat-heading');
  if (!status || !list || !input || !sendButton) return;

  // Four-tab model in display order; entries only join when their ARIA wiring matches.
  const tabs = [];
  for (const [buttonId, panelId, label] of [
    ['welcome-tab', 'welcome-panel', 'welcome'],
    ['screenshots-tab', 'screenshots-panel', 'screenshots'],
    ['chat-tab', 'chat-panel', 'chat'],
    ['about-tab', 'about-panel', 'about']
  ]) {
    const button = $(buttonId), panel = $(panelId);
    if (button && panel &&
        button.getAttribute('aria-controls') === panel.id &&
        panel.getAttribute('aria-labelledby') === button.id) {
      tabs.push({button, panel, label});
    }
  }
  const chat = tabs.find(tab => tab.label === 'chat');
  if (!chat) return;

  const messages = {
    zh: {
      chat: '聊天', heading: '聊天', send: '发送', input: '输入消息', history: '对话消息',
      waiting: '正在等待回复…',
      MISSING_API_KEY: '缺少 MINIMAX_API_KEY：请在项目根目录的 .env 中配置 MINIMAX_API_KEY 并重启后台，然后重试。',
      CHAT_INVALID_INPUT: '消息内容无效，请调整后重试。', CHAT_TIMEOUT: '回复超时，请重试。',
      CHAT_FAILED: '聊天请求失败，请稍后重试。', FORBIDDEN: '权限或访问被拒绝，请刷新页面后重试。',
      NETWORK: '连接失败，请确认本机后台已启动后重试。'
    },
    en: {
      chat: 'Chat', heading: 'Chat', send: 'Send', input: 'Type a message', history: 'Conversation',
      waiting: 'Waiting for reply…',
      MISSING_API_KEY: 'Missing MINIMAX_API_KEY: set MINIMAX_API_KEY in the project-root .env file, restart the backend, then retry.',
      CHAT_INVALID_INPUT: 'Invalid message content. Please adjust and retry.', CHAT_TIMEOUT: 'The reply timed out. Please retry.',
      CHAT_FAILED: 'Chat request failed. Please retry later.', FORBIDDEN: 'Permission or access denied. Refresh the page and retry.',
      NETWORK: 'Connection failed. Make sure the local backend is running and retry.'
    }
  };
  const t = key => messages[app.language][key] || messages[app.language].CHAT_FAILED;
  const fail = code => Object.assign(new Error(code), {code});

  // Conversation state: `history` is the single source of truth and only advances
  // after a successful round trip, so failures never leave half a reply behind.
  let history = [];
  let phase = 'idle'; // 'idle' | 'waiting' | 'error'
  let errorCode = '';
  let sending = false;
  let csrfToken = null, sessionPromise = null;

  function renderStatus() {
    status.textContent = phase === 'waiting' ? t('waiting') : phase === 'error' ? t(errorCode) : '';
  }
  function renderText() {
    if (heading) heading.textContent = t('heading');
    chatTab.textContent = t('chat');
    sendButton.textContent = t('send');
    input.setAttribute('aria-label', t('input'));
    list.setAttribute('aria-label', t('history'));
    renderStatus();
  }
  function appendMessage(role, content) {
    const node = document.createElement('div');
    node.className = 'chat-message ' + role;
    node.textContent = content;
    list.appendChild(node);
  }

  async function session() {
    if (csrfToken) return csrfToken;
    const embedded = document.querySelector('meta[name="csrf-token"]')?.content;
    if (embedded) return (csrfToken = embedded);
    if (!sessionPromise) sessionPromise = (async () => {
      const response = await fetch('/api/session', {credentials: 'same-origin'});
      const body = await response.json().catch(() => ({}));
      const token = body && (body.csrfToken || body.token);
      if (typeof token !== 'string' || !token) throw fail('FORBIDDEN');
      return (csrfToken = token);
    })().finally(() => { sessionPromise = null; });
    return sessionPromise;
  }

  const CHAT_TIMEOUT_MS = 60000;
  // Posts the full conversation and resolves with a non-empty reply string.
  // Only the {reply} field is read; raw upstream payloads never reach the DOM.
  async function chatRequest(conversation) {
    const token = await session();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
    let response;
    try {
      response = await fetch('/api/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': token},
        body: JSON.stringify(conversation),
        signal: controller.signal
      });
    } catch (error) {
      throw fail(controller.signal.aborted ? 'CHAT_TIMEOUT' : 'NETWORK');
    } finally { clearTimeout(timer); }
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const code = payload && payload.error && typeof payload.error.code === 'string' ? payload.error.code : '';
      throw fail(Object.hasOwn(messages.en, code) ? code : 'CHAT_FAILED');
    }
    const body = await response.json().catch(() => null);
    if (!body || typeof body.reply !== 'string' || !body.reply.trim()) throw fail('CHAT_FAILED');
    return body.reply;
  }

  async function send() {
    const text = input.value;
    if (sending || !text.trim()) return;
    sending = true;
    phase = 'waiting'; errorCode = '';
    sendButton.disabled = true;
    renderStatus();
    const pending = [...history, {role: 'user', content: text}];
    try {
      const reply = await chatRequest({messages: pending});
      history = [...pending, {role: 'assistant', content: reply}];
      appendMessage('user', text);
      appendMessage('assistant', reply);
      input.value = '';
      phase = 'idle';
    } catch (error) {
      phase = 'error';
      // Input is preserved so the same text can be resent after recovery.
      errorCode = Object.hasOwn(messages.en, error?.code) ? error.code : 'CHAT_FAILED';
    } finally {
      sending = false;
      sendButton.disabled = false;
      renderStatus();
    }
  }

  function activate(target) {
    app.closeGallery?.();
    for (const tab of tabs) {
      const selected = tab === target;
      tab.panel.hidden = !selected;
      tab.button.setAttribute('aria-selected', String(selected));
      tab.button.tabIndex = selected ? 0 : -1;
    }
    target.button.focus({preventScroll: true});
  }
  function leaveChat() {
    chat.panel.hidden = true;
    chat.button.setAttribute('aria-selected', 'false');
    chat.button.tabIndex = -1;
  }
  function keyboardTarget(from, key) {
    const at = tabs.indexOf(from);
    if (at < 0) return null;
    switch (key) {
      case 'ArrowLeft': return tabs[(at + tabs.length - 1) % tabs.length];
      case 'ArrowRight': return tabs[(at + 1) % tabs.length];
      case 'Home': return tabs[0];
      case 'End': return tabs[tabs.length - 1];
      default: return null;
    }
  }
  chat.button.addEventListener('click', () => activate(chat));
  chat.button.addEventListener('keydown', event => {
    const target = keyboardTarget(chat, event.key);
    if (!target) return;
    event.preventDefault();
    activate(target);
  });
  for (const tab of tabs) {
    if (tab === chat) continue;
    // Screenshots.js binds first (it loads earlier), so these run afterwards and
    // keep the chat panel in sync with the four-tab roving-tabindex model.
    tab.button.addEventListener('click', leaveChat);
    tab.button.addEventListener('keydown', event => {
      const target = keyboardTarget(tab, event.key);
      if (!target) return;
      event.preventDefault();
      activate(target);
    });
  }
  sendButton.addEventListener('click', send);

  // Join the shared language chain: existing labels re-render first, then chat text.
  const previousRender = app.renderLanguage;
  app.renderLanguage = () => {
    if (previousRender) previousRender();
    renderText();
  };
  renderText();
})();
