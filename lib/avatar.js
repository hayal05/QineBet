'use strict';

// The avatar is the first letter of the display name (no image upload).
// Works on whole characters as people see them (a letter with its accent, an
// Ethiopic syllable, an emoji), never half of one. Latin letters are shown in
// capitals; scripts without case, such as Amharic, are unchanged.

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

// Returns one character (possibly with accents) to show in the circle.
// Skips leading spaces, quotes, emoji and other symbols when a letter or digit
// follows; if there is none, the first visible character is used; if the name
// is empty, a question mark.
function initialOf(name) {
  const text = typeof name === 'string' ? name.trim() : '';
  let first = null;
  for (const { segment } of segmenter.segment(text)) {
    if (first === null) first = segment;
    if (LETTER_OR_DIGIT.test(segment)) {
      // 'ß' becomes 'SS' in capitals: keep only its first character.
      return [...segmenter.segment(segment.toUpperCase())][0].segment;
    }
  }
  return first === null ? '?' : first;
}

module.exports = { initialOf };
