'use strict';
// 旧 CSS 语义（无 overflow-anchor:none）下同一前插锚定测量的对照观察。
const path = require('node:path'); const fs = require('node:fs'); const os = require('node:os');
const {chromium} = require('/tmp/devdesk-runtime/node/node_modules/playwright');
(async () => {
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'probe3-'));
  const app = await require('/tmp/devdesk-runtime/tmp/old-product/server.cjs').createScreenshotServer({storageDirectory: storage,
    chatApiKey: 'k', chatEndpoint: 'http://127.0.0.1/e',
    chatFetch: async () => ({ok: true, json: async () => ({choices: [{message: {content: 'r'}}]})})});
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}/`;
  const browser = await chromium.launch({headless: true, args: ['--no-sandbox','--disable-dev-shm-usage','--no-zygote','--renderer-process-limit=1']});
  const page = await browser.newPage({viewport: {width: 1280, height: 720}});
  try {
    await page.goto(base);
    await page.evaluate(async () => {
      const db = await new Promise((res, rej) => { const o = indexedDB.open('welcometabs-chat-history', 1);
        o.onupgradeneeded = () => { const d = o.result; if (!d.objectStoreNames.contains('turns')) { const s = d.createObjectStore('turns', {keyPath:'seq', autoIncrement:true}); s.createIndex('by_seq','seq',{unique:true}); } };
        o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
      await new Promise((res, rej) => { const tx = db.transaction('turns','readwrite'); const s = tx.objectStore('turns');
        for (let i = 1; i <= 23; i++) s.add({turnId:'p'+i, recordedAt: 1700000000000+i*1000, input:'预设输入 '+i, reply:'预设回复 '+i});
        tx.oncomplete = res; tx.onerror = () => rej(tx.error); }); db.close(); });
    await page.reload();
    await page.locator('#chat-tab').click();
    await page.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 20);
    const before = await page.evaluate(() => { const c = document.querySelector('[data-chat-history]'); c.scrollTop = 60;
      const w = [...c.querySelectorAll('.history-bubble')].find(n => n.textContent === '预设输入 20');
      return w.getBoundingClientRect().top - c.getBoundingClientRect().top; });
    await page.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 40, null, {timeout: 5000});
    const after = await page.evaluate(() => { const c = document.querySelector('[data-chat-history]');
      const w = [...c.querySelectorAll('.history-bubble')].find(n => n.textContent === '预设输入 20');
      return {rel: w.getBoundingClientRect().top - c.getBoundingClientRect().top, scrollTop: c.scrollTop}; });
    console.log('OLD-CSS watched delta:', after.rel - before, JSON.stringify(after));
  } finally { await browser.close().catch(() => {}); app.server.closeAllConnections?.(); await new Promise(r => app.server.close(r)); fs.rmSync(storage, {recursive:true, force:true}); }
})().catch(e => { console.error('FAILED', e); process.exitCode = 1; });
