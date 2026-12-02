'use strict';

// Independent acceptance assertions for the frozen Task
// "normalize-label-ascii-spaces" (Task id 16b1d27f-9ba8-5e47-934b-0216b402e55a).
//
// This file is workflow validation only. It exercises the public export of
// src/label.cjs through node:test and must not be treated as the project's
// formal regression suite (tests/baseline.test.cjs).
//
// Import path is resolved from this file's own location:
//   tests/.devdesk/<task-uuid>/normalize-label-ascii-spaces.test.cjs
//     -> ../../../src/label.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeLabel } = require('../../../src/label.cjs');

// --- AC-1: internal repeated ASCII spaces collapse to a single space --------

test('AC-1 collapses internal repeated spaces and trims the edges', () => {
  assert.equal(normalizeLabel('  alpha   beta  '), 'alpha beta');
});

test('AC-1 collapses a longer run of internal spaces', () => {
  assert.equal(normalizeLabel('a    b'), 'a b');
});

// --- AC-4: every run collapses independently; other whitespace survives -----

test('AC-4 collapses each run of spaces independently', () => {
  assert.equal(normalizeLabel('x  y  z'), 'x y z');
});

test('AC-4 collapses multiple runs separated by single spaces', () => {
  assert.equal(normalizeLabel('a  b c   d'), 'a b c d');
});

test('AC-4 folds repeated ASCII spaces but keeps internal tabs', () => {
  assert.equal(normalizeLabel('a  \tb'), 'a \tb');
});

// --- AC-2: existing trim behaviour is preserved ---------------------------

test('AC-2 keeps trimming leading and trailing whitespace', () => {
  assert.equal(normalizeLabel('  alpha  '), 'alpha');
});

test('AC-2 returns an empty string for an empty input', () => {
  assert.equal(normalizeLabel(''), '');
});

test('AC-2 returns an empty string for a whitespace-only input', () => {
  assert.equal(normalizeLabel('   '), '');
});

test('AC-2 still trims tabs and newlines at the edges', () => {
  assert.equal(normalizeLabel('\t alpha \n'), 'alpha');
});

// --- AC-3: inputs without repeated spaces keep their existing behaviour -----

test('AC-3 returns a single word unchanged', () => {
  assert.equal(normalizeLabel('alpha'), 'alpha');
});

test('AC-3 keeps a single internal space unchanged', () => {
  assert.equal(normalizeLabel('alpha beta'), 'alpha beta');
});

test('AC-3 keeps internal tabs and newlines unchanged', () => {
  assert.equal(normalizeLabel('a\t\tb'), 'a\t\tb');
  assert.equal(normalizeLabel('a\nb'), 'a\nb');
});

// --- AC-5: idempotency across representative inputs -----------------------

test('AC-5 is idempotent for repeated spaces', () => {
  assert.equal(
    normalizeLabel(normalizeLabel('  alpha   beta  ')),
    normalizeLabel('  alpha   beta  '),
  );
});

test('AC-5 is idempotent for mixed whitespace', () => {
  const input = '  x  y\tz  \n w  ';
  assert.equal(normalizeLabel(normalizeLabel(input)), normalizeLabel(input));
});

test('AC-5 is idempotent for an empty string', () => {
  assert.equal(normalizeLabel(normalizeLabel('')), normalizeLabel(''));
});

// --- AC-6: public export surface is unchanged ------------------------------

test('AC-6 exports normalizeLabel as a callable function', () => {
  assert.equal(typeof normalizeLabel, 'function');
  assert.equal(normalizeLabel.length, 1);
});
