# Poets Hub – Project Status

Last updated: 2026-11-29

## Current phase
Phases 0-2 built and tested locally (28 automated tests pass). Waiting for: push to GitHub, deploy on Render, connect Neon. Phases 3-8 are written but have NEVER been run (the sandbox has no Django): run `python manage.py makemigrations --check` and `python manage.py test` first, before deploying. Phases 8 (speed) and 9 (launch, code part) are in. All code phases are now written; what is left is running the tests, deploying, and the human steps below.

## Summary
A poets hub where poets publish poems and build an audience. One server-rendered Django app (no separate frontend/backend), mobile-first UI matching `references/ui-mockup.png`.

## Stack (decided)
- App: Django, server-rendered
- Hosting: Render free web service
- Database: Neon Postgres (free)
- Images: Cloudinary (free), avatars/covers only
- Uptime bot: pings `/health` (must not touch the database)
- CDN: none (Cloudflare was dropped). Public pages are cached in the app; hashed CSS is cached by browsers for a year.
- Email: Brevo (free plan, 300 emails/day, verify before relying), sent over its HTTPS API.

## Target scale
About 1,000 registered users, about 300 visitors/day.

## Decisions made
- Custom user model `accounts.User` (set before first migration). Username and email stored lowercase; login accepts username or email.
- Email verification does not block login; it will be required to publish/comment (enforced in Phase 3+). Verification link is signed, valid 3 days; resend has a 60 s cooldown.
- Email uses Django's MAILERS setting with a small custom backend (`core/brevo.py`) that calls Brevo's HTTPS API (`POST /v3/smtp/email`, port 443; no extra package). With no `BREVO_API_KEY` emails print to the terminal/log. SMTP is NOT used: Render's free web services block outbound SMTP ports 25/465/587 (since 2025-09-26), so Brevo's SMTP relay would time out. `DEFAULT_FROM_EMAIL` must be a sender verified in Brevo. If Brevo refuses or is down: signup still works and shows "we could not send the email" with a Resend button; password reset shows the normal "check your email" page and logs the error (so strangers cannot learn which emails are registered).
- Colors: muted text darkened to #6B6B62 and filled buttons use dark sage #5E7348, because the mockup's lighter values fail contrast (muted 3.25:1, white on light sage ~3.3:1). Light sage #7F9468 is kept for decorative use (FAB, tints).
- Home tabs exist (For You, Following, Trending, Latest) but show an empty state until Phase 3-5.
- Explore, Publish, Bookmarks, Profile are "coming soon" placeholders until their phases.
- Single app, not static: poets need instant publishing, edits, logins.
- Heart is the only reaction at first; claps deferred.
- No view counts (avoids a database write per page view).
- Trending = most hearts in 7 days. For You = followed poets + popular.
- No search, notifications, or collections in v1.
- Mobile layout everywhere; centered column on desktop.

## Environment variables
SECRET_KEY, DEBUG (0 in production), ALLOWED_HOSTS (local only), DATABASE_URL (Neon), PYTHON_VERSION=3.12, WEB_CONCURRENCY=2, DEFAULT_FROM_EMAIL (a Brevo-verified sender), BREVO_API_KEY, CONTACT_EMAIL, PAGE_CACHE_SECONDS (optional), SITE_DOMAINS (optional, custom domain). See `.env.example`.

## Known risks
- Without BREVO_API_KEY in production, verification and reset emails only print to the server log. Create the Brevo key and verify a sender before inviting users. Brevo refuses mail from an unverified sender; mail from a free address (gmail.com) tends to land in spam, so authenticate your own domain (SPF/DKIM) when you have one.
- Brevo backend is untested against the real Brevo service (only against a local fake server, and with mocked tests): send yourself a real signup email and password reset first.
- Not yet checked in a real browser/phone: layout vs mockup, fonts, nav on small screens. Check after first deploy.
- Neon connection not tested yet (only SQLite locally). First deploy with DATABASE_URL runs migrations via build.sh.
- HSTS and SECURE_SSL_REDIRECT are not enabled yet (Render already redirects to HTTPS). Decide at launch; HSTS is hard to undo.
- Fonts load from Google Fonts. Self-host later if privacy/speed matters.
- Signup has no captcha (removed by choice). Signup is limited to 10 per IP per hour; watch for spam accounts and use the admin to suspend them.
- Render free web service spins down after 15 min idle (~1 min cold start); uptime bot mitigates.
- Neon free compute is limited; a health check or feed that hits the DB constantly can exhaust it. Public pages are now cached for logged-out visitors, but logged-in browsing and cache misses still query Neon.
- Page cache is untested in production: it relies on the temp folder being writable and on both workers seeing the same folder (true on one Render instance). If Render ever runs more than one instance, each has its own cache and a clear only reaches that instance (hidden content could stay up to 2 minutes there).
- A page cached for 2 minutes can show a stale heart or comment count to logged-out visitors.
- Render outbound bandwidth on the free Hobby plan is small (5 GB per current docs; verify in dashboard). Hashed CSS is cached by browsers for a year, HTML is gzipped and public pages are cached; keep pages light. No CDN, so every visitor's first CSS download comes from Render.
- Cloudinary free credits are shared by storage, bandwidth, transformations. Resize images small.
- Free Render Postgres is not used (Neon instead); Neon free tier has no paid backups, so set up own backup routine.
- User-generated content: moderation tools needed before opening to many users.

- Poems: `core.Poem` (draft/published). Text stored with `\n` line breaks and shown with CSS `white-space: pre-wrap`, so spacing is exact. Max 10,000 chars. Tag is one lowercase word.
- Publishing needs a verified email; unverified users get a draft instead. Editing/deleting filters by author, so other users get a 404.
- Added `/poems/mine/` (drafts + published list with edit/delete) because drafts need somewhere to be found until Profile exists in Phase 4. Not listed in tasks.md.
- The "Aa" size toggle keeps its choice in the browser's localStorage only.

- Profiles live at `/u/<username>/` (route name `poet_profile`); the bottom-nav Profile tab redirects to your own. Edit Profile (`/accounts/profile/edit/`) always edits the logged-in user and only touches display name, bio, location.
- Profile shows up to 50 published poems; paging comes in Phase 5. Followers/following are a fixed 0 until Phase 5.

- Follow: `core.Follow` (unique pair, DB check against self-follow). Follow/unfollow are POST-only, login required; follow button is on profiles (not yet on the poem page). Profile followers/following counts are real now.
- Feeds: 10 per page with Newer/Older links (`?tab=..&page=..`). For You = followed poets first then newest; Trending stays empty until Phase 6 adds hearts. Featured poem = `is_featured` flag set in admin; saving one clears the others; shown above the tabs on page 1 only if published.

- Reactions: heart and bookmark are POST-only, login required, published poems only (no email-verification needed). Comments need login and a verified email. Replies are one level: a reply's parent must be a top-level comment of the same poem. Poem page shows the first 3 top-level comments (oldest first) with replies, plus "View all" to a paged page.
- Delete comment: the commenter or the poem's author; anyone else gets a 404. Deleting a top-level comment deletes its replies.
- Trending = poems with a heart in the last 7 days, ranked by that count. For You = followed poets first, then recent hearts, then newest. Feed counts come from annotations (no extra queries per card).
- Viewing a poem never writes to the database.

- Safety: readers report poems/comments (one report per user per item, 10 reports/hour). Moderators work in /admin/ > Reports: select reports, then "Hide the reported content and mark resolved" or "...and suspend its author". Hidden poems/comments vanish from feeds, profiles, bookmarks and comment counts; only the author and staff can still open a hidden poem. Suspending a user (is_active off) logs them out and hides everything they posted; reactivating brings it back. Superusers are never suspended by these actions.
- Rate limits (Django cache, no packages, no DB writes): signup 10/hour per IP, login 20/10 min per IP and 5 wrong passwords/15 min per username, comments 5/min and 40/hour per user. The cache is per process (2 workers), so limits are up to twice as loose. IP comes from the last X-Forwarded-For entry (the one Render added).
- Captcha: none. The Turnstile integration was removed (core/captcha.py, settings, signup template, tests).
- Terms and Privacy pages exist and are linked from the footer and signup. Contact address comes from CONTACT_EMAIL.

- Page cache (Phase 8): logged-out GET requests only, for Home (`tab` + `page`) and poem pages. A visitor with a session cookie or a `messages` cookie is never served or stored, so nobody sees someone else's page or flash message. Only plain 200 responses without cookies are stored; the key comes from the cleaned tab/page/poem id (not the raw query string) so junk URLs cannot fill it. Time-to-live 120 s (`PAGE_CACHE_SECONDS`, 0 when DEBUG).
- The cache is a separate `pages` cache backed by a file cache in the temp folder, so both gunicorn workers share it and a clear is seen by both. A per-process cache would have left a hidden poem visible in the other worker. The rate limits stay in the default (per-process) cache, so clearing pages never resets them. The folder starts empty on each deploy/restart.
- What clears the cache: any Poem or Comment save/delete (signals), a User save except login/password/verify-only saves, the featured-poem switch, and every moderation action that uses `update()` (unhide, suspend, reactivate). Hearts, bookmarks and follows do NOT clear it, so heart/comment counts on public pages can lag up to 2 minutes; logged-in readers always see live numbers.
- Compression: `GZipMiddleware` for HTML (sits after WhiteNoise, which already serves pre-compressed static files). Hashed CSS gets `immutable`, one-year caching from WhiteNoise's manifest storage. No brotli package added (Cloudflare will do brotli at the edge). Gzip on pages with a CSRF token has a theoretical BREACH risk; Django masks CSRF tokens per response, and logged-in pages are small, so accepted.
- Custom domain (optional): `SITE_DOMAINS` (comma list) adds your domain(s) to allowed hosts and CSRF trusted origins; without it, form posts from a custom domain fail. Not needed on the onrender.com address.
- Uptime bot: `/health` has no database access and no session use; tests cover GET, HEAD and a junk session cookie with zero queries. Use the exact URL `/health` (no trailing slash; `/health/` is a 404).

- Share previews (Phase 9): Open Graph/Twitter tags on poem and profile pages (title, first lines of the poem joined with ' / ', absolute URL; `summary` card, no image). Everything is HTML-escaped by the template. Drafts and hidden poems get `noindex` and no preview; the 404 page is `noindex` too.
- Error pages: `templates/404.html` (full site layout), `500.html`, `403.html` and `403_csrf.html` are standalone (no database, no static files, inline CSS) so they work when the site is broken.
- Backups: daily GitHub Action runs `scripts/backup.sh` (`pg_dump`, gzip, gpg AES-256 with `BACKUP_PASSPHRASE`), kept 30 days as an artifact of a PRIVATE repo. The script refuses to keep a dump with no tables. Tested only with a fake `pg_dump`. Details: `references/backup-and-restore.md`.

## Before you invite poets (Phase 9, your part)
1. Tests pass, deploy done, and every item in "Phase 8: your part" checked.
2. Backups: add the two GitHub secrets, run the workflow once, then do one practice restore into a new Neon database.
3. Brevo: create a free account, verify a sender address (Senders, domains & dedicated IPs), create an API key (SMTP & API > API Keys), then set `BREVO_API_KEY` and `DEFAULT_FROM_EMAIL` (that exact verified address, e.g. `Poets Hub <you@yourdomain.com>`) in Render. Also set a real `CONTACT_EMAIL`. Send yourself a signup email and a password reset from the live site; check the spam folder and Brevo's Transactional > Logs.
4. Get the Terms and Privacy drafts reviewed by a person (ideally a lawyer).
5. Make a superuser, practice hiding a poem and suspending a test user from /admin/ (aim: under a minute).
6. Check the live site on a real phone, and paste a poem link into WhatsApp/Telegram/Slack to see the preview.
7. Note: signup is open to anyone who finds the URL. For a private first round, share the link only with the 10-20 poets. An invite-code feature is not in `tasks.md`; tell me if you want it.
8. Invite 10-20 poets, collect what they find, fix it, then open up.

## Phase 8: your part (cannot be done from code)
1. **Run the tests first** (`makemigrations --check`, `test`). Phase 8 tests are in `core/tests.py` (`PageCacheTests`, `SpeedAndUptimeTests`).
2. (Cloudflare was dropped; nothing to set up here.)
4. **Uptime bot:** monitor `https://YOURSITE/health`, 5-minute interval (Render sleeps after 15 min). Expect HTTP 200 and body `ok`.
5. **Check it is not waking Neon:** after a day, open Neon's dashboard (Monitoring / compute usage). With only the bot pinging, compute should show long idle periods (it scales to zero after 5 minutes). If it is active around the clock, something else is querying: tell me.
6. **Check the cache live:** `curl -sI https://YOURSITE/` twice; the second should show `x-page-cache: HIT`. Then edit a poem and confirm a logged-out window shows the change right away.
7. **Render dashboard:** note outbound bandwidth for the month (limit about 5 GB, verify). Expected use is around 1 GB at the target traffic (see `references/free-tier-limits.md`). Check `curl -sI -H 'Accept-Encoding: gzip' URL | grep -i content-encoding` shows `gzip`.

## Open questions
- A real CONTACT_EMAIL (needed before launch). Terms/Privacy wording needs review.
- No self-service account deletion yet: Terms say to email the contact address.
- Exact hex colors and font names (current values in references/design-tokens.md are estimates from the mockup).
- Domain name.

## Log
- 2026-11-29: Planned stack, phases, and UI direction. No code written yet.
- 2026-11-29: Phase 0 task 1 done. Bare Django project (`config`) created; home route returns a text line; settings read SECRET_KEY, DEBUG, ALLOWED_HOSTS from environment. Checked with `manage.py check` and a test request.
- 2026-11-29: Phase 0 task 2 prepared. Added gunicorn, whitenoise, build.sh, production settings (Render host, secure cookies, static files). Tested locally with gunicorn and DEBUG off: home 200, static files 200. Not yet deployed. Render env vars needed: PYTHON_VERSION=3.12, SECRET_KEY, DEBUG=0, WEB_CONCURRENCY=2.
- 2026-11-29: Built Phases 0 (code parts), 1 and 2 locally: health route, Neon-ready DATABASE_URL, base layout, bottom nav, FAB, shared components, signup/login/logout, email verification, password reset, admin. 28 tests pass; ran under gunicorn with DEBUG off; deploy check clean apart from email backend, HSTS, SSL redirect. Fixed a login bug found by tests (mixed-case username).
- 2026-11-29: Phase 3 code written (model, hand-written migration 0001, form, views, templates, CSS, ~18 tests). Could NOT run anything: sandbox had no network to install Django. Migration was written by hand; confirm with `makemigrations --check`.
- 2026-11-29: Phase 4 partly written (profile page, stats, Edit Profile, Share Profile, default tint cover, ~9 tests). Avatar/cover upload held back: needs Cloudinary keys. Nothing run yet (no Django in sandbox); Phase 3 also still unrun.
- 2026-11-29: Phase 5 code written (Follow model, featured flag, migration 0002 by hand, feeds, pagination, ~19 tests). Not run: no Django in sandbox. Phases 3-5 all need `makemigrations --check` and `test` on your machine.
- 2026-11-29: Phase 6 code written (Heart, Bookmark, Comment; migration 0003 by hand; Trending and For You popularity wired; ~35 new tests). Not run: no Django in sandbox. Phases 3-6 all need `makemigrations --check` and `test` on your machine.
- 2026-11-29: Phase 7 code written (Report model, hide/suspend rules, admin actions, rate limits, Turnstile, Terms, Privacy, migration 0004 by hand, ~35 new tests). Not run: no Django in sandbox. Phases 3-7 all need `makemigrations --check` and `test` on your machine.
- 2026-11-29: Phase 8 code written (page cache + invalidation, gzip, custom-domain switch, uptime-bot tests, ~25 new tests). Not run: no Django in the sandbox; only syntax and undefined-name checks were possible. Phases 3-8 all need `makemigrations --check` and `test` on your machine. Cloudflare, uptime bot and dashboard checks are listed under "Phase 8: your part".
- 2026-11-29: Phase 9 code written (share previews, 404/403/500 pages, backup script + GitHub Action + restore guide, ~10 new tests). Not run: no Django in the sandbox; the backup script was tested with a fake pg_dump only. Phases 3-9 all need `makemigrations --check` and `test` on your machine.
- 2026-11-29: Removed the Turnstile captcha from signup (code, settings, env vars, tests, privacy note). Re-run `python manage.py test` to confirm.
- 2026-11-29: Dropped Cloudflare as CDN (removed `BEHIND_CLOUDFLARE`, the CF-Connecting-IP rate-limit code and its test; Turnstile was still in at that point, removed later the same day). Email switched to Brevo over HTTPS (`core/brevo.py`, ~7 tests) because Render free blocks SMTP; password reset no longer crashes if the email service fails (`PoetPasswordResetForm`). Not run: no Django in the sandbox; the backend was checked against a local fake Brevo server.
