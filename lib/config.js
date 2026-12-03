'use strict';

const SSL_MODES = ['verify', 'no-verify', 'off'];

function loadConfig(env = process.env) {
  const nodeEnv = env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';

  if (!env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set');
  }

  const sslMode = (env.DATABASE_SSL || (isProduction ? 'verify' : 'off')).toLowerCase();
  if (!SSL_MODES.includes(sslMode)) {
    throw new Error(`DATABASE_SSL must be one of: ${SSL_MODES.join(', ')}`);
  }

  const port = Number.parseInt(env.PORT || '3000', 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a number between 1 and 65535');
  }

  const poolMax = Number.parseInt(env.DB_POOL_MAX || '5', 10);
  if (!Number.isInteger(poolMax) || poolMax < 1 || poolMax > 50) {
    throw new Error('DB_POOL_MAX must be a number between 1 and 50');
  }

  // Email (Brevo). Optional: without a key, emails are logged in development
  // and refused in production (see lib/email.js).
  const brevoApiKey = env.BREVO_API_KEY || null;
  const brevoSenderEmail = env.BREVO_SENDER_EMAIL || null;
  const brevoSenderName = env.BREVO_SENDER_NAME || 'Qinebet';
  if (brevoApiKey && !brevoSenderEmail) {
    throw new Error('BREVO_SENDER_EMAIL is required when BREVO_API_KEY is set');
  }
  if (brevoSenderEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(brevoSenderEmail)) {
    throw new Error('BREVO_SENDER_EMAIL is not a valid email address');
  }

  // Media (Cloudinary). Optional: without all three values, cover uploads are
  // unavailable (see lib/cloudinary.js). Setting only some of them is a mistake.
  const cloudName = env.CLOUDINARY_CLOUD_NAME || null;
  const cloudApiKey = env.CLOUDINARY_API_KEY || null;
  const cloudApiSecret = env.CLOUDINARY_API_SECRET || null;
  const cloudSet = [cloudName, cloudApiKey, cloudApiSecret].filter(Boolean).length;
  if (cloudSet !== 0 && cloudSet !== 3) {
    throw new Error('CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET must be set together');
  }
  if (cloudName && !/^[a-z0-9_-]+$/i.test(cloudName)) {
    throw new Error('CLOUDINARY_CLOUD_NAME may only contain letters, digits, - and _');
  }

  // Public address used in email links. Optional so the app can start without
  // it; without one, links cannot be built and sending fails (logged, not fatal).
  // In development it defaults to the local server.
  let appUrl = null;
  if (env.APP_URL) {
    let url;
    try {
      url = new URL(env.APP_URL);
    } catch {
      throw new Error('APP_URL is not a valid URL (example: https://qinebet.onrender.com)');
    }
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('APP_URL must start with http:// or https://');
    if (isProduction && url.protocol !== 'https:') throw new Error('APP_URL must use https:// in production');
    appUrl = url.origin;
  } else if (!isProduction) {
    appUrl = `http://localhost:${port}`;
  }

  return {
    nodeEnv, isProduction, port, databaseUrl: env.DATABASE_URL, sslMode, poolMax,
    brevoApiKey, brevoSenderEmail, brevoSenderName, appUrl,
    cloudName, cloudApiKey, cloudApiSecret,
  };
}

// DATABASE_SSL is the single control for TLS, so any sslmode in the URL is
// removed (pg would otherwise let it override our setting).
function stripSslMode(databaseUrl) {
  let url;
  try {
    url = new URL(databaseUrl);
  } catch {
    // Never echo the URL: it contains the password.
    throw new Error('DATABASE_URL is not a valid connection string');
  }
  url.searchParams.delete('sslmode');
  return url.toString();
}

function buildPoolConfig(config) {
  const ssl =
    config.sslMode === 'verify' ? { rejectUnauthorized: true }
    : config.sslMode === 'no-verify' ? { rejectUnauthorized: false }
    : false;

  return {
    connectionString: stripSslMode(config.databaseUrl),
    ssl,
    max: config.poolMax,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  };
}

module.exports = { loadConfig, buildPoolConfig };
