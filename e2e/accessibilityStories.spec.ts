import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';
import {expectNoA11yViolations, moveClient, trackBrowserErrors} from './accessibility.helpers';
import {openLocalStories, seedLocalStories} from './storiesViewer.helpers';

async function prepareStories(page: Page, inOtherDocument = false) {
  await preparePopupSandbox(page, true, {a11y: true});
  await seedLocalStories(page, {
    peer: 'self',
    stories: [1, 2].map((id) => ({id, caption: `Story ${id}. ` + 'A long local caption for keyboard scrolling.\n'.repeat(45)})),
    photoId: '9001001'
  });
  if(inOtherDocument) expect(await moveClient(page, true)).toBe(true);
}

test('story caption scrolling and controls keep keyboard focus inside the viewer', async({page}) => {
  const errors = trackBrowserErrors(page);
  await prepareStories(page);
  const trigger = page.getByRole('button', {name: 'Open local stories', exact: true});
  const viewer = await openLocalStories(page);
  await expect.poll(() => viewer.evaluate((element) => element.contains(element.ownerDocument.activeElement))).toBe(true);
  const caption = viewer.getByRole('region', {name: 'Story caption', exact: true});
  await viewer.getByRole('button', {name: 'Next story', exact: true}).press('Enter');
  await expect(caption).toContainText('Story 2.');
  await viewer.getByRole('button', {name: 'Previous story', exact: true}).press('Enter');
  await expect(caption).toContainText('Story 1.');
  const pause = viewer.getByRole('button', {name: 'Pause', exact: true});
  await pause.press('Enter');
  await expect(viewer.getByRole('button', {name: 'Play', exact: true})).toBeVisible();
  await caption.press('PageDown');
  await expect.poll(() => caption.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await expect(viewer).toBeVisible();
  await expectNoA11yViolations(page, '[role="dialog"][aria-label="Stories"]');
  const timeOrigin = await page.evaluate(() => performance.timeOrigin);
  await page.keyboard.press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin);
  expect(errors).toEqual({pageErrors: [], renderErrors: []});
});

test('a story opened in the other document mounts there and closes with Escape', async({page}) => {
  const errors = trackBrowserErrors(page);
  await prepareStories(page, true);
  const frame = page.frameLocator('#a11y-other-window');
  const trigger = frame.getByRole('button', {name: 'Open local stories', exact: true});
  const viewer = await openLocalStories(frame);
  await expect(page.getByRole('dialog', {name: 'Stories', exact: true})).toHaveCount(0);
  await expect.poll(() => viewer.evaluate((element) => element.contains(element.ownerDocument.activeElement))).toBe(true);
  await viewer.getByRole('button', {name: 'Close', exact: true}).press('Escape');
  await expect(viewer).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(errors).toEqual({pageErrors: [], renderErrors: []});
});
