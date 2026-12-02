'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeLabel } = require('../src/label.cjs');

test('trims existing labels', () => assert.equal(normalizeLabel('  alpha  '), 'alpha'));
test('keeps a single separator', () => assert.equal(normalizeLabel('alpha beta'), 'alpha beta'));
test('collapses repeated inner ASCII spaces (user example)', () => assert.equal(normalizeLabel('  alpha   beta  '), 'alpha beta'));
