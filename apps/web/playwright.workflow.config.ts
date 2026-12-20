import { defineConfig } from '@playwright/test';

// Workflow test campaign (docs/audit/2026-12-20-workflow-test). Runs against this repo's own local servers
// (`pnpm infra:up`, API :4010, worker :4011, web :3010 — fake couriers, fake payments, fake Meta, file mail).
// Chrome is driven VISIBLY by default; `WF_HEADLESS=1` hides it (used while writing cases).
// Every failure is run a second time before it counts (`retries: 1`); the rows are written by `e2e-workflow/support/kit.ts`.
const LOCAL_API = 'http://localhost:4010';
export default defineConfig({
  testDir: './e2e-workflow',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  retries: 1,
  workers: 1,
  globalSetup: './e2e/support/global-setup.ts',
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3010',
    channel: process.env.WF_CHROMIUM === '1' ? undefined : 'chrome',
    headless: process.env.WF_HEADLESS === '1',
    viewport: { width: 1440, height: 900 },
    locale: 'fr-DZ',
    timezoneId: 'Africa/Algiers',
    trace: 'off',
    launchOptions: { slowMo: Number(process.env.WF_SLOWMO ?? 0) },
  },
  // the servers must already run (see docs/audit/2026-12-20-workflow-test/GUIDE-DEVELOPERS.md); nothing is started here
  metadata: { api: LOCAL_API },
});
