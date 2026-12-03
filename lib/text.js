'use strict';

// Plain-text handling for posts. Writers type plain text (no HTML, no rich
// editor): a blank line starts a new paragraph or stanza, a single line break
// stays a line break (poems need that). Nothing the writer types is ever
// treated as markup: it is cleaned when saved and escaped again when shown.

const LINE_BREAKS = /\r\n|\r|\u2028|\u2029|\u0085/g;
// Control characters except the line feed and the tab.
const STRIP = /(?![\n\t])\p{Cc}/gu;

function asText(value) {
  return typeof value === 'string' ? value : '';
}

// For saving a post body: one kind of line break, no control characters,
// no spaces at the end of lines, no more than one empty line in a row, nothing
// before or after the text. Not text gives ''.
function cleanText(value) {
  return asText(value)
    .normalize('NFC')
    .replace(LINE_BREAKS, '\n')
    .replace(STRIP, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// For saving a title: one line, whitespace squeezed to single spaces, no
// control characters.
function cleanTitle(value) {
  return asText(value)
    .normalize('NFC')
    .replace(LINE_BREAKS, ' ')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function escapeHtml(value) {
  return asText(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

// Turns a post body into safe HTML: each block between blank lines becomes a
// paragraph, single line breaks inside it become <br>. Everything is escaped,
// so the result can be printed with <%- %>. Cleans first, so it is also safe
// for text that was stored before the cleaning rules existed.
function renderBody(value) {
  const text = cleanText(value);
  if (text === '') return '';
  return text
    .split('\n\n')
    .map((block) => `<p>${escapeHtml(block).replace(/\n/g, '<br>')}</p>`)
    .join('\n');
}

// A short plain-text summary for share previews and the description meta tag (T7.6): the cleaned text
// on one line, cut at a space near `max` characters (counted as characters, so Amharic and emoji are
// not split in the middle) with an ellipsis added when something was cut. Plain text, not HTML: print
// it with <%= %> so it is escaped.
function excerpt(value, max = 160) {
  const chars = Array.from(cleanText(value).replace(/\s+/g, ' '));
  if (chars.length <= max) return chars.join('');
  let cut = chars.slice(0, max);
  const space = cut.lastIndexOf(' ');
  if (space > max / 2) cut = cut.slice(0, space);
  return cut.join('').replace(/[\s,;:.\u1361-\u1368]+$/u, '') + '\u2026';
}

// Reading time in whole minutes (T7.9): words (runs of non-space characters) in the cleaned text at 200
// a minute, never less than 1. One rule for both languages, because Amharic is also written with spaces
// between words. It is an estimate, shown as "N min read".
const WORDS_PER_MINUTE = 200;
function readingMinutes(value) {
  const text = cleanText(value);
  const words = text === '' ? 0 : text.split(/\s+/).length;
  return Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));
}

module.exports = { cleanText, cleanTitle, escapeHtml, renderBody, excerpt, readingMinutes, WORDS_PER_MINUTE };
