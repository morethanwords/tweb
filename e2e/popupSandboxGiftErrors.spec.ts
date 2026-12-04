import {expect} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox} from './popupSandbox.helpers';

// * a gift transfer the server refuses says so, and its confirmation stays for another try: before, nothing was said and
// * the button only came back. Refused as too early by the server's clock (the gift said nothing of it): when it can be
// * is said, as tdesktop does
for(const [refusal, story, toast] of [
  ['refused', 'gift/transferError', 'An error occurred. Please try again later.'],
  ['refused as too early', 'gift/transferTooEarly', 'You will be able to transfer this gift in 2 hours']
]) {
  test(`a gift transfer ${refusal} says why and keeps its confirmation`, async({page}) => {
    await preparePopupSandbox(page, false);
    expect(await openStory(page, story)).toBeNull();
    const popup = page.getByRole('dialog', {name: 'transfer'});
    await popup.getByRole('button', {name: 'Transfer', exact: true}).click();

    await expect(page.locator('.toast')).toHaveText(toast);
    await expect(popup).toBeVisible();
  });
}
