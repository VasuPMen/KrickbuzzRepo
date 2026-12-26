import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import mongoose from 'mongoose';
import { config } from './config.js';
import { HttpError } from './errors.js';
import { authRoutes } from './routes/auth.js';
import { matchRoutes } from './routes/matches.js';
import { pushPublicKey } from './services/push.js';

const clientDir = fileURLToPath(new URL('../../client/dist/', import.meta.url));

export function createApp(deps) {
  const app = express();
  app.set('trust proxy', config.trustProxy);
  app.disable('x-powered-by');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        imgSrc: ["'self'", 'data:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        upgradeInsecureRequests: null, // the platform terminates TLS; plain http must work locally
      },
    },
  }));
  app.use(cors()); // bearer tokens, no cookies: another origin gains nothing by calling us
  app.use(compression());
  app.use(express.json({ limit: '10kb' }));
  app.use((req, res, next) => {
    // Express 5 leaves body undefined when there is none; arrays and strings are never valid here.
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) req.body = {};
    next();
  });

  app.get('/api/health', (req, res) => {
    const up = mongoose.connection.readyState === 1;
    res.status(up ? 200 : 503).json({ status: up ? 'ok' : 'database unavailable' });
  });
  app.get('/api/push/key', (req, res) => res.json({ publicKey: pushPublicKey() }));
  app.use('/api/auth', authRoutes(deps));
  app.use('/api/matches', matchRoutes(deps));
  app.use('/api', () => { throw new HttpError(404, 'NOT_FOUND', 'No such endpoint.'); });

  if (existsSync(path.join(clientDir, 'index.html'))) {
    app.use(express.static(clientDir, {
      index: false,
      setHeaders(res, file) {
        res.set('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    }));
    app.get('/{*path}', (req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }

  // Express recognises an error handler by its four arguments.
  app.use((err, req, res, next) => {
    if (res.headersSent) { res.destroy(); return; }
    if (err instanceof HttpError) {
      if (err.extra?.retryAfterMs) res.set('Retry-After', String(Math.ceil(err.extra.retryAfterMs / 1000)));
      res.status(err.status).json({ error: { code: err.code, message: err.message, ...err.extra } });
    } else if (err.type === 'entity.parse.failed') {
      res.status(400).json({ error: { code: 'BAD_JSON', message: 'The request body is not valid JSON.' } });
    } else if (err.type === 'entity.too.large') {
      res.status(413).json({ error: { code: 'TOO_LARGE', message: 'The request is too large.' } });
    } else {
      console.error('[api]', err);
      res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong on our side. Try again.' } });
    }
  });
  return app;
}
