# Backup and restore

Neon's free plan has no paid backups, so we keep our own. The daily GitHub Action (`.github/workflows/backup.yml`) runs `scripts/backup.sh`, which dumps the database with `pg_dump`, compresses it and encrypts it with a passphrase. The result is a GitHub "artifact" kept for 30 days.

## One-time setup (about 10 minutes)
1. Put the project in a **private** GitHub repository. (Artifacts of a public repo can be downloaded by anyone; the dump holds emails and password hashes.)
2. Repository > Settings > Secrets and variables > Actions > New repository secret:
   - `DATABASE_URL`: the Neon connection string (keep `sslmode=require`).
   - `BACKUP_PASSPHRASE`: a long random phrase. **Also store it in your password manager**: without it the backups cannot be opened.
3. Actions tab > "Database backup" > Run workflow. It should finish green and show a `poetshub-db-backup` artifact.

## Download and open a backup
Actions > the run > Artifacts > download, unzip, then:
```
gpg --batch --pinentry-mode loopback -d poetshub.sql.gz.gpg | gunzip > dump.sql
```
(gpg asks for the passphrase.)

## Restore (practice this once, before you need it)
Never restore over the live database. Restore into a fresh place first:
1. In Neon create a new project (or branch/database) and copy its connection string as `NEW_URL`.
2. `psql "$NEW_URL" -f dump.sql`
3. Point a local copy at it: `DATABASE_URL="$NEW_URL" python manage.py runserver`; log in and open a poem.
4. For a real disaster: set Render's `DATABASE_URL` to the restored database and redeploy.

## Things to know
- The dump must come from a `pg_dump` at least as new as Neon's Postgres. The workflow installs version 17; if Neon uses a newer version, the job fails with a "server version mismatch" message: change `17` in the workflow to match (Neon dashboard shows the version).
- GitHub emails you when a run fails. It may also pause scheduled runs after about 60 days without repository activity; look at the Actions tab once a month.
- Keeping only 30 days is a choice. To keep one per month, download it and store it somewhere safe.
- Run by hand any time: `DATABASE_URL=... BACKUP_PASSPHRASE=... scripts/backup.sh` (needs `pg_dump` and `gpg`).
