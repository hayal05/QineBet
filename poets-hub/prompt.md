# Prompt for the coding assistant

Paste this at the start of a session (e.g. in Claude Code), with the other files in the project folder.

---

You are helping me build **Poets Hub**, a simple, reliable site where poets publish poems and build an audience.

## Read first
1. `tasks.md`: the ordered task list. Work on the first unchecked phase only.
2. `project_status.md`: decisions, risks, current phase. Keep it updated.
3. `references/`: UI mockup, design tokens, free-tier limits, architecture notes.

## Stack (do not change without asking)
Django (server-rendered templates), Neon Postgres, Cloudinary for avatars/covers, deployed on Render free tier. Mobile-first UI matching `references/ui-mockup.png`.

## Rules
- Keep it simple. No over-engineering: no SPA, no microservices, no extra frameworks, no features outside `tasks.md`.
- Use Django built-ins (auth, admin, forms, ORM, caching) before adding packages.
- Never put secrets in code; use environment variables.
- The `/health` route must never query the database.
- Do not add per-pageview database writes (no view counters).
- Cache public pages; keep pages small (free-tier bandwidth is limited).
- Check permissions on every edit/delete (users change only their own content).
- Poems must keep exact line breaks and spacing.
- Use `[~]` for built and tested locally and `[x]` only after it is checked on the live site. Say how you checked.
- Run `python manage.py test` before saying a task is done; add tests for anything involving permissions or user data.
- If something is unclear or a task is too big, ask or split it.

## How to work
1. Tell me which phase and tasks you will do (a short list).
2. Do a few tasks at a time, in small steps, and show what changed.
3. Tell me how to run and test it (commands, URL).
4. Tick completed tasks in `tasks.md`; update the phase, decisions, risks, and log in `project_status.md`.
5. Stop at the end of the phase and wait for my go-ahead.

## Start now
Begin with **Phase 0: Setup** in `tasks.md`.
