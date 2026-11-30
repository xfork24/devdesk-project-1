'use strict';
/**
 * 独立验收断言 —— Task 5a45f8e7-e852-56d2-8a6d-72376f649f26
 * 目标：devdesk-project-1 欢迎页（index.html）在 head 内声明唯一浅色浏览器主题色 meta。
 *
 * 写入归属（本次 Feature 唯一授权例外）：
 *   /work/tests/.devdesk/5a45f8e7-e852-56d2-8a6d-72376f649f26/theme-color.test.cjs
 * 运行方式（独立只读源容器内，runner = node_test）：
 *   node --test tests/.devdesk/5a45f8e7-e852-56d2-8a6d-72376f649f26/theme-color.test.cjs
 *
 * 约束：
 *   - 仅使用 Node 内置模块（node:test、node:assert/strict、node:fs、node:path），无第三方依赖。
 *   - 只读 /work/index.html（按本文件位置相对解析项目根），不写任何被测文件。
 *   - 失败信息区分三类违规：计数、取值、位置；装载/路径故障使用独立的“装载”措辞，
 *     以便平台把环境故障与业务 Red 区分开。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const TASK_UUID = '5a45f8e7-e852-56d2-8a6d-72376f649f26';
const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..');
const INDEX_PATH = path.join(PROJECT_ROOT, 'index.html');
const EXPECTED_COLOR = '#ffffff';
const EXPECTED_HEAD_META_COUNT = 4;
const FROZEN_REGRESSION_FILES = [
  'test/gallery.test.cjs',
  'test/language-hint.test.cjs',
  'test/screenshots-backend.test.cjs',
  'test/screenshots-integration.test.cjs',
  'test/screenshots-ui.test.cjs',
  'test/welcome-language.test.cjs',
  'tests/welcome.test.cjs'
];
const BASELINE_META_EXPECTATIONS = [
  {label: 'charset', value: 'UTF-8', matches: tag => tag.attributes.charset !== undefined},
  {label: 'viewport', value: 'width=device-width, initial-scale=1', matches: tag => tag.attributes.name === 'viewport'},
  {label: 'description', value: 'DevDesk 演示站点，包含欢迎页和截图历史。', matches: tag => tag.attributes.name === 'description'}
];

/** 解析文档中的全部 meta 标签，保留文档内索引与原始文本。 */
function parseMetaTags(html) {
  const tags = [];
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attributes = {};
    for (const attribute of match[0].matchAll(/([\w-]+)\s*=\s*"([^"]*)"/g)) {
      attributes[attribute[1].toLowerCase()] = attribute[2];
    }
    tags.push({index: match.index, raw: match[0], attributes});
  }
  return tags;
}

/** 以大小写不敏感方式识别 theme-color，保证重复或变体不会被漏计。 */
function isThemeColor(tag) {
  const name = tag.attributes.name;
  return typeof name === 'string' && name.trim().toLowerCase() === 'theme-color';
}

/** 截取首个 <head 与首个 </head> 之间的区间，并统计 head/全文档的 theme-color 声明。 */
function evaluate(html) {
  const headStart = html.indexOf('<head');
  const headEnd = html.indexOf('</head>');
  const hasHead = headStart !== -1 && headEnd !== -1 && headEnd > headStart;
  const tags = parseMetaTags(html);
  const headTags = hasHead ? tags.filter(tag => tag.index >= headStart && tag.index < headEnd) : [];
  return {
    headStart,
    headEnd,
    hasHead,
    tags,
    headTags,
    headThemed: headTags.filter(isThemeColor),
    docThemed: tags.filter(isThemeColor)
  };
}

function readIndex() {
  return fs.readFileSync(INDEX_PATH, 'utf8');
}

function countMessage(scope, actual) {
  return `计数：${scope}必须恰为 1，实际为 ${actual}（0 表示缺少该声明，属于业务 Red）`;
}

// AC-1：head 内恰有一条 theme-color meta。
test('AC-1 head 内 name=theme-color 的 meta 计数恰为 1', () => {
  const result = evaluate(readIndex());
  assert.ok(result.hasHead, '装载：index.html 必须包含成对的 <head> 与 </head>');
  assert.equal(result.headThemed.length, 1, countMessage('head 区间内 theme-color meta 的数量', result.headThemed.length));
});

// AC-1：取值精确为 #ffffff，不接受 #fff、大小写差异、多余空白，也不接受 media 条件声明。
test('AC-1 theme-color 的 content 精确为 #ffffff 且无 media 条件', () => {
  const result = evaluate(readIndex());
  assert.ok(result.hasHead, '装载：index.html 必须包含成对的 <head> 与 </head>');
  assert.equal(result.headThemed.length, 1, countMessage('head 区间内 theme-color meta 的数量', result.headThemed.length));
  const tag = result.headThemed[0];
  assert.equal(
    tag.attributes.name,
    'theme-color',
    `取值：theme-color 的 name 必须精确为 "theme-color"，实际为 ${JSON.stringify(tag.attributes.name)}`
  );
  assert.equal(
    tag.attributes.content,
    EXPECTED_COLOR,
    `取值：theme-color 的 content 必须精确为 "${EXPECTED_COLOR}"，实际为 ${JSON.stringify(tag.attributes.content)}`
  );
  assert.ok(
    !Object.prototype.hasOwnProperty.call(tag.attributes, 'media'),
    `取值：theme-color 不得声明 media 条件，实际为 ${JSON.stringify(tag.attributes.media)}`
  );
});

// AC-1：全文档唯一，避免 head 之外重复声明造成浏览器口径不一致。
test('AC-1 整个 index.html 中 theme-color 标签总数为 1', () => {
  const result = evaluate(readIndex());
  assert.equal(result.docThemed.length, 1, countMessage('全文档 theme-color meta 的总数', result.docThemed.length));
});

// AC-1 / AC-2：声明必须位于首个 <head 与首个 </head> 之间（与服务端注入点语义一致）。
test('AC-1/AC-2 theme-color 声明位于首个 <head 与首个 </head> 之间', () => {
  const result = evaluate(readIndex());
  assert.ok(result.hasHead, '装载：index.html 必须包含成对的 <head> 与 </head>');
  assert.equal(result.docThemed.length, 1, countMessage('全文档 theme-color meta 的总数', result.docThemed.length));
  const tag = result.docThemed[0];
  assert.ok(
    tag.index >= result.headStart && tag.index < result.headEnd,
    `位置：theme-color meta 必须位于首个 <head(${result.headStart}) 与首个 </head>(${result.headEnd}) 之间，实际索引 ${tag.index}`
  );
});

// AC-2：声明以静态标记存在于初始 HTML，不依赖 JavaScript 执行、用户操作或所选语言。
test('AC-2 theme-color 以静态标记存在于初始 HTML，不依赖脚本注入', () => {
  const html = readIndex();
  const result = evaluate(html);
  assert.ok(result.hasHead, '装载：index.html 必须包含成对的 <head> 与 </head>');
  assert.equal(result.headThemed.length, 1, countMessage('head 区间内 theme-color meta 的数量', result.headThemed.length));
  const headHtml = html.slice(result.headStart, result.headEnd);
  assert.ok(
    headHtml.includes(result.headThemed[0].raw),
    '位置：theme-color 必须作为静态标记直接出现在 head 的源码文本中'
  );
  for (const script of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
    assert.ok(
      !script[1].includes('theme-color'),
      '取值：theme-color 不得由脚本插入或改写（脚本内容中出现 theme-color）'
    );
  }
});

// AC-5：差异最小——除新增的 theme-color 外，既有 head 元数据与标题保持不变。
test('AC-5 既有 head 元数据与标题未被改动，新增 meta 仅一条', () => {
  const html = readIndex();
  const result = evaluate(html);
  assert.ok(result.hasHead, '装载：index.html 必须包含成对的 <head> 与 </head>');
  assert.equal(
    result.headTags.length,
    EXPECTED_HEAD_META_COUNT,
    `计数：head 内 meta 标签总数应为 ${EXPECTED_HEAD_META_COUNT}（charset、viewport、description、theme-color），实际为 ${result.headTags.length}，超出“仅新增一行”的差异范围`
  );
  for (const expectation of BASELINE_META_EXPECTATIONS) {
    const matched = result.headTags.filter(expectation.matches);
    assert.equal(matched.length, 1, `计数：既有的 ${expectation.label} meta 必须仍恰好一条，实际为 ${matched.length} 条`);
    assert.equal(
      matched[0].attributes[expectation.label === 'charset' ? 'charset' : 'content'],
      expectation.value,
      `取值：既有的 ${expectation.label} meta 内容必须保持不变，实际为 ${JSON.stringify(matched[0].raw)}`
    );
  }
  assert.match(
    html,
    /<title>\s*欢迎来到这里\s*<\/title>/u,
    '取值：页面标题必须保持为“欢迎来到这里”，未被本次改动影响'
  );
});

// AC-3：断言文件位置与项目根解析正确——先排除装载/路径故障，避免把环境问题记为业务 Red。
test('AC-3 断言文件位于授权目录且项目根解析正确（装载自检）', () => {
  assert.equal(
    __dirname,
    path.join(PROJECT_ROOT, 'tests', '.devdesk', TASK_UUID),
    '装载：断言文件必须位于授权目录 tests/.devdesk/<Task UUID>/ 下'
  );
  assert.ok(fs.existsSync(INDEX_PATH), `装载：相对解析得到的 index.html 不存在：${INDEX_PATH}`);
  const html = readIndex();
  assert.ok(html.trim().length > 0, '装载：index.html 读取结果不能为空');
});

// AC-3：判定口径自检——计数、取值、位置三类违规都必须被判为不通过，证明 Red 来源于业务断言。
test('AC-3 判定口径自检：计数、取值、位置违规均被判为不通过', () => {
  const buildDocument = body => `<!doctype html>\n<html lang="zh-CN">\n<head>\n${body}\n</head>\n<body></body>\n</html>`;
  const declaration = '<meta name="theme-color" content="#ffffff">';

  const baseline = evaluate(buildDocument('<meta name="description" content="x">'));
  assert.equal(baseline.headThemed.length, 0, '计数口径自检：无声明时 head 计数必须为 0');
  assert.equal(baseline.docThemed.length, 0, '计数口径自检：无声明时全文档计数必须为 0');

  const correct = evaluate(buildDocument(`<meta name="description" content="x">\n${declaration}`));
  assert.equal(correct.headThemed.length, 1, '计数口径自检：正确实现时 head 计数必须为 1');
  assert.equal(correct.docThemed.length, 1, '计数口径自检：正确实现时全文档计数必须为 1');
  assert.equal(correct.headThemed[0].attributes.content, EXPECTED_COLOR, '取值口径自检：正确实现时 content 必须为 #ffffff');

  const duplicated = evaluate(buildDocument(`${declaration}\n${declaration}`));
  assert.equal(duplicated.headThemed.length, 2, '计数口径自检：重复声明时 head 计数必须为 2');

  for (const content of ['#fff', '#FFFFFF', ' #ffffff', '#ffffff ', 'white']) {
    const variant = evaluate(buildDocument(`<meta name="theme-color" content="${content}">`));
    assert.notEqual(
      variant.headThemed[0].attributes.content,
      EXPECTED_COLOR,
      `取值口径自检：${JSON.stringify(content)} 必须被判为取值不符`
    );
  }

  const conditional = evaluate(buildDocument('<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">'));
  assert.ok(
    Object.prototype.hasOwnProperty.call(conditional.headThemed[0].attributes, 'media'),
    '取值口径自检：带 media 条件的声明必须被识别为条件声明'
  );

  const misplaced = evaluate(`${buildDocument('<meta name="description" content="x">')}\n<body>${declaration}</body>`);
  assert.equal(misplaced.headThemed.length, 0, '位置口径自检：head 之外的声明不计入 head 计数');
  assert.equal(misplaced.docThemed.length, 1, '位置口径自检：head 之外的声明仍计入全文档计数');
});

// 本文件的可加载导出面：供平台按 NodeTest 接口清单引用本断言文件（.cjs）时保持路径与导出一致。
module.exports = {evaluate, isThemeColor, parseMetaTags};

// AC-4：冻结项目回归入口在候选检出中仍然存在且非空（回归执行本身由平台负责）。
test('AC-4 冻结项目回归入口仍存在且非空', t => {
  const missing = FROZEN_REGRESSION_FILES.filter(file => !fs.existsSync(path.join(PROJECT_ROOT, file)));
  if (missing.length === FROZEN_REGRESSION_FILES.length) {
    t.skip('本次独立运行容器未提供项目回归文件，跳过存在性检查（冻结回归由平台在 Task/Feature 合并候选上执行）');
    return;
  }
  assert.deepEqual(missing, [], `装载：冻结回归入口文件缺失：${missing.join('、')}`);
  for (const file of FROZEN_REGRESSION_FILES) {
    const content = fs.readFileSync(path.join(PROJECT_ROOT, file), 'utf8');
    assert.ok(content.trim().length > 0, `装载：冻结回归文件不得为空：${file}`);
  }
});
