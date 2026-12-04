import type {Page} from '@playwright/test';

/** the layouts the page has run so far - Chrome's count of them */
export async function layoutCounter(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  return async() => (await cdp.send('Performance.getMetrics')).metrics.find((metric) => metric.name === 'LayoutCount').value;
}
