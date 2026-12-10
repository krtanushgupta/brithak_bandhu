import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { envConfig, logStartupConfigCheck } from './backend/src/config/env.ts';
import { apiRouter } from './backend/src/routes/api.ts';
import {
  startCashPaymentScheduler,
  stopCashPaymentScheduler,
} from './backend/src/services/cashPaymentService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function startServer() {
  logStartupConfigCheck();
  startCashPaymentScheduler();

  const app = express();

  app.set('trust proxy', 1);

  // Capture raw request body for Razorpay webhook HMAC-SHA256 verification
  app.use(
    express.json({
      limit: '8mb',
      verify: (req, _res, buf) => {
        (req as express.Request).rawBody = buf;
      },
    }),
  );

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'bhritak-bandhu-api' });
  });

  // Mount API routes
  app.use('/api', apiRouter);

  if (envConfig.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(envConfig.port, '0.0.0.0', () => {
    console.log(`Bhritak Bandhu server listening on http://0.0.0.0:${envConfig.port}`);
  });

  const shutdown = () => {
    stopCashPaymentScheduler();
    server.close(() => process.exit(0));
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
