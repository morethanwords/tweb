import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

// * a Stars top-up taken back before it opened (what it was asked for went meanwhile: the form that asked closed, or
// * asked for another) shows nothing once it has loaded - neither itself nor the word that Stars cannot be bought - and
// * is cancelled
async function hideOneKeepOne(page: Page, purchaseBlocked: boolean) {
  await preparePopupSandbox(page);
  await page.evaluate((purchaseBlocked) => {
    const cancels = (window as any).topupCancels = [] as string[];
    Promise.all([
      window.e2eImport('/src/components/popups/stars.tsx'),
      window.e2eImport('/src/components/popupSandbox/mockManagers.ts')
    ]).then(([{default: showStarsPopup}, {mockAppConfig}]) => {
      mockAppConfig.stars_purchase_blocked = purchaseBlocked;
      showStarsPopup({itemPrice: 500, onCancel: () => cancels.push('hidden')}).hide();
      // * asked for after it and kept: once it is shown, the hidden one has had its turn to open
      showStarsPopup({itemPrice: 500, onCancel: () => cancels.push('kept')});
    });
  }, purchaseBlocked);
}

test('a Stars top-up hidden while it loads never opens', async({page}) => {
  await hideOneKeepOne(page, false);

  await expect(page.locator('.popup-stars.active')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => (window as any).topupCancels)).toEqual(['hidden']);
  await expect(page.locator('.popup-stars')).toHaveCount(1);
});

test('a Stars top-up hidden while it loads does not say that Stars cannot be bought', async({page}) => {
  await hideOneKeepOne(page, true);

  // * the kept one says it, and is cancelled by it; the word is put on the page before either is cancelled
  await expect.poll(() => page.evaluate(() => (window as any).topupCancels.slice().sort())).toEqual(['hidden', 'kept']);
  await expect(page.locator('.popup-confirmation').filter({hasText: 'Not Available'})).toHaveCount(1);
});

// * a Stars top-up whose packages cannot be loaded is cancelled (a payment that asked for it ends with it), and says why -
// * unless it was taken back meanwhile
for(const hidden of [false, true]) {
  test(`a Stars top-up whose packages cannot be loaded ${hidden ? 'once taken back says nothing' : 'says so'}, and is cancelled`, async({page}) => {
    await preparePopupSandbox(page);
    const heard = page.waitForEvent('console', (message) => message.text().includes('stars popup'));
    await page.evaluate((hidden) => {
      const cancels = (window as any).topupCancels = [] as string[];
      Promise.all([
        window.e2eImport('/src/components/popups/stars.tsx'),
        window.e2eImport('/src/components/popupSandbox/environment.ts')
      ]).then(([{default: showStarsPopup}, {getMockManagers}]) => {
        getMockManagers().override({appPaymentsManager: {getStarsTopupOptions: () => Promise.reject({type: 'STARS_TOPUP_FAILED'})}});
        const topup = showStarsPopup({itemPrice: 500, onCancel: () => cancels.push('cancelled')});
        if(hidden) topup.hide();
      });
    }, hidden);

    await heard; // * a toast would be put up as the failure is logged; it goes by itself in seconds, so it is counted once
    expect(await page.locator('.toast.is-visible').count()).toBe(hidden ? 0 : 1);
    expect(await page.evaluate(() => (window as any).topupCancels)).toEqual(['cancelled']);
    await expect(page.locator('.popup-stars')).toHaveCount(0);
  });
}

// * a package picked, and the window closed while its payment form was on its way - by Escape, or by its caller (an
// * offer whose terms changed) - or as the checkout is put on the page, before it shows: by its caller (another package
// * picked in that moment), or by a button of the window's own: no checkout opens for it
const CASES = [
  ['Escape', 'on its way'],
  ['caller', 'on its way'],
  ['caller', 'refused on its way'],
  ['caller', 'put on the page'],
  ['its Gift Stars button', 'put on the page']
] as const;
for(const [closeBy, when] of CASES) {
  test(`a Stars package picked in a window closed meanwhile (${closeBy}, its checkout ${when}) opens no checkout`, async({page}) => {
    await preparePopupSandbox(page);
    const byButton = closeBy === 'its Gift Stars button';
    // * Stars for something to pay, or Stars of one's own (with the button to gift them)
    const openTopup = () => page.evaluate((byButton) => {
      window.e2eImport('/src/components/popups/stars.tsx').then(({default: showStarsPopup}) => {
        (window as any).topup = showStarsPopup({itemPrice: byButton ? undefined : 500, onTopup: () => {}});
      });
    }, byButton);
    await page.evaluate(() => {
      Promise.all([
        window.e2eImport('/src/components/popupSandbox/environment.ts'),
        window.e2eImport('/src/components/popupSandbox/fixtures.ts')
      ]).then(([{getMockManagers}, {starsPaymentForm}]) => {
        // * the first form waits for the test, any later one comes at once
        getMockManagers().override({appPaymentsManager: {getPaymentForm: () => (window as any).answerForm ?
          starsPaymentForm :
          new Promise((resolve, reject) => {
            (window as any).answerForm = () => resolve(starsPaymentForm);
            (window as any).refuseForm = () => reject({type: 'STARS_INVOICE_INVALID'});
          })}});
      });
    });

    // * the packages of the chooser open now (one closing still shows its own as it goes)
    const firstPackage = page.locator('.popup-stars.active .popup-stars-option').first();
    await openTopup();
    await firstPackage.click();
    await expect.poll(() => page.evaluate(() => typeof (window as any).answerForm)).toBe('function');
    if(closeBy === 'Escape') {
      await page.keyboard.press('Escape');
      await expect(page.locator('.popup-stars.active')).toHaveCount(0);
      await page.evaluate(() => (window as any).answerForm());
    } else if(when !== 'put on the page') { // * the form comes back before the window's close does, frames after it
      const refused = when === 'refused on its way'; // * was asked - or a refusal, which says nothing over what came after
      const heard = refused && page.waitForEvent('console', (message) => message.text().includes('stars error'));
      await page.evaluate((refused) => {
        (window as any).topup.hide();
        (window as any)[refused ? 'refuseForm' : 'answerForm']();
      }, refused);
      if(heard) { // * a toast would be put up as the refusal is logged; it goes by itself in seconds, so it is counted once
        await heard;
        expect(await page.locator('.toast.is-visible').count()).toBe(0);
      }
    } else { // * by its caller with another package picked in that moment (one package's checkout at a time), or by
      // * the window's button that gifts Stars
      await page.evaluate((byButton) => new Promise<void>((resolve) => {
        const observer = new MutationObserver(() => {
          if(!document.querySelector('.popup-stars-pay')) return;
          observer.disconnect();
          if(byButton) {
            Array.from(document.querySelectorAll<HTMLElement>('.popup-stars.active button'))
            .find((button) => button.textContent.includes('Gift Stars')).click();
          } else {
            document.querySelectorAll<HTMLElement>('.popup-stars.active .popup-stars-option')[1].click();
            (window as any).topup.hide();
          }
          resolve();
        });
        observer.observe(document.body, {childList: true, subtree: true});
        (window as any).answerForm();
      }), byButton);
      expect(await page.evaluate(() => window.popupSandbox.calls().filter(({manager, method}) => (
        manager === 'appPaymentsManager' && method === 'getPaymentForm'
      )).length)).toBe(1);
      if(byButton) { // * the checkout goes unshown; the friend picker the button opened is closed for what follows
        await expect(page.locator('.popup-stars-pay')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(page.locator('.popup.active')).toHaveCount(0);
      }
    }

    // * one picked in a window left open: its checkout opens, by when the closed one's would have
    await openTopup();
    await firstPackage.click();
    await expect(page.locator('.popup-stars-pay.active')).toHaveCount(1);
    await expect(page.locator('.popup-stars-pay')).toHaveCount(1);
  });
}
