'use strict';
// Recipe entry point for the independent chat-backend verification suite.
//
// Runs every case in this directory with the frozen independent_runner (node_test).
// Usage:
//   node --test tests/.devdesk/d5defc4b-95bd-5071-9aa9-da2d5fa21a1a/
// or, to use this file directly:
//   node tests/.devdesk/d5defc4b-95bd-5071-9aa9-da2d5fa21a1a/run.cjs
//
// Requirements: Node >= 22 (global fetch, TextEncoder, node:test) and jsdom 26.1.0
// resolved from JSDOM_MODULE, DEVDESK_RUNTIME_CACHE/shared, or the default shared cache path.
//
// The cases assert only on observable behaviour of the delivered application. They need no
// third-party dependency other than jsdom, and they never write outside the system temp
// directory: the .env cases run against an isolated temporary application copy.
const fs = require('node:fs');
const path = require('node:path');
const {spawn} = require('node:child_process');

const HERE = __dirname;
const FILES = [
  'chat-backend.contract.test.cjs',
  'chat-backend.env.test.cjs',
  'chat-page.ui.test.cjs'
];

// Locate jsdom the same way the project's own UI suite does, and report clearly when it is absent.
function resolveJsdom() {
  const candidates = [
    process.env.JSDOM_MODULE,
    process.env.DEVDESK_RUNTIME_CACHE
      ? path.join(process.env.DEVDESK_RUNTIME_CACHE, 'frontend-jsdom-26.1.0/node_modules/jsdom')
      : null,
    path.join('/tmp/devdesk-runtime/shared', 'frontend-jsdom-26.1.0/node_modules/jsdom')
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate;
  }
  return null;
}

const jsdom = resolveJsdom();
if (!jsdom) {
  console.error('jsdom 26.1.0 was not found. Install it outside the source tree with:\n' +
    '  npm install --prefix /tmp/devdesk-runtime/shared/frontend-jsdom-26.1.0 jsdom@26.1.0');
  process.exit(2);
}
process.env.JSDOM_MODULE = jsdom;

const child = spawn(process.execPath, ['--test', ...FILES.map(file => path.join(HERE, file))], {
  stdio: 'inherit',
  cwd: path.resolve(HERE, '../../..'),
  env: {...process.env, JSDOM_MODULE: jsdom}
});
child.on('exit', code => process.exit(code ?? 1));
