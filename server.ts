import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { initDatabase } from './server/db.ts';
import { sweepExpirationsAndOverdue } from './server/lifecycle.ts';
import adminRouter from './server/routes/admin.ts';
import authRouter from './server/routes/auth.ts';
import notificationsRouter from './server/routes/notifications.ts';
import staffRouter from './server/routes/staff.ts';

initDatabase();
sweepExpirationsAndOverdue(true);

setInterval(() => {
  try {
    sweepExpirationsAndOverdue(true);
  } catch {
    // Keep sweeper resilient
  }
}, 60_000);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));

// Security headers for API responses
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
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

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';
const disableHmr = process.env.DISABLE_HMR === 'true';

async function startServer() {
  const httpServer = http.createServer(app);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: disableHmr ? false : { server: httpServer },
        ws: disableHmr ? false : undefined,
      },
      plugins: [
        {
          name: 'disable-hmr-client-ws',
          enforce: 'post',
          transform(code, id) {
            const normalizedId = id.replace(/\\/g, '/');
            if (normalizedId.endsWith('vite/dist/client/client.mjs')) {
              if (disableHmr) {
                return code
                  .replace(
                    'transport.connect(createHMRHandler(handleMessage));',
                    '/* WebSocket HMR disabled in preview environment */'
                  )
                  .replace(
                    'setupForwardConsoleHandler(transport, forwardConsole);',
                    ''
                  );
              }
              return code.replace(
                'transport.connect(createHMRHandler(handleMessage));',
                'transport.connect(createHMRHandler(handleMessage)).catch(() => {});'
              );
            }
            return null;
          },
        },
      ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Lubaga Hospital IT Equipment Desk running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
