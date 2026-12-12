import {defineConfig, devices} from '@playwright/test';
import popups, {appServer} from './playwright.popups.config';
import {playwrightWorkers} from './scripts/testQueue';
import e2ePort from './e2e/ports';

export default defineConfig<{freshContext: boolean}>({
  ...popups,
  testMatch: /focusPixels(?:Auth)?\.spec\.ts/,
  // the same count focusPixels.spec.ts cuts its parts by — not the popup suite's POPUPS_WORKERS. A run
  // narrowed to some files gets fewer workers (scripts/testQueue.ts) and walks the same parts on them.
  workers: playwrightWorkers(process.env.FOCUS_WORKERS ? Number(process.env.FOCUS_WORKERS) : '75%'),
  // the bundle alone, on a port of its own: the popup suite's second server is for its hot-update spec
  use: {...popups.use, baseURL: `http://127.0.0.1:${e2ePort('focus')}/`},
  webServer: appServer(e2ePort('focus')),
  projects: [{name: 'chromium', use: {...devices['Desktop Chrome']}}]
});
