'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { initialOf } = require('../lib/avatar');

test('Latin names give a capital first letter', () => {
  assert.equal(initialOf('meaza'), 'M');
  assert.equal(initialOf('Meaza Girma'), 'M');
  assert.equal(initialOf('émile'), 'É');
});

test('Amharic (no capitals) is unchanged, whole syllable', () => {
  assert.equal(initialOf('ሜአዛ ግርማ'), 'ሜ');
  assert.equal(initialOf('ቅድስት'), 'ቅ');
});

test('an accent that is a separate character stays with its letter', () => {
  assert.equal(initialOf('e\u0301mile'), 'E\u0301');
});

test('a letter that becomes two when capitalised keeps only its first', () => {
  assert.equal(initialOf('ßeta'), 'S');
});

test('leading spaces, quotes and emoji are skipped when a letter or digit follows', () => {
  assert.equal(initialOf('  "abe"'), 'A');
  assert.equal(initialOf('😀 Bob'), 'B');
  assert.equal(initialOf('🇪🇹 Abebe'), 'A');
  assert.equal(initialOf('7up'), '7');
});

test('with no letter or digit, the first visible character is used (emoji not cut in half)', () => {
  assert.equal(initialOf('😀😀'), '😀');
  assert.equal(initialOf('👩‍👩‍👧 family'), 'F');
  assert.equal(initialOf('***'), '*');
  assert.equal(initialOf('👨‍👩‍👧'), '👨‍👩‍👧');
});

test('empty or non-text names give a question mark, and it is always exactly one visible character', () => {
  for (const bad of ['', '   ', undefined, null, 42, {}, ['a']]) assert.equal(initialOf(bad), '?');
  for (const name of ['Meaza', 'ሜአዛ', '😀', 'e\u0301', '𝓐bc']) {
    assert.equal([...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(initialOf(name))].length, 1, name);
  }
});

test('astral letters work (not split into surrogate halves)', () => {
  assert.equal(initialOf('𐐨bc'), '𐐀'); // Deseret small letter becomes its capital
});
