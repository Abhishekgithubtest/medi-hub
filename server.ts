import 'dotenv/config';
import http from 'http';
import path from 'path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { authAndPatientRouter } from './src/server/routes/authAndPatient.ts';
import { operationsAndRolesRouter } from './src/server/routes/operationsAndRoles.ts';
import { initRealtimeServer } from './src/server/realtime.ts';

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));

  // Health probe
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'MediHome API' });
  });

  // Mount role-secured API routers
  app.use('/api', authAndPatientRouter);
  app.use('/api', operationsAndRolesRouter);

  const server = http.createServer(app);
  initRealtimeServer(server);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`MediHome full-stack server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start MediHome server:', err);
  process.exit(1);
});
