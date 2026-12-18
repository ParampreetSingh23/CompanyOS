import path from 'node:path';
import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  API_PORT: z.coerce.number().int().default(4000),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  JWT_ACCESS_SECRET: z.string().min(32, 'must be at least 32 characters (openssl rand -hex 32)'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).default(30),
  COOKIE_DOMAIN: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z.stringbool().default(true),
  STORAGE_LOCAL_DIR: z.string().default('.dev/storage'),
  MAX_UPLOAD_MB: z.coerce.number().int().min(1).default(100),
  /** Browser-facing LiveKit URL (ws:// or wss://). */
  LIVEKIT_URL: z.string().optional(),
  /** Server-facing LiveKit URL when it differs from LIVEKIT_URL (e.g. inside Docker). */
  LIVEKIT_HOST: z.string().optional(),
  LIVEKIT_API_KEY: z.string().optional(),
  LIVEKIT_API_SECRET: z.string().optional(),
  ANTHROPIC_API_KEY: z.string().optional(),
  AI_MODEL: z.string().default('claude-opus-5-5'),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default('CompanyOS <no-reply@localhost>'),
});

// Empty values in .env mean "not set".
const parsed = schema.safeParse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== '')));
if (!parsed.success) {
  console.error('Invalid environment:\n' + parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n'));
  process.exit(1);
}

const repoRoot = path.resolve(import.meta.dirname, '../../..');

export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === 'production',
  webOrigins: parsed.data.WEB_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean),
  storageDir: path.resolve(repoRoot, parsed.data.STORAGE_LOCAL_DIR),
  livekit:
    parsed.data.LIVEKIT_URL && parsed.data.LIVEKIT_API_KEY && parsed.data.LIVEKIT_API_SECRET
      ? {
          url: parsed.data.LIVEKIT_URL,
          host: (parsed.data.LIVEKIT_HOST ?? parsed.data.LIVEKIT_URL).replace(/^ws/, 'http'),
          apiKey: parsed.data.LIVEKIT_API_KEY,
          apiSecret: parsed.data.LIVEKIT_API_SECRET,
        }
      : null,
};
