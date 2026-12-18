import { createServer } from 'node:http';
import { prisma } from '@companyos/database';
import { createApp } from './app';
import { env } from './env';
import { logger } from './lib/logger';
import { startWorkers } from './lib/queue';
import { initRealtime } from './lib/realtime';
import { redis } from './lib/redis';
import { ingestDocument } from './modules/ai/rag';
import { fireReminder } from './modules/calendar';

const server = createServer(createApp());
const io = await initRealtime(server);
const stopWorkers = startWorkers({ ingest: ingestDocument, remind: fireReminder });

server.listen(env.API_PORT, () => {
  logger.info(`API listening on http://localhost:${env.API_PORT}  (docs: /api/v1/docs)`);
});

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  logger.info(`${signal} received, shutting down`);
  await io.close(); // also closes the HTTP server
  await stopWorkers().catch(() => undefined);
  await prisma.$disconnect();
  redis.disconnect();
  process.exit(0);
}
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
