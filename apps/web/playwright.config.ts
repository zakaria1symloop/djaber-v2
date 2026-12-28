import { resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

const root = resolve(__dirname, '../..');
// The env files may point at a LAN address (the team serving); e2e always runs on localhost. Real env vars win over
// `.env` / `.env.local` in the API loader and in Next.js, so these overrides stay here and never touch the env files.
// Another project may hold the usual ports on this machine: E2E_API / E2E_WEB / E2E_WORKER name servers already started
// elsewhere (the web build and NEXT_PUBLIC_API_URL must then point at that API).
const LOCAL_API = process.env.E2E_API ?? 'http://localhost:4010';
const LOCAL_WEB = process.env.E2E_WEB ?? 'http://localhost:3010';
const LOCAL_WORKER = process.env.E2E_WORKER ?? 'http://localhost:4011';
const serverEnv = { PUBLIC_API_URL: LOCAL_API, PUBLIC_WEB_URL: LOCAL_WEB };

// E2E runs against this repo's own servers (`pnpm infra:up` must be running; fake adapters only).
// Servers already listening are reused; otherwise they are started here (the web app as a production build).
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  // one worker: the specs share one dev server (routes compile on first hit) and the API rate limits per IP
  workers: 1,
  globalSetup: './e2e/support/global-setup.ts',
  use: { baseURL: LOCAL_WEB, trace: 'retain-on-failure', locale: 'fr-DZ', timezoneId: 'Africa/Algiers' },
  webServer: [
    {
      command: 'pnpm --filter @djaber/api build && node apps/api/dist/main.js',
      cwd: root,
      url: `${LOCAL_API}/health`,
      reuseExistingServer: true,
      timeout: 180_000,
      env: serverEnv,
    },
    { command: 'node apps/worker/main.js', cwd: root, url: LOCAL_WORKER, reuseExistingServer: true, timeout: 180_000, env: serverEnv },
    // the production build: `next dev` compiles each route on its first hit, which made first navigations take seconds
    // (empty <main>, missing <title>) and tests fail only in a cold full run. A server already on :3010 is reused.
    { command: 'pnpm build && pnpm start', url: `${LOCAL_WEB}/fr/login`, reuseExistingServer: true, timeout: 420_000, env: { NEXT_PUBLIC_DEV_GALLERY: '1', NEXT_PUBLIC_API_URL: LOCAL_API } },
  ],
});
