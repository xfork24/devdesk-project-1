'use strict';
// 诊断探针（本 Task 证据目录，临时）：复现维护验收入口的 23 轮预置场景，
// 逐步记录前插补偿的可观察数值，用于定位 watched 气泡视口位置偏差。
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const {chromium} = require('/tmp/devdesk-runtime/node/node_modules/playwright');

(async () => {
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'probe-store-'));
  const app = await require(path.join('/work', 'server.cjs')).createScreenshotServer({
    storageDirectory: storage,
    chatApiKey: 'probe-key',
    chatEndpoint: 'http://127.0.0.1/probe-endpoint',
    chatFetch: async () => ({ok: true, json: async () => ({choices: [{message: {content: '探针回复'}}]})})
  });
  await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${app.server.address().port}/`;
  const browser = await chromium.launch({headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--renderer-process-limit=1']});
  const page = await browser.newPage({viewport: {width: 1280, height: 720}});
  page.on('console', m => console.log('[page]', m.text()));
  try {
    await page.goto(base, {timeout: 10000});
    await page.evaluate(async () => {
      const db = await new Promise((resolve, reject) => {
        const open = indexedDB.open('welcometabs-chat-history', 1);
        open.onupgradeneeded = () => {
          const database = open.result;
          if (!database.objectStoreNames.contains('turns')) {
            const store = database.createObjectStore('turns', {keyPath: 'seq', autoIncrement: true});
            store.createIndex('by_seq', 'seq', {unique: true});
          }
        };
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      await new Promise((resolve, reject) => {
        const tx = db.transaction('turns', 'readwrite');
        const store = tx.objectStore('turns');
        for (let i = 1; i <= 23; i++) {
          store.add({turnId: 'probe-' + i, recordedAt: 1700000000000 + i * 1000,
            input: '预设输入 ' + i, reply: '预设回复 ' + i});
        }
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });
    await page.reload();
    await page.locator('#chat-tab').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 20);
    const snap = () => page.evaluate(() => {
      const c = document.querySelector('[data-chat-history]');
      const watched = [...c.querySelectorAll('.history-bubble')].find(n => n.textContent === '预设输入 20');
      const first = c.querySelector('.history-bubble');
      return {count: c.querySelectorAll('.history-bubble').length, scrollTop: c.scrollTop,
        scrollHeight: c.scrollHeight, clientHeight: c.clientHeight,
        watchedRel: watched ? watched.getBoundingClientRect().top - c.getBoundingClientRect().top : null,
        firstRel: first.getBoundingClientRect().top - c.getBoundingClientRect().top,
        slot: document.querySelector('[data-chat-history-status]').textContent};
    });
    console.log('after-open', JSON.stringify(await snap()));
    const before = await page.evaluate(() => {
      const c = document.querySelector('[data-chat-history]');
      c.scrollTop = 60;
      const watched = [...c.querySelectorAll('.history-bubble')].find(n => n.textContent === '预设输入 20');
      return {watchedRel: watched.getBoundingClientRect().top - c.getBoundingClientRect().top,
        firstRel: first => 0, scrollTop: c.scrollTop};
    });
    console.log('after-scroll60', JSON.stringify(before));
    await page.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length >= 40, null, {timeout: 5000});
    await page.waitForFunction(() => document.querySelector('[data-chat-history]').getAttribute('aria-busy') !== 'true');
    console.log('after-prepend', JSON.stringify(await snap()));
  } finally {
    await browser.close().catch(() => {});
    app.server.closeAllConnections?.();
    await new Promise(r => app.server.close(r));
    fs.rmSync(storage, {recursive: true, force: true});
  }
})().catch(error => { console.error('PROBE-FAILED', error); process.exitCode = 1; });
