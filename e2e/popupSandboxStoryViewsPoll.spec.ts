import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';
import {trackBrowserErrors} from './accessibility.helpers';
import {openLocalStories, pauseStory, seedLocalStories} from './storiesViewer.helpers';

async function openOwnStories(page: Page, refuseFirst: boolean) {
  await preparePopupSandbox(page, true);
  await page.clock.install();
  await seedLocalStories(page, {peer: 'self', stories: [{id: 1, caption: ''}, {id: 2, caption: ''}], photoId: '9001003'});
  await page.evaluate(async(refuseFirst) => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    let asked = 0;
    getMockManagers().override({appStoriesManager: {
      getStoriesViews: (): [] => {
        if(++asked === 1 && refuseFirst) throw new Error('STORIES_VIEWS_REFUSED');
        return [];
      }
    }});
  }, refuseFirst);

  const viewer = await openLocalStories(page);
  await pauseStory(viewer);
  return viewer;
}

const countAsked = (page: Page) => page.evaluate(() => window.popupSandbox.calls().filter(({manager, method}) => (
  manager === 'appStoriesManager' && method === 'getStoriesViews'
)).length);

for(const refuseFirst of [false, true]) {
  test(`the views are asked for every 10 s while the viewer is open, once more after it closes${refuseFirst ? ', the first request refused' : ''}`, async({page}) => {
    const errors = trackBrowserErrors(page);
    const viewer = await openOwnStories(page, refuseFirst);
    await expect.poll(() => countAsked(page)).toBe(1);

    await page.clock.runFor(10_000);
    await expect.poll(() => countAsked(page)).toBe(2);
    await page.clock.runFor(10_000);
    await expect.poll(() => countAsked(page)).toBe(3);

    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    await page.clock.runFor(10_000);
    await expect.poll(() => countAsked(page)).toBe(4);
    await page.clock.runFor(30_000);
    expect(await countAsked(page)).toBe(4);
    expect(errors).toEqual({pageErrors: [], renderErrors: []});
  });
}
