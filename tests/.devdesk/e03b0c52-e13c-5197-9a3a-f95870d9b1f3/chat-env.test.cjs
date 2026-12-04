'use strict';
// 独立验收测试：chat-backend（Task e03b0c52-e13c-5197-9a3a-f95870d9b1f3）—— TC-6 / AC-5。
// 覆盖：loadDotEnv 导出与解析行为、.gitignore 含 .env、server.cjs 无硬编码 Key。
// 零第三方依赖；样例文件只写系统临时目录，finally 恢复环境变量并清理。

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const rootDir = path.resolve(__dirname, '..', '..', '..');
const serverPath = path.join(rootDir, 'server.cjs');
const serverModule = require(serverPath);

test('TC-6a: server.cjs 必须导出 loadDotEnv 函数（AC-5）', () => {
  assert.equal(typeof serverModule.loadDotEnv, 'function',
    'server.cjs 必须导出 loadDotEnv 函数（当前缺失即为 Red）');
});

test('TC-6b: .gitignore 必须包含 .env 忽略项（AC-5）', () => {
  const content = fs.readFileSync(path.join(rootDir, '.gitignore'), 'utf8');
  const lines = content.split(/\r?\n/).map(line => line.trim());
  assert.ok(lines.includes('.env'), '.gitignore 必须有一行 .env 忽略项（基线为空文件，Red）');
});

test('TC-6c: server.cjs 不得硬编码 MINIMAX_API_KEY 或 token 形态字面量（AC-5）', () => {
  const source = fs.readFileSync(serverPath, 'utf8');
  assert.doesNotMatch(source, /MINIMAX_API_KEY\s*[:=]\s*(['"])[^'"]{4,}\1/,
    'server.cjs 不得出现 MINIMAX_API_KEY 的硬编码字面量赋值');
  assert.doesNotMatch(source, /['"]eyJ[A-Za-z0-9_-]{16,}['"]/,
    'server.cjs 不得包含以 eyJ 开头的 token 形态长字面量');
});

test('TC-6d: loadDotEnv 解析注释/空行/引号且仅注入未设置的键（AC-5）', async() => {
  const loadDotEnv = serverModule.loadDotEnv;
  assert.equal(typeof loadDotEnv, 'function', '需要可调用的 loadDotEnv 才能验证解析行为');
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'dotenv-sample-'));
  const samplePath = path.join(tmpDir, '.env');
  await fs.promises.writeFile(samplePath, [
    '# 注释行应被忽略',
    '',
    'PLAIN_VALUE=hello',
    'QUOTED_VALUE="wrapped value"',
    "SINGLE_VALUE='single value'",
    'PRESET_VALUE=from-file',
    '',
  ].join('\n'), 'utf8');
  const touched = ['PLAIN_VALUE', 'QUOTED_VALUE', 'SINGLE_VALUE', 'PRESET_VALUE', 'DOTENV_PATH'];
  const saved = Object.fromEntries(touched.map(key => [key, process.env[key]]));
  process.env.PRESET_VALUE = 'keep-me';
  process.env.DOTENV_PATH = samplePath;
  try {
    const result = loadDotEnv(samplePath);
    if (result && typeof result.then === 'function') await result;
    assert.equal(process.env.PLAIN_VALUE, 'hello', 'PLAIN=VALUE 形式必须原样注入');
    assert.equal(process.env.QUOTED_VALUE, 'wrapped value', '双引号包裹的值必须去引号');
    assert.equal(process.env.SINGLE_VALUE, 'single value', '单引号包裹的值必须去引号');
    assert.equal(process.env.PRESET_VALUE, 'keep-me', '已设置的键不得被文件值覆盖（仅注入未设置的键）');
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fs.promises.rm(tmpDir, {recursive: true, force: true});
  }
});
