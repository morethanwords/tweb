import {defineConfig, devices} from '@playwright/test';
import path from 'path';
import {ACTION_TIMEOUT, playwrightWorkers, viteServer} from './scripts/testQueue';
import e2ePort from './e2e/ports';

// this checkout's own (e2e/ports.ts): the server found on it and taken is never another checkout's
const PORT = e2ePort('default');

const externalBaseURL = process.env.PLAYWRIGHT_BASE_URL;

export function createE2eViteServer(port: number) {
  return viteServer(
    'vite.e2e.config.ts',
    ['--port', String(port), '--strictPort'],
    {
      url: `http://localhost:${port}/`,
      env: {TWEB_PREVIEW: '1', TWEB_E2E: '1'},
      reuseExistingServer: !process.env.CI,
      memoryMb: 1536
    }
  );
}

// Lottie commit timing depends on the real SharedWorker and transferred OffscreenCanvas, so run against the app in a browser.
export default defineConfig({
  testDir: './e2e',
  // * run by hand through configs of their own: the signed-in ones write to the account they are pointed at
  testIgnore: '**/langShots/**',
  fullyParallel: false,
  workers: playwrightWorkers(1), // one sticker on screen at a time keeps the screenshot detector unambiguous
  globalSetup: path.join(__dirname, 'scripts/testQueue.ts'),
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: externalBaseURL || `http://localhost:${PORT}/`,
    actionTimeout: ACTION_TIMEOUT,
    headless: true,
    viewport: {width: 800, height: 600}
  },
  projects: [{name: 'chromium', use: {...devices['Desktop Chrome']}}],
  metadata: externalBaseURL ? {} : {
    deferredWebServers: [createE2eViteServer(PORT)]
  }
});
