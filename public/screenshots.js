'use strict';
(() => {
  const app = window.welcomeTabs;
  if (!app) return;
  const $ = id => document.getElementById(id);
  const panel = $('screenshots-panel'), list = $('screenshots-list');
  const captureButton = $('capture-screenshot'), reloadButton = $('reload-screenshots');
  const retry = $('retry-history');
  const tablist = document.querySelector('[role="tablist"]');
  const tabs = [
    {button: $('welcome-tab'), panel: $('welcome-panel'), label: 'welcome'},
    {button: $('screenshots-tab'), panel, label: 'screenshots'}
  ];
  const aboutButton = $('about-tab'), aboutPanel = $('about-panel');
  const hasAbout = aboutButton && aboutPanel &&
    aboutButton.getAttribute('aria-controls') === aboutPanel.id &&
    aboutPanel.getAttribute('aria-labelledby') === aboutButton.id;
  const aboutEntries = hasAbout ? Array.from(aboutPanel.querySelectorAll('details[data-tab-id]')) : [];
  if (aboutPanel) aboutPanel.hidden = true;
  if (aboutButton) {
    aboutButton.hidden = !hasAbout;
    aboutButton.setAttribute('aria-selected', 'false');
    aboutButton.tabIndex = -1;
  }
  if (hasAbout) tabs.push({button: aboutButton, panel: aboutPanel, label: 'about'});
  // Game tab joins the switching model so mouse clicks reveal its panel
  // (chat.js only leaves chat on these clicks); display order: chat sits
  // between screenshots and about, so game slots in at the same position.
  const gameButton = $('game-tab'), gamePanel = $('game-panel');
  const hasGame = gameButton && gamePanel &&
    gameButton.getAttribute('aria-controls') === gamePanel.id &&
    gamePanel.getAttribute('aria-labelledby') === gameButton.id;
  if (hasGame) tabs.splice(2, 0, {button: gameButton, panel: gamePanel, label: 'game'});
  const messages = {
    zh: {
      welcome: '欢迎', screenshots: '截图', chat: '聊天', game: '游戏', about: '关于', pages: '页面', heading: '截图历史',
      help: '在本机 Mac 启动后台后，点击截图并拖动选择桌面区域。权限问题请为启动后台的宿主应用检查“隐私与安全性 → 屏幕与系统音频录制”，授权后按系统要求重启后台再重试。',
      capture: '区域截图', reload: '刷新历史', retry: '重试', loading: '正在加载历史…', empty: '暂无截图。点击“{capture}”创建第一张截图。',
      capturing: '正在截图并保存，请选择桌面区域…', saved: '截图已保存', cancelled: '截图已取消',
      deleted: '截图已删除', remove: '删除截图', expand: '放大截图，再次点击还原', restore: '还原截图', image: '截图',
      historyError: '历史加载失败：', failure: '操作失败：',
      INVALID_INPUT: '请求无效，请重试。', FORBIDDEN: '权限或访问被拒绝，请检查后台宿主的屏幕录制权限后重试。',
      BUSY: '已有截图正在处理中，请稍后重试。', UNSUPPORTED_PLATFORM: '此截图功能仅支持本机 macOS 后台。',
      CAPTURE_TIMEOUT: '截图超时，请重试。', CAPTURE_FAILED: '未完成截图，请检查权限或重试。',
      STORAGE_FAILED: '存储失败，请检查后台磁盘后重试。', NETWORK: '连接失败，请确认本机后台已启动，刷新历史核对已保存截图后再重试。'
    },
    en: {
      welcome: 'Welcome', screenshots: 'Screenshots', chat: 'Chat', game: 'Game', about: 'About', pages: 'Pages', heading: 'Screenshot history',
      help: 'Start the backend on this Mac, then capture and drag to select a desktop region. For permission issues, check Privacy & Security → Screen & System Audio Recording for the app hosting the backend. Grant access and restart the backend if required, then retry.',
      capture: 'Capture region', reload: 'Refresh history', retry: 'Retry', loading: 'Loading history…', empty: 'No screenshots yet. Select “{capture}” to create your first screenshot.',
      capturing: 'Capturing and saving; select a desktop region…', saved: 'Screenshot saved', cancelled: 'Capture cancelled',
      deleted: 'Screenshot deleted', remove: 'Delete screenshot', expand: 'Enlarge screenshot; click again to restore', restore: 'Restore screenshot', image: 'Screenshot',
      historyError: 'History loading failed: ', failure: 'Operation failed: ',
      INVALID_INPUT: 'Invalid request. Please retry.', FORBIDDEN: 'Permission or access denied. Check screen recording permission for the backend host and retry.',
      BUSY: 'A capture is already in progress. Please retry later.', UNSUPPORTED_PLATFORM: 'Capture requires a local macOS backend.',
      CAPTURE_TIMEOUT: 'Capture timed out. Please retry.', CAPTURE_FAILED: 'Capture did not complete. Check permissions or retry.',
      STORAGE_FAILED: 'Storage failed. Check the backend disk and retry.', NETWORK: 'Connection failed. Start the local backend, refresh history to check saved captures, then retry.'
    }
  };
  const descriptions = {
    zh: {
      'welcome-tab': '浏览五张自然风景照片，查看来源与加载状态。用上一张和下一张按钮循环浏览。图片获得焦点时可用左右键逐张浏览，首尾停止。点击或用键盘放大和还原，按 Escape 还原。加载失败后可切换图片重试。',
      'screenshots-tab': '在本机 Mac 上框选桌面区域并保存。可取消区域选择，取消时不会保存截图。查看和刷新截图历史，读取失败时可重试。查看截图时间和尺寸，用方向键在截图网格中移动，放大或还原所选截图，删除指定截图。区域捕获需要后台宿主具备系统录屏权限。',
      'chat-tab': '选择服务商和模型，发送消息并查看对话历史。',
      'game-tab': '用方向键玩贪吃蛇，吃到食物得分，并查看排行榜。'
    },
    en: {
      'welcome-tab': 'Browse five nature photos and check their sources and loading status. Use Previous and Next to cycle through photos. With the photo focused, use Left and Right to move between photos, stopping at either end. Enlarge or restore a photo with the mouse or keyboard. Press Escape to restore it. Switch photos to retry after a load failure.',
      'screenshots-tab': 'Select and save a region of the desktop on your Mac. You can cancel region selection without saving a screenshot. View and refresh capture history, and retry if it fails to load. Check capture times and dimensions, use the arrow keys to move around the grid, enlarge or restore a screenshot, and delete an individual screenshot. Region capture requires screen recording permission for the app hosting the backend.',
      'chat-tab': 'Choose a provider and model, send messages, and view conversation history.',
      'game-tab': 'Use the arrow keys to play Snake, score points by eating food, and view the leaderboard.'
    }
  };
  // Each about entry mirrors its navigation label. public/chat.js rewrites the
  // chat button after this script renders the page, so reading the button text
  // here would leave the entry one language behind; this local table resolves
  // every title from app.language in the same pass.
  const aboutLabels = {
    'welcome-tab': 'welcome',
    'screenshots-tab': 'screenshots',
    'chat-tab': 'chat',
    'game-tab': 'game'
  };
  const t = key => messages[app.language][key] || messages[app.language].CAPTURE_FAILED;
  // The empty-state guide names the capture button, so its label cannot drift from the call to action.
  const emptyGuide = () => t('empty').replace('{capture}', () => t('capture'));
  const errorCode = error => Object.hasOwn(messages.en, error?.message) ? error.message : 'CAPTURE_FAILED';
  let items = new Map(), history = 'idle', historyError = '', notice = '', noticeError = '';
  let capturing = false, loading = false, expandedId = null, restoreView = null;
  const deleting = new Set(), cards = new Map();
  let csrfToken = null, sessionPromise = null;
  // Session bootstrap is shared by writes. Integration may inject a token in the page.
  async function session() {
    if (csrfToken) return csrfToken;
    const embedded = document.querySelector('meta[name="csrf-token"]')?.content;
    if (embedded) return (csrfToken = embedded);
    if (!sessionPromise) sessionPromise = (async () => {
      const body = await request('/api/session');
      const token = body.csrfToken || body.token;
      if (typeof token !== 'string' || !token) throw new Error('FORBIDDEN');
      return (csrfToken = token);
    })().finally(() => { sessionPromise = null; });
    return sessionPromise;
  }
  async function request(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.method === 'POST' ? 130000 : 15000);
    try {
      const response = await fetch(url, {...options, credentials: 'same-origin', signal: controller.signal});
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        const code = body.error?.code;
        throw new Error(Object.hasOwn(messages.en, code) ? code : 'CAPTURE_FAILED');
      }
      return response.status === 204 ? null : await response.json();
    } catch (error) {
      if (Object.hasOwn(messages.en, error.message)) throw error;
      throw new Error('NETWORK');
    } finally { clearTimeout(timer); }
  }
  async function write(url, method, body) {
    const token = await session();
    return request(url, {method, headers: {'Content-Type': 'application/json', 'X-CSRF-Token': token}, body: JSON.stringify(body)});
  }
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function record(item) {
    if (!item || !uuid.test(item.id) || !Number.isFinite(Date.parse(item.createdAt)) ||
        !Number.isInteger(item.width) || item.width <= 0 || !Number.isInteger(item.height) || item.height <= 0 ||
        item.url !== '/api/screenshots/' + item.id + '/image') throw new Error('STORAGE_FAILED');
    return item;
  }
  // Keep the image's grid slot while its button is fixed to the viewport.
  function setCardExpanded(card, value) {
    if (value) {
      const height = card.root.getBoundingClientRect().height;
      card.root.style.boxSizing = 'border-box';
      card.root.style.minHeight = height + 'px';
    } else { card.root.style.minHeight = ''; card.root.style.boxSizing = ''; }
    card.imageButton.setAttribute('aria-expanded', String(value));
    card.imageButton.setAttribute('aria-label', t(value ? 'restore' : 'expand'));
  }
  function findNeighbor(id, key) {
    const positions = [...cards].filter(([, card]) => card.root.isConnected)
      .map(([id, card]) => ({id, rect: card.root.getBoundingClientRect()}))
      .filter(({rect}) => rect.width > 0 && rect.height > 0 && Number.isFinite(rect.top) && Number.isFinite(rect.left))
      .sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
    const rows = [];
    for (const entry of positions) {
      let row = rows.find(row => Math.abs(row[0].rect.top - entry.rect.top) < 1);
      if (!row) rows.push(row = []);
      row.push(entry);
    }
    for (const row of rows) row.sort((a, b) => a.rect.left - b.rect.left);
    const r = rows.findIndex(row => row.some(entry => entry.id === id));
    if (r < 0) return null;
    const c = rows[r].findIndex(entry => entry.id === id);
    const target = key === 'ArrowLeft' ? rows[r][c - 1] : key === 'ArrowRight' ? rows[r][c + 1] :
      key === 'ArrowUp' ? rows[r - 1]?.[c] : key === 'ArrowDown' ? rows[r + 1]?.[c] : null;
    return target?.id || null;
  }
  function navigateScreenshot(id, key) {
    const targetId = findNeighbor(id, key);
    if (!targetId) return false;
    const target = cards.get(targetId);
    if (expandedId) {
      const previous = cards.get(expandedId);
      setCardExpanded(target, true);
      if (previous) setCardExpanded(previous, false);
      expandedId = targetId;
      if ([...cards.values()].some(card => card.imageButton === restoreView.focus)) restoreView.focus = target.imageButton;
    }
    target.imageButton.focus({preventScroll: true});
    return true;
  }
  function closeExpanded(restoreFocus = true) {
    if (!expandedId) return;
    const card = cards.get(expandedId);
    expandedId = null;
    if (card) setCardExpanded(card, false);
    document.body.style.overflow = restoreView.overflow;
    const focus = restoreView.focus;
    if (restoreFocus && focus?.isConnected) focus.focus({preventScroll: true});
    window.scrollTo({left: restoreView.x, top: restoreView.y});
    restoreView = null;
  }
  function toggleExpanded(id) {
    if (expandedId === id) { closeExpanded(); return; }
    closeExpanded();
    app.closeGallery?.();
    restoreView = {overflow: document.body.style.overflow, x: window.scrollX, y: window.scrollY, focus: document.activeElement};
    expandedId = id;
    document.body.style.overflow = 'hidden';
    setCardExpanded(cards.get(id), true);
  }
  function render() {
    $('screenshots-heading').textContent = t('heading'); $('screenshots-help').textContent = t('help');
    captureButton.textContent = t('capture'); captureButton.disabled = capturing;
    reloadButton.textContent = t('reload'); reloadButton.disabled = loading;
    retry.textContent = t('retry'); retry.hidden = history !== 'error'; retry.disabled = loading;
    $('capture-status').textContent = noticeError ? t('failure') + t(noticeError) : notice ? t(notice) : '';
    $('history-status').textContent = history === 'loading' ? t('loading') : history === 'error' ? t('historyError') + t(historyError) : items.size ? '' : emptyGuide();
    panel.setAttribute('aria-busy', String(loading));
    $('history-status').setAttribute('aria-busy', String(loading));
    for (const [id, card] of cards) {
      card.image.alt = t('image') + ' · ' + items.get(id).createdAt;
      card.imageButton.setAttribute('aria-label', t(id === expandedId ? 'restore' : 'expand'));
      card.remove.textContent = t('remove'); card.remove.disabled = deleting.has(id);
    }
  }
  function renderRecords() {
    for (const [id, card] of cards) if (!items.has(id)) { card.root.remove(); cards.delete(id); }
    const sorted = [...items.values()].sort((a,b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    for (const item of sorted) {
      let card = cards.get(item.id);
      if (!card) {
        const root = document.createElement('figure'), imageButton = document.createElement('button');
        const image = document.createElement('img'), caption = document.createElement('figcaption'), remove = document.createElement('button');
        root.className = 'screenshot'; imageButton.className = 'screenshot-image'; remove.className = 'screenshot-delete';
        imageButton.type = remove.type = 'button'; imageButton.setAttribute('aria-expanded', 'false');
        imageButton.append(image); root.append(imageButton, caption, remove);
        imageButton.addEventListener('click', () => toggleExpanded(item.id));
        imageButton.addEventListener('keydown', event => {
          if (document.activeElement === imageButton && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)) {
            event.preventDefault();
            navigateScreenshot(item.id, event.key);
          }
          if (event.key === 'Escape') closeExpanded();
        });
        remove.addEventListener('click', () => deleteItem(item.id));
        card = {root, imageButton, image, caption, remove}; cards.set(item.id, card);
      }
      if (card.image.getAttribute('src') !== item.url) card.image.src = item.url;
      card.caption.textContent = item.createdAt + ' · ' + item.width + ' × ' + item.height;
      // Avoid moving focused nodes when their position has not changed.
      const position = sorted.indexOf(item);
      if (list.children[position] !== card.root) list.insertBefore(card.root, list.children[position] || null);
    }
    render();
  }
  async function loadHistory() {
    if (loading) return;
    loading = true; history = 'loading'; render();
    try {
      const body = await request('/api/screenshots');
      if (!Array.isArray(body.items)) throw new Error('STORAGE_FAILED');
      const next = new Map(body.items.map(item => {record(item); return [item.id, item];}));
      // A write completed after this list request began: retain that newer local state.
      if (writeGeneration !== loadGeneration) { history = 'ready'; return; }
      const focusRemoved = [...cards].some(([id, card]) => !next.has(id) && card.root.contains(document.activeElement));
      if (expandedId && !next.has(expandedId)) closeExpanded(false);
      items = next; history = 'ready'; renderRecords();
      if (focusRemoved) reloadButton.focus({preventScroll: true});
    } catch (error) { history = 'error'; historyError = errorCode(error); }
    finally { loading = false; render(); }
  }
  let writeGeneration = 0, loadGeneration = 0;
  function reload() { if (!loading) { loadGeneration = writeGeneration; return loadHistory(); } }
  async function capture() {
    if (capturing) return;
    capturing = true; notice = 'capturing'; noticeError = ''; render();
    try {
      const result = await write('/api/screenshots', 'POST', {requestId: window.crypto.randomUUID()});
      if (!result || typeof result !== 'object') throw new Error('CAPTURE_FAILED');
      if (result.cancelled === true) notice = 'cancelled';
      else { const item = record(result.item); writeGeneration++; items.set(item.id,item); notice = 'saved'; renderRecords(); }
    } catch (error) { notice = ''; noticeError = errorCode(error); }
    finally { capturing = false; render(); }
  }
  async function deleteItem(id) {
    if (deleting.has(id)) return;
    deleting.add(id); notice = ''; noticeError = ''; render();
    try {
      await write('/api/screenshots/' + id, 'DELETE', {});
      if (expandedId === id) closeExpanded(false);
      const ownedFocus = cards.get(id)?.root.contains(document.activeElement);
      items.delete(id); writeGeneration++; notice = 'deleted'; renderRecords();
      if (ownedFocus) captureButton.focus({preventScroll: true});
    } catch (error) { noticeError = errorCode(error); }
    finally { deleting.delete(id); render(); }
  }
  function renderLanguage() {
    tablist.setAttribute('aria-label', t('pages'));
    for (const {button, label} of tabs) button.textContent = t(label);
    for (const entry of aboutEntries) {
      const id = entry.getAttribute('data-tab-id');
      const label = aboutLabels[id];
      if (label) entry.firstElementChild.textContent = t(label);
      const description = descriptions[app.language][id];
      if (description) entry.querySelector('p').textContent = description;
    }
    render();
  }
  function selectTab(target) {
    closeExpanded(false); app.closeGallery?.();
    for (const tab of tabs) {
      const selected = tab === target;
      tab.panel.hidden = !selected;
      tab.button.setAttribute('aria-selected', String(selected));
      tab.button.tabIndex = selected ? 0 : -1;
    }
    target.button.focus({preventScroll: true});
    if (target.panel === panel && history === 'idle') reload();
  }
  for (const [index, tab] of tabs.entries()) {
    tab.button.addEventListener('click', () => selectTab(tab));
    tab.button.addEventListener('keydown', event => {
      let target;
      switch (event.key) {
        case 'ArrowLeft': target = (index + tabs.length - 1) % tabs.length; break;
        case 'ArrowRight': target = (index + 1) % tabs.length; break;
        case 'Home': target = 0; break;
        case 'End': target = tabs.length - 1; break;
        default: return;
      }
      event.preventDefault();
      selectTab(tabs[target]);
    });
  }
  captureButton.addEventListener('click', capture); reloadButton.addEventListener('click', reload); retry.addEventListener('click', reload);
  app.renderLanguage = renderLanguage;
  renderLanguage();
})();
