# Complete production database reset

This operation is destructive. It deletes **all database records** in the configured Django database, including all accounts (including administrators), poems, drafts, comments, reactions, follows, bookmarks, reports, sessions, and Django admin/auth records. It preserves application code, database schema, and migration history.

The reset command recreates exactly one verified superuser after the flush. It refuses to run unless:
- `--confirm-reset` is supplied;
- `DEBUG=0`;
- `DATABASE_URL` is present; and
- replacement administrator credentials are provided through temporary environment variables.

## Run on Render

1. Deploy the branch containing this command after merging the pull request.
2. In the Render dashboard, open the Poets Hub web service and add these temporary environment variables:
   - `DEBUG=0` (if it is not already set);
   - `RESET_ADMIN_USERNAME` — the new administrator's lowercase username;
   - `RESET_ADMIN_EMAIL` — the new administrator's email address;
   - `RESET_ADMIN_PASSWORD` — a new strong password (at least 12 characters, satisfying the project's Django password validators).
3. Open the service's Shell and run:

   ```bash
   cd poets-hub
   python manage.py reset_all_data --confirm-reset
   ```

4. Confirm the success message identifies the replacement administrator.
5. Immediately remove the three `RESET_ADMIN_*` variables from the Render environment and save the changes. Keep `DEBUG=0`.
6. Sign in using the new administrator credentials.

Do not run this command against a development database or any database other than the intended production database.

## What is not deleted

This command clears database records. It does not delete files already uploaded to a separate media/file-storage service, external email-provider logs, or backups/snapshots held by the hosting/database provider. Those are separate storage systems and must be handled separately if a truly total erasure is required.
