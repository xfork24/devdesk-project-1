'use strict';
// A supervisor bounds the worker, including font waits and browser shutdown.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const {spawn} = require('node:child_process');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const bounded = (promise, ms) => {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('operation timeout')), ms);
  })]).finally(() => clearTimeout(timer));
};

async function checkAbout(page, output, width) {
  const tabs = page.getByRole('tab');
  const toggle = page.locator('#language-toggle');
  const entries = page.locator('#about-panel details');
  const panels = page.getByRole('tabpanel');
  const about = page.locator('#about-tab');
  // The fifth tab ships hidden in the markup and joins the row once its ARIA
  // wiring is verified by the page script.
  await about.waitFor({state: 'visible'});
  const names = ['欢迎', '截图', '聊天', '游戏', '关于'];
  // The about panel explains every other tab, in navigation order.
  const entryNames = names.slice(0, -1);
  const entryNamesEn = ['Welcome', 'Screenshots', 'Chat', 'Game'];
  const closed = [false, false, false, false];
  const openStates = () => entries.evaluateAll(nodes => nodes.map(node => node.open));
  const descriptions = () => entries.evaluateAll(nodes =>
    nodes.map(node => (node.querySelector('p')?.textContent || '').trim()));
  const requests = [];
  const onRequest = request => {
    if (/\/api\/(?:screenshots|session)$/.test(new URL(request.url()).pathname)) requests.push(request.url());
  };
  page.on('request', onRequest);
  try {
    assert.deepEqual(await tabs.allTextContents(), names);
    assert.equal(await tabs.first().getAttribute('aria-selected'), 'true');
    await about.click();
    assert.deepEqual(await panels.evaluateAll(nodes => nodes.map(node => node.id)), ['about-panel']);
    assert.equal(await about.evaluate(node => node === document.activeElement && node.tabIndex === 0), true);
    assert.deepEqual(await openStates(), closed);
    const titles = entries.locator('summary');
    const first = titles.first();
    const second = titles.nth(1);
    const description = entries.first().locator('p');
    const chinese = await description.textContent();
    for (const action of ['click', 'Enter', 'Space']) {
      const activate = () => action === 'click' ? first.click() : first.press(action);
      for (const open of [true, false, true]) {
        await activate();
        assert.equal(await description.isVisible(), open);
        assert.equal(await description.textContent(), chinese);
        assert.deepEqual(await openStates(), open ? [true, false, false, false] : closed);
        if (action !== 'click') assert.equal(await first.evaluate(node => node === document.activeElement), true);
      }
      await activate();
    }
    await first.click();
    await second.press('Space');
    assert.deepEqual(await openStates(), [true, true, false, false]);
    // Every entry title mirrors the navigation label of the tab it explains.
    assert.deepEqual(await titles.allTextContents(), entryNames);
    assert.deepEqual(await titles.allTextContents(), (await tabs.allTextContents()).slice(0, -1));
    const chineseDescriptions = await descriptions();
    for (let index = 2; index < 4; index += 1) {
      assert.ok(chineseDescriptions[index].length > 0, '聊天或游戏说明描述为空');
      assert.match(chineseDescriptions[index], /[\u4e00-\u9fff]/, '聊天或游戏说明描述不是中文文案');
    }
    await toggle.click();
    assert.deepEqual(await tabs.allTextContents(), ['Welcome', 'Screenshots', 'Chat', 'Game', 'About']);
    assert.deepEqual(await titles.allTextContents(), entryNamesEn);
    assert.deepEqual(await titles.allTextContents(), (await tabs.allTextContents()).slice(0, -1));
    assert.match(await entries.nth(1).locator('p').textContent(), /cancel region selection without saving/);
    const englishDescriptions = await descriptions();
    for (let index = 2; index < 4; index += 1) {
      assert.ok(englishDescriptions[index].length > 0, '英文下的聊天或游戏说明描述为空');
      assert.match(englishDescriptions[index], /[A-Za-z]/, '英文下的聊天或游戏说明描述不是英文文案');
      assert.notEqual(englishDescriptions[index], chineseDescriptions[index], '切换语言后聊天或游戏说明描述没有更新');
    }
    assert.deepEqual(await openStates(), [true, true, false, false]);
    assert.equal(await page.locator('#about-panel').evaluate(panel =>
      document.documentElement.scrollWidth === innerWidth &&
      [...panel.querySelectorAll('summary, p')].every(node => node.scrollWidth <= node.clientWidth)), true);
    // Open the two new entries as well, so the screenshot shows all four.
    await entries.nth(2).locator('summary').click();
    await entries.nth(3).locator('summary').click();
    assert.deepEqual(await openStates(), [true, true, true, true]);
    await page.screenshot({path: path.join(output, `about-en-${width}.png`), fullPage: true});
    await entries.nth(3).locator('summary').click();
    await entries.nth(2).locator('summary').click();
    await toggle.click();
    assert.deepEqual(await titles.allTextContents(), entryNames);
    assert.deepEqual(await descriptions(), chineseDescriptions);
    await entries.nth(2).locator('summary').click();
    await entries.nth(3).locator('summary').click();
    assert.deepEqual(await openStates(), [true, true, true, true]);
    await page.screenshot({path: path.join(output, `about-${width}.png`), fullPage: true});
    await entries.nth(3).locator('summary').click();
    await entries.nth(2).locator('summary').click();
    assert.deepEqual(await openStates(), [true, true, false, false]);
    await about.press('ArrowRight');
    assert.deepEqual(await panels.evaluateAll(nodes => nodes.map(node => node.id)), ['welcome-panel']);
    await tabs.first().press('ArrowLeft');
    assert.deepEqual(await panels.evaluateAll(nodes => nodes.map(node => node.id)), ['about-panel']);
    assert.deepEqual(await openStates(), [true, true, false, false]);
    assert.deepEqual(requests, []);
    await toggle.click();
    await page.reload();
    await about.waitFor({state: 'visible'});
    assert.deepEqual(await tabs.allTextContents(), names);
    assert.deepEqual(await panels.evaluateAll(nodes => nodes.map(node => node.id)), ['welcome-panel']);
    assert.deepEqual(await openStates(), closed);
    assert.deepEqual(await descriptions(), chineseDescriptions);
    assert.deepEqual(requests, []);
  } finally { page.off('request', onRequest); }
}

async function checkOverlayTabSwitch(page, trigger, target, activate) {
  const savedStyle = await page.evaluate(() => {
    const old = document.body.style.minHeight;
    document.body.style.minHeight = '1200px';
    window.scrollTo(0, 80);
    return old;
  });
  try {
    await trigger.evaluate(node => node.click());
    assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
    await activate();
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
    assert.equal(await page.evaluate(() => window.scrollY), 80);
    assert.notEqual(await page.evaluate(() => document.body.style.overflow), 'hidden');
    assert.equal(await target.evaluate(node => node === document.activeElement), true);
  } finally {
    await page.evaluate(minHeight => { document.body.style.minHeight = minHeight; }, savedStyle);
  }
}

async function worker() {
  let server, browser, appServer, storage, restoreUpstreamStub = () => {};
  const records = [];
  try {
    const runtime = process.env.DEVDESK_RUNTIME_DIR || '/tmp/devdesk-runtime';
    const {chromium} = require(process.env.PLAYWRIGHT_MODULE || path.join(runtime, 'node/node_modules/playwright'));
    const source = path.resolve(__dirname, '../index.html');
    const baseline = process.argv[2] || process.env.BROWSER_BASELINE;
    const baselinePath = baseline && path.resolve(baseline);
    const output = process.env.BROWSER_OUTPUT || path.join(runtime, 'browser-acceptance');
    fs.mkdirSync(output, {recursive: true});
    const identity = file => ({path: file, url: pathToFileURL(file).href, sha256: hash(fs.readFileSync(file))});
    const sourceIdentity = identity(source);
    storage = fs.mkdtempSync(path.join(process.env.TMPDIR, 'screenshots-browser-'));
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');
    // Process-level upstream stub: the fixed providers have no loopback
    // override, so non-loopback fetches leaving the app server are captured
    // and answered here, while every request to the local server uses the
    // real fetch. This exercises the real routing, Bearer forwarding and
    // response parsing without external network.
    const providerCalls = [];
    const realFetch = globalThis.fetch;
    const isLocalTarget = target => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(?:[/?#]|$)/.test(target);
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (isLocalTarget(target)) return realFetch(url, init);
      const body = init && typeof init.body === 'string' ? JSON.parse(init.body) : null;
      const authorization = (init && init.headers && init.headers.Authorization) || '';
      providerCalls.push({method: (init && init.method) || 'GET', url: target, authorization, body});
      if (target.endsWith('/models')) {
        if (authorization === 'Bearer empty-key') {
          return {ok: true, status: 200, redirected: false, text: async () => JSON.stringify({data: []})};
        }
        return {ok: true, status: 200, redirected: false, text: async () => JSON.stringify({data: [{id: 'mock-a'}, {id: 'mock-b'}]})};
      }
      if (body && body.messages && body.messages.some(m => m && String(m.content).includes('会失败'))) {
        return {ok: false, status: 500, redirected: false, text: async () => JSON.stringify({error: 'upstream boom'})};
      }
      return {ok: true, status: 200, redirected: false, text: async () => JSON.stringify({choices: [{message: {content: '自选回复'}}]})};
    };
    restoreUpstreamStub = () => { globalThis.fetch = realFetch; };
    const app = await require('../server.cjs').createScreenshotServer({storageDirectory: storage,
      captureRegion: async ({destination}) => { await sleep(80); fs.writeFileSync(destination, png); return {status:'captured'}; }});
    appServer = app.server;
    await bounded(new Promise((resolve,reject) => { appServer.once('error',reject); appServer.listen(0,'127.0.0.1',resolve); }), 3000);
    sourceIdentity.url = `http://127.0.0.1:${appServer.address().port}/`;
    const imageDirectory = process.env.BROWSER_IMAGE_DIRECTORY;
    const photoIds = [417074,15286,691668,1366919,1261728];
    const imageFiles = imageDirectory ? photoIds.map(id => identity(path.join(imageDirectory, id + '.jpg'))) : null;
    const executable = process.env.BROWSER_EXECUTABLE || chromium.executablePath();
    fs.accessSync(executable, fs.constants.X_OK);
    if (process.env.FONTCONFIG_FILE) fs.accessSync(process.env.FONTCONFIG_FILE, fs.constants.R_OK);
    const baselineIdentity = baselinePath ? identity(baselinePath) : null;
    // Register the browser PID before exec, even if Playwright launch never resolves.
    const wrapper = path.join(process.env.TMPDIR, 'launch-browser');
    fs.writeFileSync(wrapper, '#!/bin/sh\nprintf \'%s\' \"$$\" > \"$BROWSER_ACCEPTANCE_PIDFILE\"\nexec \"$BROWSER_ACCEPTANCE_EXECUTABLE\" \"$@\"\n', {mode: 0o700});
    server = await chromium.launchServer({headless: true,
      executablePath: wrapper, timeout: 15000,
      env: {...process.env, BROWSER_ACCEPTANCE_PIDFILE: path.join(process.env.TMPDIR, 'browser.pid'),
        BROWSER_ACCEPTANCE_EXECUTABLE: process.env.BROWSER_EXECUTABLE || chromium.executablePath()},
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--renderer-process-limit=1']});
    process.send({browserPid: server.process().pid});
    browser = await chromium.connect(server.wsEndpoint(), {timeout: 10000});
    for (const width of [320, 1280]) {
      const page = await browser.newPage({viewport: {width, height: 720}});
      page.setDefaultTimeout(5000);
      page.setDefaultNavigationTimeout(10000);
      try {
        const layout = () => page.locator('body, .language-controls, #language-toggle, main, h1, #gallery')
          .evaluateAll(nodes => nodes.map(n => ({tag: n.tagName, rect: n.getBoundingClientRect().toJSON(), font: getComputedStyle(n).font})));
        // Deterministic image fixtures test contain with landscape and portrait ratios.
        // Production CDN availability is a separate network observation.
        await page.addInitScript(() => {
          const NativeImage = window.Image;
          window.galleryRequests = [];
          window.Image = function (...args) {
            if (!window.controlGalleryRequests) return new NativeImage(...args);
            const request = {};
            window.galleryRequests.push(request);
            return request;
          };
        });
        let failImages = false;
        const imageRequests = [];
        await page.route('https://images.pexels.com/**', async route => {
          const id = new URL(route.request().url()).pathname.split('/')[2];
          imageRequests.push(id);
          if (failImages) return route.abort();
          if (imageDirectory) return route.fulfill({contentType: 'image/jpeg', body: fs.readFileSync(path.join(imageDirectory, id + '.jpg'))});
          const sizes = {'417074': [4226,2847], '15286': [2500,1667], '691668': [5472,3648], '1366919': [1200,1800], '1261728': [6016,4016]};
          const [w,h] = sizes[id];
          return route.fulfill({contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#31586b"/><text x="10%" y="50%" font-size="100" fill="white">Fixture ${id}</text></svg>`});
        });
        const load = async url => { await page.goto(url); await bounded(page.evaluate(() => document.fonts.ready.then(() => true)), 5000); };
        let before, baselineShot;
        if (baselineIdentity) {
          await load(baselineIdentity.url);
          before = await layout();
          baselineShot = await page.screenshot({path: path.join(output, `baseline-${width}.png`), fullPage: true});
        }
        const staticContext = await browser.newContext({javaScriptEnabled: false, viewport: {width, height: 720}});
        try {
          const staticPage = await staticContext.newPage();
          await staticPage.goto(sourceIdentity.url, {timeout: 10000});
          assert.equal(await staticPage.locator('#language-toggle').getAttribute('title', {timeout: 5000}), '切换到英文');
          assert.equal(await staticPage.locator('#welcome-message, #language-hint, main > p').count(), 0);
        } finally { await bounded(staticContext.close(), 3000); }
        await load(sourceIdentity.url);
        const fontSession = await page.context().newCDPSession(page);
        let renderedFonts;
        try {
          await fontSession.send('DOM.enable');
          await fontSession.send('CSS.enable');
          const {root} = await fontSession.send('DOM.getDocument');
          const {nodeId} = await fontSession.send('DOM.querySelector', {nodeId:root.nodeId, selector:'h1'});
          ({fonts:renderedFonts} = await fontSession.send('CSS.getPlatformFontsForNode', {nodeId}));
          assert.ok(renderedFonts.some(font => font.glyphCount > 0), 'heading must render with a real font');
        } finally { await fontSession.detach(); }
        const updatedShot = await page.screenshot({path: path.join(output, `updated-${width}.png`), fullPage: true});
        if (baselineIdentity) {
          const after = await layout();
          for (const i of [1, 2, 4]) assert.deepEqual(after[i], before[i], 'retained controls and heading layout');
          const oldGallery = before.at(-1), newGallery = after.at(-1);
          assert.equal(newGallery.font, oldGallery.font);
          for (const key of ['x', 'width', 'height']) assert.equal(newGallery.rect[key], oldGallery.rect[key]);
          assert.ok(newGallery.rect.y < oldGallery.rect.y, 'gallery naturally moves up after removal');
        }
        const remember = () => page.evaluate(() => { window.originalButton = document.getElementById('language-toggle'); });
        const check = async english => {
          const button = page.locator('#language-toggle');
          assert.equal(await button.getAttribute('title'), english ? 'Switch to Chinese (Simplified)' : '切换到英文');
          assert.equal(await button.getAttribute('aria-describedby'), null);
          assert.equal(await page.locator('#welcome-message, #language-hint').count(), 0);
          assert.equal(await page.evaluate(() => window.originalButton === document.getElementById('language-toggle')), true);
          assert.equal(await button.textContent(), english ? '中文' : 'English');
          assert.equal(await button.getAttribute('lang'), english ? 'zh' : 'en');
          assert.equal(await page.locator('h1').textContent(), english ? 'Welcome here' : '欢迎来到这里');
          assert.equal(await page.title(), english ? 'Welcome here' : '欢迎来到这里');
          assert.equal(await page.locator('html').getAttribute('lang'), english ? 'en' : 'zh-CN');
          assert.equal(await page.locator('#gallery-prev').textContent(), english ? 'Previous' : '上一张');
          assert.equal(await page.locator('#gallery-next').textContent(), english ? 'Next' : '下一张');
          assert.match(await page.locator('#gallery-help').textContent(), english ? /Click.*enlarge/ : /点击图片放大或还原/);
          assert.equal(await page.locator('#gallery').getAttribute('aria-label'), english ? 'Nature photo gallery' : '自然风景图片窗');
          if (english) {
            for (const selector of ['#gallery-credit', '#gallery-help', '#gallery-status']) {
              assert.doesNotMatch(await page.locator(selector).textContent(), /[\u3400-\u9fff]|undefined/);
            }
            assert.doesNotMatch(await page.locator('#gallery-image').getAttribute('alt'), /[\u3400-\u9fff]/);
          }
          assert.equal(await page.locator('main > p').count(), 0, 'no dedicated paragraph placeholders');
        };
        await remember(); await check(false);
        await page.locator('#language-toggle').click(); await check(true);
        await page.reload(); await remember(); await check(false);
        await page.keyboard.press('Tab');
        assert.equal(await page.locator('#language-toggle').evaluate(n => n === document.activeElement), true);
        assert.equal(await page.locator('#language-toggle').evaluate(n => getComputedStyle(n).outlineStyle), 'solid');
        assert.equal(await page.locator('#language-toggle').evaluate(n => getComputedStyle(n).outlineWidth), '3px');
        await page.keyboard.press('Enter'); await check(true);
        await page.keyboard.press('Space'); await check(false);
        for (let i = 1; i <= 24; i++) { await page.locator('#language-toggle').click(); await check(i % 2 === 1); }
        for (let round = 0; round < 24; round++) {
          await page.locator('#language-toggle').click(); await check(true);
          await page.locator('#language-toggle').click(); await check(false);
        }
        await page.reload(); await remember(); await check(false);
        const image = page.locator('#gallery-image');
        const trigger = page.locator('#gallery-trigger');
        const status = page.locator('#gallery-status');
        const ready = () => page.waitForFunction(() => !document.getElementById('gallery-image').hidden);
        await ready();
        const sequence = [];
        for (let i = 0; i < 5; i++) {
          await ready();
          const src = await image.getAttribute('src'); sequence.push(src);
          await trigger.focus();
          await page.evaluate(() => window.scrollTo(0, 80));
          const scroll = await page.evaluate(() => window.scrollY);
          const rect = await trigger.boundingBox();
          assert.equal(rect.height, 360); assert.equal(rect.width, Math.min(width - 24, 720));
          const fits = await image.evaluate(n => {
            const box = n.getBoundingClientRect();
            const scale = Math.min(box.width / n.naturalWidth, box.height / n.naturalHeight);
            return n.naturalWidth > 0 && getComputedStyle(n).objectFit === 'contain' &&
              n.naturalWidth * scale <= box.width + 0.1 && n.naturalHeight * scale <= box.height + 0.1;
          });
          assert.equal(fits, true);
          for (let repeat = 0; repeat < 2; repeat++) {
            await trigger.press(repeat ? 'Space' : 'Enter');
            assert.deepEqual(await trigger.boundingBox(), {x: 0, y: 0, width, height: 720});
            assert.equal(await page.locator('.gallery-slot').evaluate(n => n.getBoundingClientRect().height), 360);
            assert.equal(await page.locator('.gallery-controls').evaluate(n => getComputedStyle(n).visibility), 'hidden');
            assert.equal(await image.getAttribute('src'), src);
            assert.equal(await image.evaluate(n => getComputedStyle(n).objectFit), 'contain');
            await trigger.click();
            assert.deepEqual(await trigger.boundingBox(), rect);
            assert.equal(await page.evaluate(() => window.scrollY), scroll);
            assert.equal(await trigger.evaluate(n => n === document.activeElement), true);
            assert.equal(await page.locator('.gallery-controls').evaluate(n => getComputedStyle(n).visibility), 'visible');
            assert.equal(await image.getAttribute('src'), src);
          }
          await page.locator('#gallery-next').click();
        }
        assert.equal(new Set(sequence).size, 5);
        assert.equal(await image.getAttribute('src'), sequence[0]);
        await page.locator('#gallery-prev').click(); await ready();
        assert.equal(await image.getAttribute('src'), sequence[4]);
        await page.evaluate(() => { for (let i = 0; i < 12; i++) document.getElementById('gallery-next').click(); });
        await ready(); assert.equal(await image.getAttribute('src'), sequence[1]);
        await page.reload(); await ready();
        for (const zoom of [false, true]) {
          await trigger.focus(); if (zoom) await trigger.press('Enter');
          await trigger.press('ArrowLeft'); assert.equal(await image.getAttribute('src'), sequence[0]);
          for (let i = 1; i < 5; i++) { await trigger.press('ArrowRight'); await ready(); assert.equal(await image.getAttribute('src'), sequence[i]); }
          await trigger.press('ArrowRight'); assert.equal(await image.getAttribute('src'), sequence[4]);
          await trigger.press('ArrowLeft'); await ready(); assert.equal(await image.getAttribute('src'), sequence[3]);
          assert.equal(await trigger.evaluate(n => n === document.activeElement), true);
          assert.equal(await trigger.getAttribute('aria-expanded'), String(zoom));
          await page.locator('#language-toggle').focus(); await page.keyboard.press('ArrowLeft');
          assert.equal(await image.getAttribute('src'), sequence[3]);
          await trigger.focus(); if (zoom) await trigger.press('Escape');
          await page.reload(); await ready();
        }
        // Disable browser cache through routing, then force a new request to fail.
        failImages = true;
        await page.reload(); await remember();
        await page.waitForFunction(() => document.getElementById('gallery-status').textContent.includes('失败'));
        assert.equal(await image.isVisible(), false);
        assert.equal((await trigger.boundingBox()).height, 360);
        await page.locator('#language-toggle').click(); await check(true);
        failImages = false;
        await page.locator('#gallery-next').click(); await ready();
        assert.equal((await status.textContent()).includes('失败'), false);
        // Control preloader callbacks while keeping the real DOM, CSS and image element.
        await page.evaluate(() => { window.controlGalleryRequests = true; document.body.style.overflow = 'auto'; });
        await page.locator('#gallery-next').click();
        await page.locator('#gallery-prev').focus();
        await page.evaluate(() => window.scrollTo(0, 80));
        const savedScroll = await page.evaluate(() => window.scrollY);
        const savedRect = await trigger.boundingBox();
        await trigger.evaluate(n => n.click());
        assert.deepEqual(await trigger.boundingBox(), {x: 0, y: 0, width, height: 720});
        assert.equal(await page.evaluate(() => document.body.style.overflow), 'hidden');
        await page.locator('#language-toggle').evaluate(n => n.click()); await check(false);
        assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
        await page.locator('#language-toggle').evaluate(n => n.click()); await check(true);
        assert.equal(await trigger.getAttribute('aria-label'), 'Restore image');
        await page.evaluate(() => window.galleryRequests[0].onerror());
        assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
        assert.equal(await page.evaluate(() => document.body.style.overflow), 'auto');
        assert.equal(await page.evaluate(() => window.scrollY), savedScroll);
        assert.deepEqual(await trigger.boundingBox(), savedRect);
        assert.equal(await page.locator('#gallery-prev').evaluate(n => n === document.activeElement), true);
        assert.equal(await page.locator('.gallery-controls').evaluate(n => getComputedStyle(n).visibility), 'visible');
        assert.equal(await image.isVisible(), false);
        assert.match(await status.textContent(), /failed.*retry/);
        await page.locator('#gallery-next').click();
        await page.locator('#gallery-next').click();
        await trigger.evaluate(n => n.click());
        const loadingStatus = await status.textContent();
        await page.evaluate(() => { window.galleryRequests[1].onerror(); window.galleryRequests[1].onload(); });
        assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
        assert.equal(await status.textContent(), loadingStatus);
        assert.equal(await image.isVisible(), false);
        await page.evaluate(() => window.galleryRequests[2].onload());
        assert.equal(await image.isVisible(), true);
        assert.equal(await trigger.getAttribute('aria-expanded'), 'true');
        await trigger.click();
        await page.evaluate(() => { window.controlGalleryRequests = false; });
        await page.locator('#gallery-next').click(); await ready();
        await page.screenshot({path: path.join(output, `gallery-${width}.png`), fullPage: true});
        // The overlay covers the navigation visually. Dispatch a DOM click to exercise its close path.
        const about = page.locator('#about-tab');
        await checkOverlayTabSwitch(page, trigger, about, () => about.evaluate(node => node.click()));
        await page.reload();
        await checkAbout(page, output, width);
        // Exercise the actual page, cookies, CSRF, script delivery and HTTP API together.
        await page.reload();
        await page.evaluate(() => { window.savedGallery = document.getElementById('gallery-image'); });
        await page.locator('#screenshots-tab').click();
        await page.waitForFunction(() => !document.getElementById('reload-screenshots').disabled);
        const cards = page.locator('#screenshots-list img');
        const initial = await cards.count();
        await page.locator('#capture-screenshot').click();
        await page.locator('#language-toggle').click();
        await page.waitForFunction(() => !document.getElementById('capture-screenshot').disabled);
        assert.match(await page.locator('#capture-status').textContent(), /Screenshot saved/);
        assert.equal(await cards.count(), initial + 1);
        const screenshot = page.locator('#screenshots-list button').first();
        await screenshot.focus(); await screenshot.press('Enter');
        assert.equal(await screenshot.getAttribute('aria-expanded'), 'true');
        await screenshot.press('Space');
        assert.equal(await screenshot.getAttribute('aria-expanded'), 'false');
        assert.equal(await screenshot.evaluate(n => n === document.activeElement), true);
        await checkOverlayTabSwitch(page, screenshot, about, () => page.locator('#screenshots-tab').dispatchEvent('keydown', {key: 'End'}));
        await about.press('Home');
        assert.equal(await page.locator('#welcome-panel').isVisible(), true);
        assert.equal(await page.evaluate(() => window.savedGallery === document.getElementById('gallery-image')), true);
        await page.reload(); await page.locator('#screenshots-tab').click();
        await page.waitForFunction(n => document.querySelectorAll('#screenshots-list img').length === n, initial + 1);
        await page.locator('.screenshot-delete').first().click();
        await page.waitForFunction(n => document.querySelectorAll('#screenshots-list img').length === n, initial);
        // Seed five actual captures, giving a partial final row at wide viewports.
        for (let i = await cards.count(); i < 5; i++) {
          await page.locator('#capture-screenshot').click();
          await page.waitForFunction(() => !document.getElementById('capture-screenshot').disabled);
        }
        const buttons = page.locator('.screenshot-image');
        const geometry = () => page.locator('.screenshot').evaluateAll(ns => ns.map(n => { const r=n.getBoundingClientRect(); return {top:r.top+scrollY,left:r.left,width:r.width,height:r.height}; }));
        for (const viewport of [width, width === 320 ? 1280 : 320]) {
          await page.setViewportSize({width:viewport,height:720});
          for (const zoom of [false,true]) {
            await buttons.nth(0).focus();
            const slots = await geometry();
            if(zoom) await buttons.nth(0).press('Enter');
            assert.deepEqual(await geometry(), slots, 'expanded slot remains stable');
            let current=0;
            for (const key of ['ArrowRight','ArrowDown','ArrowLeft','ArrowUp','ArrowDown','ArrowDown','ArrowRight','ArrowRight','ArrowDown']) {
              const g=await geometry();
              const rows=[];
              for(let i=0;i<g.length;i++) { let row=rows.find(r=>Math.abs(g[r[0]].top-g[i].top)<1); if(!row)rows.push(row=[]); row.push(i); }
              const r=rows.findIndex(row=>row.includes(current)), c=rows[r].indexOf(current);
              const target= key==='ArrowRight'?rows[r][c+1]:key==='ArrowLeft'?rows[r][c-1]:key==='ArrowUp'?rows[r-1]?.[c]:rows[r+1]?.[c];
              await buttons.nth(current).press(key); current=target??current;
              assert.equal(await buttons.nth(current).evaluate(n=>n===document.activeElement),true);
              assert.equal(await buttons.nth(current).getAttribute('aria-expanded'),String(zoom));
              assert.deepEqual(await geometry(),slots);
            }
            if(zoom) { await buttons.nth(current).press('Escape'); assert.equal(await buttons.nth(current).evaluate(n=>n===document.activeElement),true); }
          }
        }
        await page.setViewportSize({width,height:720});
        records.push({renderedFonts, about: {nativeDisclosures: true, bilingual: true, refresh: true, overlaySwitches: true, noApiRequests: true, entries: 4, explainsEveryTab: true, titlesFollowNavigation: true}, screenshots: {http: true, captureFixture: true, asyncLanguage: true, keyboardZoom: true, reload: true, delete: true}, imageMode: imageDirectory ? 'cached Pexels JPEGs' : 'controlled SVG fixtures; CDN not verified', width, height: 720, mouse: true, tab: true, enter: true, space: true,
          staticTitle: true, title: true, roundTrips: 24, repeatedToggles: 24, refreshFromEnglish: true, refreshFromChinese: true,
          noDanglingDescription: true, removedDescriptions: true, reusedButton: true, visibleFocus: true, gallery: {photos: 5, cycles: true, repeatedRestore: true, ratio: true, failureRecovery: true, expandedFailureRecovery: true, staleExpandedCallbacks: true, rapidSwitch: true, keyboard: true, imageRequests},
          baselineComparison: baselineIdentity ? 'passed; natural gallery shift allowed' : 'not_requested'});
      } finally { await bounded(page.close(), 3000); }
    }
    // Chat history acceptance on the real page over the loopback service: the
    // POST /api/chat protocol with the fixed injected model response, failure
    // isolation, same-origin refresh restore and fresh-context isolation.
    const chatPage = await browser.newPage({viewport: {width: 1280, height: 720}});
    chatPage.setDefaultTimeout(5000);
    chatPage.setDefaultNavigationTimeout(10000);
    // Same external-image interception stance as the layout passes: no CDN.
    await chatPage.route('https://images.pexels.com/**', route => route.abort());
    try {
      const bubbles = () => chatPage.locator('[data-chat-history] .history-bubble');
      await chatPage.goto(sourceIdentity.url, {timeout: 10000});
      await chatPage.locator('#chat-tab').click();
      const container = chatPage.locator('[data-chat-history]');
      await container.waitFor({state: 'visible'});
      await chatPage.waitForFunction(() => {
        const node = document.querySelector('[data-chat-history]');
        return node && node.getAttribute('aria-busy') === 'false';
      });
      // An empty history stays silent: no empty-state copy in either language.
      assert.equal(await chatPage.evaluate(() => document.querySelector('[data-chat-history-status]').textContent), '');
      assert.equal(await container.getAttribute('aria-label'), '聊天历史');
      assert.equal(await container.evaluate(node => node.tabIndex >= 0 && node === document.querySelector('[data-chat-history]')), true);
      const sides = await chatPage.evaluate(() => {
        const live = document.getElementById('chat-live').getBoundingClientRect();
        const history = document.querySelector('[data-chat-history]').getBoundingClientRect();
        return {live, history};
      });
      assert.ok(sides.history.left >= sides.live.right - 1, 'desktop history region sits right of the live column');
      // ---- Provider configuration happens BEFORE any send: the page blocks
      // sending until a provider, key and model have been configured.
      const providerSelect = chatPage.locator('#chat-provider-select');
      const keyInput = chatPage.locator('#chat-api-key-input');
      const fetchModelsButton = chatPage.locator('#chat-fetch-models');
      const modelSelect = chatPage.locator('#chat-model-select');
      const activeConfig = chatPage.locator('#chat-provider-active');
      assert.equal(await chatPage.locator('label[for="chat-provider-select"]').textContent(), '服务商');
      assert.equal(await chatPage.locator('label[for="chat-api-key-input"]').textContent(), 'API Key');
      assert.equal(await chatPage.locator('label[for="chat-model-select"]').textContent(), '模型');
      assert.equal(await providerSelect.inputValue(), '');
      assert.equal(await keyInput.isVisible(), false, 'key entry stays hidden before a provider is chosen');
      assert.equal(await fetchModelsButton.isVisible(), false);
      assert.equal(await keyInput.evaluate(n => n.type), 'password', 'the key input is masked');
      assert.equal(await modelSelect.evaluate(n => n.disabled), true);
      assert.match(await activeConfig.textContent(), /默认/);
      // AC-1/AC-2: choosing a provider reveals the masked key entry; a blank
      // key keeps the list button disabled and no request leaves the page.
      await providerSelect.selectOption('zhipu-cn');
      assert.equal(await keyInput.isVisible(), true);
      assert.equal(await fetchModelsButton.isDisabled(), true, 'an empty key keeps the list button disabled');
      await keyInput.fill('   ');
      assert.equal(await fetchModelsButton.isDisabled(), true, 'a whitespace-only key keeps the list button disabled');
      assert.equal(providerCalls.length, 0, 'a blank key never triggers a request');
      await keyInput.fill('zhipu-acceptance-key');
      assert.equal(await fetchModelsButton.isDisabled(), false);
      // AC-5 UI level: listing models hits the fixed zhipu-cn URL with the
      // entered key as Bearer and no body.
      await fetchModelsButton.click();
      await chatPage.waitForFunction(() => document.querySelectorAll('#chat-model-select option').length === 3);
      assert.equal(await modelSelect.evaluate(n => !n.disabled), true);
      assert.deepEqual(await modelSelect.evaluate(n => [...n.options].map(o => o.value).filter(v => v)), ['mock-a', 'mock-b']);
      assert.deepEqual(providerCalls.map(c => c.method + ' ' + c.url), ['GET https://open.bigmodel.cn/api/paas/v4/models']);
      assert.equal(providerCalls[0].authorization, 'Bearer zhipu-acceptance-key');
      assert.equal(providerCalls[0].body, null, 'the list request carries no body');
      // AC-7: selecting a model commits and displays the effective pairing.
      await modelSelect.selectOption('mock-b');
      await chatPage.waitForFunction(() => document.getElementById('chat-provider-active').textContent.includes('mock-b'));
      assert.ok((await activeConfig.textContent()).includes('智谱中国'), 'active config names the provider');
      // One finished round through the selected provider: real protocol plus
      // one archived turn; the key travels only in the Authorization header.
      await chatPage.locator('#chat-input').fill('你好');
      await chatPage.locator('#chat-send').click();
      await chatPage.waitForFunction(() => document.querySelectorAll('#chat-messages .chat-message').length === 2);
      assert.equal(await chatPage.locator('#chat-messages .chat-message').first().textContent(), '你好');
      assert.equal(await chatPage.locator('#chat-messages .chat-message').nth(1).textContent(), '自选回复');
      assert.equal(providerCalls.length, 2);
      assert.equal(providerCalls[1].method, 'POST');
      assert.equal(providerCalls[1].url, 'https://open.bigmodel.cn/api/paas/v4/chat/completions');
      assert.equal(providerCalls[1].authorization, 'Bearer zhipu-acceptance-key');
      assert.deepEqual(providerCalls[1].body, {model: 'mock-b', stream: false, messages: [{role: 'user', content: '你好'}]});
      // Idle archive merge: the open history follows the finished round in
      // place, without re-entering the Chat tab.
      await chatPage.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 2);
      assert.equal(await bubbles().nth(0).textContent(), '你好');
      assert.equal(await bubbles().nth(1).textContent(), '自选回复');
      // A failed round surfaces an error and stays out of the archive.
      await chatPage.locator('#chat-input').fill('这一条会失败');
      await chatPage.locator('#chat-send').click();
      await chatPage.waitForFunction(() => document.getElementById('chat-status').textContent.includes('失败'));
      assert.equal(await chatPage.locator('#chat-messages .chat-message').count(), 2);
      assert.equal(await bubbles().count(), 2, 'a failed round never reaches the archive');
      assert.equal(await chatPage.locator('#chat-input').inputValue(), '这一条会失败', 'a failed round preserves the input');
      assert.equal(providerCalls.length, 3);
      // Same-origin refresh: the archived round is restored, the page-memory
      // provider selection is cleared and sending is blocked until reconfigured.
      await chatPage.reload();
      await chatPage.locator('#chat-tab').click();
      await chatPage.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 2);
      assert.equal(await bubbles().first().getAttribute('class'), 'history-bubble history-user');
      assert.equal(await bubbles().nth(1).getAttribute('class'), 'history-bubble history-model');
      assert.equal(await bubbles().first().textContent(), '你好');
      assert.equal(await bubbles().nth(1).textContent(), '自选回复');
      assert.equal(await chatPage.locator('#chat-messages .chat-message').count(), 0);
      await chatPage.screenshot({path: path.join(output, 'chat-1280.png'), fullPage: true});
      // A brand-new browser context shares nothing and switches language read-only.
      const freshPage = await browser.newPage({viewport: {width: 1280, height: 720}});
      freshPage.setDefaultTimeout(5000);
      await freshPage.route('https://images.pexels.com/**', route => route.abort());
      try {
        await freshPage.goto(sourceIdentity.url, {timeout: 10000});
        await freshPage.locator('#chat-tab').click();
        await freshPage.waitForFunction(() => {
          const node = document.querySelector('[data-chat-history]');
          return node && node.getAttribute('aria-busy') === 'false';
        });
        assert.equal(await freshPage.evaluate(() => document.querySelector('[data-chat-history-status]').textContent), '');
        await freshPage.locator('#language-toggle').click();
        await freshPage.waitForFunction(() => document.querySelector('[data-chat-history-status]').textContent === '');
      } finally { await bounded(freshPage.close(), 3000); }
      // ---- Provider selection continuation on the reloaded page (AC-7/AC-9
      // UI level): the page-memory configuration is gone, sending is blocked,
      // reconfiguring over minimax-cn works, clearing returns to the default
      // and an empty list stays visible and retryable.
      assert.equal(await providerSelect.inputValue(), '');
      assert.equal(await keyInput.isVisible(), false, 'the key entry is hidden again after the refresh');
      assert.equal(await modelSelect.evaluate(n => n.disabled), true);
      assert.match(await activeConfig.textContent(), /默认/);
      await chatPage.locator('#chat-input').fill('未配置就发送');
      await chatPage.locator('#chat-send').click();
      await chatPage.waitForFunction(() => document.getElementById('chat-provider-status').textContent.includes('请先选择服务商'));
      assert.equal(await chatPage.locator('#chat-messages .chat-message').count(), 0, 'sending without configuration is blocked');
      assert.equal(await chatPage.locator('#chat-input').inputValue(), '未配置就发送', 'the blocked round preserves the input');
      assert.equal(providerCalls.length, 3, 'a blocked send never reaches the backend');
      // Reconfigure over minimax-cn: the fixed URL follows the provider.
      await providerSelect.selectOption('minimax-cn');
      assert.equal(await keyInput.inputValue(), '', 'switching providers clears the draft key');
      await keyInput.fill('minimax-acceptance-key');
      await fetchModelsButton.click();
      await chatPage.waitForFunction(() => document.querySelectorAll('#chat-model-select option').length === 3);
      assert.equal(providerCalls[3].url, 'https://api.minimax.cn/v1/models');
      assert.equal(providerCalls[3].authorization, 'Bearer minimax-acceptance-key');
      await modelSelect.selectOption('mock-a');
      await chatPage.waitForFunction(() => document.getElementById('chat-provider-active').textContent.includes('mock-a'));
      await chatPage.locator('#chat-input').fill('刷新后继续自选');
      await chatPage.locator('#chat-send').click();
      await chatPage.waitForFunction(() => document.querySelectorAll('#chat-messages .chat-message').length === 2);
      assert.equal(providerCalls.length, 5);
      assert.equal(providerCalls[4].url, 'https://api.minimax.cn/v1/chat/completions');
      assert.deepEqual(providerCalls[4].body, {model: 'mock-a', stream: false, messages: [{role: 'user', content: '刷新后继续自选'}]});
      await chatPage.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 4);
      // Clearing the configuration returns to the default and blocks sending again.
      await chatPage.locator('#chat-provider-reset').click();
      await chatPage.waitForFunction(() => document.getElementById('chat-provider-active').textContent.includes('默认'));
      assert.equal(await providerSelect.inputValue(), '');
      assert.equal(await keyInput.isVisible(), false);
      assert.equal(await modelSelect.evaluate(n => n.disabled), true);
      await chatPage.locator('#chat-input').fill('清除后再发送');
      await chatPage.locator('#chat-send').click();
      await chatPage.waitForFunction(() => document.getElementById('chat-provider-status').textContent.includes('请先选择服务商'));
      assert.equal(await chatPage.locator('#chat-messages .chat-message').count(), 2);
      // An empty upstream list is visible and retryable; the failed fetch
      // leaves no candidates behind.
      await providerSelect.selectOption('zhipu-cn');
      await keyInput.fill('empty-key');
      await fetchModelsButton.click();
      await chatPage.waitForFunction(() => document.getElementById('chat-provider-status').textContent.includes('未返回模型'));
      assert.equal(await modelSelect.evaluate(n => n.disabled), true);
      assert.equal(providerCalls.length, 6);
      assert.equal(providerCalls[5].url, 'https://open.bigmodel.cn/api/paas/v4/models');
      assert.equal(providerCalls[5].authorization, 'Bearer empty-key');
      assert.equal(providerCalls[5].body, null);
      await chatPage.screenshot({path: path.join(output, 'chat-provider-1280.png'), fullPage: true});
      records.push({chat: {selectedProviderFlow: true, failureIsolation: true, sameOriginRefresh: true, contextIsolation: true, silentEmptyHistory: true, idleMergeAppend: true, pageMemoryKey: true},
        chatProvider: {labeledControls: true, maskedKeyGatedByProviderChoice: true, blankKeyZeroRequests: true,
          zhipuList: 'GET https://open.bigmodel.cn/api/paas/v4/models', minimaxList: 'GET https://api.minimax.cn/v1/models',
          optionsInOrder: ['mock-a', 'mock-b'], selectionCommit: 'mock-b',
          keyOnlyInAuthorization: true, sendUsesCommittedSnapshot: true,
          refreshClearsSelectionAndBlocksSend: true, providerSwitchClearsDraftKey: true,
          clearConfigReturnsToDefault: true, emptyListVisibleRetryable: true}});
    } finally { await bounded(chatPage.close(), 3000); }
    // 23 preset turns in a fresh context: the exact implicit-paging contract on
    // the real layout — only the most recent page on open, upward exclusive-
    // cursor pages prepending in place, anchor-stable compensation, exhausted
    // termination without further reads, bilingual terminal copy.
    const presetPage = await browser.newPage({viewport: {width: 1280, height: 720}});
    presetPage.setDefaultTimeout(5000);
    await presetPage.route('https://images.pexels.com/**', route => route.abort());
    try {
      await presetPage.goto(sourceIdentity.url, {timeout: 10000});
      const seededTurns = await presetPage.evaluate(async () => {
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
            store.add({turnId: 'preset-' + i, recordedAt: 1700000000000 + i * 1000,
              input: '预设输入 ' + i, reply: '预设回复 ' + i});
          }
          tx.oncomplete = resolve;
          tx.onerror = () => reject(tx.error);
        });
        db.close();
        return true;
      });
      assert.equal(seededTurns, true);
      await presetPage.reload();
      await presetPage.locator('#chat-tab').click();
      const history = presetPage.locator('[data-chat-history]');
      await history.waitFor({state: 'visible'});
      // Opening reads only the most recent page: 10 whole turns, 20 bubbles.
      await presetPage.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 20);
      const openTurns = await presetPage.evaluate(() => {
        const texts = [...document.querySelectorAll('[data-chat-history] .history-bubble')].map(n => n.textContent);
        return {users: texts.filter((_, i) => i % 2 === 0), models: texts.filter((_, i) => i % 2 === 1)};
      });
      assert.deepEqual(openTurns.users, Array.from({length: 10}, (_, k) => '预设输入 ' + (14 + k)), 'open shows exactly the latest 10 turns, ascending');
      assert.deepEqual(openTurns.models, Array.from({length: 10}, (_, k) => '预设回复 ' + (14 + k)), 'each turn keeps user before model on open');
      await presetPage.screenshot({path: path.join(output, 'chat-history-open-1280.png'), fullPage: true});
      // The reserved status-slot rules must hit the live element: normal
      // document flow with a constant 32px height, so status toggles never
      // shift bubbles around the prepend compensation and no feedback ever
      // overlays them (AC-5).
      const slotState = () => presetPage.evaluate(() => {
        const slot = document.getElementById('chat-history-status');
        if (!slot) return null;
        return {isDataNode: slot === document.querySelector('[data-chat-history-status]'),
          position: getComputedStyle(slot).position, height: slot.offsetHeight, text: slot.textContent};
      });
      let slot = await slotState();
      assert.ok(slot, 'status slot carries the reserved #chat-history-status id');
      assert.equal(slot.isDataNode, true, 'id and data attribute mark the same status node');
      assert.equal(slot.position, 'static', 'status slot stays in normal document flow');
      assert.equal(slot.height, 32, 'slot height stays 32px while its copy is empty');
      // One upward user-scale scroll near the top loads the middle page in
      // place and keeps a watched existing bubble's viewport position within
      // 1 CSS pixel across the prepend.
      const watched = '预设输入 20';
      const watchedTop = () => presetPage.evaluate(source => {
        const container = document.querySelector('[data-chat-history]');
        for (const node of container.querySelectorAll('.history-bubble')) {
          if (node.textContent === source) {
            return {rel: node.getBoundingClientRect().top - container.getBoundingClientRect().top,
              count: container.querySelectorAll('.history-bubble').length};
          }
        }
        return null;
      }, watched);
      const beforePrepend = await presetPage.evaluate(source => {
        const container = document.querySelector('[data-chat-history]');
        const watchedNode = [...container.querySelectorAll('.history-bubble')].find(n => n.textContent === source);
        if (!watchedNode) return null;
        container.scrollTop = 60; // measured in the same tick, before the read starts
        return watchedNode.getBoundingClientRect().top - container.getBoundingClientRect().top;
      }, watched);
      assert.ok(Number.isFinite(beforePrepend), 'watched bubble present before the prepend');
      await presetPage.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 40);
      const afterPrepend = await watchedTop();
      assert.equal(afterPrepend.count, 40, 'one upward page load prepends the older 10 turns in place');
      assert.ok(Math.abs(afterPrepend.rel - beforePrepend) <= 1, `watched bubble keeps its viewport position across the prepend (before=${beforePrepend}, after=${afterPrepend.rel}, scrollTop=${await presetPage.evaluate(() => document.querySelector('[data-chat-history]').scrollTop)})`);
      // Reaching the store's beginning terminates implicitly: exhausted copy,
      // oldest turn on top, no duplicates, and further scrolling reads nothing.
      await history.evaluate(node => { node.scrollTop = 20; });
      await presetPage.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 46);
      await presetPage.waitForFunction(() => {
        const node = document.querySelector('[data-chat-history]');
        return node && node.getAttribute('aria-busy') === 'false';
      });
      assert.equal(await presetPage.evaluate(() => document.getElementById('chat-history-status').textContent), '',
        'a fully read-out history shows no notice');
      const allTexts = await presetPage.evaluate(() => [...document.querySelectorAll('[data-chat-history] .history-bubble')].map(n => n.textContent));
      assert.equal(allTexts[0], '预设输入 1', 'oldest turn sits at the top after the final page');
      assert.equal(new Set(allTexts).size, allTexts.length, 'no duplicated bubbles across pages');
      assert.deepEqual(allTexts.filter((_, i) => i % 2 === 0), Array.from({length: 23}, (_, k) => '预设输入 ' + (1 + k)), 'all 23 turns render ascending');
      for (let i = 0; i < 3; i++) await history.evaluate(node => { node.scrollTop = 0; });
      assert.equal(await presetPage.evaluate(() => document.querySelector('[data-chat-history] .history-bubble').textContent), '预设输入 1');
      assert.equal(await presetPage.evaluate(() => document.querySelectorAll('[data-chat-history] .history-bubble').length), 46, 'exhausted history stops reading');
      // Archive tail merge on an open, idle history: rounds sent from the live
      // column append in place without re-entering the tab; a user reading the
      // newest message follows the tail, one scrolled into older pages keeps
      // the viewport untouched. The page blocks sending until a provider is
      // configured, so these rounds go through the selected-provider branch
      // against the same process-level upstream stub.
      await presetPage.locator('#chat-provider-select').selectOption('zhipu-cn');
      await presetPage.locator('#chat-api-key-input').fill('preset-key');
      await presetPage.locator('#chat-fetch-models').click();
      await presetPage.waitForFunction(() => document.querySelectorAll('#chat-model-select option').length === 3);
      await presetPage.locator('#chat-model-select').selectOption('mock-a');
      const chatCallsBefore = providerCalls.length;
      await history.evaluate(node => { node.scrollTop = node.scrollHeight; });
      await presetPage.locator('#chat-input').fill('追加上下文 一');
      await presetPage.locator('#chat-send').click();
      await presetPage.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 48);
      assert.deepEqual(providerCalls[chatCallsBefore].body.messages, [{role: 'user', content: '追加上下文 一'}]);
      const tailTexts = await presetPage.evaluate(() => [...document.querySelectorAll('[data-chat-history] .history-bubble')].map(n => n.textContent));
      assert.deepEqual(tailTexts.slice(-2), ['追加上下文 一', '自选回复'], 'the archived round appends at the bottom in store order');
      assert.equal(await presetPage.evaluate(() => {
        const node = document.querySelector('[data-chat-history]');
        return node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
      }), true, 'a user reading the newest message follows the merged tail');
      await history.evaluate(node => { node.scrollTop = 60; });
      const watchedBefore = await presetPage.evaluate(() => {
        const container = document.querySelector('[data-chat-history]');
        return container.querySelector('.history-bubble').getBoundingClientRect().top - container.getBoundingClientRect().top;
      });
      await presetPage.locator('#chat-input').fill('追加上下文 二');
      await presetPage.locator('#chat-send').click();
      await presetPage.waitForFunction(() => document.querySelectorAll('[data-chat-history] .history-bubble').length === 50);
      assert.deepEqual(providerCalls[chatCallsBefore + 1].body.messages,
        [{role: 'user', content: '追加上下文 一'}, {role: 'assistant', content: '自选回复'}, {role: 'user', content: '追加上下文 二'}],
        'the live POST body keeps growing from the live column only; archive history never leaks in');
      const watchedAfter = await presetPage.evaluate(() => {
        const container = document.querySelector('[data-chat-history]');
        return {rel: container.querySelector('.history-bubble').getBoundingClientRect().top - container.getBoundingClientRect().top,
          pinned: container.scrollTop + container.clientHeight < container.scrollHeight - 1};
      });
      assert.ok(Math.abs(watchedAfter.rel - watchedBefore) <= 1, 'viewport position is preserved when not reading the bottom');
      assert.equal(watchedAfter.pinned, true, 'the view no longer follows the bottom once scrolled away');
      slot = await slotState();
      assert.equal(slot.height, 32, 'slot height stays 32px after tail merges');
      assert.equal(slot.text, '', 'status stays empty across tail merges');
      // The read-out history stays silent in both languages and switching
      // language never rewrites the list.
      await presetPage.locator('#language-toggle').click();
      await presetPage.waitForFunction(() => document.getElementById('chat-history-status').textContent === '');
      assert.equal(await presetPage.evaluate(() => document.querySelectorAll('[data-chat-history] .history-bubble').length), 50, 'switching language never rewrites the merged list');
      await presetPage.locator('#language-toggle').click();
      await presetPage.waitForFunction(() => document.getElementById('chat-history-status').textContent === '');
      await presetPage.screenshot({path: path.join(output, 'chat-history-exhausted-1280.png'), fullPage: true});
      records.push({chatPaging: {presetTurns: 23, openTurns: 10, upwardPages: 2, exclusiveCursorPrepend: true, anchorToleranceCssPx: 1, exhaustedTermination: true, furtherScrollReads: 0, silentReadOut: true, constantStatusSlotPx: 32, statusSlotNormalFlow: true, idleArchiveTailMerge: {appendedTurns: 2, bottomFollow: true, viewportPreserved: true}}});
    } finally { await bounded(presetPage.close(), 3000); }
    assert.equal(hash(fs.readFileSync(source)), sourceIdentity.sha256, 'source changed during acceptance');
    if (baselineIdentity) assert.equal(hash(fs.readFileSync(baselinePath)), baselineIdentity.sha256);
    process.send({result: {imageFiles, source: sourceIdentity, baseline: baselineIdentity, browser: browser.version(),
      playwright: require(path.join(path.dirname(require.resolve(process.env.PLAYWRIGHT_MODULE || path.join(runtime, 'node/node_modules/playwright'))), 'package.json')).version,
      applicationFiles: ['server.cjs','backend/capture.cjs','backend/store.cjs','public/screenshots.js','index.html','public/chat.js'].map(file => identity(path.resolve(__dirname,'..',file))),
      entrySha256: hash(fs.readFileSync(__filename)), node: process.version, records}});
  } finally {
    try { if (browser) await bounded(browser.close(), 3000); }
    finally {
      try { if (server) await bounded(server.close(), 3000); }
      finally {
        try { if (appServer) { appServer.closeAllConnections(); await bounded(new Promise(r => appServer.close(r)), 3000); } }
        finally {
          try { restoreUpstreamStub(); } finally { if (storage) fs.rmSync(storage, {recursive:true,force:true}); }
        }
      }
    }
  }
}

async function supervise() {
  const startedAt = new Date().toISOString();
  const timeout = Number(process.env.BROWSER_TIMEOUT_MS || 90000);
  assert.ok(Number.isInteger(timeout) && timeout >= 100 && timeout <= 300000, 'BROWSER_TIMEOUT_MS: 100..300000');
  const runtime = path.resolve(process.env.DEVDESK_RUNTIME_DIR || '/tmp/devdesk-runtime');
  const temp = fs.mkdtempSync(path.join(runtime, 'browser-acceptance-'));
  let child, browserPid, result, error, timedOut = false, signal;
  const readBrowserPid = () => {
    try { const pid = Number(fs.readFileSync(path.join(temp, 'browser.pid'), 'utf8')); if (Number.isSafeInteger(pid) && pid > 1) browserPid = pid; }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  };
  const kill = (pid, sig) => { if (pid) { try { process.kill(-pid, sig); } catch (e) { if (e.code !== 'ESRCH') throw e; } } };
  try {
    child = spawn(process.execPath, [__filename, ...process.argv.slice(2)], {
      detached: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
      env: {...process.env, BROWSER_ACCEPTANCE_WORKER: '1', TMPDIR: temp,
        PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(process.env.DEVDESK_RUNTIME_CACHE || path.join(runtime, 'shared'), 'browsers'),
        XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || path.join(runtime, 'cache')}});
    child.on('message', message => { if (message.browserPid) browserPid = message.browserPid; if (message.result) result = message.result; if (message.error) error = message.error; });
    const stop = () => { readBrowserPid(); kill(browserPid, 'SIGKILL'); kill(child.pid, 'SIGKILL'); };
    const onSignal = s => { signal = s; stop(); };
    const term = () => onSignal('SIGTERM'), interrupt = () => onSignal('SIGINT');
    process.on('SIGTERM', term); process.on('SIGINT', interrupt);
    const timer = setTimeout(() => { timedOut = true; stop(); }, timeout);
    let exit;
    try { exit = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, sig) => resolve({code, signal: sig})); }); }
    finally { clearTimeout(timer); process.off('SIGTERM', term); process.off('SIGINT', interrupt); }
    if (exit.code !== 0 || !result || timedOut || signal) throw new Error(error || `worker terminated: ${JSON.stringify(exit)}`);
  } catch (e) { error = e.stack || String(e); }
  finally {
    readBrowserPid(); kill(browserPid, 'SIGKILL'); if (child) kill(child.pid, 'SIGKILL');
    await sleep(100);
    fs.rmSync(temp, {recursive: true, force: true});
  }
  const report = {schemaVersion: 1, status: error ? 'failed' : 'passed', startedAt,
    finishedAt: new Date().toISOString(), timedOut, signal: signal || null, ...result, error: error || null};
  const output = process.env.BROWSER_OUTPUT || path.join(runtime, 'browser-acceptance');
  fs.mkdirSync(output, {recursive: true});
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
  process.exitCode = error ? 1 : 0;
}
if (process.env.BROWSER_ACCEPTANCE_WORKER === '1') {
  worker().then(() => process.disconnect()).catch(e => { process.send({error: e.stack || String(e)}); process.exitCode = 1; process.disconnect(); });
} else supervise().catch(e => { console.error(JSON.stringify({status: 'failed', error: e.stack})); process.exitCode = 1; });
