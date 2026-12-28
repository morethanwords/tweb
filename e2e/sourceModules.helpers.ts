import type {Page} from '@playwright/test';

declare global {
  interface Window {
    __e2eLoadModule?: (path: string) => Promise<any>
  }
}

export function hasSourceModules(page: Page) {
  return page.evaluate(() => {
    const w = window as any;
    // the bundled preview answers for the modules that have run in the page (scripts/bundled-dev.ts)
    const available = typeof w.e2eImport === 'function' || !!document.querySelector('script[src*="src/index.ts"]') || !!w.__rolldown_runtime__;
    if(available && !w.__e2eLoadModule) {
      w.__e2eLoadModule = (p: string) => w.e2eImport ? w.e2eImport(p) : import(/* @vite-ignore */ p);
    }
    return available;
  });
}
