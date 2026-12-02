'use strict';

const assert = require('node:assert/strict');
const {test} = require('node:test');
const {parsePage, start, response, screenshot} = require('./page-model.cjs');

const WELCOME = 'welcome-tab';
const SCREENSHOTS = 'screenshots-tab';
const ABOUT = 'about-tab';
const ABOUT_PANEL = 'about-panel';
const TABLIST = '[role="tablist"]';
const TAB = '[role="tab"]';
const PANEL = '[role="tabpanel"]';
const originalTabs = [WELCOME, SCREENSHOTS];
const allTabs = [...originalTabs, ABOUT];
const names = {zh: ['欢迎', '截图', '关于'], en: ['Welcome', 'Screenshots', 'About']};
const historyRequest = {url: '/api/screenshots', method: 'GET'};
const visible = node => node && !node.closest('[hidden]');
const normalize = text => text.replace(/\s+/g, ' ').trim();

function completeMarkup() {
  const page = parsePage();
  const {document} = page;
  assert.ok(document.getElementById(ABOUT), 'AC-01: the actual index.html must declare the third About tab');
  assert.ok(document.getElementById(ABOUT_PANEL), 'AC-01: the actual index.html must declare the About panel');
  return page;
}

function tablist(document) {
  const node = document.querySelector(TABLIST);
  assert.ok(node, 'the page declares a tablist');
  return node;
}

function tabs(document) {
  return tablist(document).querySelectorAll(TAB);
}

function assertSelection(document, available, selected, checkFocus = true) {
  const candidates = tabs(document);
  const shownTabs = candidates.filter(visible);
  assert.deepEqual(shownTabs.map(tab => tab.id), available, 'available navigation order');
  assert.deepEqual(candidates.filter(tab => tab.getAttribute('aria-selected') === 'true').map(tab => tab.id),
    [selected], 'unique selected tab');
  assert.deepEqual(candidates.filter(tab => tab.tabIndex === 0).map(tab => tab.id),
    [selected], 'unique Tab stop');
  for (const tab of candidates) {
    assert.equal(tab.getAttribute('aria-selected'), String(tab.id === selected), tab.id);
    assert.equal(tab.tabIndex, tab.id === selected ? 0 : -1, tab.id);
  }
  const selectedTab = document.getElementById(selected);
  const selectedPanelId = selectedTab.getAttribute('aria-controls');
  assert.deepEqual(document.querySelectorAll(PANEL).filter(visible).map(panel => panel.id),
    [selectedPanelId], 'only the selected panel is visible');
  if (checkFocus) assert.equal(document.activeElement, selectedTab, 'focus follows activation');
}

function click(page, id, available = allTabs) {
  assert.ok(visible(page.get(id)), 'click target is visible: ' + id);
  page.get(id).click();
  assertSelection(page.document, available, id);
}

function press(page, from, key, to, available = allTabs) {
  const button = page.get(from);
  assert.equal(page.document.activeElement, button, 'key starts on the focused tab');
  assert.equal(button.dispatch('keydown', key).defaultPrevented, true, 'navigation handles ' + key);
  assertSelection(page.document, available, to);
}

function exerciseKeyboard(page, available) {
  const first = available[0];
  const last = available.at(-1);
  for (let index = 0; index < available.length; index++) {
    press(page, available[index], 'ArrowRight', available[(index + 1) % available.length], available);
  }
  for (let index = available.length; index > 0; index--) {
    press(page, available[index % available.length], 'ArrowLeft', available[index - 1], available);
  }
  press(page, first, 'End', last, available);
  press(page, last, 'Home', first, available);
  press(page, first, 'End', last, available);
}

function entries(page) {
  return page.get(ABOUT_PANEL).querySelectorAll('details');
}

function assertNames(page, language, available = allTabs) {
  assert.match(page.document.documentElement.lang, language === 'zh' ? /^zh(?:-|$)/i : /^en(?:-|$)/i);
  assert.deepEqual(tabs(page.document).filter(visible).map(tab => normalize(tab.textContent)),
    names[language].slice(0, available.length));
}

function assertEntriesMatchNavigation(page, language) {
  assertNames(page, language);
  const original = tabs(page.document).filter(tab => visible(tab) && tab.id !== ABOUT);
  const details = entries(page);
  assert.deepEqual(details.map(node => node.getAttribute('data-tab-id')), original.map(tab => tab.id),
    'one description for each original nav tab, in nav order');
  for (const [index, detail] of details.entries()) {
    const summary = detail.firstElementChild;
    assert.equal(summary?.localName, 'summary', 'summary is the first element of details');
    assert.equal(detail.querySelectorAll('summary').length, 1);
    assert.equal(normalize(summary.textContent), normalize(original[index].textContent));
  }
}

test('initial markup and About click satisfy the three-tab contract', () => {
  const markup = completeMarkup();
  const {document} = markup;
  assert.equal(document.getElementById(ABOUT).hidden, true, 'About starts hidden before registration');
  assert.equal(document.getElementById(ABOUT_PANEL).hidden, true);
  assertSelection(document, originalTabs, WELCOME, false);
  assert.match(document.documentElement.lang, /^zh(?:-|$)/i);
  assert.deepEqual(tabs(document).map(tab => tab.id), allTabs);
  for (const tab of tabs(document)) {
    const id = tab.id.replace(/-tab$/, '-panel');
    const panel = document.getElementById(id);
    assert.equal(tab.localName, 'button', tab.id);
    assert.ok(panel, id);
    assert.equal(tab.getAttribute('aria-controls'), id);
    assert.equal(panel.getAttribute('role'), 'tabpanel');
    assert.equal(panel.getAttribute('aria-labelledby'), tab.id);
  }

  const page = start(markup);
  assertNames(page, 'zh');
  assertSelection(document, allTabs, WELCOME, false);
  click(page, ABOUT);
  assert.equal(entries(page).length, originalTabs.length);
  assert.ok(entries(page).every(visible), 'the description list is visible');
  assert.deepEqual(page.calls, []);
});

test('description titles match actual navigation in Chinese, English and Chinese again', () => {
  const page = start(completeMarkup());
  click(page, ABOUT);
  assertEntriesMatchNavigation(page, 'zh');
  page.get('language-toggle').click();
  assertEntriesMatchNavigation(page, 'en');
  page.get('language-toggle').click();
  assertEntriesMatchNavigation(page, 'zh');
  assert.deepEqual(page.calls, []);
});

// Feature terms are checked per entry and per language to allow equivalent wording.
// The original gallery and screenshot controls are read from this same page.
const coverage = {
  zh: {
    [WELCOME]: {
      'five nature photos': [/(?:五|5)\s*张/, /自然|风景/],
      'source and status': [/来源|来自|出处/, /加载.*状态|状态.*加载/],
      'Previous and Next cycle': [/上一张/, /下一张/, /循环/],
      'focused arrows stop at either end': [/焦点|聚焦|选中/, /左右键|左右方向键|左键.*右键|左[、和及]右|←.*→/, /首尾|两端|边界|第一张.*最后一张/, /停|不会?循环|不越界/],
      'mouse and keyboard zoom and Escape restore': [/点击|鼠标/, /键盘|按键|回车|空格/, /放大/, /还原|恢复/, /Escape|Esc/i],
      'switch photos after a load failure': [/加载.*失败/, /切换|换一张/, /重试/]
    },
    [SCREENSHOTS]: {
      'select and save a Mac desktop region': [/Mac/i, /桌面/, /框选|选择.*区域|选取.*区域/, /保存/],
      'cancel region selection without saving': [/取消[^。！？；]*(?:框选|区域选择|选择区域)|(?:框选|选择区域)[^。！？；]*取消/, /取消[^。！？；]*(?:不会|不再|不)\s*(?:保存|生成|新增|创建)/],
      'history, refresh and retry on read failure': [/查看.*历史|历史.*查看/, /刷新/, /失败/, /重试/],
      'time, dimensions and grid arrow navigation': [/时间|日期/, /尺寸|大小|宽高/, /方向键|箭头键/, /网格/, /移动|导航|切换/],
      'zoom, restore and delete an individual screenshot': [/放大/, /还原|恢复/, /删除/, /所选|指定|某张|单张|单个|每张|逐张/],
      'backend host needs screen recording permission': [/后台|后端/, /宿主|托管|运行|启动|进程/, /录屏|屏幕录制|屏幕与系统音频录制/, /权限|授权/]
    }
  },
  en: {
    [WELCOME]: {
      'five nature photos': [/\b(?:five|5)\b/i, /nature|natural|landscape|scenic/i, /photo|image/i],
      'source and status': [/source|credit|attribution/i, /load(?:ing)?.*status|status.*load/i],
      'Previous and Next cycle': [/previous/i, /next/i, /cycl|wrap|loop/i],
      'focused arrows stop at either end': [/focus/i, /\bleft\b/i, /\bright\b/i, /end|boundar|first.*last/i, /stop|without (?:wrapping|cycling)|do(?:es)? not (?:wrap|cycle)|no wrap/i],
      'mouse and keyboard zoom and Escape restore': [/mouse|click/i, /keyboard|enter|space/i, /enlarge|zoom/i, /restore|reset/i, /\besc(?:ape)?\b/i],
      'switch photos after a load failure': [/load/i, /fail|error/i, /switch|change|another|different/i, /retry|try again/i]
    },
    [SCREENSHOTS]: {
      'select and save a Mac desktop region': [/\bMac(?:OS)?\b/i, /desktop/i, /select|choose|drag/i, /region|area/i, /sav/i],
      'cancel region selection without saving': [/\bcancel\b[^.?!;]*(?:region|area|selection)|(?:region|area|selection)[^.?!;]*\bcancel\b/i,
        /cancel[^.?!;]*(?:without sav|does\s+not\s+sav|(?:won.t|will\s+not)\s+(?:save|create)|no\s+(?:screenshot|capture|file)(?:\s+\w+){0,3}\s+sav)|no\s+(?:screenshot|capture|file)\s+(?:is|will be)\s+saved/i],
      'history, refresh and retry on read failure': [/view|see|browse|check/i, /history/i, /refresh|reload/i, /fail|error/i, /retry|try again/i],
      'time, dimensions and grid arrow navigation': [/time|date/i, /dimensions|size|width.*height/i, /arrow keys/i, /grid/i, /move|navigat/i],
      'zoom, restore and delete an individual screenshot': [/enlarge|zoom/i, /restore|reset/i, /delete|remove/i, /individual|single|selected|specific|each|one/i],
      'backend host needs screen recording permission': [/backend|server/i, /host|running|start|process/i, /screen\s+recording/i, /permission|authoriz|grant/i]
    }
  }
};

function visibleText(node) {
  if (!visible(node) || node.localName === 'details' && !node.open) return '';
  return normalize(node.contents.map(child => typeof child === 'string' ? child : visibleText(child)).join(' '));
}

test('expanded descriptions cover the corresponding pages in both languages', () => {
  const page = start(completeMarkup());
  click(page, ABOUT);
  for (const [panelId, controlIds] of [
    ['welcome-panel', ['gallery-prev', 'gallery-next', 'gallery-trigger', 'gallery-credit', 'gallery-status']],
    ['screenshots-panel', ['capture-screenshot', 'reload-screenshots', 'retry-history', 'screenshots-list']]
  ]) {
    for (const id of controlIds) assert.ok(page.get(panelId).contains(page.get(id)), id + ' belongs in ' + panelId);
  }

  for (const language of ['zh', 'en']) {
    assertEntriesMatchNavigation(page, language);
    for (const entry of entries(page)) {
      entry.open = true;
      const summary = entry.firstElementChild;
      const description = normalize(entry.contents
        .filter(child => child !== summary)
        .map(child => typeof child === 'string' ? child : visibleText(child)).join(' '));
      assert.ok(description, 'expanded body is visible below ' + summary.textContent);
      const expected = coverage[language][entry.getAttribute('data-tab-id')];
      for (const [feature, patterns] of Object.entries(expected)) {
        for (const pattern of patterns) assert.match(description, pattern, language + ' ' + summary.textContent + ': ' + feature);
      }
    }
    if (language === 'zh') page.get('language-toggle').click();
  }
  assert.deepEqual(page.calls, []);
});

test('native disclosure nodes preserve independent state, identity and focus across renders', () => {
  const page = start(completeMarkup());
  click(page, ABOUT);
  assertEntriesMatchNavigation(page, 'zh');
  const details = entries(page);
  const summaries = details.map(node => node.firstElementChild);
  const assertOpen = expected => {
    const current = entries(page);
    for (const [index, node] of current.entries()) {
      assert.equal(node, details[index], 'language and navigation preserve each details node');
      assert.equal(node.firstElementChild, summaries[index], 'summary remains the same focus target');
    }
    assert.equal(current.length, details.length);
    assert.deepEqual(current.map(node => node.open), expected);
  };
  const firstGroup = details[0].getAttribute('name');
  assert.ok(!firstGroup || firstGroup !== details[1].getAttribute('name'), 'the native details cannot share an exclusive group');

  assertOpen([false, false]);
  details[0].open = true;
  assertOpen([true, false]);
  details[1].open = true;
  assertOpen([true, true]);
  details[0].open = false;
  assertOpen([false, true]);
  details[0].open = true;
  assertOpen([true, true]);
  summaries[0].focus();
  assert.equal(page.document.activeElement, summaries[0]);
  for (const language of ['en', 'zh']) {
    page.get('language-toggle').click();
    assert.equal(page.document.activeElement, summaries[0]);
    assertEntriesMatchNavigation(page, language);
    assertOpen([true, true]);
  }
  click(page, WELCOME);
  click(page, ABOUT);
  assertOpen([true, true]);
  assert.deepEqual(page.calls, []);

  const reloaded = start(completeMarkup());
  assertNames(reloaded, 'zh');
  assertSelection(reloaded.document, allTabs, WELCOME, false);
  assert.equal(entries(reloaded).length, 2);
  assert.ok(entries(reloaded).every(node => !node.open));
});

test('tri-tab clicks and keys restore both overlays and start history only once', async () => {
  const page = start(completeMarkup());
  assertSelection(page.document, allTabs, WELCOME, false);
  const gallery = page.get('gallery-trigger');
  page.pendingImages.at(-1).onload();
  page.window.scrollTo({left: 3, top: 84});
  page.document.body.style.overflow = 'auto';
  gallery.focus();
  gallery.click();
  assert.equal(gallery.getAttribute('aria-expanded'), 'true');
  assert.equal(page.document.body.style.overflow, 'hidden');
  page.window.scrollTo({left: 0, top: 0});
  click(page, ABOUT);
  assert.equal(gallery.getAttribute('aria-expanded'), 'false');
  assertRestoredScroll(page);
  assert.deepEqual(page.calls, []);
  click(page, WELCOME);
  click(page, ABOUT);
  click(page, SCREENSHOTS);
  await flushRequests();
  assert.deepEqual(page.calls, [historyRequest]);

  const image = page.get('screenshots-list').querySelector('button.screenshot-image');
  assert.ok(image, 'the returned screenshot is rendered');
  image.focus();
  image.click();
  assert.equal(image.getAttribute('aria-expanded'), 'true');
  assert.equal(page.document.body.style.overflow, 'hidden');
  page.window.scrollTo({left: 0, top: 0});
  page.get(SCREENSHOTS).focus();
  press(page, SCREENSHOTS, 'ArrowRight', ABOUT);
  assert.equal(image.getAttribute('aria-expanded'), 'false');
  assertRestoredScroll(page);

  click(page, WELCOME);
  exerciseKeyboard(page, allTabs);
  assert.deepEqual(page.calls, [historyRequest]);

  const keyboardPage = start(completeMarkup());
  keyboardPage.get(WELCOME).focus();
  press(keyboardPage, WELCOME, 'End', ABOUT);
  assert.deepEqual(keyboardPage.calls, []);
  press(keyboardPage, ABOUT, 'ArrowLeft', SCREENSHOTS);
  await flushRequests();
  assert.deepEqual(keyboardPage.calls, [historyRequest]);
});

function assertRestoredScroll(page) {
  assert.equal(page.document.body.style.overflow, 'auto');
  assert.equal(page.window.scrollX, 3);
  assert.equal(page.window.scrollY, 84);
}

function flushRequests() {
  return new Promise(resolve => setImmediate(resolve));
}

test('About works before a history request and after a backend failure', async () => {
  const page = start(completeMarkup(), {offline: true});
  click(page, ABOUT);
  assertEntriesMatchNavigation(page, 'zh');
  entries(page)[0].open = true;
  page.get('language-toggle').click();
  assertEntriesMatchNavigation(page, 'en');
  assert.deepEqual(page.calls, []);

  click(page, SCREENSHOTS);
  await flushRequests();
  assert.equal(page.get('retry-history').hidden, false);
  assert.match(page.get('history-status').textContent, /History loading failed/i);
  click(page, ABOUT);
  assert.equal(entries(page)[0].open, true);
  assert.match(visibleText(entries(page)[0]), /photo/i);
  page.get('language-toggle').click();
  assertEntriesMatchNavigation(page, 'zh');
  assert.match(visibleText(entries(page)[0]), /图片|照片|摄影/);
  assert.deepEqual(page.calls, [historyRequest]);
});

function fallbackPage(edit) {
  const markup = completeMarkup();
  edit(markup.document);
  return start(markup);
}

function assertFallback(page, active) {
  assertSelection(page.document, originalTabs, active, false);
  const tab = page.get(ABOUT);
  const panel = page.get(ABOUT_PANEL);
  if (panel) assert.equal(panel.hidden, true, 'unregistered About panel stays hidden');
  if (tab) {
    assert.equal(tab.hidden, true, 'unregistered About button stays hidden');
    assert.equal(tab.getAttribute('aria-selected'), 'false');
    assert.equal(tab.tabIndex, -1);
    tab.click();
    assertSelection(page.document, originalTabs, active, false);
  }
}

for (const [label, edit] of [
  ['missing About button only', document => document.getElementById(ABOUT).remove()],
  ['missing About panel only', document => document.getElementById(ABOUT_PANEL).remove()],
  ['wrong About controls', document => document.getElementById(ABOUT).setAttribute('aria-controls', 'welcome-panel')],
  ['wrong About labelledby', document => document.getElementById(ABOUT_PANEL).setAttribute('aria-labelledby', WELCOME)]
]) {
  test(label + ': two-page navigation, translation and first history read', async () => {
    const page = fallbackPage(edit);
    assertFallback(page, WELCOME);
    assertNames(page, 'zh', originalTabs);
    click(page, WELCOME, originalTabs);
    assert.deepEqual(page.calls, []);
    click(page, SCREENSHOTS, originalTabs);
    assert.deepEqual(page.calls, [historyRequest]);
    await flushRequests();
    click(page, WELCOME, originalTabs);
    exerciseKeyboard(page, originalTabs);
    for (const language of ['en', 'zh']) {
      page.get('language-toggle').click();
      assertNames(page, language, originalTabs);
      assertFallback(page, SCREENSHOTS);
      assertSelection(page.document, originalTabs, SCREENSHOTS);
    }
    assert.deepEqual(page.calls, [historyRequest]);

    const keyboardPage = fallbackPage(edit);
    assertFallback(keyboardPage, WELCOME);
    assert.deepEqual(keyboardPage.calls, []);
    keyboardPage.get(WELCOME).focus();
    press(keyboardPage, WELCOME, 'End', SCREENSHOTS, originalTabs);
    assert.deepEqual(keyboardPage.calls, [historyRequest]);
    await flushRequests();
    press(keyboardPage, SCREENSHOTS, 'Home', WELCOME, originalTabs);
    press(keyboardPage, WELCOME, 'End', SCREENSHOTS, originalTabs);
    assert.deepEqual(keyboardPage.calls, [historyRequest]);
  });
}

test('a cancelled capture gives current-language feedback and preserves the existing record', async () => {
  for (const language of ['zh', 'en']) {
    let finishCapture;
    const pending = new Promise(resolve => { finishCapture = resolve; });
    const page = start(parsePage(), {capture: () => pending});
    page.get(SCREENSHOTS).click();
    await flushRequests();

    const list = page.get('screenshots-list');
    const recordBefore = list.querySelector('img');
    assert.ok(recordBefore, 'the existing capture is rendered');
    assert.equal(recordBefore.getAttribute('src'), screenshot.url);
    const textBefore = list.querySelector('figcaption').textContent;
    const capture = page.get('capture-screenshot');
    try {
      capture.click();
      await flushRequests();
      assert.equal(capture.disabled, true);
      assert.deepEqual(page.calls, [historyRequest, {url: '/api/session', method: 'GET'}, {url: '/api/screenshots', method: 'POST'}]);
      if (language === 'en') page.get('language-toggle').click();
    } finally {
      finishCapture(response({cancelled: true}));
    }
    await flushRequests();
    assert.match(page.get('capture-status').textContent, language === 'zh' ? /取消/ : /cancelled|canceled/i);
    assert.equal(capture.disabled, false);
    assert.deepEqual(list.querySelectorAll('img').map(node => node.getAttribute('src')), [screenshot.url]);
    assert.equal(list.querySelector('figcaption').textContent, textBefore);
    assert.equal(page.calls.length, 3, 'cancellation does not refresh or write again');
  }
});
