import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApiApp } from './server/app.ts';
import { CONFIG } from './server/config.ts';
import { dispatchQueue } from './server/queue.ts';
import { store } from './server/store.ts';

async function bootstrap() {
  // Seed initial city data and start async dispatch worker + expiry/offline sweepers
  store.seedDemoData();
  dispatchQueue.start();

  const app = createApiApp();

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(CONFIG.port, '0.0.0.0', () => {
    console.log(`Tomato Dispatch server running on http://0.0.0.0:${CONFIG.port}`);
  });
}

bootstrap().catch((err) => {
  console.error('Failed to start Tomato Dispatch server:', err);
  process.exit(1);
});
