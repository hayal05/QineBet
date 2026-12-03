'use strict';

// Returns { ok, body }. Never throws, so the route can always answer.
async function checkHealth(pool) {
  try {
    const { rows } = await pool.query(
      `SELECT current_setting('server_encoding') AS server_encoding,
              current_setting('client_encoding') AS client_encoding`
    );
    const { server_encoding: server, client_encoding: client } = rows[0];
    const ok = server === 'UTF8';
    return {
      ok,
      body: { status: ok ? 'ok' : 'error', db: 'up', encoding: { server, client } },
    };
  } catch (err) {
    console.error('Health check failed:', err.message);
    return { ok: false, body: { status: 'error', db: 'down' } };
  }
}

module.exports = { checkHealth };
