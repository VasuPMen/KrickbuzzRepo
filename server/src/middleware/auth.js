import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { HttpError } from '../errors.js';
import { User } from '../models.js';

export function signToken(user) {
  return jwt.sign({ sub: String(user._id) }, config.jwtSecret, { algorithm: 'HS256', expiresIn: config.jwtTtl });
}

async function userFrom(req) {
  const [scheme, token] = (req.get('authorization') || '').split(' ');
  if (scheme?.toLowerCase() !== 'bearer' || !token) return null;
  try {
    const { sub } = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    // The role is read from the database, never from the token, so a demotion applies at once.
    return await User.findById(sub);
  } catch (err) {
    if (err instanceof jwt.JsonWebTokenError) return null;
    throw err;
  }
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
