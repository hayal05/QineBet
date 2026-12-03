'use strict';

// Task 7: home page (T7.2 to T7.4), article page (T7.5), meta tags (T7.6), cache headers (T7.7),
// through the real app with a fake database. The SQL itself is checked in published-posts-db.test.js.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../app');
const { PAGE_SIZE } = require('../db/posts');

const COVER = 'https://res.cloudinary.com/demo/image/upload/v1/qinebet/covers/abc.jpg';

function post(id, over = {}) {
  return {
    id: String(id), title: `Post ${id}`, type: 'poem', language: 'en', published_at: new Date('2026-12-01T10:00:00Z'),
    cover_url: null, author_id: '41', author_name: 'Meaza G.',
    category_id: '3', category_name_en: 'Life', category_name_am: 'ሕይወት', ...over,
  };
}

// Published rows, newest first. The fake honours language, LIMIT and OFFSET like the database does.
let published = [];
const full = {
  7: { ...post(7, { title: 'Where the Rain <b>Remembers</b>', language: 'am', cover_url: COVER }), body: 'First line\nSecond line\n\nNew stanza <script>x</script>', category_id: '9', category_name_en: 'Nature', category_name_am: 'ተፈጥሮ' },
  8: { ...post(8, { title: 'No cover essay', type: 'essay' }), body: 'A short essay.', category_name_en: 'Life', category_name_am: 'ሕይወት' },
};
const queries = [];
const pool = {
  query: async (sql, params) => {
    queries.push({ sql, params });
    if (/p\.body/.test(sql)) { // one post for the article page
      return { rows: full[params[0]] ? [full[params[0]]] : [] };
    }
    if (/FROM posts p\s+JOIN users u/.test(sql)) {
      let rows = published;
      if (/p\.language = \$3/.test(sql)) rows = rows.filter((r) => r.language === params[2]);
      return { rows: rows.slice(params[1], params[1] + params[0]) };
    }
    return { rows: [] }; // sessions and anything else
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

const get = (url, headers) => fetch(`${base}${url}`, { headers });

test('home: empty state when nothing is published', async () => {
  published = [];
  const res = await get('/');
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /Nothing has been published yet/);
  assert.doesNotMatch(html, /class="pager"/);
});

test('home: lists published posts as cards linking to /posts/:id, with author, date and a cover when there is one', async () => {
  published = [post(8, { type: 'essay', title: 'ድንቅ ጽሑፍ', language: 'am', cover_url: COVER }), post(7, { title: 'Plain <i>title</i>' })];
  const html = await (await get('/')).text();
  assert.match(html, /<html lang="en">/);
  assert.match(html, /href="\/posts\/8"/);
  assert.match(html, /href="\/posts\/7"/);
  assert.match(html, /<h3 class="card-title" lang="am">/); // each title has its own language
  assert.match(html, /<h3 class="card-title" lang="en">/);
  assert.match(html, /1 December 2026/);
  assert.match(html, /By <a href="\/users\/41">Meaza G\.<\/a>/); // T8.4: author and category are links
  assert.match(html, /<a href="\/categories\/3" lang="en">Life<\/a>/);
  assert.match(html, /<a href="\/categories\/3" lang="am">ሕይወት<\/a>/);
  assert.match(html, /<img class="cover-img"[^>]+f_auto,q_auto/); // the cover shows, from Cloudinary
  assert.match(html, /loading="lazy"/);
  assert.match(html, /Plain &lt;i&gt;title&lt;\/i&gt;/); // escaped
  assert.doesNotMatch(html, /Plain <i>/);
  assert.doesNotMatch(html, /name="robots" content="noindex"/); // public pages are indexable
});

test('home: a post without a cover shows no broken image', async () => {
  published = [post(7)];
  const html = await (await get('/')).text();
  assert.doesNotMatch(html, /<img/);
});

test('home: paging links keep the language and show only when a page exists', async () => {
  published = Array.from({ length: PAGE_SIZE + 5 }, (_, i) => post(100 - i));
  let html = await (await get('/')).text();
  assert.match(html, /href="\/\?page=2" rel="next"/);
  assert.doesNotMatch(html, /rel="prev"/);
  html = await (await get('/?page=2')).text();
  assert.match(html, /href="\/" rel="prev"/); // page 1 has no page number
  assert.doesNotMatch(html, /rel="next"/);
  assert.match(html, /Page 2/);
  published = Array.from({ length: PAGE_SIZE + 5 }, (_, i) => post(100 - i, { language: 'am' }));
  html = await (await get('/?lang=am')).text();
  assert.match(html, /href="\/\?lang=am&amp;page=2" rel="next"/);
});

test('home: a page past the end shows the empty state, not an error', async () => {
  published = [post(1)];
  const res = await get('/?page=9');
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Nothing has been published yet/);
});

test('home: language filter passes only en or am to the query, marks the current pill, and ignores anything else', async () => {
  published = [post(2, { language: 'am', title: 'አማርኛ' }), post(1, { language: 'en', title: 'English one' })];
  let html = await (await get('/?lang=am')).text();
  assert.match(html, /አማርኛ/);
  assert.doesNotMatch(html, /English one/);
  assert.match(html, /<a class="pill" href="\/\?lang=am" lang="am" aria-current="true">/);
  html = await (await get('/?lang=en')).text();
  assert.match(html, /English one/);
  assert.doesNotMatch(html, /href="\/posts\/2"/);
  queries.length = 0;
  html = await (await get(`/?lang=${encodeURIComponent("fr' OR 1=1 --")}`)).text();
  assert.match(html, /<a class="pill" href="\/" aria-current="true">/); // all languages
  const list = queries.find((q) => /FROM posts p\s+JOIN users u/.test(q.sql));
  assert.doesNotMatch(list.sql, /\$3/);
  assert.equal(list.params.length, 2);
  html = await (await get('/?lang=am&lang=en')).text(); // a list is not a language
  assert.match(html, /aria-current="true">All/);
});

test('home: share tags and the description are present, with the site address', async () => {
  published = [];
  const html = await (await get('/')).text();
  assert.match(html, /<meta property="og:type" content="website">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/qinebet\.example\/">/);
  assert.match(html, /<meta name="twitter:card" content="summary">/);
});

test('article: shows the text safely, in the post language, with cover, category and date', async () => {
  const res = await get('/posts/7');
  const html = await res.text();
  assert.equal(res.status, 200);
  assert.match(html, /<article class="article" lang="am">/);
  assert.match(html, /<h1 class="article-title">Where the Rain &lt;b&gt;Remembers&lt;\/b&gt;<\/h1>/);
  assert.match(html, /<p>First line<br>Second line<\/p>/);
  assert.match(html, /<p>New stanza &lt;script&gt;x&lt;\/script&gt;<\/p>/);
  assert.doesNotMatch(html, /<script>x/);
  assert.match(html, /Poem &middot; <a href="\/categories\/9">ተፈጥሮ<\/a>/); // category in the post's language, linked
  assert.match(html, /By <a href="\/users\/41">Meaza G\.<\/a>/); // author linked (T8.4)
  assert.match(html, /<img class="cover-img"[^>]+fetchpriority="high"/);
  assert.doesNotMatch(html, /loading="lazy"/); // the top image is not lazy
  assert.match(html, /<time datetime="2026-12-01T10:00:00\.000Z">1 December 2026<\/time>/);
  assert.match(html, /class="prose poem"/);
});

test('article: no cover means no image block; an essay is not styled as a poem', async () => {
  const html = await (await get('/posts/8')).text();
  assert.doesNotMatch(html, /article-cover/);
  assert.match(html, /<article class="article" lang="en">/);
  assert.doesNotMatch(html, /class="prose poem"/);
});

test('article: share meta tags (T7.6): title, text excerpt, canonical address, cover image, publish time', async () => {
  const html = await (await get('/posts/7')).text();
  assert.match(html, /<meta property="og:type" content="article">/);
  assert.match(html, /<meta property="og:title" content="Where the Rain &lt;b&gt;Remembers&lt;\/b&gt;">/);
  assert.match(html, /<meta property="og:description" content="First line Second line New stanza &lt;script&gt;x&lt;\/script&gt;">/);
  assert.match(html, /<meta property="og:url" content="https:\/\/qinebet\.example\/posts\/7">/);
  assert.match(html, /<link rel="canonical" href="https:\/\/qinebet\.example\/posts\/7">/);
  assert.match(html, /<meta property="og:image" content="https:\/\/res\.cloudinary\.com\/demo\/image\/upload\/f_auto,q_auto,c_limit,w_1280\/v1\/qinebet\/covers\/abc\.jpg">/);
  assert.match(html, /<meta name="twitter:card" content="summary_large_image">/);
  assert.match(html, /article:published_time" content="2026-12-01T10:00:00\.000Z"/);
  assert.match(html, /<meta name="description" content="First line Second line/);
  const plain = await (await get('/posts/8')).text();
  assert.doesNotMatch(plain, /og:image/);
  assert.match(plain, /twitter:card" content="summary"/);
});

test('article: reading time and share links (T7.9)', async () => {
  let html = await (await get('/posts/7')).text();
  assert.match(html, /<span class="read-time">1 min read<\/span>/);
  assert.match(html, /<nav class="share" aria-label="Share this post">/);
  assert.match(html, /href="https:\/\/t\.me\/share\/url\?url=https%3A%2F%2Fqinebet\.example%2Fposts%2F7&amp;text=Where%20the%20Rain%20%3Cb%3ERemembers%3C%2Fb%3E"/);
  assert.match(html, /href="https:\/\/wa\.me\/\?text=/);
  assert.match(html, /href="https:\/\/www\.facebook\.com\/sharer\/sharer\.php\?u=https%3A%2F%2Fqinebet\.example%2Fposts%2F7"/);
  assert.match(html, /href="https:\/\/twitter\.com\/intent\/tweet\?url=/);
  assert.equal((html.match(/rel="noopener noreferrer"/g) || []).length, 4);
  full[9] = { ...post(9), body: 'word '.repeat(450), category_name_en: 'Life', category_name_am: 'ሕይወት' };
  html = await (await get('/posts/9')).text();
  assert.match(html, /3 min read/);
  delete full[9];
});

test('article: without a site address there are no share links (a link needs the full address)', async () => {
  const app = createApp({ pool });
  const s = await new Promise((resolve) => { const x = app.listen(0, () => resolve(x)); });
  const html = await (await fetch(`http://127.0.0.1:${s.address().port}/posts/7`)).text();
  s.close();
  assert.doesNotMatch(html, /class="share"/);
  assert.match(html, /min read/);
});

test('article: missing, draft, unpublished and malformed ids all give the same 404 page', async () => {
  for (const id of ['999', '0', '007', 'abc', '1e3', '12345678901234567890', '1%27']) {
    const res = await get(`/posts/${id}`);
    assert.equal(res.status, 404, id);
    assert.match(await res.text(), /Page not found/, id);
    assert.doesNotMatch(res.headers.get('cache-control') || '', /public/, id); // a 404 is never publicly cached
  }
});

test('article: the query only runs for plain ids (a malformed id never reaches the database)', async () => {
  queries.length = 0;
  await get('/posts/abc');
  await get('/posts/1;DROP');
  assert.equal(queries.filter((q) => /FROM posts/.test(q.sql)).length, 0);
});

test('cache headers (T7.7): public, one minute, varies by cookie; no cookie is set', async () => {
  published = [post(1)];
  for (const url of ['/', '/?lang=en', '/posts/7']) {
    const res = await get(url);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=60', url);
    assert.match(res.headers.get('vary'), /Cookie/i, url);
    assert.equal(res.headers.get('set-cookie'), null, url);
  }
});

test('navigation: Home is the current page on /', async () => {
  published = [];
  const html = await (await get('/')).text();
  assert.match(html, /<a href="\/" aria-current="page">Home<\/a>/);
});
