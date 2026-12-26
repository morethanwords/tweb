import {expect, test} from '@playwright/test';
import {recordModules, rerunLoadedModules} from './hotRerun.helpers';

/*
 * Needs a signed-in client; skips without an authorized preview:
 *
 *   bash scripts/start-preview.sh --detach --unbundled    # modules have URLs only there; prints it, say http://localhost:9001
 *   PLAYWRIGHT_BASE_URL=http://localhost:9001 pnpm test:hot:app
 */
test.describe('a hot re-run of the signed-in client', () => {
  test.skip(!process.env.PLAYWRIGHT_BASE_URL, 'needs an authorized preview (PLAYWRIGHT_BASE_URL)');

  test('keeps the page for every module run again with its code unchanged', async({page}) => {
    test.setTimeout(5 * 60_000);
    await recordModules(page);
    // The shared worker is the one thing a preview pane cannot load.
    await page.goto('/?noSharedWorker=1');
    await page.waitForFunction(() => document.querySelectorAll('.chatlist-chat').length > 0, null, {timeout: 180_000});

    const result = await rerunLoadedModules(page);
    expect(result.modules).toBeGreaterThan(1000);
    expect(result.errors).toEqual([]);
    expect(result.unexpected).toEqual([]);
  });
});
