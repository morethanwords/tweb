import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';
import {trackBrowserErrors} from './accessibility.helpers';
import {openLocalStories, pauseStory, seedLocalStories} from './storiesViewer.helpers';

/**
 * One's own stories in the viewer ask for the views of the ones around the shown one every 10 s, and once more after
 * the viewer closes. A request the server refuses leaves the next one to ask again: before, it was kept as the one
 * still running, the asking stopped for as long as the viewer stayed open, and the interval outlived the viewer.
 */

// * the views asked for, with the first request refused when `refuseFirst`
async function openOwnStories(page: Page, refuseFirst: boolean) {
  await preparePopupSandbox(page, true);
  // * the poll's interval is the page's: its ticks come when the test says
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
    // * as it opens
    await expect.poll(() => countAsked(page)).toBe(1);

    await page.clock.runFor(10_000);
    await expect.poll(() => countAsked(page)).toBe(2);
    await page.clock.runFor(10_000);
    await expect.poll(() => countAsked(page)).toBe(3);

    await page.keyboard.press('Escape');
    await expect(viewer).toHaveCount(0);
    // * the last ask, for what was seen since the one before, and then none
    await page.clock.runFor(10_000);
    await expect.poll(() => countAsked(page)).toBe(4);
    await page.clock.runFor(30_000);
    expect(await countAsked(page)).toBe(4);
    expect(errors).toEqual({pageErrors: [], renderErrors: []});
  });
}
