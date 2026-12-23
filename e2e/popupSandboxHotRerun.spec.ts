import {expect} from '@playwright/test';
import {test as base} from './workerContext';
import {recordModules, rerunLoadedModules} from './hotRerun.helpers';

const test = base.extend<{modulesURL: string}>({modulesURL: [undefined, {option: true}]});

test('a module run again with its code unchanged keeps the page', async({page, modulesURL}) => {
  test.setTimeout(240_000);
  await recordModules(page);
  await page.goto((modulesURL ?? '/') + '?popups=1');
  await page.waitForFunction(() => !!window.popupSandbox, null, {timeout: 60_000});
  await page.evaluate(() => window.popupSandbox.ready());

  const result = await rerunLoadedModules(page);
  expect(result.modules).toBeGreaterThan(500);
  expect(result.errors).toEqual([]);
  expect(result.unexpected).toEqual([]);
});
