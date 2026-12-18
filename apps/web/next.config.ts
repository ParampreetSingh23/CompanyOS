import path from 'node:path';
import type { NextConfig } from 'next';

// The whole monorepo shares the root .env (NEXT_PUBLIC_API_URL lives there).
try {
  process.loadEnvFile(path.join(__dirname, '../../.env'));
} catch {
  // No .env file: rely on the real environment (containers, CI).
}

const config: NextConfig = {
  reactStrictMode: true,
  redirects: async () => [
    { source: '/meeting', destination: '/meetings', permanent: false },
    { source: '/dashboard', destination: '/', permanent: false },
    { source: '/dasboard', destination: '/', permanent: false },
  ],
  transpilePackages: ['@companyos/shared'],
  output: 'standalone',
  outputFileTracingRoot: path.join(__dirname, '../..'),
};

export default config;
