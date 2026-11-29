# Poets Hub – Tasks

Rule: finish phases in order.
Legend: `[-]` dropped | `[ ]` not done | `[~]` built and tested locally (not yet checked on the live site) | `[x]` working live.
Only change `[~]` to `[x]` after checking on the deployed site.
Keep every task small. If a task grows, split it. Update `project_status.md` after each phase.

## Phase 0: Setup
- [x] Create repo and bare Django app
- [ ] Deploy to Render (free web service)
- [~] Create Neon database; connect it via environment variable
- [~] Put all secrets in environment variables (secret key, DB URL, Cloudinary keys)
- [~] Add `/health` route that does NOT touch the database
- [ ] Point the uptime bot at `/health`
- [ ] Create Cloudinary account and keys

Done when: the live URL shows a page that reads from Neon.

## Phase 1: Look and layout
- [~] Put colors, fonts, spacing in one CSS file as variables (see references/design-tokens.md)
- [~] Base template: mobile column, centered column on desktop (max ~480-720px)
- [~] Bottom nav (Home, Explore, Publish, Bookmarks, Profile)
- [~] Floating "+" button (link to Publish)
- [~] Reusable parts: poem card, tag chip, avatar, button, tab row

Done when: an empty page matches the mockup's look.

## Phase 2: Accounts
- [~] Sign up (email, password, @username)
- [~] Log in and log out
- [~] Email verification (free email service: Brevo, sent over its HTTPS API)
- [~] Password reset

Done when: a new person can join and sign in on the live site.

## Phase 3: Poems
- [ ] Poem model: author, title, text, tag, status (draft/published), dates
- [ ] Publish screen: plain text box that keeps line breaks
- [ ] Save as draft; publish
- [ ] Edit and delete own poems only
- [ ] Poem page: tag chip, title, text, author row, read time
- [ ] "Aa" button: text size toggle, remembered in the browser only

Done when: a poet can write, publish, edit, and share a poem link.
Status: code and tests written but NOT yet run (no Django in the sandbox). Tick these `[~]` after `python manage.py makemigrations --check` and `python manage.py test` pass on your machine.

## Phase 4: Profiles
- [ ] Profile fields: display name, bio, location, joined date
- [ ] Avatar upload to Cloudinary (resized small)
- [ ] Optional cover image; default sage tint if none
- [ ] Profile page with Poems tab and stats (poems, followers, following)
- [ ] Edit Profile form
- [ ] Share Profile (copy link)

Done when: anyone can open a poet's page and read their poems.
Status: written, NOT yet run. Profile fields, profile page + stats, Edit Profile and Share Profile are in code. Avatar and cover upload (Cloudinary) are NOT built yet: they need your Cloudinary keys (Phase 0). Followers/following show 0 until Phase 5.

## Phase 5: Follow and feeds
- [ ] Follow / unfollow
- [ ] Home tab Latest: newest published poems
- [ ] Home tab Following: poems from followed poets
- [ ] Home tab Trending: most hearts in last 7 days
- [ ] Home tab For You: followed poets + popular poems
- [ ] Simple next-page pagination (no infinite scroll)
- [ ] Featured poem: one poem chosen in admin

Done when: a new reader can discover poems and get a personal feed.
Status: written, NOT yet run. Follow/unfollow, Latest, Following, For You, pagination and Featured are in code. Trending is an empty state until hearts exist (Phase 6). For You = followed poets first, then everyone else (no 'popular' signal until Phase 6).

## Phase 6: Reactions and comments
- [ ] Heart / unheart (one per user per poem)
- [ ] Bookmark / unbookmark and Bookmarks page
- [ ] Add a comment; one level of replies
- [ ] Top comments (first few) with "View all"
- [ ] Delete own comment; poem author can remove comments on their poem
- [ ] Share button (copy link / phone share sheet)

Done when: readers can respond and save poems.
Status: written, NOT yet run. Also wired the Phase 5 leftovers now that hearts exist: Trending (most hearts in 7 days) and popularity in For You.

## Phase 7: Safety (do before inviting many people)
- [ ] Report button on poems and comments
- [ ] Admin screen: hide content, suspend users
- [ ] Rate limits: signup, login, comments
- [-] Captcha on signup (dropped: removed by choice)
- [ ] Terms page (poets keep their rights; site only displays)
- [ ] Privacy note

Done when: bad content can be removed in under a minute.
Status: written, NOT yet run. There is no captcha on signup (removed). Terms and Privacy are plain-language DRAFTS that need a human/legal review.

## Phase 8: Speed and limits
- [ ] Cache home feed and poem pages for a few minutes; clear on edit
- [ ] Compression and long cache headers for CSS/fonts
- [-] ~~Cloudflare (free) in front~~ (dropped: not using Cloudflare)
- [ ] Confirm the uptime bot is not waking Neon
- [ ] Check Render bandwidth and Neon compute in dashboards

Done when: a normal day of traffic barely uses Neon compute hours.
Status: code and tests written, NOT yet run (no Django in the sandbox). Cache, compression and uptime-bot safety (`/health` tests for GET and HEAD) are in code. Cloudflare was dropped (no CDN; the browser caches the hashed CSS for a year). Reading the Render/Neon dashboards is yours: see "Phase 8: your part" in `project_status.md`. Static files (CSS) were already compressed and cached for a year by the WhiteNoise setup; fonts come from Google Fonts, which caches them itself.

## Phase 9: Launch
- [ ] Page titles and share previews for poems and profiles
- [ ] Custom 404 and error pages
- [ ] Database backup routine
- [ ] Invite 10-20 poets; fix what they find; then open up

Status: written, NOT yet run. Done in code: page titles and share previews (poems and profiles; drafts and hidden poems are `noindex` with no preview), custom 404/403/500 pages, and the backup routine (script + daily GitHub Action + restore guide in `references/backup-and-restore.md`). The backup action has never run against a real Neon database. Inviting 10-20 poets is yours: see "Before you invite poets" in `project_status.md`. Share previews have no image yet (no images beyond avatars/covers, which need Cloudinary).

## Deferred (do NOT build yet)
Notifications, Collections tab, claps (second reaction), comment likes, view counts, search, rich-text formatting, direct messages, recommendation engine.
