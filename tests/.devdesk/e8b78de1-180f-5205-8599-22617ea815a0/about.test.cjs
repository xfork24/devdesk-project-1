'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {openPage} = require('./page.cjs');
const {labels, checkDescription} = require('./descriptions.cjs');

const tabIds = ['welcome-tab', 'screenshots-tab', 'about-tab'];
const panelIds = ['welcome-panel', 'screenshots-panel', 'about-panel'];
const expectedHistoryRead = {method: 'GET', url: '/api/screenshots'};
const text = node => node.textContent.replace(/\s+/g, ' ').trim();

function navigation(page) {
  const tabs = page.document.querySelectorAll('[role="tablist"] [role="tab"]');
  assert.deepEqual(tabs.map(tab => tab.id), tabIds, '第三个入口应为「关于」，原两个入口依序可达');
  const panels = page.document.querySelectorAll('[role="tabpanel"]');
  assert.deepEqual(panels.map(panel => panel.id).sort(), [...panelIds].sort(), '每个标签各有一个关联面板');
  for (let index = 0; index < tabs.length; index++) {
    assert.equal(tabs[index].getAttribute('aria-controls'), panelIds[index]);
    assert.equal(page.get(panelIds[index]).getAttribute('aria-labelledby'), tabIds[index]);
  }
  return tabs;
}

function selected(page, index, checkFocus = true) {
  assert.deepEqual(tabIds.map(id => page.get(id).getAttribute('aria-selected')),
    tabIds.map((_, position) => String(position === index)));
  assert.deepEqual(tabIds.map(id => page.get(id).tabIndex),
    tabIds.map((_, position) => position === index ? 0 : -1));
  assert.deepEqual(panelIds.map(id => Boolean(page.get(id).closest('[hidden]'))),
    panelIds.map((_, position) => position !== index));
  if (checkFocus) assert.equal(page.document.activeElement, page.get(tabIds[index]));
}

function openAbout(page) {
  const tabs = navigation(page);
  page.start();
  page.click(tabs[2]);
  selected(page, 2);
  return tabs;
}

function accordion(page) {
  const panel = page.get('about-panel');
  const entries = panel.querySelectorAll('details');
  assert.equal(entries.length, 2, '两条说明应依序对应原导航');
  const summaries = entries.map(entry => {
    const summary = entry.querySelector('summary');
    assert.ok(summary, '每条原生折叠说明需要一个标题');
    assert.equal(summary, entry.firstElementChild);
    assert.equal(entry.querySelectorAll('summary').length, 1);
    return summary;
  });
  const nativeGroups = entries.map(entry => entry.getAttribute('name')).filter(Boolean);
  assert.equal(new Set(nativeGroups).size, nativeGroups.length, '两条原生折叠说明可以同时展开');
  return {entries, summaries};
}

function detailsBody(entry) {
  function contents(node) {
    if (typeof node === 'string') return node;
    if (node.localName === 'summary' || node.hidden) return '';
    return node.parts.map(contents).join(' ');
  }
  return contents(entry).replace(/\s+/g, ' ').trim();
}

function assertSectionStillSelected(page, focused) {
  selected(page, 2, false);
  assert.equal(page.document.activeElement, focused);
}

test('AC-01 三标签、双向 ARIA、激活与首访截图历史', async () => {
  const page = openPage();
  const tabs = navigation(page);
  selected(page, 0, false);
  assert.deepEqual(tabs.map(text), labels.zh, '初始静态导航为中文');
  page.start();
  assert.deepEqual(tabs.map(text), labels.zh);
  selected(page, 0, false);
  assert.deepEqual(page.requests, []);

  page.click(tabs[2]);
  selected(page, 2);
  await page.settle();
  assert.deepEqual(page.requests, [], '首访关于不读取截图历史');

  const keyboard = (from, key, to) => {
    assert.equal(page.key(tabs[from], key), true, key + ' 应由标签导航消费');
    selected(page, to);
  };
  keyboard(2, 'ArrowRight', 0);
  keyboard(0, 'ArrowLeft', 2);
  keyboard(2, 'Home', 0);
  keyboard(0, 'End', 2);
  keyboard(2, 'ArrowLeft', 1);
  assert.deepEqual(page.requests, [expectedHistoryRead], '首访截图触发历史读取');
  await page.settle();
  keyboard(1, 'ArrowLeft', 0);
  keyboard(0, 'ArrowRight', 1);
  keyboard(1, 'ArrowRight', 2);

  page.click(tabs[0]);
  selected(page, 0);
  page.click(tabs[1]);
  selected(page, 1);
  assert.deepEqual(page.requests, [expectedHistoryRead], '再次进入已加载的截图页不发起首次读取');
});

function assertScrollRestored(page) {
  assert.equal(page.document.body.style.overflow, 'auto');
  assert.deepEqual([page.window.scrollX, page.window.scrollY], [13, 97]);
  assert.deepEqual(page.scrollCalls.at(-1), [13, 97]);
}

test('AC-01 离开放大的欢迎图片时先恢复滚动，再保留新标签焦点', () => {
  const page = openPage();
  const tabs = navigation(page);
  page.start();
  page.pendingImages[0].onload();
  const trigger = page.get('gallery-trigger');
  page.document.body.style.overflow = 'auto';
  page.click(trigger);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(page.document.body.style.overflow, 'hidden');
  page.window.scrollY = 0;
  page.click(tabs[2]);
  selected(page, 2);
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assertScrollRestored(page);
});

test('AC-02 折叠标题随导航双向翻译并保留节点、焦点和展开状态', () => {
  const page = openPage();
  const tabs = openAbout(page);
  const {entries, summaries} = accordion(page);
  for (const [index, tab] of tabs.entries()) assert.equal(text(tab), labels.zh[index]);
  assert.deepEqual(summaries.map(text), labels.zh.slice(0, 2));
  page.click(summaries[0]);
  const chinese = detailsBody(entries[0]);

  for (const language of ['en', 'zh']) {
    summaries[0].focus();
    // Invoke the language button's click event without moving existing focus.
    // This isolates the effect of localization from a pointer's own focus change.
    page.activate(page.get('language-toggle'));
    assert.equal(page.document.documentElement.lang, language === 'en' ? 'en' : 'zh-CN');
    const current = accordion(page);
    assert.deepEqual(tabs.map(text), labels[language]);
    assert.deepEqual(current.summaries.map(text), tabs.slice(0, 2).map(text));
    for (const index of [0, 1]) {
      assert.equal(current.entries[index], entries[index]);
      assert.equal(current.summaries[index], summaries[index]);
      assert.equal(entries[index].open, index === 0);
    }
    if (language === 'en') assert.notEqual(detailsBody(entries[0]), chinese);
    else assert.equal(detailsBody(entries[0]), chinese);
    assertSectionStillSelected(page, summaries[0]);
  }
});

for (const language of ['zh', 'en']) {
  test('AC-03 ' + language + ' 展开时显示归属正确且符合冻结源页的功能说明', () => {
    const page = openPage();
    openAbout(page);
    if (language === 'en') page.click(page.get('language-toggle'));
    const {entries, summaries} = accordion(page);
    for (const [index, kind] of ['welcome', 'screenshots'].entries()) {
      page.click(summaries[index]);
      assert.equal(entries[index].open, true);
      assertSectionStillSelected(page, summaries[index]);
      const description = detailsBody(entries[index]);
      assert.ok(description, '展开后显示说明正文');
      assert.equal(text(summaries[index]), labels[language][index]);
      checkDescription(kind, description, language);
    }
    assert.deepEqual(page.requests, []);
  });
}

function galleryPage() {
  const page = openPage();
  page.start();
  const trigger = page.get('gallery-trigger');
  const image = page.get('gallery-image');
  page.pendingImages[0].onload();
  trigger.focus();
  return {page, trigger, image};
}

test('AC-03 欢迎页按钮首尾循环，图片方向键在缩放两种状态均首尾停止', () => {
  const {page, trigger, image} = galleryPage();
  const previous = page.get('gallery-prev');
  const next = page.get('gallery-next');
  const first = image.src;
  page.click(previous);
  const last = image.src;
  assert.notEqual(last, first);
  page.click(next);
  assert.equal(image.src, first);

  for (const zoomed of [false, true]) {
    trigger.focus();
    if (zoomed) {
      page.document.body.style.overflow = 'auto';
      page.click(trigger);
    }
    const sources = [first];
    const count = page.pendingImages.length;
    page.key(trigger, 'ArrowLeft');
    assert.equal(page.pendingImages.length, count, '首张按左不加载新图');
    for (let position = 1; position < 5; position++) {
      assert.equal(page.key(trigger, 'ArrowRight'), true);
      sources.push(image.src);
      page.pendingImages.at(-1).onload();
      assert.match(page.get('gallery-status').textContent, new RegExp(position + 1 + '\\s*/\\s*5'));
    }
    assert.equal(new Set(sources).size, 5);
    assert.ok(sources.every(src => src.startsWith('https://images.pexels.com/')));
    assert.equal(image.src, last);
    const requestsAtEnd = page.pendingImages.length;
    page.key(trigger, 'ArrowRight');
    assert.equal(page.pendingImages.length, requestsAtEnd, '末张按右不加载新图');
    for (let position = 3; position >= 0; position--) {
      page.key(trigger, 'ArrowLeft');
      assert.equal(image.src, sources[position]);
    }
    assert.equal(trigger.getAttribute('aria-expanded'), String(zoomed));
    if (zoomed) {
      page.window.scrollY = 0;
      page.key(trigger, 'Escape');
      assert.equal(trigger.getAttribute('aria-expanded'), 'false');
      assert.equal(page.document.activeElement, trigger);
      assertScrollRestored(page);
    }
  }
});

function navigateFromEnlargedPhoto() {
  const {page, trigger, image} = galleryPage();
  page.document.body.style.overflow = 'auto';
  const oldSrc = image.src;
  page.click(trigger);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(page.document.activeElement, trigger);
  assert.equal(page.document.body.style.overflow, 'hidden');
  page.window.scrollX = 0;
  page.window.scrollY = 0;
  const requestCount = page.pendingImages.length;
  assert.equal(page.key(trigger, 'ArrowRight'), true);
  assert.equal(page.pendingImages.length, requestCount + 1);
  assert.notEqual(image.src, oldSrc);
  const pending = page.pendingImages.at(-1);
  assert.equal(image.src, pending.src);
  return {page, trigger, image, pending};
}

test('AC-03 放大时从方向键切换至相邻照片，当前加载成功继续放大', () => {
  const {page, trigger, image, pending} = navigateFromEnlargedPhoto();
  pending.onload();
  assert.equal(image.hidden, false);
  assert.equal(image.src, pending.src);
  assert.equal(trigger.getAttribute('aria-expanded'), 'true');
  assert.equal(page.document.body.style.overflow, 'hidden');
  assert.equal(page.document.activeElement, trigger);
  assert.deepEqual(page.scrollCalls, []);
});

test('AC-03 放大时从方向键切换至相邻照片，当前加载失败恢复并提示', () => {
  const {page, trigger, image, pending} = navigateFromEnlargedPhoto();
  page.get('language-toggle').focus();
  pending.onerror();
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(page.document.activeElement, trigger);
  assertScrollRestored(page);
  assert.equal(image.hidden, true);
  const status = page.get('gallery-status');
  assert.match(text(status), /失败/);
  assert.equal(Boolean(status.closest('[hidden]')), false);
  page.click(page.get('gallery-next'));
  page.pendingImages.at(-1).onload();
  assert.equal(image.hidden, false);
  assert.doesNotMatch(text(status), /失败/);
});

const items = Array.from({length: 3}, (_, index) => {
  const id = '00000000-0000-4000-8000-00000000000' + (index + 1);
  return {id, url: '/api/screenshots/' + id + '/image', createdAt: '2026-01-0' + (3 - index) + 'T00:00:00Z', width: 240, height: 120};
});

async function loadScreenshots(page) {
  page.history.push({items});
  page.click(page.get('screenshots-tab'));
  await page.settle();
  const cards = page.get('screenshots-list').children;
  assert.equal(cards.length, items.length);
  return cards;
}

test('AC-01 AC-03 截图原网格、缺位、展开中移动、Escape 和换标签恢复', async () => {
  const page = openPage();
  const tabs = navigation(page);
  page.start();
  const cards = await loadScreenshots(page);
  const locations = [[0, 0], [0, 230], [190, 0]];
  for (const [index, card] of cards.entries()) {
    const [top, left] = locations[index];
    card.rect = {top, left, width: 220, height: 180};
  }
  const [first, second, third] = cards.map(card => card.querySelector('button[aria-expanded]'));
  first.focus();
  page.key(first, 'ArrowRight');
  assert.equal(page.document.activeElement, second);
  page.key(second, 'ArrowDown');
  assert.equal(page.document.activeElement, second, '缺位时停留');
  page.key(second, 'ArrowLeft');
  assert.equal(page.document.activeElement, first);
  page.key(first, 'ArrowDown');
  assert.equal(page.document.activeElement, third);
  page.key(third, 'ArrowUp');
  assert.equal(page.document.activeElement, first);

  page.document.body.style.overflow = 'auto';
  page.click(first);
  assert.equal(first.getAttribute('aria-expanded'), 'true');
  page.window.scrollY = 0;
  page.key(first, 'ArrowDown');
  assert.equal(first.getAttribute('aria-expanded'), 'false');
  assert.equal(third.getAttribute('aria-expanded'), 'true');
  assert.equal(page.document.activeElement, third);
  assert.equal(page.document.body.style.overflow, 'hidden');
  page.key(third, 'Escape');
  assert.equal(third.getAttribute('aria-expanded'), 'false');
  assert.equal(page.document.activeElement, third);
  assertScrollRestored(page);

  page.click(third);
  assert.equal(third.getAttribute('aria-expanded'), 'true');
  page.window.scrollY = 0;
  page.click(tabs[2]);
  assert.equal(third.getAttribute('aria-expanded'), 'false');
  assertScrollRestored(page);
  selected(page, 2);
});

test('AC-04 重复切换、独立展开、切回保留、刷新复位且不读取或写入截图', async () => {
  const page = openPage();
  const tabs = navigation(page);
  assert.ok(accordion(page).entries.every(entry => !entry.open));
  page.start();
  const cards = await loadScreenshots(page);
  const cardData = cards.map(card => [card.querySelector('img').src, text(card.querySelector('figcaption'))]);
  const priorRequests = [...page.requests];
  page.click(tabs[2]);
  const {entries, summaries} = accordion(page);
  const initialTitles = summaries.map(text);
  const descriptions = [];
  assert.deepEqual(entries.map(entry => entry.open), [false, false]);

  for (const [index, summary] of summaries.entries()) {
    for (let repeat = 0; repeat < 2; repeat++) {
      // The DOM substitute models the summary's native click/Enter/Space default actions.
      page.click(summary);
      assert.equal(entries[index].open, true);
      descriptions[index] ??= detailsBody(entries[index]);
      assert.ok(descriptions[index]);
      page.key(summary, 'Enter');
      assert.equal(entries[index].open, false);
      assert.equal(text(summary), initialTitles[index]);
      assert.equal(Boolean(summary.closest('[hidden]')), false);
      page.key(summary, ' ');
      assert.equal(entries[index].open, true);
      assert.equal(detailsBody(entries[index]), descriptions[index]);
      assertSectionStillSelected(page, summary);
      const current = accordion(page);
      assert.equal(current.entries[index], entries[index]);
      assert.equal(current.summaries[index], summary);
      if (repeat === 0) page.click(summary);
    }
  }

  assert.deepEqual(entries.map(entry => entry.open), [true, true]);
  page.click(tabs[0]);
  page.click(tabs[2]);
  selected(page, 2);
  assert.deepEqual(accordion(page).entries.map(entry => entry.open), [true, true]);
  assert.deepEqual(accordion(page).entries.map(detailsBody), descriptions);
  page.click(tabs[1]);
  await page.settle();
  const currentCards = page.get('screenshots-list').children;
  assert.deepEqual(currentCards.map(card => [card.querySelector('img').src, text(card.querySelector('figcaption'))]), cardData);
  assert.deepEqual(page.requests, priorRequests, '折叠与切回已加载截图页不发出网络请求');

  const reloaded = openPage();
  openAbout(reloaded);
  assert.deepEqual(accordion(reloaded).entries.map(entry => entry.open), [false, false]);
  assert.deepEqual(reloaded.requests, []);
});
