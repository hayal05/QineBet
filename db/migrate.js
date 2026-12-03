'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Arbitrary constant. Stops two instances from migrating at the same time.
const LOCK_ID = 7364201;
const FILE_PATTERN = /^(\d{3,})_[a-z0-9_]+\.sql$/;

function listMigrations(dir) {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  const seen = new Set();
  return files.map((name) => {
    const match = FILE_PATTERN.exec(name);
    if (!match) {
      throw new Error(`Bad migration filename "${name}". Use NNN_description.sql (lowercase, underscores).`);
    }
    if (seen.has(match[1])) {
      throw new Error(`Duplicate migration number ${match[1]}`);
    }
    seen.add(match[1]);
    return { name, sql: fs.readFileSync(path.join(dir, name), 'utf8') };
  });
}

// Applies pending migrations in order, each in its own transaction.
// Returns the names that were applied.
async function runMigrations(pool, dir = path.join(__dirname, 'migrations')) {
  const migrations = listMigrations(dir);
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name text PRIMARY KEY,
         applied_at timestamptz NOT NULL DEFAULT now()
       )`
    );
    const { rows } = await client.query('SELECT name FROM schema_migrations');
    const applied = new Set(rows.map((r) => r.name));

    const ran = [];
    for (const m of migrations) {
      if (applied.has(m.name)) continue;
      try {
        await client.query('BEGIN');
        await client.query(m.sql);
        await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [m.name]);
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw new Error(`Migration ${m.name} failed: ${err.message}`);
      }
      ran.push(m.name);
    }
    return ran;
  } finally {
    let unlocked = false;
    try {
      await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]);
      unlocked = true;
    } catch {
      // Connection is likely broken; destroy it so the lock dies with the session.
    }
    client.release(!unlocked);
  }
}

module.exports = { runMigrations, listMigrations };
