import { Queue, Worker } from 'bullmq';
import { logger } from './logger';
import { redisConnection } from './redis';

const connection = redisConnection();
const defaults = { attempts: 3, backoff: { type: 'exponential' as const, delay: 5000 }, removeOnComplete: 500, removeOnFail: 1000 };

const ingestQueue = new Queue<{ documentId: string }>('ingest', { connection, defaultJobOptions: defaults });
const reminderQueue = new Queue<{ eventId: string }>('reminders', { connection, defaultJobOptions: defaults });

/** Queue a document for text extraction, chunking and embedding. */
export const enqueueIngest = (documentId: string) => ingestQueue.add('ingest', { documentId });

/** (Re)schedules the single pending reminder for an event; pass null to cancel it. */
export async function scheduleReminder(eventId: string, fireAt: Date | null) {
  const jobId = `event-${eventId}`; // BullMQ job ids may not contain ':'
  await reminderQueue.remove(jobId).catch(() => undefined);
  if (fireAt && fireAt.getTime() > Date.now()) await reminderQueue.add('remind', { eventId }, { jobId, delay: fireAt.getTime() - Date.now() });
}

// ponytail: workers run inside the API process. Move startWorkers() to its own entry point when
// indexing load should scale independently of request traffic.
export function startWorkers(handlers: { ingest: (documentId: string) => Promise<void>; remind: (eventId: string) => Promise<void> }) {
  const workers = [
    new Worker<{ documentId: string }>('ingest', (job) => handlers.ingest(job.data.documentId), { connection, concurrency: 2 }),
    new Worker<{ eventId: string }>('reminders', (job) => handlers.remind(job.data.eventId), { connection }),
  ];
  for (const w of workers) w.on('failed', (job, err) => logger.error({ err, queue: w.name, jobId: job?.id }, 'job failed'));
  return () => Promise.all([...workers.map((w) => w.close()), ingestQueue.close(), reminderQueue.close()]);
}
