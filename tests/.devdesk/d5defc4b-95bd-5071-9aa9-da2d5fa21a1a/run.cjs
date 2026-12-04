'use strict';
// Recipe entry point for the independent chat-backend verification suite.
//
// IMPORTANT: this file is a convenience launcher for a developer running the suite by hand.
// It is deliberately NOT part of the frozen recipe `files` list, and it never spawns a
// nested `node --test` run when the platform's node_test runner executes it.
//
// Why: the platform's node_test runner treats every file listed in the recipe as a test
// file to execute. If this launcher were listed AND it spawned `node --test` on the same
// test files, the suite would run twice: once directly and once nested. The nested run
// also has its own process lifetime, which made the previous independent run report an
// inflated test count and duplicated failures.
//
// Usage (developer convenience only):
//   node tests/.devdesk/d5defc4b-95bd-5071-9aa9-da2d5fa21a1a/run.cjs
//
// Requirements: Node >= 22 (global fetch, TextEncoder, node:test).
// The cases need no third-party dependency: they use node:test, node:assert and the
// project's own server.cjs module. They never write outside the system temp directory:
// the .env cases run against an isolated temporary application copy.
const path = require('node:path');
const {spawn} = require('node:child_process');

const HERE = __dirname;
const FILES = [
  'chat-backend.contract.test.cjs',
  'chat-backend.env.test.cjs'
];

// The platform runner may execute this file as one of the recipe's test files. In that
// case it must not start a second, nested run of the same suite. Node's test runner sets
// NODE_TEST_CONTEXT in every test file it spawns, so this is the reliable signal.
if (process.env.NODE_TEST_CONTEXT) {
  process.exit(0);
}

// Developer convenience: run the suite directly.
const child = spawn(process.execPath, ['--test', ...FILES.map(file => path.join(HERE, file))], {
  stdio: 'inherit',
  cwd: path.resolve(HERE, '../../..'),
  env: {...process.env}
});
child.on('exit', code => process.exit(code ?? 1));
