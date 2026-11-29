# Architecture notes

## Why one server-rendered app
- Poets need instant publish/edit; a static site needs a rebuild per change (build minutes, delay).
- One codebase to deploy and maintain.
- Caching public pages gives most static-site benefits.

## Data model (starting point)
- User (username, email, display name, bio, location, avatar URL, cover URL, joined)
- Poem (author, title, text, tag, status, created, published)
- Follow (follower, followed)
- Heart (user, poem) unique pair
- Bookmark (user, poem) unique pair
- Comment (user, poem, parent nullable, text, created)
- Report (user, target type/id, reason, status)

## Caching plan
- Cache home feed and poem pages for a few minutes in the app.
- Clear affected pages when a poem is edited or deleted.
- Hashed static files are cached by browsers for a year (WhiteNoise); no CDN.
- `/health` returns "ok" without database access.

## Moderation minimum
Report button, admin hide/suspend, rate limits, terms (poets keep rights), privacy note.
