# Qinebet — Phases and Tasks

A modern bilingual (Amharic / English) literary and creative publishing platform.

## Stack (decided)

| Component | Choice |
|---|---|
| App | Node.js + Express + EJS (server-rendered, one service) |
| Hosting | Render |
| Database | PostgreSQL 18 on Raff (free tier to start) via `pg`, raw SQL, no ORM |
| Media | Cloudinary |
| Email | Brevo (HTTP API via `fetch`) |
| Monitoring | UptimeBot on `/healthz` |
| Source control | GitHub (feature branch + PR per task) |

Dependencies allowed: `express`, `ejs`, `pg`, `helmet`, `express-rate-limit`, `sanitize-html`, `multer`. Nothing else unless a task clearly requires it.

## UI reference

`docs/ui-reference/ui-reference.jpg` is the visual direction (a mockup originally titled "Sage"; Qinebet is the product name). Use it for look and feel: soft cream background, deep sage green accent, serif headings, rounded cards, pill filters, bottom tab navigation on mobile, image-led article headers.

Items in the mockup that are **not** in the current plan (need your approval before any task includes them): bookmarks / My Library / reading history, comment replies and comment likes, comment sorting, "min read" estimate, share button, search, a Stories / Poems / Authors tab bar. Reading time and share links are cheap and can join Task 7 if approved. The rest are deferred.

## Working rules

- One task at a time. Each task is approved before it starts.
- Each task = one feature branch + one pull request. Nothing merges without an explicit **MERGE**.
- No secrets in code or in GitHub. All config via environment variables.
- Never claim something works if it was not tested. State any testing limits.
- Update `docs/project-status.md` after every completed task.
- Keep it simple: build the simplest thing that works for the target scale (about 1,500 users). No extra layers, abstractions, stored counters, caches or dependencies unless a task clearly needs them.
- Every task from Task 3 onward is split into tiny sub-tasks (about 30 to 100 lines each, one commit each, one quick check each). Sub-task IDs look like `T3.4`. Approval and merge still happen per task (one branch and PR per task).

## Task status key

- [ ] not started
- [~] in progress
- [x] done

## Phase overview

| Phase | Name | Tasks | Sub-task IDs |
|---|---|---|---|
| 0 | Accounts (owner, no code) | Task 0 | 0.1 to 0.6 |
| 1 | Foundation | Tasks 1, 2, C | Task 1 and 2 checklists, C.1 to C.5 |
| 2 | Accounts and users | Tasks 3, 4 | T3.1 to T4.6 |
| 3 | Publishing | Tasks 5, 6 | T5.1 to T6.5 |
| 4 | Public reading | Tasks 7, 8 | T7.1 to T8.4 |
| 5 | Community | Tasks 9, 10, 11 | T9.1 to T11.5 |
| 6 | Hardening and launch | Tasks 12, 13, 14 | T12.1 to T14.6 |

Task C (close-out of Tasks 1 and 2) is an owner task and needs Phase 0 done first.

---

## Phase 0: Accounts

### Task 0: Create accounts (owner, no code)
- [ ] **0.1** Create Raff PostgreSQL database (PostgreSQL 18, free plan, region matching Render)
- [ ] **0.2** Create Render account
- [ ] **0.3** Create Cloudinary account
- [ ] **0.4** Create Brevo account and verify a sender address
- [ ] **0.5** Create UptimeBot account
- [ ] **0.6** Create empty GitHub repository

Secrets go into Render environment settings only. Never paste them into chat or commit them.

---

## Phase 1: Foundation

### Task 1: Scaffold and deploy skeleton (~150 LOC)
- [x] Express app and folder layout (`routes/ db/ views/ lib/ public/`)
- [x] `.gitignore`, `.env.example`, `README.md`
- [x] Numbered SQL migration runner, runs on startup
- [x] `/healthz` runs a DB query and checks UTF-8 encoding
- [x] Render config, `DATABASE_URL` over SSL, pool size about 5
- [ ] Verified on a real deploy (owner step, see project-status.md)
- **Done when:** deployed URL returns healthy and the DB check passes.

### Task 2: Design system and layout (~600 LOC)
- [x] Base layout, header/nav, footer, responsive grid (mobile first). Bottom nav uses Home, Browse, Write, Account (the mockup's Stories/Poems/Authors/Library tabs stay deferred)
- [x] Bilingual typography: Latin serif + Noto Serif Ethiopic, subsetted, `font-display: swap`
- [x] Article card, buttons, form styles
- [x] UI strings in one file (ready for later translation)
- [x] Match the look of `docs/ui-reference/ui-reference.jpg` (palette, serif type, cards, pills, mobile bottom nav)
- **Done when:** a static sample page looks right in English and Amharic on mobile and desktop.

### Task C: Close Tasks 1 and 2 (owner, after Task 0)
- [ ] **C.1** Run locally with a real `DATABASE_URL`. Check: `/healthz` returns ok
- [ ] **C.2** Push to GitHub: branch `task-1-scaffold`, then `task-2-design-system`
- [ ] **C.3** Deploy on Render. Check: live `/healthz` returns ok
- [ ] **C.4** Review the design on a phone and on desktop, in English and Amharic
- [ ] **C.5** Fix anything found in C.1 to C.4 (for example `DATABASE_SSL=no-verify`)
- **Done when:** live `/healthz` returns ok and the design is reviewed on phone and desktop in both languages.

---

## Phase 2: Accounts and users

### Task 3: Registration and email verification (~650 LOC)
- [x] **T3.1** `users` table migration: email, password hash, display name, verified date, role
- [x] **T3.2** scrypt hash and verify helper, with tests
- [x] **T3.3** `sessions` table and session middleware (hashed token in a cookie)
- [x] **T3.4** CSRF token helper and middleware, with a test
- [x] **T3.5** Rate limiter set up for auth routes
- [x] **T3.6** Register page (form only)
- [x] **T3.7** Register POST: validate input, reject duplicate email, create user
- [x] **T3.8** `email_tokens` table and token generate/hash helper
- [x] **T3.9** Brevo send helper (with no API key it logs the email instead of sending)
- [x] **T3.10** Send the verification email on register
- [x] **T3.11** Verify-link route: marks user verified; token expires and is single-use
- [x] **T3.12** Resend verification email, rate limited
- [x] **T3.13** Login page and POST
- [x] **T3.14** Logout
- [x] **T3.15** Nav shows login state, plus a basic `/account` page
- [x] **T3.16** `requireLogin` and `requireVerified` middleware, with tests
- [ ] **T3.17** Real Brevo send test (owner, needs credentials)
- **Done when:** full flow works with a real Brevo send.

### Task 4: Password reset and profile (~350 LOC)
- [x] **T4.1** Forgot-password form, reset token and email
- [x] **T4.2** Reset form and POST: sets new password and ends old sessions
- [x] **T4.3** Profile page
- [x] **T4.4** Edit display name and bio
- [x] **T4.5** Avatar is the user's initial letter (no avatar upload)
- [x] **T4.6** Test that unverified users are blocked from write actions
- **Done when:** reset flow and profile edits work, with permissions enforced on the backend.

---

## Phase 3: Publishing

### Task 5: Posts and categories (~600 LOC)
- [x] **T5.1** `categories` table plus seed data
- [x] **T5.2** `posts` table: type, language (`am`/`en`), status, cover (no stored counters; counts come from `COUNT` queries)
- [x] **T5.3** Helpers: sanitize and line-break rendering (no slugs; URLs use the post id)
- [x] **T5.4** `/write` form: title, body, type, language, category
- [x] **T5.5** Create post as draft
- [x] **T5.6** Publish action, sets publication date
- [x] **T5.7** "My posts" list
- [x] **T5.8** Edit own post (split into three, one commit each):
  - [x] **T5.8a** Data layer: `findOwnPost(pool, userId, postId)` and `updatePost(pool, userId, postId, values)` in `db/posts.js`. One `UPDATE ... WHERE id AND user_id` sets title, body, type, language, category and `updated_at`; it never touches `status` or `published_at`. Returns `updated`, `not_found` (also for someone else's post) or a bad-category result. Tests with the fake pool.
  - [x] **T5.8b** Edit page: `GET /posts/:id/edit` (verified, own post only, else 404) reuses the write form prefilled, with its own action and button text. An Edit link is added to each row of My posts. Strings and tests.
  - [x] **T5.8c** Save edit: `POST /posts/:id/edit` runs `validatePost`, calls `updatePost`, re-shows the form with errors, redirects to My posts on success. Listed in `WRITE_ROUTES`. Tests: another user's post gives 404 and is unchanged; `published_at` stays the same.
- [x] **T5.9** Unpublish back to draft (own published post only; it becomes a draft and its publication date is cleared, so publishing again sets a new date)
- [x] **T5.10** Delete with confirmation (split into three, one commit each):
  - [x] **T5.10a** Data layer: `deletePost(pool, userId, postId)` in `db/posts.js`. One `DELETE ... WHERE id AND user_id`; returns `deleted` or `not_found` (also for someone else's post). Tests with the fake pool.
  - [x] **T5.10b** Confirmation page: `GET /posts/:id/delete` (verified, own post only, else 404) shows the title, a warning that it cannot be undone (and that readers lose a published post), a CSRF form and Cancel. A Delete link is added to each row of My posts. Nothing is deleted by a GET.
  - [x] **T5.10c** Delete route: `POST /posts/:id/delete` calls `deletePost`, redirects to My posts, 404 for someone else's, missing or already-deleted posts. Listed in `WRITE_ROUTES`.
- [x] **T5.11** Ownership tests: nobody can edit or delete another user's post
- **Done when:** a verified user can write, save a draft, publish, edit, and delete.

### Task 6: Cover image upload (~150 LOC)
- [x] **T6.1** Cloudinary upload helper (server-side signed upload via `fetch`; one upload path only)
- [x] **T6.2** `multer` in memory, validating file type and size
- [x] **T6.3** Cover field on the write form, storing only URL and public id
- [x] **T6.4** Delivery URL helper (`f_auto,q_auto`) with lazy loading
- [x] **T6.5** Remove the old image when replaced or when the post is deleted
- **Done when:** a post shows its cover image served from Cloudinary.

---

## Phase 4: Public reading

### Task 7: Home and article pages (~350 LOC)
- [x] **T7.1** Query for latest published posts with simple page numbers (`LIMIT`/`OFFSET`)
- [x] **T7.2** Real home page, replacing the sample
- [x] **T7.3** Next/previous page links
- [x] **T7.4** Language filter
- [x] **T7.5** Article route `/posts/:id`
- [x] **T7.6** Correct `lang` attribute and share meta tags
- [x] **T7.7** `Cache-Control` on public pages
- [x] **T7.8** Remove `/sample` and the placeholder cover
- [x] **T7.9** Reading time and share link (only if owner approves)
- **Done when:** a visitor can browse and read without an account.

### Task 8: Categories and author pages (~250 LOC)
- [x] **T8.1** `/categories` index
- [x] **T8.2** Category page with pagination
- [x] **T8.3** Author page with their published works
- [x] **T8.4** Link author names and categories from cards
- **Done when:** both pages work and paginate.

---

## Phase 5: Community

### Task 9: Comments (~300 LOC)
- [x] **T9.1** `comments` table
- [x] **T9.2** Comment list on the article page, paginated
- [x] **T9.3** Post a comment (verified users only, sanitized)
- [x] **T9.4** Delete own comment
- [x] **T9.5** Moderator role can remove others' comments
- [x] **T9.6** Show comment count on the post (`COUNT` query, no stored counter)
- [~] **T9.7** Permission tests
- **Done when:** commenting works and permissions are enforced.

### Task 10: Reactions (~120 LOC)
- [x] **T10.1** `reactions` table with a unique (user, post) constraint
- [x] **T10.2** Toggle route using `INSERT ... ON CONFLICT`
- [x] **T10.3** Button and counter UI
- [~] **T10.4** Concurrency test: duplicate reactions are impossible
- **Done when:** duplicate reactions are impossible, even with concurrent requests.

### Task 11: View counter (~120 LOC)
- [x] **T11.1** `post_views` table with a hashed viewer key
- [x] **T11.2** Bot filter
- [x] **T11.3** Count on the article page, deduplicated over 24 hours
- [x] **T11.4** Show the counter beside reactions and comments
- [~] **T11.5** Deduplication tests
- **Done when:** refreshes do not inflate the count and users cannot manipulate it.

---

## Phase 6: Hardening and launch

### Task 12: Security pass (~150 LOC)
- [x] **T12.1** Review helmet and CSP
- [x] **T12.2** Audit rate limits on all sensitive endpoints
- [x] **T12.3** Authorization checklist for every write route
- [x] **T12.4** Re-check upload validation
- [x] **T12.5** Error pages with no stack traces
- **Done when:** audit checklist is complete and findings are fixed.

### Task 13: Accessibility and performance pass (~150 LOC)
- [ ] **T13.1** Keyboard navigation check
- [ ] **T13.2** Screen-reader and contrast check
- [ ] **T13.3** Verify image sizes and lazy loading
- [ ] **T13.4** Check main queries have the indexes they need (`EXPLAIN` only on ones that feel slow)
- **Done when:** no blocking issues and slow queries are fixed.

### Task 14: Launch checklist and docs (~50 LOC)
- [ ] **T14.1** Upgrade database to the paid plan (point-in-time recovery)
- [ ] **T14.2** UptimeBot monitoring `/healthz`
- [ ] **T14.3** Backup restore test
- [ ] **T14.4** Environment variable audit
- [ ] **T14.5** Custom domain (optional)
- [ ] **T14.6** Final README and deployment notes
- **Done when:** production is live and monitored.

---

## Estimated size

About 4,000 lines (range 3,500 to 5,000), excluding tests, lockfiles, and `node_modules`.

## Deferred on purpose

Rich text editor, full-text search, fully Amharic interface, Ethiopian calendar dates, CDN, caching layers, admin dashboard, automated tests beyond targeted ones for auth, permissions, reaction uniqueness, and view deduplication. Each returns only when there is a clear need.
