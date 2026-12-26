
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const num = (name, fallback) => {
  const value = Number(process.env[name]);
  return process.env[name] && Number.isFinite(value) ? value : fallback;
};

const production = process.env.NODE_ENV === 'production';

/** In development, keep one generated secret on disk so restarts do not log everyone out. */
function jwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (production) throw new Error('JWT_SECRET must be set in production');
  const dir = fileURLToPath(new URL('../.data/', import.meta.url));
  const file = `${dir}jwt-secret`;
  if (existsSync(file)) return readFileSync(file, 'utf8');
  mkdirSync(dir, { recursive: true });
  const secret = randomBytes(48).toString('base64url');
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

export const config = {
  production,
  port: num('PORT', 4000),
  mongoUri: process.env.MONGODB_URI || null,
  // Overrides the database named in the URI, so one Atlas link can serve several environments.
  mongoDb: process.env.MONGODB_DB || undefined,
  redisUrl: process.env.REDIS_URL || null,
  jwtSecret: jwtSecret(),
  admin: {
    email: process.env.ADMIN_EMAIL || null,
    password: process.env.ADMIN_PASSWORD || null,
  },
  // The contract promises a ball at least every 3 seconds; 2 leaves room for a slow write or a busy CPU.
  ballIntervalMs: num('TEST_BALL_INTERVAL_MS', 2000), // fixed: only the automated tests go faster
  oversPerInnings: num('OVERS_PER_INNINGS', 20),
  // Keep only this many of a match's newest balls (0 keeps all). At least a few whole games stay.
  historyBalls: num('HISTORY_BALLS', 0) > 0 ? Math.max(num('HISTORY_BALLS', 0), 2000) : 0,
  // Renewed before every ball. If its server dies without a goodbye, the match waits this long for another.
  leaseMs: num('LEASE_MS', 3000),
  ai: {
    commentaryIntervalMs: num('AI_COMMENTARY_INTERVAL_MS', 10_000),
    // With nobody watching, use the built-in lines instead of spending LLM quota overnight.
    saveQuotaWhenIdle: process.env.AI_SAVE_QUOTA_WHEN_IDLE !== 'false',
  },
  vapidSubject: process.env.VAPID_SUBJECT || 'https://github.com',
  trustProxy: num('TRUST_PROXY', production ? 1 : 0),
};
