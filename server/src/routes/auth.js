import { Router } from 'express';
import { HttpError } from '../errors.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { User } from '../models.js';
import { DUMMY_HASH, hashPassword, isOutdated, verifyPassword } from '../services/passwords.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DUPLICATE_KEY = 11000;

export function authRoutes({ limiter }) {
  const router = Router();

  router.post('/signup', async (req, res) => {
    const { email, password, name } = req.body;
    if (typeof email !== 'string' || email.length > 254 || !EMAIL.test(email.trim())) {
      throw new HttpError(400, 'BAD_EMAIL', 'Enter a valid email address.');
    }
    if (typeof password !== 'string' || password.length < 6 || password.length > 128) {
      throw new HttpError(400, 'BAD_PASSWORD', 'Use a password of 6 to 128 characters.');
    }
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 40) {
      throw new HttpError(400, 'BAD_NAME', 'Enter a name of up to 40 characters.');
    }
    const slot = await limiter.take(`signup:${req.ip}`, 200, 10 * 60_000);
    if (!slot.ok) throw new HttpError(429, 'RATE_LIMITED', 'Too many sign-ups from here. Try again later.');

    let user;
    try {
      // Any "role" in the body is ignored: everyone who signs up is a fan.
      user = await User.create({ email, name, passwordHash: await hashPassword(password), role: 'fan' });
    } catch (err) {
      if (err.code === DUPLICATE_KEY) throw new HttpError(409, 'EMAIL_TAKEN', 'There is already an account with that email. Log in instead.');
      throw err;
    }
    res.status(201).json({ token: signToken(user), user: user.toPublic() });
  });

  router.post('/login', async (req, res) => {
    const { email, password } = req.body;
    if (typeof email !== 'string' || typeof password !== 'string' || password.length > 128) {
      throw new HttpError(400, 'BAD_REQUEST', 'Enter your email and password.');
    }
    const normalised = email.trim().toLowerCase();
    const slot = await limiter.take(`login:${req.ip}:${normalised}`, 20, 10 * 60_000);
    if (!slot.ok) throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Wait a few minutes and try again.');

    const user = await User.findOne({ email: normalised }).select('+passwordHash');
    const ok = await verifyPassword(password, user?.passwordHash || DUMMY_HASH);
    if (!user || !ok) throw new HttpError(401, 'BAD_CREDENTIALS', 'That email and password do not match.');
    if (isOutdated(user.passwordHash)) await User.updateOne({ _id: user._id }, { $set: { passwordHash: await hashPassword(password) } });
    res.json({ token: signToken(user), user: user.toPublic() });
  });

  router.get('/me', requireAuth, (req, res) => res.json({ user: req.user.toPublic() }));

  return router;
}
