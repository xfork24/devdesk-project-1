'use strict';
/**
 * Independent verification suite for Task
 * "normalize-label-ascii-space-collapse" (c906018e-6e22-59a4-af3b-ad91938683f7).
 *
 * Frozen inputs:
 *   - Baseline commit : 2a2307745458cbcbc88191f8fdba7b6a08a9561c
 *   - Frozen source   : src/label.cjs  (baseline body: `return value.trim();`)
 *   - Runner          : node_test (node:test)
 *
 * Scope of assertions: the PUBLIC CommonJS export `normalizeLabel` only.
 * This file is independent of the project regression suite
 * (tests/baseline.test.cjs) and must not modify it or src/label.cjs.
 *
 * Import path is resolved from THIS file's location
 * (tests/.devdesk/<Task UUID>/ -> ../../../src/label.cjs).
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const { normalizeLabel } = require(path.join(__dirname, '..', '..', '..', 'src', 'label.cjs'));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Assert that a call throws, and return the thrown error for inspection. */
function captureThrow(fn) {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return null;
}

/** Assert the exact TypeError message shape observed on the frozen baseline. */
function assertTypeError(error, messageFragment, context) {
  assert.ok(error !== null, `${context}: expected a TypeError to be thrown`);
  assert.ok(
    error instanceof TypeError,
    `${context}: expected TypeError, got ${error && error.constructor && error.constructor.name}`
  );
  assert.ok(
    String(error.message).includes(messageFragment),
    `${context}: expected message to include ${JSON.stringify(messageFragment)}, got ${JSON.stringify(error.message)}`
  );
}

// ---------------------------------------------------------------------------
// AC-1: the user-supplied example collapses to a single separating space.
// Baseline expectation: FAILS (baseline keeps the three inner spaces) -> valid Red.
// ---------------------------------------------------------------------------

test('AC-1 user example collapses inner runs of ASCII spaces and trims the edges', () => {
  assert.equal(normalizeLabel('  alpha   beta  '), 'alpha beta');
});

// ---------------------------------------------------------------------------
// AC-2: a single inner separator is preserved.
// Passes on baseline AND on the implementation.
// ---------------------------------------------------------------------------

test('AC-2 a single inner space is preserved', () => {
  assert.equal(normalizeLabel('alpha beta'), 'alpha beta');
});

// ---------------------------------------------------------------------------
// AC-3: every run of two or more U+0020 collapses to exactly one U+0020.
// Baseline expectation: FAILS -> valid Red.
// ---------------------------------------------------------------------------

test('AC-3 exactly two inner spaces collapse to one', () => {
  assert.equal(normalizeLabel('a  b'), 'a b');
});

test('AC-3 three inner spaces collapse to one', () => {
  assert.equal(normalizeLabel('a   b'), 'a b');
});

test('AC-3 a longer run of inner spaces collapses to one', () => {
  assert.equal(normalizeLabel('a' + ' '.repeat(9) + 'b'), 'a b');
});

test('AC-3 multiple independent runs each collapse to one', () => {
  assert.equal(normalizeLabel('a  b   c    d'), 'a b c d');
});

test('AC-3 a run inside a longer label collapses without touching other words', () => {
  assert.equal(normalizeLabel('  first   second  third   fourth  '), 'first second third fourth');
});

test('AC-3 the collapsed run is exactly one U+0020 and not another whitespace char', () => {
  const result = normalizeLabel('a  b');
  assert.equal(result.length, 3);
  assert.equal(result.charCodeAt(1), 0x20, 'separator must be U+0020');
});

// ---------------------------------------------------------------------------
// AC-4: leading/trailing whitespace handling stays on the baseline trim path;
// empty and all-space inputs return the empty string.
// Passes on baseline AND on the implementation.
// ---------------------------------------------------------------------------

test('AC-4 leading and trailing ASCII spaces are trimmed', () => {
  assert.equal(normalizeLabel('  alpha  '), 'alpha');
});

test('AC-4 leading and trailing tabs and newlines are trimmed like the baseline', () => {
  assert.equal(normalizeLabel('\talpha\t'), 'alpha');
  assert.equal(normalizeLabel('\nalpha\n'), 'alpha');
  assert.equal(normalizeLabel('\r\nalpha\r\n'), 'alpha');
});

test('AC-4 an empty string returns the empty string', () => {
  assert.equal(normalizeLabel(''), '');
});

test('AC-4 an all-space string returns the empty string', () => {
  assert.equal(normalizeLabel('   '), '');
});

test('AC-4 an all-space string of many spaces returns the empty string', () => {
  assert.equal(normalizeLabel(' '.repeat(20)), '');
});

// ---------------------------------------------------------------------------
// AC-5: inner whitespace other than U+0020 is left untouched; collapsing is
// limited to runs of U+0020. Passes on baseline AND on the implementation.
// ---------------------------------------------------------------------------

test('AC-5 an inner tab is preserved', () => {
  assert.equal(normalizeLabel('a\tb'), 'a\tb');
});

test('AC-5 an inner newline is preserved', () => {
  assert.equal(normalizeLabel('a\nb'), 'a\nb');
});

test('AC-5 an inner carriage return is preserved', () => {
  assert.equal(normalizeLabel('a\rb'), 'a\rb');
});

test('AC-5 an inner non-breaking space is preserved', () => {
  assert.equal(normalizeLabel('a\u00a0b'), 'a\u00a0b');
});

test('AC-5 an inner form feed is preserved', () => {
  assert.equal(normalizeLabel('a\fb'), 'a\fb');
});

test('AC-5 an inner vertical tab is preserved', () => {
  assert.equal(normalizeLabel('a\vb'), 'a\vb');
});

test('AC-5 a run of ASCII spaces adjacent to an inner tab collapses only the spaces', () => {
  // 'a  \tb' -> baseline 'a  \tb'; the implementation folds 'a  ' to 'a ' but
  // leaves the tab alone: 'a \tb'.
  assert.equal(normalizeLabel('a  \tb'), 'a \tb');
});

test('AC-5 mixed inner whitespace is preserved when no ASCII space run is present', () => {
  assert.equal(normalizeLabel('a\t \nb'), 'a\t \nb');
});

test('AC-5 a tab-delimited pair with an ASCII space run keeps the tab intact', () => {
  assert.equal(normalizeLabel('alpha\t  beta'), 'alpha\t beta');
});

// ---------------------------------------------------------------------------
// AC-6: non-primitive-string inputs keep the frozen baseline's exact result
// or thrown error. Passes on baseline AND on the implementation.
// These expectations were observed on the frozen baseline, not inferred.
// ---------------------------------------------------------------------------

test('AC-6 null throws the baseline TypeError', () => {
  const error = captureThrow(() => normalizeLabel(null));
  assertTypeError(error, "Cannot read properties of null (reading 'trim')", 'null');
});

test('AC-6 undefined throws the baseline TypeError', () => {
  const error = captureThrow(() => normalizeLabel(undefined));
  assertTypeError(error, "Cannot read properties of undefined (reading 'trim')", 'undefined');
});

test('AC-6 a number throws the baseline TypeError', () => {
  const error = captureThrow(() => normalizeLabel(42));
  assertTypeError(error, 'value.trim is not a function', 'number');
});

test('AC-6 a plain object throws the baseline TypeError', () => {
  const error = captureThrow(() => normalizeLabel({}));
  assertTypeError(error, 'value.trim is not a function', 'plain object');
});

test('AC-6 an array throws the baseline TypeError', () => {
  const error = captureThrow(() => normalizeLabel([]));
  assertTypeError(error, 'value.trim is not a function', 'array');
});

test('AC-6 a boolean throws the baseline TypeError', () => {
  const error = captureThrow(() => normalizeLabel(true));
  assertTypeError(error, 'value.trim is not a function', 'boolean');
});

test('AC-6 an object with its own trim method keeps the baseline result and receiver', () => {
  const receiver = { trimmed: false };
  receiver.trim = function trim() {
    this.trimmed = true;
    return 'trimmed';
  };
  assert.equal(normalizeLabel(receiver), 'trimmed');
  assert.equal(receiver.trimmed, true, 'trim must be invoked on the original receiver');
});

test('AC-6 a String wrapper object is not collapsed and returns the baseline primitive', () => {
  const wrapped = new String('a  b');
  const result = normalizeLabel(wrapped);
  assert.equal(result, 'a  b', 'a String wrapper must keep its inner spaces');
  assert.equal(typeof result, 'string', 'the baseline returns the trimmed primitive');
  assert.equal(result instanceof String, false, 'the baseline result is not a String object');
});

test('AC-6 a String wrapper object is still trimmed at the edges', () => {
  assert.equal(normalizeLabel(new String('  x  ')), 'x');
});

test('AC-6 a String wrapper holding a collapsed run stays uncollapsed', () => {
  assert.equal(normalizeLabel(new String('a   b')), 'a   b');
});

// ---------------------------------------------------------------------------
// AC-7: the CommonJS export surface is unchanged and the module stays loadable.
// Passes on baseline AND on the implementation.
// ---------------------------------------------------------------------------

test('AC-7 the module exposes exactly the normalizeLabel export', () => {
  const moduleExports = require(path.join(__dirname, '..', '..', '..', 'src', 'label.cjs'));
  assert.deepEqual(
    Object.keys(moduleExports).sort(),
    ['normalizeLabel'],
    'export set must remain exactly { normalizeLabel }'
  );
  assert.equal(typeof moduleExports.normalizeLabel, 'function');
  assert.equal(moduleExports.normalizeLabel.length, 1, 'signature stays a single parameter');
});

test('AC-7 the public export is callable through destructured require', () => {
  const { normalizeLabel: imported } = require(path.join(__dirname, '..', '..', '..', 'src', 'label.cjs'));
  assert.equal(typeof imported, 'function');
  // AC-7 is about the export surface only: the value below follows the
  // baseline trim behavior and must not be asserted as a collapsed result.
  assert.equal(imported('  alpha  '), 'alpha');
});

test('AC-7 the module source declares no external dependency', () => {
  const fs = require('node:fs');
  const source = fs.readFileSync(
    path.join(__dirname, '..', '..', '..', 'src', 'label.cjs'),
    'utf8'
  );
  const requires = [...source.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  assert.deepEqual(requires, [], 'src/label.cjs must not add any require() dependency');
});

// ---------------------------------------------------------------------------
// AC-8: calling twice yields the same result as calling once.
// Passes on baseline AND on the implementation.
// ---------------------------------------------------------------------------

test('AC-8 the user example is idempotent', () => {
  const once = normalizeLabel('  alpha   beta  ');
  const twice = normalizeLabel(normalizeLabel('  alpha   beta  '));
  // AC-8 asserts idempotency only. The concrete collapsed value is covered by
  // AC-1, so this case holds on the frozen baseline and on the implementation.
  assert.equal(twice, once);
});

test('AC-8 an ordinary label is idempotent', () => {
  const once = normalizeLabel('alpha beta');
  assert.equal(normalizeLabel(once), once);
});

test('AC-8 the empty string is idempotent', () => {
  const once = normalizeLabel('');
  assert.equal(normalizeLabel(once), once);
  assert.equal(once, '');
});

test('AC-8 a label with inner whitespace runs is idempotent', () => {
  const once = normalizeLabel('a   b');
  assert.equal(normalizeLabel(once), once);
});
