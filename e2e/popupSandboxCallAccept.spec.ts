import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox} from './popupSandbox.helpers';

declare global {
  interface Window {
    acceptedCalls: number;
  }
}

async function countAccepts(page: Page) {
  await page.evaluate(async() => {
    const {default: CallInstance} = await window.e2eImport('/src/lib/calls/callInstance.ts');
    window.acceptedCalls = 0;
    CallInstance.prototype.acceptCall = async function() {
      ++window.acceptedCalls;
    };
  });
}

const accepted = (page: Page) => page.evaluate(() => window.acceptedCalls);

// * a ringing call comes up by itself, where the person may be pressing something else at that moment (a Mini App,
// * a game): its Accept takes no press of a run that is going on, only one after the panel was left alone a moment
test('a call that comes up under a run of presses is not answered by them', async({page}) => {
  await preparePopupSandbox(page, false);
  await countAccepts(page);

  // * where Accept comes up: the panel opens in the same place every time
  expect(await openStory(page, 'call/incomingRinging')).toBeNull();
  const accept = page.getByRole('button', {name: 'Accept', exact: true});
  await expect(accept).toBeEnabled();
  await page.waitForTimeout(700);
  const box = await accept.boundingBox();
  await page.evaluate(() => window.popupSandbox.closePopups());
  await expect(accept).toHaveCount(0);

  // * pressing that place every 150 ms, from before the call comes and on after it
  let pressing = true;
  const presses = (async() => {
    while(pressing) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await page.waitForTimeout(150);
    }
  })();
  expect(await openStory(page, 'call/incomingRinging')).toBeNull();
  await expect(accept).toBeEnabled();
  await page.waitForTimeout(1500);
  pressing = false;
  await presses;
  expect(await accepted(page)).toBe(0);

  // * a press after a moment of rest answers it
  await page.waitForTimeout(700);
  await accept.click();
  await expect.poll(() => accepted(page)).toBe(1);
});
