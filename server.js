'use strict';

const { loadConfig } = require('./lib/config');
const { createPool } = require('./db/pool');
const { runMigrations } = require('./db/migrate');
const { createApp } = require('./app');
const { deleteExpiredSessions } = require('./lib/session');
const { deleteExpiredEmailTokens } = require('./lib/tokens');
const { createMailer } = require('./lib/email');
const { createCloudinary } = require('./lib/cloudinary');
const crypto = require('node:crypto');

async function main() {
  const config = loadConfig();
  const pool = createPool(config);

  const ran = await runMigrations(pool);
  console.log(ran.length ? `Applied migrations: ${ran.join(', ')}` : 'Database schema is up to date');

  await deleteExpiredSessions(pool);
  await deleteExpiredEmailTokens(pool);

  // Secret for the view-counter hash: VIEW_SALT if set, otherwise derived from the database address
  // (a secret that is already stable across restarts).
  const viewSalt = process.env.VIEW_SALT || crypto.createHash('sha256').update(`views:${config.databaseUrl}`).digest('hex');

  const mailer = createMailer(config);
  const app = createApp({ pool, isProduction: config.isProduction, mailer, appUrl: config.appUrl, cloudinary: createCloudinary(config), viewSalt });
  const server = app.listen(config.port, () => {
    console.log(`Qinebet listening on port ${config.port}`);
  });

  function shutdown(signal) {
    console.log(`${signal} received, shutting down`);
    server.close(async () => {
      await pool.end().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10000).unref();
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  console.error('Startup failed:', err.message);
  process.exit(1);
});
