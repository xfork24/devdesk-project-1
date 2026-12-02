'use strict';

function normalizeLabel(value) {
  return value.replace(/ {2,}/g, ' ').trim();
}

module.exports = { normalizeLabel };
