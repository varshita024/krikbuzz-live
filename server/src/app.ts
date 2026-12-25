import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import { pinoHttp } from 'pino-http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apiRouter } from './routes.js';
import { errorHandler } from './errors.js';
import { log } from './log.js';
import { loadEnv } from './env.js';
import type { Hub } from './ws/hub.js';

const env = loadEnv();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function createApp(hub: Hub) {
  const app = express();
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(compression());
  app.use(express.json({ limit: '100kb' }));
  if (env.NODE_ENV !== 'test') {
    app.use(pinoHttp({ logger: log }));
  }
  app.use('/api', apiRouter(hub));

  // serve built client in production / when present
  const clientDist = path.resolve(__dirname, '../../client/dist');
  app.use(express.static(clientDist));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
    res.sendFile(path.join(clientDist, 'index.html'), (err) => { if (err) next(); });
  });

  app.use(errorHandler);
  return app;
}
