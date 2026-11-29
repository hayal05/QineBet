# Poets Hub

Server-rendered Django app. See `tasks.md` (what to build), `project_status.md` (where we are), `prompt.md` (how to work with an AI assistant) and `references/`.

## Run locally
```
python -m venv venv
source venv/bin/activate        # Windows: venv\\Scripts\\activate
pip install -r requirements.txt
python manage.py migrate
python manage.py createsuperuser   # optional, for /admin/
python manage.py runserver
```
Open http://127.0.0.1:8000 . Emails (verification, password reset) print in the terminal unless `BREVO_API_KEY` is set.
Component preview (development only): http://127.0.0.1:8000/styleguide/

## Test
```
python manage.py test
```

## Deploy (Render)
This repository keeps the Django project in `poets-hub/`. Configure the Render service with:

- **Root Directory:** leave blank (repository root)
- **Build Command:** `./build.sh`
- **Start Command:** `./start.sh`

The root-level scripts enter `poets-hub/` before running the Django build and Gunicorn. Environment variables: see `poets-hub/.env.example`.

## Speed and caching (Phase 8)
- Logged-out visitors get a cached copy of Home and poem pages for `PAGE_CACHE_SECONDS` (default 120; off while `DEBUG=1`). Check it with `curl -sI https://YOURSITE/ | grep -i x-page-cache` (first `MISS`, then `HIT`).
- Logged-in visitors never see cached pages. Editing/deleting poems, comments, moderation and profile changes clear the cache at once.
- HTML is gzip-compressed. `/health` never touches the database (GET and HEAD).

## Backups
Daily encrypted database backup via GitHub Actions. Setup and restore steps: `poets-hub/references/backup-and-restore.md`.
