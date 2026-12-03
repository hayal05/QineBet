'use strict';

// Task 8: categories index (T8.1), category page (T8.2), author page (T8.3), links from cards (T8.4),
// through the real app with a fake database. The SQL itself is checked in published-posts-db.test.js.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { PAGE_SIZE } = require('../db/posts');

const categories = [
  { id: '1', name_en: 'Love', name_am: 'ፍቅር', post_count: '2' },
  { id: '2', name_en: 'Family <i>', name_am: 'ቤተሰብ', post_count: '1' },
  { id: '3', name_en: 'Nature', name_am: 'ተፈጥሮ', post_count: '0' },
];
const people = { 5: { id: '5', display_name: 'Meaza G.', bio: '', created_at: new Date('2026-06-15T10:00:00Z') } };
function post(id, over = {}) {
  return {
    id: String(id), title: `Post ${id}`, type: 'story', language: 'en', published_at: new Date('2026-12-01T10:00:00Z'), cover_url: null,
    author_id: '5', author_name: 'Meaza G.', category_id: '1', category_name_en: 'Love', category_name_am: 'ፍቅር', ...over,
  };
}
let listRows = [];
const queries = [];
const pool = {
  query: async (sql, params) => {
    queries.push({ sql, params });
    if (/count\(p\.id\)/.test(sql)) return { rows: categories };
    if (/^SELECT id, name_en, name_am FROM categories WHERE id/.test(sql)) return { rows: categories.filter((c) => c.id === params[0]) };
    if (/^SELECT id, display_name, bio, created_at FROM users/.test(sql)) return { rows: people[params[0]] ? [people[params[0]]] : [] };
    if (/FROM posts p\s+JOIN users u/.test(sql)) return { rows: listRows.slice(params[1], params[1] + params[0]) };
    return { rows: [] };
  },
};

let server;
let base;
before(async () => {
  const app = createApp({ pool, appUrl: 'https://qinebet.example' });
  await new Promise((resolve) => { server = app.listen(0, resolve); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((resolve) => server.close(resolve)));
const get = (url) => fetch(`${base}${url}`);

test('T8.1 /categories lists every category with its published count, both names, escaped', async () => {
  const res = await get('/categories');
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /<h1>Browse by category<\/h1>/);
  assert.match(html, /href="\/categories\/1"/);
  assert.match(html, /<span lang="en">Love<\/span> <span class="cat-am" lang="am">ፍቅር<\/span>/);
  assert.match(html, /2 posts/);
  assert.match(html, /1 post</); // singular
  assert.match(html, /0 posts/);
  assert.match(html, /Family &lt;i&gt;/);
  assert.doesNotMatch(html, /Family <i>/);
  assert.match(html, /<a href="\/categories" aria-current="page">Browse<\/a>/); // Browse tab is current
  assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
  assert.match(res.headers.get('vary'), /Cookie/i);
  assert.doesNotMatch(html, /name="robots" content="noindex"/);
  assert.doesNotMatch(html, /\[(categories|nav|post|pager)\.[a-zA-Z.]+\]/);
});

test('T8.2 a category page shows its posts as cards, with a way back and no pager for one page', async () => {
  listRows = [post(2), post(1, { language: 'am', title: 'አማርኛ' })];
  const res = await get('/categories/1');
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /<h1><span lang="en">Love<\/span> <span class="cat-am" lang="am">ፍቅር<\/span><\/h1>/);
  assert.match(html, /<title>Love \| Qinebet<\/title>/);
  assert.equal((html.match(/class="card"/g) || []).length, 2);
  assert.match(html, /href="\/categories"><svg/);
  assert.doesNotMatch(html, /class="pager"/);
  assert.match(html, /og:url" content="https:\/\/qinebet\.example\/categories\/1"/);
  assert.equal(res.headers.get('cache-control'), 'public, max-age=60');
});

test('T8.2 the category id goes to the query as a parameter; a category with no posts shows a message', async () => {
  listRows = [];
  queries.length = 0;
  const html = await (await get('/categories/3')).text();
  assert.match(html, /Nothing has been published in this category yet/);
  const list = queries.find((q) => /FROM posts p\s+JOIN users u/.test(q.sql));
  assert.deepEqual(list.params, [13, 0, '3']);
});

test('T8.2 pagination: next and previous links, page past the end is an empty page, junk page numbers mean page 1', async () => {
  listRows = Array.from({ length: PAGE_SIZE + 4 }, (_, i) => post(100 - i));
  let html = await (await get('/categories/1')).text();
  assert.match(html, /href="\/categories\/1\?page=2" rel="next"/);
  assert.doesNotMatch(html, /rel="prev"/);
  html = await (await get('/categories/1?page=2')).text();
  assert.match(html, /href="\/categories\/1" rel="prev"/);
  assert.doesNotMatch(html, /rel="next"/);
  assert.equal((html.match(/class="card"/g) || []).length, 4);
  html = await (await get('/categories/1?page=9')).text();
  assert.match(html, /Nothing has been published in this category yet/);
  html = await (await get('/categories/1?page=abc')).text();
  assert.equal((html.match(/class="card"/g) || []).length, PAGE_SIZE);
});

test('T8.2 an unknown or malformed category id gives the styled 404, and a malformed one never reaches the database', async () => {
  for (const id of ['99', '0', '01', 'abc', '1e3', '9'.repeat(16)]) {
    const res = await get(`/categories/${id}`);
    assert.equal(res.status, 404, id);
    assert.match(await res.text(), /Page not found/, id);
  }
  queries.length = 0;
  await get('/categories/abc');
  assert.equal(queries.filter((q) => /categories/.test(q.sql)).length, 0);
});

test('T8.3 the author page lists only that author\'s published posts, with the person\'s id as a parameter', async () => {
  listRows = [post(8), post(7, { type: 'poem' })];
  queries.length = 0;
  const res = await get('/users/5');
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /<h2 id="works-h">Published writing<\/h2>/);
  assert.equal((html.match(/class="card"/g) || []).length, 2);
  const list = queries.find((q) => /FROM posts p\s+JOIN users u/.test(q.sql));
  assert.deepEqual(list.params, [13, 0, '5']);
  assert.match(list.sql, /p\.status = 'published' AND p\.user_id = \$3/);
});

test('T8.3 the author page shows a message when nothing is published, and paginates under /users/:id', async () => {
  listRows = [];
  assert.match(await (await get('/users/5')).text(), /Nothing published yet\./);
  listRows = Array.from({ length: PAGE_SIZE + 1 }, (_, i) => post(50 - i));
  let html = await (await get('/users/5')).text();
  assert.match(html, /href="\/users\/5\?page=2" rel="next"/);
  html = await (await get('/users/5?page=2')).text();
  assert.match(html, /href="\/users\/5" rel="prev"/);
  assert.equal((await get('/users/999')).status, 404);
});

test('T8.4 cards link the author to /users/:id and the category to /categories/:id, above the whole-card link', async () => {
  listRows = [post(8)];
  const html = await (await get('/categories/1')).text();
  assert.match(html, /<a href="\/users\/5">Meaza G\.<\/a>/);
  assert.match(html, /<a href="\/categories\/1" lang="en">Love<\/a>/);
  assert.match(html, /<a href="\/posts\/8">Post 8<\/a>/);
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/css/main.css'), 'utf8');
  assert.match(css, /\.card-type a, \.card-meta a \{ position: relative; z-index: 1; \}/);
});
