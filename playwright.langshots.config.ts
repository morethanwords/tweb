import {defineConfig} from '@playwright/test';
import path from 'path';
import {playwrightWorkers} from './scripts/testQueue';
import e2ePort from './e2e/ports';
import {getRunId} from './e2e/langShots/output';
import {deviceScaleFactor, projects} from './e2e/langShots/projects';
import {appServer} from './playwright.popups.config';

// LANGSHOTS_PORT: several runs of one checkout side by side each need a server (and a bundle) of their own
const PORT = process.env.LANGSHOTS_PORT ? Number(process.env.LANGSHOTS_PORT) : e2ePort('langshots');

// The workers this runner forks inherit it, so they all write into one run
getRunId();

export default defineConfig({
  testDir: './e2e/langShots',
  testMatch: /(popups|.+\.fixture)\.spec\.ts/,
  fullyParallel: true,
  workers: playwrightWorkers(process.env.LANGSHOTS_WORKERS ? Number(process.env.LANGSHOTS_WORKERS) : '75%'),
  globalSetup: path.join(__dirname, 'scripts/testQueue.ts'),
  timeout: 30 * 60_000,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    headless: true,
    deviceScaleFactor
  },
  projects,
  metadata: {deferredWebServers: [appServer(PORT)]}
});
