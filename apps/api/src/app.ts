import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { prisma } from '@companyos/database';
import { env } from './env';
import { notFound } from './lib/errors';
import { errorHandler } from './lib/http';
import { livekitConfigured } from './lib/livekit';
import { logger } from './lib/logger';
import { buildOpenApi } from './lib/openapi';
import { rateLimit, redis } from './lib/redis';
import { storageDriver } from './lib/storage';
import { admin } from './modules/admin';
import { aiProvider } from './modules/ai/provider';
import { ai } from './modules/ai/routes';
import { auth } from './modules/auth';
import { calendar } from './modules/calendar';
import { channels, chat, messages } from './modules/chat';
import { documents, folders } from './modules/documents';
import { handleLivekitWebhook, meetings } from './modules/meetings';
import { projects, tasks } from './modules/projects';
import { departments, organizations, users } from './modules/users';
import { dashboard, notifications, search } from './modules/workspace';

const routers = [auth, users, organizations, departments, chat, channels, messages, meetings, documents, folders, projects, tasks, calendar, notifications, search, dashboard, ai, admin];

export function createApp() {
  const app = express();
  app.set('trust proxy', 1); // one reverse proxy in front in production; makes req.ip the client address
  app.disable('x-powered-by');

  // API documentation is mounted ahead of helmet's CSP, which would block Swagger UI's inline bootstrap.
  const spec = buildOpenApi();
  app.get('/api/v1/openapi.json', (_req, res) => void res.json(spec));
  app.use('/api/v1/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'CompanyOS API' }));

  app.use(helmet());
  app.use(cors({ origin: env.webOrigins, credentials: true, exposedHeaders: ['Content-Disposition'] }));
  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' }, customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info') }));

  app.get('/health', async (_req, res) => {
    const [db, cache] = await Promise.allSettled([prisma.$queryRaw`SELECT 1`, redis.ping()]);
    const ok = db.status === 'fulfilled' && cache.status === 'fulfilled';
    res.status(ok ? 200 : 503).json({
      status: ok ? 'ok' : 'degraded',
      database: db.status === 'fulfilled', redis: cache.status === 'fulfilled',
      integrations: { storage: storageDriver, livekit: livekitConfigured, ai: aiProvider.name },
    });
  });

  // LiveKit signs the exact request body, so this route reads it raw (before the JSON parser).
  app.post('/api/v1/meetings/webhook', express.text({ type: '*/*', limit: '1mb' }), async (req, res) => {
    try {
      await handleLivekitWebhook(String(req.body), req.get('authorization'));
      res.sendStatus(200);
    } catch (err) {
      logger.warn({ err }, 'rejected livekit webhook');
      res.sendStatus(401);
    }
  });

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  // Coarse per-client ceiling; sensitive routes add their own tighter limits.
  app.use('/api', async (req, _res, next) => {
    await rateLimit(`global:${req.ip}`, 1200, 60);
    next();
  });

  for (const r of routers) app.use(`/api/v1${r.mount}`, r.router);

  app.use(() => {
    throw notFound('Route');
  });
  app.use(errorHandler);
  return app;
}
