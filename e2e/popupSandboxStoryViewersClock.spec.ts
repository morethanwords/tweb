import {expect} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox, setServerTimeOffset} from './popupSandbox.helpers';

test('the viewers of a story go by the server\'s clock, set right while their list is open', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'storyViewers/expired')).toBeNull();
  const expiredStub = page.getByText('List of viewers isn\'t available after');
  await expect(expiredStub).toBeVisible();

  await setServerTimeOffset(page, -2.5 * 86400);

  await expect(expiredStub).toHaveCount(0);
});

test('the stealth mode\'s cooldown goes by the server\'s clock, set right while the popup is open', async({page}) => {
  await preparePopupSandbox(page, false);
  expect(await openStory(page, 'storiesStealthMode/cooldown')).toBeNull();
  const cooldown = page.getByText(/Available in/i);
  await expect(cooldown).toBeVisible();

  await setServerTimeOffset(page, 2 * 3600);

  await expect(cooldown).toHaveCount(0);
  await expect(page.getByText(/enable stealth mode/i)).toBeVisible();
});
