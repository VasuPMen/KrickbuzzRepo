import { Router } from 'express';
import { abusiveName } from '../ai/moderation.js';
import { HttpError } from '../errors.js';
import { clientIp, endSession, fromWebClient, requireAuth, startSession } from '../middleware/auth.js';
import { User } from '../models.js';
import { DUMMY_HASH, hashPassword, isOutdated, verifyPassword, weakness } from '../services/passwords.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DUPLICATE_KEY = 11000;
const MINUTE = 60_000;
// Control characters, and the ones that reverse text: both can disguise a name.
const HIDDEN = /[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u;

/** Only failed logins stay counted, so a crowd behind one address is not held up by its own successes. */
async function takeLogin(limiter, ip, email) {
  const slots = await Promise.all([
    limiter.take(`login:${ip}:${email}`, 10, 15 * MINUTE), // guessing one account
    limiter.take(`login-ip:${ip}`, 100, 15 * MINUTE), // trying one password on many accounts
    limiter.take(`login-account:${email}`, 100, 60 * MINUTE), // guessing one account from many addresses
  ]);
  const undo = () => Promise.all(slots.map((s) => s.undo?.()));
  if (slots.every((s) => s.ok)) return undo;
  await undo();
  console.warn('[security] too many failed logins: attempt refused');
  throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Wait a few minutes and try again.', { retryAfterMs: Math.max(...slots.map((s) => s.retryAfterMs)) });
}

export function authRoutes({ limiter }) {
  const router = Router();
  router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  router.post('/signup', async (req, res) => {
    const { email, password, name } = req.body;
    if (typeof email !== 'string' || email.length > 254 || !EMAIL.test(email.trim())) {
      throw new HttpError(400, 'BAD_EMAIL', 'Enter a valid email address.');
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      throw new HttpError(400, 'BAD_PASSWORD', 'Use a password of 6 to 128 characters.');
    }
    // People signing up on the site are held to more. The API keeps the limit it was published with.
    const weak = fromWebClient(req) && weakness(password, { email, name: String(name) });
    if (weak) throw new HttpError(400, 'WEAK_PASSWORD', weak);
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 40 || HIDDEN.test(name)) {
      throw new HttpError(400, 'BAD_NAME', 'Enter a name of up to 40 characters.');
    }
    if (abusiveName(name)) throw new HttpError(422, 'NAME_BLOCKED', 'That name is not allowed. Choose another one.');
    const slot = await limiter.take(`signup:${clientIp(req)}`, 200, 10 * MINUTE);
    if (!slot.ok) throw new HttpError(429, 'RATE_LIMITED', 'Too many sign-ups from here. Try again later.');

    let user;
    try {
      // Any "role" in the body is ignored: everyone who signs up is a fan.
      user = await User.create({ email, name, passwordHash: await hashPassword(password), role: 'fan' });
    } catch (err) {
      if (err.code === DUPLICATE_KEY) throw new HttpError(409, 'EMAIL_TAKEN', 'There is already an account with that email. Log in instead.');
      throw err;
    }
    startSession(req, res, user, 201);
  });

  router.post('/login', async (req, res) => {
    const { email, password } = req.body;
    if (typeof email !== 'string' || typeof password !== 'string' || email.length > 254 || password.length > 128) {
      throw new HttpError(400, 'BAD_REQUEST', 'Enter your email and password.');
    }
    const normalised = email.trim().toLowerCase();
    const undo = await takeLogin(limiter, clientIp(req), normalised);

    const user = await User.findOne({ email: normalised }).select('+passwordHash');
    const ok = await verifyPassword(password, user?.passwordHash || DUMMY_HASH);
    if (!user || !ok) throw new HttpError(401, 'BAD_CREDENTIALS', 'That email and password do not match.');
    await undo();
    if (isOutdated(user.passwordHash)) await User.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password) } });
    startSession(req, res, user, 200);
  });

  router.post('/logout', async (req, res) => {
    await endSession(req, res);
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => res.json({ user: req.user.toPublic() }));

  return router;
}
