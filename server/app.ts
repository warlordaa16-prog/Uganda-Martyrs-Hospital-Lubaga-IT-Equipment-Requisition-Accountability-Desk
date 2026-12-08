import 'dotenv/config';
import express from 'express';
import { checkpointDatabase, initDatabase } from './db.ts';
import { sweepExpirationsAndOverdue } from './lifecycle.ts';
import adminRouter from './routes/admin.ts';
import authRouter from './routes/auth.ts';
import notificationsRouter from './routes/notifications.ts';
import staffRouter from './routes/staff.ts';

let initialized = false;

export function ensureInitialized(): void {
  if (!initialized) {
    initDatabase();
    initialized = true;
  }
}

export function createApiApp(): express.Express {
  ensureInitialized();
  try {
    sweepExpirationsAndOverdue(true);
  } catch {
    // Keep startup resilient
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Security headers for API responses
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Throttled expiration & overdue sweep on API traffic (also works in serverless deployments)
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    try {
      ensureInitialized();
      sweepExpirationsAndOverdue(false);
    } catch {
      // Keep request handling resilient
    }
    const method = req.method.toUpperCase();
    if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
      res.on('finish', () => {
        if (res.statusCode < 500) {
          checkpointDatabase(false);
        }
      });
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/staff', staffRouter);
  app.use('/api/notifications', notificationsRouter);

  // Prevent unhandled API routes from falling through to SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  return app;
}
