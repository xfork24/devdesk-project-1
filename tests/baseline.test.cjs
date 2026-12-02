'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeLabel } = require('../src/label.cjs');

test('trims existing labels', () => assert.equal(normalizeLabel('  alpha  '), 'alpha'));
test('keeps a single separator', () => assert.equal(normalizeLabel('alpha beta'), 'alpha beta'));
test('collapses internal repeated ASCII spaces', () => assert.equal(normalizeLabel('  alpha   beta  '), 'alpha beta'));
test('collapses each independent run of repeated spaces', () => assert.equal(normalizeLabel('x  y  z'), 'x y z'));
test('folds repeated spaces but keeps internal tabs', () => assert.equal(normalizeLabel('a  \tb'), 'a \tb'));
test('is idempotent', () => assert.equal(normalizeLabel(normalizeLabel('  alpha   beta  ')), normalizeLabel('  alpha   beta  ')));
