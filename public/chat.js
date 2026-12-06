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
  const status = $('chat-status');
  const list = $('chat-messages'), input = $('chat-input');
  const sendButton = $('chat-send'), heading = $('chat-heading');
  if (!status || !list || !input || !sendButton) return;

  // Chat provider configuration controls (Endpoint input, fetch button, model
  // select, dedicated status area). Optional: the live conversation keeps
  // working when the markup is absent.
  const provider = {
    input: $('chat-endpoint-input'), fetchButton: $('chat-fetch-models'),
    select: $('chat-model-select'), reset: $('chat-provider-reset'),
    statusNode: $('chat-provider-status'), activeNode: $('chat-provider-active'),
    endpointLabel: $('chat-endpoint-label'), modelLabel: $('chat-model-label')
  };
  const providerReady = provider.input && provider.fetchButton && provider.select &&
    provider.reset && provider.statusNode && provider.activeNode;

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
  // Dedicated bilingual copy for the provider configuration area; separate
  // from the send feedback in #chat-status.
  const providerMessages = {
    zh: {
      endpointLabel: '模型 Endpoint', modelLabel: '模型',
      fetchModels: '获取模型', resetProvider: '恢复默认',
      endpointInput: '模型服务商 API 基础 URL，例如 https://provider.example/v1',
      selectPlaceholder: '先获取模型', activeDefault: '默认（MiniMax）',
      activePrefix: '当前生效：',
      loadingModels: '正在获取模型…',
      emptyModels: '该 Endpoint 未返回模型，请检查地址后重试。',
      endpointInvalid: 'Endpoint 无效：请输入 API 基础 URL，例如 https://provider.example/v1。',
      endpointForbidden: '该私有或本机 Endpoint 未被允许：请由后台操作者配置 CHAT_ENDPOINT_ALLOW 后重试。',
      modelsTimeout: '获取模型超时，请重试。',
      modelsFailed: '获取模型失败，请稍后重试。',
      missingModel: '当前模型不在最新列表中，请重新选择或恢复默认。',
      saveFailed: '配置保存失败，当前生效配置未改变。',
      resetDone: '已恢复默认聊天配置。',
      NETWORK: '连接失败，请确认本机后台已启动后重试。'
    },
    en: {
      endpointLabel: 'Model endpoint', modelLabel: 'Model',
      fetchModels: 'Fetch models', resetProvider: 'Restore default',
      endpointInput: 'Provider API base URL, e.g. https://provider.example/v1',
      selectPlaceholder: 'Fetch models first', activeDefault: 'default (MiniMax)',
      activePrefix: 'Active: ',
      loadingModels: 'Fetching models…',
      emptyModels: 'This endpoint returned no models. Check the URL and retry.',
      endpointInvalid: 'Invalid endpoint: enter an API base URL such as https://provider.example/v1.',
      endpointForbidden: 'This private or loopback endpoint is not allowed: the backend operator must configure CHAT_ENDPOINT_ALLOW first.',
      modelsTimeout: 'Fetching models timed out. Please retry.',
      modelsFailed: 'Failed to fetch models. Please retry later.',
      missingModel: 'The current model is missing from the latest list. Choose again or restore the default.',
      saveFailed: 'Failed to save the configuration; the active configuration is unchanged.',
      resetDone: 'Default chat configuration restored.',
      NETWORK: 'Connection failed. Make sure the local backend is running and retry.'
    }
  };
  const providerText = key => providerMessages[app.language][key] || providerMessages[app.language].modelsFailed;
  const t = key => messages[app.language][key] || messages[app.language].CHAT_FAILED;
  const fail = code => Object.assign(new Error(code), {code});

  // Conversation state: `history` is the single source of truth and only advances
  // after a successful round trip, so failures never leave half a reply behind.
  let liveHistory = [];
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
    if (providerReady) renderProviderText();
    renderStatus();
    renderHistoryStatus();
  }
  function appendMessage(role, content) {
    const node = document.createElement('div');
    node.className = 'chat-message ' + role;
    node.textContent = content;
    list.appendChild(node);
  }

  async function session() {
    if (csrfToken) return csrfToken;
    // The token is provided as a plain attribute; read it as one so real
    // browsers and minimal DOM environments behave identically.
    const meta = document.querySelector('meta[name="csrf-token"]');
    const embedded = meta && (meta.getAttribute('content') || meta.content);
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

  // =====================================================================
  // Provider configuration: user-selected Endpoint + Model pair. The edited
  // input and the effective pairing are kept independent: editing never
  // changes the send target until a selection is committed (or the default
  // is restored). The versioned localStorage record is written atomically;
  // missing or damaged records fall back to the default behavior.
  // =====================================================================
  let activeProvider = null; // effective {endpoint, model} or null (default MiniMax)
  let savedEndpoint = '';    // last endpoint saved from a validated fetch click
  let listEndpoint = '';     // normalized endpoint that produced the current options
  let modelsRequest = 0;     // sequence token: only the newest request may update options
  let modelsAbort = null;    // AbortController of the in-flight list request
  let storageWarning = false;
  let providerNotice = '';

  function isLoopbackHostname(hostname) {
    const host = String(hostname).toLowerCase();
    return host === 'localhost' || host.endsWith('.localhost') ||
      host === '127.0.0.1' || host === '::1' || host === '[::1]';
  }
  // Client-side mirror of the server's endpoint rules: the fetch click only
  // reaches the backend once the URL is structurally valid, so invalid input
  // is corrected locally with no request sent.
  function normalizeEndpointInput(value) {
    if (typeof value !== 'string') return null;
    let url;
    try { url = new URL(value.trim()); } catch { return null; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (!url.hostname) return null;
    if (url.protocol === 'http:' && !isLoopbackHostname(url.hostname)) return null;
    if (url.username || url.password || url.search || url.hash) return null;
    const path = url.pathname.replace(/\/+$/, '');
    if (/(?:^|\/)(?:models|chat\/completions)$/i.test(path)) return null;
    return url.origin + path;
  }
  const PROVIDER_STORAGE_KEY = 'welcometabs.chat.provider';
  function readStoredProvider() {
    try {
      const raw = localStorage.getItem(PROVIDER_STORAGE_KEY);
      if (!raw) return null;
      const record = JSON.parse(raw);
      if (!record || typeof record !== 'object' || record.version !== 1) return null;
      const endpoint = typeof record.endpoint === 'string' ? record.endpoint : '';
      const active = record.active && typeof record.active === 'object' &&
        typeof record.active.endpoint === 'string' && record.active.endpoint &&
        typeof record.active.model === 'string' && record.active.model
        ? {endpoint: record.active.endpoint, model: record.active.model} : null;
      if (!endpoint && !active) return null;
      return {endpoint, active};
    } catch { return null; }
  }
  // One atomic write of the versioned record (endpoint + active pairing).
  function writeStoredProvider() {
    try {
      localStorage.setItem(PROVIDER_STORAGE_KEY, JSON.stringify({
        version: 1, endpoint: savedEndpoint, active: activeProvider
      }));
      storageWarning = false;
      return true;
    } catch { return false; }
  }
  function setSelectOptions(ids) {
    provider.select.textContent = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    provider.select.appendChild(placeholder);
    for (const id of ids) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = id;
      provider.select.appendChild(option);
    }
    provider.select.disabled = ids.length === 0 && !activeProvider;
  }
  function renderProviderActive() {
    provider.activeNode.textContent = providerText('activePrefix') +
      (activeProvider ? activeProvider.endpoint + ' · ' + activeProvider.model : providerText('activeDefault'));
  }
  function renderProviderStatus() {
    provider.statusNode.textContent = storageWarning ? providerText('saveFailed')
      : (providerNotice ? providerText(providerNotice) : '');
  }
  function renderProviderControls() {
    provider.reset.hidden = !activeProvider && !savedEndpoint;
    renderProviderActive();
  }
  function renderProviderText() {
    provider.endpointLabel.textContent = providerText('endpointLabel');
    provider.modelLabel.textContent = providerText('modelLabel');
    provider.fetchButton.textContent = providerText('fetchModels');
    provider.reset.textContent = providerText('resetProvider');
    provider.input.setAttribute('aria-label', providerText('endpointInput'));
    const placeholderOption = provider.select.querySelector('option[value=""]');
    if (placeholderOption) placeholderOption.textContent = providerText('selectPlaceholder');
    renderProviderStatus();
    renderProviderControls();
  }
  // POSTs {endpoint} with the session cookie and CSRF token; resolves with the
  // normalized {endpoint, models} payload or throws a provider error code.
  async function providerRequest(endpoint, controller) {
    const token = await session();
    const timer = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
    let response;
    try {
      response = await fetch('/api/chat/models', {
        method: 'POST', credentials: 'same-origin',
        headers: {'Content-Type': 'application/json', 'X-CSRF-Token': token},
        body: JSON.stringify({endpoint}), signal: controller.signal
      });
    } catch (error) {
      throw fail(controller.signal.aborted ? 'CHAT_TIMEOUT' : 'NETWORK');
    } finally { clearTimeout(timer); }
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const code = payload && payload.error && typeof payload.error.code === 'string' ? payload.error.code : '';
      throw fail(providerNoticeFor(code));
    }
    const body = await response.json().catch(() => null);
    if (!body || typeof body.endpoint !== 'string' || !body.endpoint || !Array.isArray(body.models)) throw fail('CHAT_LIST_FAILED');
    return body;
  }
  // Maps server error codes and synthetic fetch failures to notice keys.
  function providerNoticeFor(code) {
    if (code === 'CHAT_TIMEOUT') return 'modelsTimeout';
    if (code === 'CHAT_INVALID_ENDPOINT' || code === 'CHAT_INVALID_INPUT') return 'endpointInvalid';
    if (code === 'CHAT_ENDPOINT_FORBIDDEN') return 'endpointForbidden';
    if (code === 'NETWORK') return 'NETWORK';
    return 'modelsFailed';
  }
  function applyModelList(endpoint, models) {
    listEndpoint = endpoint;
    const ids = [], seen = new Set();
    for (const item of models) {
      const id = item && typeof item === 'object' && typeof item.id === 'string' ? item.id : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    if (ids.length === 0) {
      // Empty lists are visible and retryable; the committed pairing stays.
      setSelectOptions(activeProvider && activeProvider.endpoint === endpoint ? [activeProvider.model] : []);
      providerNotice = 'emptyModels';
      renderProviderStatus();
      renderProviderControls();
      return;
    }
    providerNotice = '';
    if (activeProvider && activeProvider.endpoint === endpoint) {
      if (!ids.includes(activeProvider.model)) {
        // Keep the committed pairing visible and prompt for a new choice.
        ids.push(activeProvider.model);
        providerNotice = 'missingModel';
      }
      setSelectOptions(ids);
      provider.select.value = activeProvider.model;
    } else {
      setSelectOptions(ids);
      provider.select.selectedIndex = 0;
    }
    renderProviderStatus();
    renderProviderControls();
  }
  async function fetchModels() {
    const normalized = normalizeEndpointInput(provider.input.value);
    if (!normalized) {
      // Correctable failure: the input is preserved and nothing is sent.
      providerNotice = 'endpointInvalid';
      renderProviderStatus();
      return;
    }
    savedEndpoint = normalized;
    if (!writeStoredProvider()) {
      storageWarning = true;
      renderProviderStatus();
    }
    renderProviderControls();
    const token = ++modelsRequest;
    if (modelsAbort) modelsAbort.abort();
    const controller = new AbortController();
    modelsAbort = controller;
    providerNotice = 'loadingModels';
    renderProviderStatus();
    try {
      const payload = await providerRequest(normalized, controller);
      if (token !== modelsRequest) return; // superseded meanwhile
      modelsAbort = null;
      // Only the newest response matching the current input updates options.
      if (normalizeEndpointInput(provider.input.value) !== payload.endpoint) {
        providerNotice = '';
        renderProviderStatus();
        return;
      }
      applyModelList(payload.endpoint, payload.models);
    } catch (error) {
      if (token !== modelsRequest) return; // superseded or aborted
      modelsAbort = null;
      providerNotice = error && error.code && providerMessages[app.language][error.code] ? error.code : 'modelsFailed';
      renderProviderStatus();
      renderProviderControls();
    }
  }
  function onModelSelected() {
    const model = provider.select.value;
    if (!model || !listEndpoint) return;
    const previous = activeProvider;
    const next = {endpoint: listEndpoint, model};
    if (previous && previous.endpoint === next.endpoint && previous.model === next.model) return;
    activeProvider = next;
    if (writeStoredProvider()) {
      providerNotice = '';
    } else {
      // Save failed: revert the visible selection to the still-effective pairing.
      activeProvider = previous;
      if (previous && previous.endpoint === listEndpoint) provider.select.value = previous.model;
      else provider.select.selectedIndex = 0;
      storageWarning = true;
      renderProviderStatus();
    }
    renderProviderControls();
  }
  function resetProvider() {
    modelsRequest++;
    if (modelsAbort) { modelsAbort.abort(); modelsAbort = null; }
    activeProvider = null;
    savedEndpoint = '';
    listEndpoint = '';
    provider.input.value = '';
    setSelectOptions([]);
    try { localStorage.removeItem(PROVIDER_STORAGE_KEY); storageWarning = false; }
    catch { storageWarning = true; }
    providerNotice = 'resetDone';
    renderProviderStatus();
    renderProviderControls();
  }
  function restoreProvider() {
    const stored = readStoredProvider();
    if (stored) {
      savedEndpoint = stored.endpoint;
      activeProvider = stored.active;
      if (savedEndpoint) provider.input.value = savedEndpoint;
    }
    // The committed model stays visible across refreshes, even before the
    // list is fetched again.
    setSelectOptions(activeProvider ? [activeProvider.model] : []);
    if (activeProvider) provider.select.value = activeProvider.model;
    renderProviderStatus();
    renderProviderControls();
  }
  if (providerReady) {
    provider.fetchButton.addEventListener('click', fetchModels);
    provider.select.addEventListener('change', onModelSelected);
    provider.reset.addEventListener('click', resetProvider);
    // Editing invalidates the in-flight request, which is bound to the input
    // at initiation; the committed pairing keeps applying until a selection
    // or an explicit restore.
    provider.input.addEventListener('input', () => {
      if (modelsAbort) { modelsAbort.abort(); modelsAbort = null; }
      modelsRequest++;
      providerNotice = '';
      renderProviderStatus();
    });
    restoreProvider();
  }

  // Archive bookkeeping: one turnId per successful round, reused while a write is
  // retried, so a retry can never store the same conversation twice.
  let lastRecordedAt = 0, archiveChain = Promise.resolve();
  const failedArchive = new Map(); // turnId -> record whose write failed; retried later
  function newTurnId() {
    return 'chat-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  }
  function nextRecordedAt() {
    lastRecordedAt = Math.max(Date.now(), lastRecordedAt + 1);
    return lastRecordedAt;
  }
  function archiveTurn(inputText, reply) {
    enqueueArchive({turnId: newTurnId(), recordedAt: nextRecordedAt(), input: inputText, reply});
  }
  function enqueueArchive(record) {
    failedArchive.delete(record.turnId);
    archiveChain = archiveChain.then(() => appendTurn(record)).then(() => {
      if (failedArchive.size === 0) view.saveFailed = false;
      // While a read is in flight the merge waits for that read's settle
      // point; an idle open view merges the finished round immediately so the
      // open history follows the live conversation without re-entering the tab.
      if (view.busy) view.tailMergeQueued = true;
      else mergeTail();
      renderHistoryStatus();
    }, () => {
      // Left column already succeeded; keep the record for a later retry and say so.
      failedArchive.set(record.turnId, record);
      view.saveFailed = true;
      renderHistoryStatus();
    });
    return archiveChain;
  }
  async function send() {
    const text = input.value;
    if (sending || !text.trim()) return;
    sending = true;
    phase = 'waiting'; errorCode = '';
    sendButton.disabled = true;
    renderStatus();
    const pending = [...liveHistory, {role: 'user', content: text}];
    // The effective pairing is fixed for this round: later edits or selections
    // only affect the next send.
    const roundProvider = providerReady ? activeProvider : null;
    try {
      const request = roundProvider
        ? {messages: pending, provider: {endpoint: roundProvider.endpoint, model: roundProvider.model}}
        : {messages: pending};
      const reply = await chatRequest(request);
      liveHistory = [...pending, {role: 'assistant', content: reply}];
      appendMessage('user', text);
      appendMessage('assistant', reply);
      input.value = '';
      phase = 'idle';
      // Success boundary: archive the finished round for the local history area.
      archiveTurn(text, reply);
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
    if (target === chat) openHistory();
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

  // =====================================================================
  // Local chat history (right column): IndexedDB v1, one record per finished
  // round {seq, turnId, recordedAt, input, reply}. Read-only paging for the
  // view; writes happen only through the archive path above.
  // =====================================================================
  const HISTORY_DB = 'welcometabs-chat-history';
  const HISTORY_STORE = 'turns';
  const HISTORY_VERSION = 1;
  const PAGE_LIMIT = 10;       // whole turns per page (up to 20 bubbles)
  const PEEK_LIMIT = 11;       // read one extra record to detect an older page
  const TOP_THRESHOLD = 100;   // CSS px from the top that triggers the next page

  // An empty store and a read-out store stay silent by design: only loading,
  // read errors and save failures produce status text.
  const historyText = {
    zh: {
      label: '聊天历史', loading: '加载中…',
      readError: '聊天历史读取失败', retry: '重试', saveFailed: '聊天历史保存失败，重新进入聊天时将自动重试。',
      user: '用户消息', model: '模型回复'
    },
    en: {
      label: 'Chat history', loading: 'Loading history…',
      readError: 'Failed to load chat history', retry: 'Retry', saveFailed: 'Failed to save chat history; it will retry next time you open Chat.',
      user: 'User message', model: 'Model reply'
    }
  };

  let dbPromise = null, dbHandle = null;
  function openHistoryDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let request;
      try {
        request = indexedDB.open(HISTORY_DB, HISTORY_VERSION);
      } catch (error) {
        dbPromise = null;
        reject(fail('CHAT_FAILED'));
        return;
      }
      request.onupgradeneeded = event => {
        // Real browsers expose the database handle here; minimal harnesses may
        // invoke the callback before assigning result, so create only when present.
        const db = event.target.result;
        if (db && !db.objectStoreNames.contains(HISTORY_STORE)) {
          const store = db.createObjectStore(HISTORY_STORE, {keyPath: 'seq', autoIncrement: true});
          store.createIndex('by_seq', 'seq', {unique: true});
        }
      };
      request.onsuccess = () => { dbHandle = request.result; resolve(request.result); };
      request.onerror = () => { dbPromise = null; dbHandle = null; reject(fail('CHAT_FAILED')); };
      // Another tab holds the connection: surface a retryable state instead of hanging.
      request.onblocked = () => { dbPromise = null; dbHandle = null; reject(fail('CHAT_FAILED')); };
    });
    return dbPromise;
  }

  // Read one page of whole turns ending at `before` (exclusive). The newest page
  // is read when `before` is omitted. One extra record is fetched so the caller
  // can tell whether an older page still exists; null means exhausted. The
  // completion callback runs synchronously inside the final cursor delivery so
  // callers observe a consistent state in the same tick as the data.
  function readPageCb(options, onDone) {
    const limit = Number.isInteger(options.limit) && options.limit > 0 ? options.limit : PAGE_LIMIT;
    const start = db => {
      let range = null;
      if (options.before != null) {
        try {
          range = IDBKeyRange.upperBound(options.before, true);
        } catch (error) {
          onDone(fail('CHAT_FAILED'));
          return;
        }
      }
      const tx = db.transaction(HISTORY_STORE, 'readonly');
      const request = tx.objectStore(HISTORY_STORE).index('by_seq').openCursor(range, 'prev');
      const collected = [];
      const finish = error => {
        if (error) {
          onDone(error);
          return;
        }
        // seq is handed out by the serial write path, so seq order is the
        // archive order. Keeping each page a contiguous seq range also keeps
        // the exclusive cursor exact: nextBefore is the smallest loaded seq,
        // so no record can ever fall between two pages. The archiver stamps
        // recordedAt monotonically non-decreasing, so this order is the
        // chronological order with seq breaking any same-time ties.
        const turns = collected.slice(0, limit).sort((a, b) => a.seq - b.seq);
        onDone({turns, nextBefore: collected.length > limit ? turns[0].seq : null});
      };
      request.onsuccess = event => {
        const cursor = event.target.result;
        if (cursor && collected.length < limit + 1) {
          collected.push(cursor.value);
          cursor.continue();
          return;
        }
        finish(null);
      };
      request.onerror = event => finish((event.target && event.target.error) || fail('CHAT_FAILED'));
    };
    // With a cached connection the exclusive cursor is issued in the same tick
    // as the triggering scroll; a fresh open resolves through its own events.
    if (dbHandle) start(dbHandle);
    else openHistoryDb().then(start, () => onDone(fail('CHAT_FAILED')));
  }
  function readPage(options = {}) {
    return new Promise((resolve, reject) => {
      readPageCb(options, page => {
        if (page instanceof Error) reject(page);
        else resolve(page);
      });
    });
  }

  // Turns newer than afterSeq, in ascending order; used to merge rounds that
  // were archived elsewhere (or earlier) into the open view.
  async function readNewerThan(afterSeq) {
    const db = await openHistoryDb();
    return await new Promise((resolve, reject) => {
      let range = null;
      try { range = IDBKeyRange.lowerBound(afterSeq, true); } catch (error) { reject(fail('CHAT_FAILED')); return; }
      const tx = db.transaction(HISTORY_STORE, 'readonly');
      const request = tx.objectStore(HISTORY_STORE).index('by_seq').openCursor(range, 'next');
      const collected = [];
      request.onsuccess = event => {
        const cursor = event.target.result;
        if (cursor) {
          collected.push(cursor.value);
          cursor.continue();
          return;
        }
        resolve(collected);
      };
      request.onerror = event => reject((event.target && event.target.error) || fail('CHAT_FAILED'));
    });
  }

  // Append one finished round inside a single readwrite transaction. A brand-new
  // record is only confirmed once the transaction completes, and a repeated
  // turnId is a no-op confirmed at the lookup, so retries stay idempotent.
  function appendTurn(turn) {
    if (!turn || typeof turn.turnId !== 'string' || !turn.turnId) {
      return Promise.reject(fail('CHAT_FAILED'));
    }
    return openHistoryDb().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction(HISTORY_STORE, 'readwrite');
      const store = tx.objectStore(HISTORY_STORE);
      let settled = false;
      const finish = () => { if (!settled) { settled = true; resolve(); } };
      const abort = error => { if (!settled) { settled = true; reject(error || fail('CHAT_FAILED')); } };
      tx.oncomplete = finish;
      tx.onerror = event => abort((event.target && event.target.error) || fail('CHAT_FAILED'));
      tx.onabort = () => abort(fail('CHAT_FAILED'));
      const lookup = store.getAll();
      lookup.onsuccess = () => {
        const duplicate = (lookup.result || []).some(record => record && record.turnId === turn.turnId);
        if (duplicate) {
          // Nothing left to write; the earlier transaction already stored it.
          finish();
          return;
        }
        store.add({turnId: turn.turnId, recordedAt: turn.recordedAt, input: turn.input, reply: turn.reply});
      };
      lookup.onerror = event => abort((event.target && event.target.error) || fail('CHAT_FAILED'));
    }));
  }

  // ---- history view state -------------------------------------------------
  const view = {
    container: null, statusSlot: null, retryButton: null,
    opened: false, busy: false, tailing: false,
    state: 'idle', // 'idle' | 'ready' | 'exhausted' | 'empty' | 'error'
    cursor: null,   // exclusive upper seq bound for the next older page
    maxSeq: 0,      // newest seq currently rendered
    saveFailed: false,
    scrollQueued: false,    // an upward scroll arrived while a read was in flight
    tailMergeQueued: false  // a round was archived while a read was in flight
  };

  function ensureHistoryDom() {
    if (view.container || !document.createElement) return;
    const container = document.createElement('div');
    container.id = 'chat-history';
    container.setAttribute('data-chat-history', '');
    container.setAttribute('role', 'log');
    container.setAttribute('aria-label', historyText[app.language].label);
    container.setAttribute('aria-busy', 'false');
    container.tabIndex = 0;
    const slot = document.createElement('p');
    // index.html reserves the #chat-history-status rules (normal document flow
    // with a constant height); they only take effect when the element carries
    // that id. Without it, status-text toggles resize the slot and shift
    // bubbles around the prepend compensation, breaking anchor stability.
    slot.id = 'chat-history-status';
    slot.setAttribute('data-chat-history-status', '');
    slot.setAttribute('role', 'status');
    slot.setAttribute('aria-live', 'polite');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.setAttribute('data-chat-history-retry', '');
    retry.hidden = true;
    container.appendChild(slot);
    container.appendChild(retry);
    // The history column follows the live chat controls inside the same panel.
    chatPanel.appendChild(container);
    view.container = container;
    view.statusSlot = slot;
    view.retryButton = retry;
    container.addEventListener('scroll', onHistoryScroll);
    retry.addEventListener('click', () => { if (!view.busy) loadOlderPage(); });
  }

  function renderHistoryStatus() {
    if (!view.statusSlot) return;
    const text = historyText[app.language];
    // 'empty' and 'exhausted' remain internal read-control states only; once
    // loading has settled they render no text, so the slot stays an ordinary,
    // reserved blank line instead of a persistent placeholder.
    let message = '';
    if (view.busy) message = text.loading;
    else if (view.state === 'error') message = text.readError;
    else if (view.saveFailed) message = text.saveFailed;
    view.statusSlot.textContent = message;
    view.retryButton.hidden = view.state !== 'error';
    view.retryButton.textContent = text.retry;
    view.container.setAttribute('aria-label', text.label);
    view.container.setAttribute('aria-busy', view.busy ? 'true' : 'false');
  }

  function appendHistoryBubble(role, content) {
    const node = makeHistoryBubble(role, content);
    view.container.appendChild(node);
    return node;
  }

  function renderTurnTail(record) {
    appendHistoryBubble('user', record.input);
    appendHistoryBubble('model', record.reply);
    if (Number.isFinite(record.seq) && record.seq > view.maxSeq) view.maxSeq = record.seq;
  }

  // Prepend whole turns: every older record goes before the earliest loaded
  // bubble, so store order is preserved no matter where the user is looking.
  // A currently visible bubble serves only as the position anchor for the
  // single scrollTop compensation applied after insertion.
  function prependTurns(records) {
    const container = view.container;
    const existing = container.querySelectorAll('.history-bubble');
    const firstLoaded = existing[0] || null;
    let anchor = null, anchorTop = 0;
    if (existing.length) {
      const containerTop = container.getBoundingClientRect().top;
      for (const node of existing) {
        if (node.getBoundingClientRect().bottom > containerTop) { anchor = node; break; }
      }
      if (!anchor) anchor = existing[existing.length - 1];
      anchorTop = anchor.getBoundingClientRect().top;
    }
    const created = [];
    for (const record of records) {
      const userNode = makeHistoryBubble('user', record.input);
      const modelNode = makeHistoryBubble('model', record.reply);
      if (firstLoaded) {
        container.insertBefore(userNode, firstLoaded);
        container.insertBefore(modelNode, firstLoaded);
      } else {
        container.appendChild(userNode);
        container.appendChild(modelNode);
      }
      created.push(userNode, modelNode);
      if (Number.isFinite(record.seq) && record.seq > view.maxSeq) view.maxSeq = record.seq;
    }
    if (anchor) {
      const delta = anchor.getBoundingClientRect().top - anchorTop;
      if (delta) scrollTo(container, container.scrollTop + delta);
    }
    return created;
  }
  function makeHistoryBubble(role, content) {
    const node = document.createElement('div');
    node.className = 'history-bubble ' + (role === 'user' ? 'history-user' : 'history-model');
    node.setAttribute('aria-label', role === 'user' ? historyText[app.language].user : historyText[app.language].model);
    node.textContent = content;
    return node;
  }

  // Programmatic scroll writes (initial bottom anchoring and prepend
  // compensation) must not look like upward user scrolling on platforms where
  // they raise scroll events.
  function scrollTo(container, value) {
    view.suppressScroll = true;
    container.scrollTop = value;
    setTimeout(() => { view.suppressScroll = false; }, 0);
  }
  function scrollToBottom() {
    scrollTo(view.container, view.container.scrollHeight - view.container.clientHeight);
  }

  // True once the rendered content already overflows the container: the
  // scroll range that hands further loading over to upward user scrolling.
  function historyHasScrollRoom() {
    return view.container.scrollHeight > view.container.clientHeight;
  }

  // The first batch may end above a tall viewport; top up with whole pages
  // only while that viewport cannot scroll yet, and stop for good the moment
  // the scroll range forms or the data is exhausted, so a scrollable history
  // always opens on just the most recent page instead of pre-reading older
  // turns. Loads stay serialized so the exclusive cursor is never sampled
  // twice.
  async function fillViewport() {
    for (;;) {
      const page = await readPage({before: view.cursor});
      if (!page.turns.length) break;
      prependTurns(page.turns);
      const exhausted = page.nextBefore == null;
      view.cursor = exhausted ? page.turns[0].seq : page.nextBefore;
      scrollToBottom();
      if (exhausted) {
        view.state = 'exhausted';
        break;
      }
      if (historyHasScrollRoom()) break;
    }
  }

  async function openHistory() {
    ensureHistoryDom();
    if (view.opened) { mergeTail(); return; }
    view.opened = true;
    view.busy = true;
    renderHistoryStatus();
    try {
      const first = await readPage({});
      if (!first.turns.length) {
        view.state = 'empty';
      } else {
        for (const record of first.turns) renderTurnTail(record);
        view.cursor = first.nextBefore != null ? first.nextBefore : first.turns[0].seq;
        scrollToBottom();
        if (first.nextBefore == null) {
          view.state = 'exhausted';
        } else {
          view.state = 'ready';
          // Only top up while the recent page cannot scroll yet; once the
          // scroll range exists, older turns load exclusively through upward
          // user scrolling, never ahead of it.
          if (!historyHasScrollRoom()) await fillViewport();
        }
      }
    } catch (error) {
      view.state = 'error';
    } finally {
      view.busy = false;
      renderHistoryStatus();
      flushFailedArchive();
      mergeArchivedTailIfDue();
    }
  }

  // Rounds archived while the view was closed (or on another tab of the same
  // page) are merged by seq; duplicates are impossible because seq is the key.
  // The loop re-reads until the tail is drained, so rounds completing while a
  // merge is in flight join in the same pass instead of waiting for the next
  // trigger.
  async function mergeTail() {
    if (!view.opened || view.tailing) return;
    view.tailing = true;
    try {
      for (;;) {
        const newer = await readNewerThan(view.maxSeq);
        if (!newer.length) break;
        // A user reading the newest message follows it to the bottom; one
        // positioned in older pages keeps the current viewport untouched.
        const follow = view.container.scrollTop + view.container.clientHeight >=
          view.container.scrollHeight - 1;
        for (const record of newer) renderTurnTail(record);
        if (follow) scrollToBottom();
      }
    } catch (error) {
      // Keep the current view; the next entry retries the merge.
    } finally {
      view.tailing = false;
      flushFailedArchive();
    }
  }

  // Persist rounds whose write failed earlier, reusing their turnId.
  function flushFailedArchive() {
    for (const record of [...failedArchive.values()]) enqueueArchive(record);
  }

  function onHistoryScroll() {
    const container = view.container;
    if (view.suppressScroll) return;
    if (!view.opened) return;
    if (view.state === 'empty' || view.state === 'exhausted' || view.state === 'error') return;
    if (container.scrollTop > TOP_THRESHOLD) return;
    // One paged read at a time; an upward scroll during a read is remembered
    // and answered once that read settles.
    if (view.busy) { view.scrollQueued = true; return; }
    loadOlderPage();
  }

  // One paged read at a time; on failure the loaded list and the exclusive
  // cursor are kept so the retry continues from the same boundary.
  function loadOlderPage() {
    if (view.busy || view.cursor == null) return;
    if (view.state === 'empty' || view.state === 'exhausted') return;
    view.busy = true;
    renderHistoryStatus();
    readPageCb({before: view.cursor}, page => {
      view.busy = false;
      if (page instanceof Error) {
        view.state = 'error';
      } else if (!page.turns.length) {
        // Nothing exists below the exclusive boundary: the store is exhausted.
        view.state = 'exhausted';
      } else {
        prependTurns(page.turns);
        if (page.nextBefore == null) {
          // A null boundary behind a loaded page also ends the store.
          view.state = 'exhausted';
          view.cursor = page.turns[0].seq;
        } else {
          view.cursor = page.nextBefore;
        }
      }
      renderHistoryStatus();
      runQueuedFollowUp();
      mergeArchivedTailIfDue();
    });
  }

  // Answer a scroll that arrived while a page was in flight: keep paging when
  // more data may exist, otherwise re-check the boundary once more without
  // flipping the busy state, so no second read ever runs concurrently.
  function runQueuedFollowUp() {
    if (!view.scrollQueued) return;
    view.scrollQueued = false;
    if (view.state === 'ready') loadOlderPage();
    else if (view.state === 'exhausted') verifyExhausted();
  }

  function verifyExhausted() {
    readPageCb({before: view.cursor}, page => {
      if (page instanceof Error) return;
      if (page.turns.length) {
        prependTurns(page.turns);
        if (page.nextBefore == null) {
          view.state = 'exhausted';
          view.cursor = page.turns[0].seq;
        } else {
          view.state = 'ready';
          view.cursor = page.nextBefore;
        }
        renderHistoryStatus();
      }
    });
  }

  // Rounds archived while the initial load or a page read was in flight are
  // merged once that read has settled.
  function mergeArchivedTailIfDue() {
    if (!view.tailMergeQueued || view.busy) return;
    view.tailMergeQueued = false;
    mergeTail();
  }

  // Public surface for tests and sibling scripts; both calls are read/write
  // primitives around the same store the view uses.
  app.chatHistory = {readPage, appendTurn};

  // Join the shared language chain: existing labels re-render first, then chat
  // text and the history status follow in the same pass.
  const previousRender = app.renderLanguage;
  app.renderLanguage = () => {
    if (previousRender) previousRender();
    renderText();
  };
  renderText();
})();
