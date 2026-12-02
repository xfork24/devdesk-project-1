'use strict';

function normalizeLabel(value) {
  const trimmed = value.trim();
  if (typeof value === 'string') {
    return trimmed.replace(/ {2,}/g, ' ');
  }
  return trimmed;
}

module.exports = { normalizeLabel };
