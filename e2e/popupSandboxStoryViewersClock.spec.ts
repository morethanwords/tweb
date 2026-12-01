import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox} from './popupSandbox.helpers';

// * the worker telling the tab the server's clock less this device's has changed
function setServerTimeOffset(page: Page, offset: number) {
  return page.evaluate(async(offset) => {
    const {default: rootScope} = await window.e2eImport('/src/lib/rootScope.ts');
    rootScope.dispatchEventSingle('server_time_offset', offset);
  }, offset);
}

// Without Premium, the viewers of one's story are listed for a day past its end - by the server's clock, which its dates
// are of. The list goes by it as the tab learns it, also while it is open: the device's clock set right meanwhile (the
// worker's offset to the server changed) is not a reason to keep calling the views expired.

test('the viewers of a story go by the server\'s clock, set right while their list is open', async({page}) => {
  await preparePopupSandbox(page, false);
  // * expired three days ago by this device's clock, and so by the server's as the tab knows it so far
  expect(await openStory(page, 'storyViewers/expired')).toBeNull();
  const expiredStub = page.getByText('List of viewers isn\'t available after');
  await expect(expiredStub).toBeVisible();

  // * this device's clock was two and a half days ahead of the server's: by the server's, the story ended half a day ago
  await setServerTimeOffset(page, -2.5 * 86400);

  await expect(expiredStub).toHaveCount(0);
});

// The stealth mode's cooldown is the server's too: the popup's button goes by the server's clock as the tab learns it,
// and a cooldown that is over by it is no longer counted down (a count below nothing threw every second)
test('the stealth mode\'s cooldown goes by the server\'s clock, set right while the popup is open', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'storiesStealthMode/cooldown')).toBeNull();
  const cooldown = page.getByText(/Available in/i);
  await expect(cooldown).toBeVisible();

  // * this device's clock was two hours behind the server's: by the server's, the cooldown is over
  await setServerTimeOffset(page, 2 * 3600);

  await expect(cooldown).toHaveCount(0);
  await expect(page.getByText(/enable stealth mode/i)).toBeVisible();
});
