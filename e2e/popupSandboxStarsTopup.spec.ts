import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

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

  await expect.poll(() => page.evaluate(() => (window as any).topupCancels.slice().sort())).toEqual(['hidden', 'kept']);
  await expect(page.locator('.popup-confirmation').filter({hasText: 'Not Available'})).toHaveCount(1);
});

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

    await heard;
    expect(await page.locator('.toast.is-visible').count()).toBe(hidden ? 0 : 1);
    expect(await page.evaluate(() => (window as any).topupCancels)).toEqual(['cancelled']);
    await expect(page.locator('.popup-stars')).toHaveCount(0);
  });
}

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
        getMockManagers().override({appPaymentsManager: {getPaymentForm: () => (window as any).answerForm ?
          starsPaymentForm :
          new Promise((resolve, reject) => {
            (window as any).answerForm = () => resolve(starsPaymentForm);
            (window as any).refuseForm = () => reject({type: 'STARS_INVOICE_INVALID'});
          })}});
      });
    });

    const firstPackage = page.locator('.popup-stars.active .popup-stars-option').first();
    await openTopup();
    await firstPackage.click();
    await expect.poll(() => page.evaluate(() => typeof (window as any).answerForm)).toBe('function');
    if(closeBy === 'Escape') {
      await page.keyboard.press('Escape');
      await expect(page.locator('.popup-stars.active')).toHaveCount(0);
      await page.evaluate(() => (window as any).answerForm());
    } else if(when !== 'put on the page') {
      const refused = when === 'refused on its way';
      const heard = refused && page.waitForEvent('console', (message) => message.text().includes('stars error'));
      await page.evaluate((refused) => {
        (window as any).topup.hide();
        (window as any)[refused ? 'refuseForm' : 'answerForm']();
      }, refused);
      if(heard) {
        await heard;
        expect(await page.locator('.toast.is-visible').count()).toBe(0);
      }
    } else {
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
      if(byButton) {
        await expect(page.locator('.popup-stars-pay')).toHaveCount(0);
        await page.keyboard.press('Escape');
        await expect(page.locator('.popup.active')).toHaveCount(0);
      }
    }

    await openTopup();
    await firstPackage.click();
    await expect(page.locator('.popup-stars-pay.active')).toHaveCount(1);
    await expect(page.locator('.popup-stars-pay')).toHaveCount(1);
  });
}
