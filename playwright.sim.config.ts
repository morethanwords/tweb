import {defineConfig, devices} from '@playwright/test';
import base from './playwright.config';
import {appServer} from './playwright.popups.config';
import e2ePort from './e2e/ports';
import {playwrightWorkers} from './scripts/testQueue';

// The app against a Telegram simulated on this machine (src/tests/sim/README.md): no account and no Internet
const PORT = e2ePort('sim');
const allEngines = !!(process.env.SIM_ALL_ENGINES || process.env.CI);
// Firefox and WebKit have no resolver rules: a proxy that is not there keeps them off the Internet
const noInternet = {proxy: {server: 'http://127.0.0.1:9', bypass: 'localhost,.localhost,127.0.0.1'}};

export default defineConfig({
  ...base,
  testMatch: /sim[A-Z]\w*\.spec\.ts/,
  timeout: 180_000,
  fullyParallel: true,
  workers: playwrightWorkers(process.env.SIM_WORKERS ? Number(process.env.SIM_WORKERS) : 1),
  expect: {timeout: 20_000},
  use: {...base.use, baseURL: `http://localhost:${PORT}/`},
  projects: [{name: 'chromium', use: {
    ...devices['Desktop Chrome'],
    // nothing but this machine has an address, for the workers too: what the simulator lacks fails instead of going to Telegram
    launchOptions: {args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE *.localhost, EXCLUDE 127.0.0.1']}
  }}, ...(allEngines ? [
    {name: 'firefox', use: {...devices['Desktop Firefox'], ...noInternet}},
    {name: 'webkit', use: {...devices['Desktop Safari'], ...noInternet}}
  ] : [])],
  metadata: {deferredWebServers: [appServer(PORT)]}
});
