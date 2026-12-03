# Qinebet

A bilingual (Amharic / English) literary and creative publishing platform.

Stack: Node.js, Express, PostgreSQL (Raff), hosted on Render. Roadmap and progress: [`docs/tasks.md`](docs/tasks.md) and [`docs/project-status.md`](docs/project-status.md). Visual direction: [`docs/ui-reference/ui-reference.jpg`](docs/ui-reference/ui-reference.jpg).

## Layout

```
server.js          Entry point: config, migrations, start, graceful shutdown
app.js             Express app (middleware and routes)
routes/            One file per feature area
db/                Pool and migration runner
db/migrations/     Numbered SQL files, applied automatically on startup
lib/               Small shared helpers
views/            EJS templates (partials/ and pages/)
public/           CSS, self-hosted fonts, images
lib/strings.js    All interface text (one file, for later translation)
tests/             Run with: npm test
docs/              Roadmap, project status, UI reference
```

## Run locally

1. Install Node 20.6 or newer.
2. `npm install` (creates `package-lock.json`; commit it).
3. Copy `.env.example` to `.env` and set `DATABASE_URL`. For a local Postgres without TLS, leave `DATABASE_SSL=off`. For the Raff database, use `verify` (or `no-verify` if verify fails).
4. `npm run dev`, then open http://localhost:3000/healthz.

Home page: http://localhost:3000/ (latest published posts; filter with `?lang=en` or `?lang=am`). A published post is at `/posts/<id>`.

Expected response: `{"status":"ok","db":"up","encoding":{"server":"UTF8","client":"UTF8"}}`

## Tests

`npm test` runs tests with Node's built-in runner (no extra dependencies). The migration tests use a fake database to check the runner's logic; they do not replace running against a real PostgreSQL.

## Migrations

- Add files as `db/migrations/NNN_short_description.sql` (for example `002_users.sql`).
- Applied in number order, each inside a transaction, recorded in `schema_migrations`.
- Never edit a migration that has been deployed. Add a new one.
- `CREATE INDEX CONCURRENTLY` cannot run inside a transaction. Avoid it, or ask first.

## Deploy to Render

1. Push this repo to GitHub (with `package-lock.json`, since Render runs `npm ci`).
2. In Render: New, Blueprint, pick the repo. It reads `render.yaml`.
3. When prompted, set `DATABASE_URL` to the Raff connection string. Do not put it in the repo.
4. After deploy, open `https://YOUR-SERVICE.onrender.com/healthz`.

Environment variables are listed in `.env.example`.

## Security notes

- Secrets live only in environment variables. `.env` is git-ignored.
- `/healthz` reports only status, database up/down and encoding.
