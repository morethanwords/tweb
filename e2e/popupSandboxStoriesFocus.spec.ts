import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';
import {openLocalStories, pauseStory, seedLocalStories} from './storiesViewer.helpers';

// * the ids of the stories the viewer has reported as read, on the sandbox's managers
const getReadStories = (page: Page) => page.evaluate(async() => {
  const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
  return getMockManagers().calls
  .filter((call: {method: string}) => call.method === 'readStories')
  .map((call: {args: any[]}) => call.args[1] as number);
});

// * a window out of focus holds the story on screen: one that takes its place meanwhile (the one before it deleted, or
// * expired) neither plays nor is read till the focus is back, and then does both
test('a story that comes up in a window out of focus waits for the focus to play and to be read', async({page}) => {
  await preparePopupSandbox(page, true, {a11y: true});
  await seedLocalStories(page, {peer: 'channel', stories: [{id: 1, caption: ''}, {id: 2, caption: ''}], photoId: '9001004'});
  const viewer = await openLocalStories(page);
  await pauseStory(viewer);
  await viewer.getByRole('button', {name: 'Play', exact: true}).click();
  await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
  await expect.poll(() => getReadStories(page)).toEqual([1]);

  // * a headless window never loses the focus: what it is told when the user switches to another one
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();

  await page.evaluate(async() => {
    const [{default: rootScope}, {CHANNEL_PEER_ID}] = await Promise.all([
      window.e2eImport('/src/lib/rootScope.ts'),
      window.e2eImport('/src/components/popupSandbox/fixtures.ts')
    ]);
    rootScope.dispatchEvent('story_deleted', {peerId: CHANNEL_PEER_ID, id: 1});
  });
  // * the second story in the first one's place, loaded: the moment it would be played and read
  await expect(viewer.locator('[class*="_ViewerStorySlidesSlide_"]')).toHaveCount(1);
  await page.waitForTimeout(500);
  await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();
  expect(await getReadStories(page)).toEqual([1]);

  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(viewer.getByRole('button', {name: 'Pause', exact: true})).toBeVisible();
  // * a read that soon after the one before is put off by the viewer, for some seconds
  await expect.poll(() => getReadStories(page), {timeout: 15_000}).toEqual([1, 2]);
});
