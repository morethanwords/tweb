import {defineConfig, devices} from '@playwright/test';
import path from 'path';
import {playwrightWorkers} from './scripts/testQueue';
import e2ePort from './e2e/ports';

// this checkout's own (e2e/ports.ts): the server found on it and taken is never another checkout's
const PORT = e2ePort('default');

const externalBaseURL = process.env.PLAYWRIGHT_BASE_URL;

// Lottie commit timing depends on the real SharedWorker and transferred OffscreenCanvas, so run against the app in a browser.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: playwrightWorkers(1), // one sticker on screen at a time keeps the screenshot detector unambiguous
  globalSetup: path.join(__dirname, 'scripts/testQueue.ts'),
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: externalBaseURL || `http://localhost:${PORT}/`,
    headless: true,
    viewport: {width: 800, height: 600}
  },
  projects: [{name: 'chromium', use: {...devices['Desktop Chrome']}}],
  webServer: externalBaseURL ? undefined : {
    command: `pnpm exec vite --config vite.e2e.config.ts --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    env: {TWEB_PREVIEW: '1', TWEB_E2E: '1'},
    reuseExistingServer: !process.env.CI,
    timeout: 120_000
  }
});
