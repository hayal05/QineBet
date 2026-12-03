'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanText, cleanTitle, escapeHtml, renderBody } = require('../lib/text');

test('escapeHtml escapes the five special characters and nothing else', () => {
  assert.equal(escapeHtml(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  assert.equal(escapeHtml('ሰላም world'), 'ሰላም world');
  assert.equal(escapeHtml('&amp;'), '&amp;amp;');            // escaped once, never decoded
});

test('every helper turns non-text into an empty string', () => {
  for (const bad of [undefined, null, 5, {}, ['a'], true]) {
    assert.equal(cleanText(bad), '');
    assert.equal(cleanTitle(bad), '');
    assert.equal(escapeHtml(bad), '');
    assert.equal(renderBody(bad), '');
  }
});

test('cleanText: one kind of line break, no control characters, no trailing spaces, at most one empty line', () => {
  assert.equal(cleanText('a\r\nb\rc\u2028d\u2029e\u0085f'), 'a\nb\nc\nd\ne\nf');
  assert.equal(cleanText('a\u0000b\u0007c\u001bd\u007fe'), 'abcde');
  assert.equal(cleanText('one  \ntwo\t\n\n\n\n\nthree'), 'one\ntwo\n\nthree');
  assert.equal(cleanText('  \n\n hello \n\n  '), 'hello');
  assert.equal(cleanText('a\tb'), 'a\tb');                   // a tab inside a line is kept
});

test('cleanText keeps Amharic, emoji and combining letters whole (NFC)', () => {
  assert.equal(cleanText('ሰላም ለሁላችሁ 🌿'), 'ሰላም ለሁላችሁ 🌿');
  assert.equal(cleanText('e\u0301'), '\u00e9');
});

test('cleanText is idempotent', () => {
  const messy = ' a \r\n\r\n\r\n b\u0000 \n';
  assert.equal(cleanText(cleanText(messy)), cleanText(messy));
});

test('cleanTitle: one line, squeezed spaces, no control characters', () => {
  assert.equal(cleanTitle('  My \n\t poem\u0000 title \r\n'), 'My poem title');
  assert.equal(cleanTitle('ግጥም   ለአገሬ'), 'ግጥም ለአገሬ');
  assert.equal(cleanTitle('   '), '');
});

test('renderBody: blank line starts a paragraph, a single line break becomes <br>', () => {
  assert.equal(renderBody('line one\nline two\n\nstanza two'), '<p>line one<br>line two</p>\n<p>stanza two</p>');
  assert.equal(renderBody('\n\nonly\n\n\n\n'), '<p>only</p>');
  assert.equal(renderBody('a\r\n\r\nb'), '<p>a</p>\n<p>b</p>');
  assert.equal(renderBody(''), '');
  assert.equal(renderBody(' \n \n '), '');
});

test('renderBody never lets typed markup through', () => {
  const evil = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '"><svg onload=alert(1)>',
    "'-alert(1)-'",
    '<a href="javascript:alert(1)">x</a>',
    '&lt;b&gt;',
  ];
  for (const text of evil) {
    const html = renderBody(`${text}\nsecond line\n\n${text}`);
    assert.equal(html, `<p>${escapeHtml(text)}<br>second line</p>\n<p>${escapeHtml(text)}</p>`);
    assert.doesNotMatch(html.replace(/<\/?p>|<br>/g, ''), /[<>"']/);
  }
});

test('renderBody output only ever holds p and br tags', () => {
  const html = renderBody('<b>x</b>\n\n<i>y</i>\nz');
  const tags = [...html.matchAll(/<[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual([...new Set(tags)].sort(), ['</p>', '<br>', '<p>']);
});

// ---- excerpt (T7.6) ---------------------------------------------------------

test('excerpt: short text is returned on one line; long text is cut at a space with an ellipsis', () => {
  const { excerpt } = require('../lib/text');
  assert.equal(excerpt('Line one\nLine two\n\nLine three'), 'Line one Line two Line three');
  const long = excerpt('word '.repeat(100), 50);
  assert.ok(Array.from(long).length <= 51);
  assert.match(long, /word…$/);
  assert.equal(excerpt(''), '');
  assert.equal(excerpt(null), '');
});

test('excerpt: counts characters, so Amharic and emoji are not split', () => {
  const { excerpt } = require('../lib/text');
  const am = excerpt('ሰላም '.repeat(80), 40);
  assert.match(am, /^(ሰላም ?)+…$/);
  const emoji = excerpt('😀'.repeat(300), 20);
  assert.equal(Array.from(emoji).length, 21);
  assert.doesNotMatch(emoji, /\uFFFD/);
});

// ---- reading time (T7.9) ----------------------------------------------------

test('readingMinutes: 200 words a minute, rounded up, never below 1, same rule for Amharic', () => {
  const { readingMinutes } = require('../lib/text');
  assert.equal(readingMinutes(''), 1);
  assert.equal(readingMinutes(null), 1);
  assert.equal(readingMinutes('one two three'), 1);
  assert.equal(readingMinutes('word '.repeat(200)), 1);
  assert.equal(readingMinutes('word '.repeat(201)), 2);
  assert.equal(readingMinutes('ሰላም\n\n'.repeat(450)), 3);
});
