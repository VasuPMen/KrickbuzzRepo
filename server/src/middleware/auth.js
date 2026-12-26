import { createHash, randomUUID } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { HttpError } from '../errors.js';
import { RevokedToken, User } from '../models.js';

const DAY = 24 * 60 * 60;
const LASTS = { fan: 7 * DAY, admin: DAY }; // seconds; an admin session is worth more to a thief

/**
 * Two ways to prove who you are:
 * - our web client gets the token in an HttpOnly cookie, which no script on the page can read;
 * - any other API client gets it in the body and sends it back as a Bearer token.
 *
 * Another site could make a browser send our cookie, so a cookie counts for a change only with this
 * header. Browsers let another origin add it only if we agree in advance, and with cookies we never do.
 */
export const fromWebClient = (req) => req.get('x-requested-with') === 'krikbuzz';
const COOKIE = config.production ? '__Host-kb-session' : 'kb-session';
const COOKIE_OPTIONS = { httpOnly: true, secure: config.production, sameSite: 'strict', path: '/' };

/** Render's edge sets this header itself. Elsewhere anyone could send it, so it is ignored. */
export const clientIp = (req) => (process.env.RENDER && req.get('cf-connecting-ip')) || req.ip;

function signToken(user) {
  return jwt.sign({ sub: String(user._id), jti: randomUUID() }, config.jwtSecret, { algorithm: 'HS256', expiresIn: LASTS[user.role] });
}

export function startSession(req, res, user, status) {
  const token = signToken(user);
  if (!fromWebClient(req)) return res.status(status).json({ token, user: user.toPublic() });
  res.cookie(COOKIE, token, { ...COOKIE_OPTIONS, maxAge: LASTS[user.role] * 1000 });
  return res.status(status).json({ user: user.toPublic() });
}

function tokenOf(req) {
  const [scheme, bearer] = (req.get('authorization') || '').split(' ');
  if (scheme?.toLowerCase() === 'bearer' && bearer) return bearer;
  if (!['GET', 'HEAD'].includes(req.method) && !fromWebClient(req)) return null;
  const pair = (req.get('cookie') || '').split(';').map((c) => c.trim()).find((c) => c.startsWith(`${COOKIE}=`));
  return pair ? pair.slice(COOKIE.length + 1) : null;
}

function read(token) {
  try {
    return token && jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
  } catch (err) {
    if (err instanceof jwt.JsonWebTokenError) return null;
    throw err;
  }
}

const fingerprint = (token) => createHash('sha256').update(token).digest('hex');

async function userFrom(req) {
  const token = tokenOf(req);
  const claims = read(token);
  if (!claims) return null;
  // The role is read from the database, never from the token, so a demotion applies at once.
  const [user, revoked] = await Promise.all([User.findById(claims.sub), RevokedToken.exists({ _id: fingerprint(token) })]);
  if (!user || revoked) return null;
  const changed = user.sessionsFrom ? Math.floor(user.sessionsFrom / 1000) : 0;
  return claims.iat < changed ? null : user;
}

/** Logging out ends the session here too, so a copied token stops working. */
export async function endSession(req, res) {
  const token = tokenOf(req);
  const claims = read(token);
  if (claims) await RevokedToken.updateOne({ _id: fingerprint(token) }, { $set: { expiresAt: new Date(claims.exp * 1000) } }, { upsert: true });
  if (fromWebClient(req)) res.clearCookie(COOKIE, COOKIE_OPTIONS);
}

export async function optionalAuth(req, res, next) {
  req.user = await userFrom(req);
  next();
}

export async function requireAuth(req, res, next) {
  req.user = await userFrom(req);
  if (!req.user) throw new HttpError(401, 'UNAUTHENTICATED', 'Log in to do that.');
  next();
}

export function requireRole(role) {
  return (req, res, next) => {
    if (req.user?.role !== role) throw new HttpError(403, 'FORBIDDEN', 'You do not have access to that.');
    next();
  };
}
