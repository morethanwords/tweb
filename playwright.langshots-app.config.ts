import {defineConfig, devices} from '@playwright/test';
import path from 'path';
import {getRunId} from './e2e/langShots/output';
import {projects} from './e2e/langShots/projects';

const baseURL = process.env.PLAYWRIGHT_BASE_URL;
if(!baseURL) {
  throw new Error('langshots:app needs PLAYWRIGHT_BASE_URL: a preview of a test-DC account (docs/agents/translations.md, Screenshots)');
}

// The workers this runner forks inherit it, so they all write into one run
getRunId();

// One worker: every page of the run is the preview's one signed-in session, and two clients on its key log it out.
export default defineConfig({
  testDir: './e2e/langShots',
  testMatch: /(settings|.+\.app)\.spec\.ts/,
  workers: 1,
  globalSetup: path.join(__dirname, 'scripts/testQueue.ts'),
  timeout: 60 * 60_000,
  reporter: [['list']],
  use: {
    baseURL,
    headless: true,
    deviceScaleFactor: 1
  },
  projects: [
    // tall enough for a whole section to stand without scrolling
    {name: 'desktop-tall', use: {...devices['Desktop Chrome'], viewport: {width: 1280, height: 2400}, deviceScaleFactor: 1}},
    ...projects
  ]
});
