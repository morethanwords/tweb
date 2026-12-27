import {defineConfig, devices} from '@playwright/test';
import path from 'path';
import {ACTION_TIMEOUT, parsePlaywrightArgs, playwrightTestRun, playwrightWorkers, viteServer} from './scripts/testQueue';
// @ts-ignore — plain node helper shared with the cached static E2E server
import {findWarmE2eHash} from './scripts/e2e-hash.mjs';
import e2ePort from './e2e/ports';

const PORT = e2ePort('popups');
// the modules as they are, for popupSandboxHotRerun.spec.ts: it runs every module again by its URL
const MODULES_PORT = e2ePort('popupsModules');
// what the widget attack corpus aims at (popupSandboxWidgets.spec.ts): a hit there is a leak. The corpus is written
// for 127.0.0.1:9999; the app's servers aim it at this port instead (scripts/widget-sandbox-plugin.mjs)
const CANARY_PORT = e2ePort('widgetCanary');

export const appServer = (port = PORT, bundled = true) => {
  const isBundled = bundled && process.env.TWEB_E2E_BUNDLED !== '0';
  const hostPortArgs = ['--host', '127.0.0.1', '--port', String(port)];
  const commonOptions = {
    url: `http://127.0.0.1:${port}/__e2e/ready`,
    env: {TWEB_PREVIEW: '1', TWEB_E2E: '1', TWEB_WIDGET_CANARY: String(CANARY_PORT), ...(!bundled && {TWEB_E2E_BUNDLED: '0'})},
    reuseExistingServer: false,
    timeout: 180_000
  };
  if(isBundled && process.env.TWEB_E2E_STATIC !== '0') {
    // Only non-interactive `playwright test` coordinator processes queue and run globalSetup once;
    // skip hashing in workers (TEST_WORKER_INDEX) and interactive modes (`test-server`, `--ui`, watch).
    const warmHash = playwrightTestRun() && process.env.TEST_WORKER_INDEX === undefined ?
      (findWarmE2eHash(__dirname, String(CANARY_PORT)) as string) :
      '';
    return {
      args: [
        'scripts/run-with-parent.mjs',
        'scripts/e2e-static-server.mjs',
        ...hostPortArgs,
        ...(warmHash ? ['--warm-hash', warmHash] : [])
      ],
      ...commonOptions,
      memoryMb: warmHash ? 512 : 4608
    };
  }
  return viteServer(
    'vite.popups-e2e.config.ts',
    [...hostPortArgs, '--strictPort'],
    {
      ...commonOptions,
      memoryMb: isBundled ? 5120 : 1536
    }
  );
};

// Only popupSandboxHotRerun.spec.ts uses MODULES_PORT; narrowed runs of other specs skip the second ~1 GB Vite server.
export function needsModulesServer(args: string[]) {
  const {filters, flags} = parsePlaywrightArgs(args);
  // --only-changed and --debug may carry an optional value that parsePlaywrightArgs cannot separate from a file filter.
  if(!filters.length || flags.has('--only-changed') || flags.has('--debug')) return true;
  const target = path.resolve(__dirname, 'e2e/popupSandboxHotRerun.spec.ts').replace(/\\/g, '/');
  const targets = [target, target.replace(/\//g, '\\')];
  const matches = (re: RegExp) => targets.some((t) => re.test(t));
  return filters.some((filter) => {
    // Strip :line[:col] before regex matching: Playwright accepts `/pattern/flags:line` as well as path:line.
    const withoutLine = filter.replace(/:\d+(?::\d+)?$/, '');
    const literal = /^\/(.+)\/([dgimsuvy]*)$/.exec(withoutLine);
    if(literal) {
      try {
        return matches(new RegExp(literal[1], literal[2]));
      } catch{
        return true;
      }
    }
    const clean = withoutLine.replace(/^\.[\\/]/, '');
    try {
      if(matches(new RegExp(clean, 'i'))) return true;
    } catch{
      if(targets.some((t) => t.toLowerCase().includes(clean.toLowerCase()))) return true;
    }
    // Windows-style path filter fallback (only when regex match above did not match).
    if(clean.includes('\\')) {
      const normalized = clean.replace(/\\/g, '/');
      try {
        return new RegExp(normalized, 'i').test(target);
      } catch{
        return target.toLowerCase().includes(normalized.toLowerCase());
      }
    }
    return false;
  });
}

// A quick run is Chromium alone. Firefox and WebKit each boot the whole client from the dev server
// for every test — Firefox ~12 s a test, alone longer than the entire Chromium run — so they are
// the full run: POPUPS_ALL_ENGINES=1, and always on CI.
const allEngines = !!(process.env.POPUPS_ALL_ENGINES || process.env.CI);

// The specs with a test of a minute or more: the story sweeps, the hot-update rerun, the receipts. Workers take the
// tests in the order of their projects and then of the files, so in a project of their own, first, they start at
// once instead of trailing the run by a minute after its short tests.
const LONG = /popupSandbox(Rtl|HotRerun|StarsTransactions|WidgetsAttacks)?\.spec\.ts$/;

export default defineConfig<{freshContext: boolean, modulesURL: string}>({
  testDir: './e2e',
  testMatch: /popupSandbox.*\.spec\.ts/,
  // Every test opens its own sandbox page and shares nothing with the others, so they run side by
  // side; one worker made this 13 minutes long.
  fullyParallel: true,
  workers: playwrightWorkers(process.env.POPUPS_WORKERS ? Number(process.env.POPUPS_WORKERS) : '75%'),
  globalSetup: path.join(__dirname, 'scripts/testQueue.ts'),
  timeout: 60_000,
  reporter: [['list']],
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    modulesURL: `http://127.0.0.1:${MODULES_PORT}/`,
    actionTimeout: ACTION_TIMEOUT,
    headless: true,
    viewport: {width: 800, height: 600}
  },
  projects: [
    {name: 'chromium-long', testMatch: LONG, use: {...devices['Desktop Chrome']}},
    {name: 'chromium', testIgnore: LONG, use: {...devices['Desktop Chrome']}},
    ...(allEngines ? [
      // A context per test, as in the a11y suite: a shared one fails Firefox's dynamic imports
      {name: 'firefox', use: {...devices['Desktop Firefox'], freshContext: true}},
      {name: 'webkit', use: {...devices['Desktop Safari']}}
    ] : [])
  ],
  metadata: {
    deferredWebServers: [
      appServer(),
      ...(!playwrightTestRun() || needsModulesServer(process.argv.slice(3)) ? [appServer(MODULES_PORT, false)] : []),
      {
        args: ['scripts/run-with-parent.mjs', 'e2e/widgetCanary.mts', String(CANARY_PORT)],
        url: `http://127.0.0.1:${CANARY_PORT}/__hits`,
        // the checkout's own: one found there was left by a killed run of it (a run beside it stops at the app's ports)
        reuseExistingServer: true,
        timeout: 30_000
      }
    ]
  }
});
