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

  // Chat provider configuration controls (provider select, masked key input,
  // list button, model select, dedicated status area). Optional: the live
  // conversation keeps working when the markup is absent.
  const provider = {
    select: $('chat-provider-select'), keyInput: $('chat-api-key-input'),
    fetchButton: $('chat-fetch-models'), modelSelect: $('chat-model-select'),
    reset: $('chat-provider-reset'),
    statusNode: $('chat-provider-status'), activeNode: $('chat-provider-active'),
    hintNode: $('chat-api-key-hint'),
    providerLabel: $('chat-provider-select-label'), keyLabel: $('chat-api-key-label'),
    modelLabel: $('chat-model-label')
  };
  const providerReady = provider.select && provider.keyInput && provider.fetchButton &&
    provider.modelSelect && provider.reset && provider.statusNode && provider.activeNode;

  // Four-tab model in display order; entries only join when their ARIA wiring matches.
  const tabs = [];
  for (const [buttonId, panelId, label] of [
    ['welcome-tab', 'welcome-panel', 'welcome'],
    ['screenshots-tab', 'screenshots-panel', 'screenshots'],
    ['chat-tab', 'chat-panel', 'chat'],
    ['game-tab', 'game-panel', 'game'],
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
      chat: '聊天', game: '游戏', heading: '聊天', send: '发送', input: '输入消息', history: '对话消息',
      waiting: '正在等待回复…',
      MISSING_API_KEY: '缺少 MINIMAX_API_KEY：请在项目根目录的 .env 中配置 MINIMAX_API_KEY 并重启后台，然后重试。',
      CHAT_INVALID_INPUT: '消息内容无效，请调整后重试。', CHAT_TIMEOUT: '回复超时，请重试。',
      CHAT_FAILED: '聊天请求失败，请稍后重试。', CHAT_AUTH_FAILED: '所选服务商拒绝了 API Key：请检查 Key 或重新配置后重试。',
      FORBIDDEN: '权限或访问被拒绝，请刷新页面后重试。',
      NETWORK: '连接失败，请确认本机后台已启动后重试。'
    },
    en: {
      chat: 'Chat', game: 'Game', heading: 'Chat', send: 'Send', input: 'Type a message', history: 'Conversation',
      waiting: 'Waiting for reply…',
      MISSING_API_KEY: 'Missing MINIMAX_API_KEY: set MINIMAX_API_KEY in the project-root .env file, restart the backend, then retry.',
      CHAT_INVALID_INPUT: 'Invalid message content. Please adjust and retry.', CHAT_TIMEOUT: 'The reply timed out. Please retry.',
      CHAT_FAILED: 'Chat request failed. Please retry later.', CHAT_AUTH_FAILED: 'The selected provider rejected the API key. Check the key or reconfigure and retry.',
      FORBIDDEN: 'Permission or access denied. Refresh the page and retry.',
      NETWORK: 'Connection failed. Make sure the local backend is running and retry.'
    }
  };
  // Dedicated bilingual copy for the provider configuration area; separate
  // from the send feedback in #chat-status.
  const providerMessages = {
    zh: {
      providerLabel: '服务商', keyLabel: 'API Key', modelLabel: '模型',
      fetchModels: '列出模型', resetProvider: '清除配置',
      keyInput: '所选服务商的 API Key，仅保存在当前页面内存中',
      providerPlaceholder: '请选择服务商', modelPlaceholder: '先列出模型',
      keyHint: 'API Key 仅保存在当前页面内存中，刷新后需重新输入。',
      activeDefault: '默认（MiniMax）', activePrefix: '当前生效：',
      loadingModels: '正在列出模型…',
      emptyModels: '该服务商未返回模型，可重试或更换服务商。',
      keyRequired: '请先选择服务商并输入 API Key，再列出模型。',
      CHAT_AUTH_FAILED: 'API Key 未通过所选服务商校验：请检查 Key 后重试。',
      modelsTimeout: '列出模型超时，请重试。',
      modelsFailed: '列出模型失败，请稍后重试。',
      missingModel: '当前生效模型不在最新列表中，已保留该配置，可重新选择。',
      resetDone: '已清除配置，恢复默认聊天。',
      needConfig: '请先选择服务商、输入 API Key 并列出模型，选择模型后再发送。',
      NETWORK: '连接失败，请确认本机后台已启动后重试。'
    },
    en: {
      providerLabel: 'Provider', keyLabel: 'API Key', modelLabel: 'Model',
      fetchModels: 'List models', resetProvider: 'Clear configuration',
      keyInput: 'API key of the selected provider, kept in this page\'s memory only',
      providerPlaceholder: 'Select a provider', modelPlaceholder: 'List models first',
      keyHint: 'The API key stays in this page\'s memory only; re-enter it after a refresh.',
      activeDefault: 'default (MiniMax)', activePrefix: 'Active: ',
      loadingModels: 'Listing models…',
      emptyModels: 'This provider returned no models. Retry or switch providers.',
      keyRequired: 'Select a provider and enter an API key before listing models.',
      CHAT_AUTH_FAILED: 'The API key was rejected by the selected provider. Check the key and retry.',
      modelsTimeout: 'Listing models timed out. Please retry.',
      modelsFailed: 'Failed to list models. Please retry later.',
      missingModel: 'The active model is missing from the latest list; the configuration is kept, choose again.',
      resetDone: 'Configuration cleared; chat uses the default provider again.',
      needConfig: 'Select a provider, enter the API key, list models and choose one before sending.',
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
    const gameTab = tabs.find(tab => tab.label === 'game');
    if (gameTab) gameTab.button.textContent = t('game');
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
  // A selected provider adds its page-memory key as the Authorization header.
  async function chatRequest(conversation, apiKey) {
    const token = await session();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
    let response;
    try {
      response = await fetch('/api/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': token,
          ...(apiKey ? {'Authorization': `Bearer ${apiKey}`} : {})
        },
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
  // Provider configuration: fixed China providers, page-memory key. The
  // edited draft {providerId, apiKey} and the effective configuration are
  // kept independent: editing never changes the send target until a model is
  // chosen from the current candidate list. Candidates bind to the exact
  // request snapshot they were fetched with; provider switches, key edits,
  // refetches and clears cancel the in-flight request and invalidate its
  // callbacks. Nothing is persisted: the API key lives only in this page's
  // memory, and deprecated selection records from previous versions are
  // ignored at startup.
  // =====================================================================
  const PROVIDER_NAMES = {
    'zhipu-cn': {zh: '智谱中国', en: 'Zhipu China'},
    'minimax-cn': {zh: 'MiniMax 中国', en: 'MiniMax China'}
  };
  let activeProvider = null; // effective {providerId, model, apiKey} or null (default MiniMax)
  let listSnapshot = null;   // {providerId, apiKey} behind the current candidate list
  let modelsRequest = 0;     // sequence token: only the newest request may update options
  let modelsAbort = null;    // AbortController of the in-flight list request
  let providerNotice = '';

  function providerName(providerId) {
    const names = PROVIDER_NAMES[providerId];
    return names ? names[app.language === 'en' ? 'en' : 'zh'] : String(providerId || '');
  }

  function setModelOptions(ids) {
    provider.modelSelect.textContent = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    provider.modelSelect.appendChild(placeholder);
    for (const id of ids) {
      const option = document.createElement('option');
      option.value = id;
      option.textContent = id;
      provider.modelSelect.appendChild(option);
    }
    provider.modelSelect.disabled = ids.length === 0;
  }

  function clearCandidates() {
    listSnapshot = null;
    setModelOptions([]);
  }

  function renderProviderActive() {
    provider.activeNode.textContent = providerText('activePrefix') +
      (activeProvider ? providerName(activeProvider.providerId) + ' · ' + activeProvider.model : providerText('activeDefault'));
  }

  function renderProviderStatus() {
    provider.statusNode.textContent = providerNotice ? providerText(providerNotice) : '';
  }

  function renderProviderControls() {
    const hasProvider = Boolean(provider.select.value);
    if (provider.keyLabel) provider.keyLabel.hidden = !hasProvider;
    provider.keyInput.hidden = !hasProvider;
    provider.fetchButton.hidden = !hasProvider;
    provider.fetchButton.disabled = provider.keyInput.value.trim().length === 0;
    provider.reset.hidden = !activeProvider;
    renderProviderActive();
  }

  function renderProviderOptions() {
    const placeholder = provider.select.querySelector('option[value=""]');
    if (placeholder) placeholder.textContent = providerText('providerPlaceholder');
    for (const option of provider.select.options) {
      if (!PROVIDER_NAMES[option.value]) continue;
      option.textContent = providerName(option.value);
    }
  }

  function renderProviderText() {
    provider.providerLabel.textContent = providerText('providerLabel');
    provider.keyLabel.textContent = providerText('keyLabel');
    provider.modelLabel.textContent = providerText('modelLabel');
    provider.fetchButton.textContent = providerText('fetchModels');
    provider.reset.textContent = providerText('resetProvider');
    provider.keyInput.setAttribute('aria-label', providerText('keyInput'));
    if (provider.hintNode) provider.hintNode.textContent = providerText('keyHint');
    renderProviderOptions();
    const placeholderOption = provider.modelSelect.querySelector('option[value=""]');
    if (placeholderOption) placeholderOption.textContent = providerText('modelPlaceholder');
    renderProviderStatus();
    renderProviderControls();
  }

  // POSTs {providerId} with the session cookie, CSRF token and the draft key
  // as Authorization Bearer; resolves with the {providerId, models} payload
  // or throws a provider notice key.
  async function providerRequest(providerId, apiKey, controller) {
    const token = await session();
    const timer = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
    let response;
    try {
      response = await fetch('/api/chat/models', {
        method: 'POST', credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': token,
          ...(apiKey ? {'Authorization': `Bearer ${apiKey}`} : {})
        },
        body: JSON.stringify({providerId}), signal: controller.signal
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
    if (!body || typeof body.providerId !== 'string' || !body.providerId || !Array.isArray(body.models)) throw fail('CHAT_LIST_FAILED');
    return body;
  }

  // Maps server error codes and synthetic fetch failures to notice keys.
  function providerNoticeFor(code) {
    if (code === 'CHAT_TIMEOUT') return 'modelsTimeout';
    if (code === 'CHAT_AUTH_FAILED') return 'CHAT_AUTH_FAILED';
    if (code === 'NETWORK') return 'NETWORK';
    return 'modelsFailed';
  }

  function applyModelList(providerId, apiKey, models) {
    // The candidate list binds to the exact request snapshot it came from.
    listSnapshot = {providerId, apiKey};
    const ids = [], seen = new Set();
    for (const item of models) {
      const id = item && typeof item === 'object' && typeof item.id === 'string' ? item.id : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    if (ids.length === 0) {
      // Empty lists are visible and retryable; the committed pairing stays.
      setModelOptions([]);
      providerNotice = 'emptyModels';
      renderProviderStatus();
      renderProviderControls();
      return;
    }
    providerNotice = '';
    setModelOptions(ids);
    if (activeProvider && activeProvider.providerId === providerId) {
      if (ids.includes(activeProvider.model)) {
        provider.modelSelect.value = activeProvider.model;
      } else {
        // The committed pairing stays effective even when its model is gone
        // from the newest list; the user can choose again or re-list.
        providerNotice = 'missingModel';
      }
    }
    renderProviderStatus();
    renderProviderControls();
  }

  async function fetchModels() {
    const providerId = provider.select.value;
    const apiKey = provider.keyInput.value.trim();
    if (!PROVIDER_NAMES[providerId] || !apiKey) {
      // Correctable failure: the input is preserved and nothing is sent.
      providerNotice = 'keyRequired';
      renderProviderStatus();
      return;
    }
    const token = ++modelsRequest;
    if (modelsAbort) modelsAbort.abort();
    const controller = new AbortController();
    modelsAbort = controller;
    providerNotice = 'loadingModels';
    renderProviderStatus();
    try {
      const payload = await providerRequest(providerId, apiKey, controller);
      if (token !== modelsRequest) return; // superseded meanwhile
      modelsAbort = null;
      // Only a response for the still-selected provider updates the options.
      if (provider.select.value !== payload.providerId) {
        providerNotice = '';
        renderProviderStatus();
        return;
      }
      applyModelList(payload.providerId, apiKey, payload.models);
    } catch (error) {
      if (token !== modelsRequest) return; // superseded or aborted
      modelsAbort = null;
      providerNotice = error && error.code && providerMessages[app.language][error.code]
        ? error.code
        : error && error.code === 'CHAT_TIMEOUT' ? 'modelsTimeout' : 'modelsFailed';
      renderProviderStatus();
      renderProviderControls();
    }
  }

  function onProviderSelected() {
    // Any provider change clears the draft key and candidates, cancels the
    // in-flight request and invalidates its callbacks.
    modelsRequest++;
    if (modelsAbort) { modelsAbort.abort(); modelsAbort = null; }
    providerNotice = '';
    provider.keyInput.value = '';
    clearCandidates();
    renderProviderStatus();
    renderProviderControls();
  }

  function onKeyEdited() {
    // Editing the key invalidates the in-flight request and the candidates,
    // which were bound to the previous key.
    if (modelsAbort) { modelsAbort.abort(); modelsAbort = null; }
    modelsRequest++;
    providerNotice = '';
    if (listSnapshot) clearCandidates();
    renderProviderStatus();
    renderProviderControls();
  }

  function onModelSelected() {
    const model = provider.modelSelect.value;
    if (!model || !listSnapshot) return;
    const next = {providerId: listSnapshot.providerId, model, apiKey: listSnapshot.apiKey};
    if (activeProvider && activeProvider.providerId === next.providerId &&
        activeProvider.model === next.model && activeProvider.apiKey === next.apiKey) return;
    // One atomic commit of the snapshot the list was fetched with; the API
    // key stays in page memory only.
    activeProvider = next;
    providerNotice = '';
    renderProviderStatus();
    renderProviderControls();
  }

  function clearConfig() {
    modelsRequest++;
    if (modelsAbort) { modelsAbort.abort(); modelsAbort = null; }
    activeProvider = null;
    provider.select.value = '';
    provider.keyInput.value = '';
    clearCandidates();
    providerNotice = 'resetDone';
    renderProviderStatus();
    renderProviderControls();
  }

  if (providerReady) {
    // Defense in depth: the key must never render in clear text.
    if (provider.keyInput.type !== 'password') provider.keyInput.type = 'password';
    provider.fetchButton.addEventListener('click', fetchModels);
    provider.select.addEventListener('change', onProviderSelected);
    provider.modelSelect.addEventListener('change', onModelSelected);
    provider.reset.addEventListener('click', clearConfig);
    provider.keyInput.addEventListener('input', onKeyEdited);
    // Provider selection is page-memory only: deprecated selection records
    // from previous versions are ignored, so every start begins at the
    // default MiniMax configuration.
    renderProviderStatus();
    renderProviderControls();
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
    if (providerReady && !activeProvider) {
      // First-use guard: a provider and model must be configured (and never
      // cleared) before the page sends anything.
      providerNotice = 'needConfig';
      renderProviderStatus();
      return;
    }
    sending = true;
    phase = 'waiting'; errorCode = '';
    sendButton.disabled = true;
    renderStatus();
    const pending = [...liveHistory, {role: 'user', content: text}];
    // The effective configuration is captured for this round: later edits,
    // listings or selections only affect the next send.
    const roundProvider = activeProvider ? {...activeProvider} : null;
    try {
      const request = roundProvider
        ? {messages: pending, provider: {id: roundProvider.providerId, model: roundProvider.model}}
        : {messages: pending};
      const reply = await chatRequest(request, roundProvider ? roundProvider.apiKey : undefined);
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
