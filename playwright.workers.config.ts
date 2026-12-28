import {defineConfig} from '@playwright/test';
import base, {createE2eViteServer} from './playwright.config';
import e2ePort from './e2e/ports';

const PORT = e2ePort('workers');

export default defineConfig({
  ...base,
  testMatch: /(?:^|\/)(?:passcodeEncryption|passcodeLock|siteReloadWorkers|siteSettingsWorkers|slotManagersStartAgain|serviceWorkerMtprotoWorkers|cryptoPoolTabs|signInPushSubscription)\.spec\.ts$/,
  use: {
    ...base.use,
    baseURL: `http://localhost:${PORT}/`
  },
  metadata: {
    deferredWebServers: [createE2eViteServer(PORT)]
  }
});
