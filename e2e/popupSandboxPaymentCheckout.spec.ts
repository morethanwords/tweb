import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';
import type {PaymentRequestedInfo, PaymentsPaymentForm} from '@layer';

declare global {
  interface Window {
    paymentResult: string
  }
}

/*
 * The invoice checkout: what it shows from saved information, what it says when the payment is
 * refused, that a shipping option the bot no longer offers is not paid for, and that it pays with
 * the card chosen last.
 */

const CHECKOUT = '.popup-payment:not(.popup-payment-card):not(.popup-payment-shipping):not(.popup-payment-shipping-methods)';

type FormPatch = {
  invoiceFlags?: PaymentsPaymentForm.paymentsPaymentForm['invoice']['pFlags'],
  savedInfo?: PaymentRequestedInfo | 'fixture',
  nativeParams?: object,
  savedCredentials?: PaymentsPaymentForm.paymentsPaymentForm['saved_credentials']
};

/** Opens the checkout on the sandbox's invoice, changed by `patch`, and records how it finishes. */
async function openCheckout(page: Page, patch: FormPatch = {}) {
  await page.evaluate(async(patch) => {
    const popupPath = '/src/components/popups/payment.tsx';
    const fixturesPath = '/src/components/popupSandbox/fixtures.ts';
    const {createPaymentPopup} = await window.e2eImport(popupPath);
    const {paymentForm, savedPaymentInfo} = await window.e2eImport(fixturesPath);
    const handle = await createPaymentPopup({
      paymentForm: {
        ...paymentForm,
        invoice: patch.invoiceFlags ? {...paymentForm.invoice, pFlags: patch.invoiceFlags} : paymentForm.invoice,
        saved_info: patch.savedInfo === 'fixture' ? savedPaymentInfo : patch.savedInfo,
        native_params: patch.nativeParams ? {_: 'dataJSON', data: JSON.stringify(patch.nativeParams)} : paymentForm.native_params,
        saved_credentials: patch.savedCredentials
      },
      inputInvoice: {_: 'inputInvoiceMessage', peer: {_: 'inputPeerSelf'}, msg_id: 1}
    });
    handle.addEventListener('finish', (result: string) => window.paymentResult = result);
  }, patch);

  const checkout = page.locator(`${CHECKOUT}.active`);
  await expect(checkout).toBeVisible();
  return checkout;
}

/** Fills in the card form the checkout opened, and waits for it to hand the provider's token over. */
async function fillCardForm(page: Page) {
  await page.route('https://api.stripe.com/**', (route) => route.fulfill({json: {id: 'tok_sandbox', type: 'card'}}));
  const card = page.locator('.popup-payment-card.active');
  await expect(card).toBeVisible();
  await card.locator('input[autocomplete="cc-number"]').pressSequentially('4242424242424242');
  await card.locator('input[autocomplete="cc-exp"]').pressSequentially('1230');
  await card.locator('input.input-field-input[type="password"]').pressSequentially('123');
  await card.locator('.popup-footer-button').click();
  await expect(card).toHaveCount(0);
}

async function overrideManagers(page: Page, which: 'refusePayment' | 'dropStandardShipping') {
  await page.evaluate(async(which) => {
    const path = '/src/components/popupSandbox/environment.ts';
    const fixturesPath = '/src/components/popupSandbox/fixtures.ts';
    const {getMockManagers} = await window.e2eImport(path);
    const {validatedRequestedInfo, shippingOptions} = await window.e2eImport(fixturesPath);
    getMockManagers().override({appPaymentsManager: which === 'refusePayment' ? {
      sendPaymentForm: () => {
        throw {type: 'PAYMENT_FAILED'};
      }
    } : {
      validateRequestedInfo: () => ({
        ...validatedRequestedInfo,
        id: 'sandbox-info-2',
        shipping_options: shippingOptions.filter(({id}: {id: string}) => id !== 'standard')
      })
    }});
  }, which);
}

let pageErrors: string[];
test.beforeEach(async({page}) => {
  const errors: string[] = pageErrors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await preparePopupSandbox(page, false);
});

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

test('saved information without an address still opens a checkout that asks for one', async({page}) => {
  const checkout = await openCheckout(page, {
    savedInfo: {_: 'paymentRequestedInfo', name: 'Sandbox Buyer', email: 'buyer@example.com'}
  });

  await expect(checkout.locator('.payment-item-method-row')).toBeVisible();
  await expect(checkout).toContainText('Sandbox Buyer');
});

test('the shipping form opens over a saved address the invoice does not ask for', async({page}) => {
  const checkout = await openCheckout(page, {
    invoiceFlags: {name_requested: true},
    savedInfo: 'fixture'
  });

  await checkout.locator('.payment-item-row', {hasText: 'Sandbox Buyer'}).click();
  const shipping = page.locator('.popup-payment-shipping.active');
  await expect(shipping).toBeVisible();
  await expect(shipping.locator('[contenteditable="true"]')).toHaveText('Sandbox Buyer');
});

test('a payment the server refuses says so, and finishes as failed', async({page}) => {
  await overrideManagers(page, 'refusePayment');
  const checkout = await openCheckout(page, {invoiceFlags: {}, nativeParams: {publishable_key: 'pk_test_sandbox'}});

  // no card yet: Pay asks for one first
  await checkout.locator('.popup-footer-button').click();
  await fillCardForm(page);
  await expect(checkout.locator('.payment-item-method-row')).toContainText('4242');

  await checkout.locator('.popup-footer-button').click();
  await expect(page.locator('.toast')).toContainText('Sorry, the payment was declined.');
  await expect(checkout).toBeVisible();

  await page.evaluate(() => window.popupSandbox.closePopups());
  await expect.poll(() => page.evaluate(() => window.paymentResult)).toBe('failed');
});

test('a card chosen after the saved one was declined is the one paid with', async({page}) => {
  await overrideManagers(page, 'refusePayment');
  await page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    getMockManagers().override({passwordManager: {
      getState: () => ({_: 'account.password', pFlags: {has_password: true}, hint: ''}),
      getInputCheckPassword: () => ({_: 'inputCheckPasswordEmpty'}),
      // valid for a minute, as the server gives it: it outlives the declined payment
      getTmpPassword: () => ({_: 'account.tmpPassword', tmp_password: new Uint8Array([1]), valid_until: Math.floor(Date.now() / 1000) + 60})
    }});
  });
  const checkout = await openCheckout(page, {
    invoiceFlags: {},
    nativeParams: {publishable_key: 'pk_test_sandbox'},
    savedCredentials: [{_: 'paymentSavedCredentialsCard', id: 'sandbox-saved-card', title: 'Visa *1111'}]
  });
  const methodRow = checkout.locator('.payment-item-method-row');
  await expect(methodRow).toContainText('1111');

  // the saved card asks for the password, and its bank declines it
  await checkout.locator('.popup-footer-button').click();
  const confirmation = page.locator('.popup-payment-card-confirmation.active');
  await expect(confirmation).toBeVisible();
  await confirmation.locator('input.input-field-input[type="password"]').pressSequentially('password');
  await confirmation.locator('.popup-footer-button').click();
  const toast = page.locator('.toast');
  await expect(toast).toContainText('Sorry, the payment was declined.');
  await expect(confirmation).toHaveCount(0);
  await expect(toast).toHaveCount(0); // a click while it is up only closes it

  // another card is chosen, and paid with
  await methodRow.click();
  await fillCardForm(page);
  await expect(methodRow).toContainText('4242');
  await checkout.locator('.popup-footer-button').click();

  const paidWith = () => page.evaluate(() => window.popupSandbox.calls()
  .filter(({manager, method}) => manager === 'appPaymentsManager' && method === 'sendPaymentForm')
  .map(({args}) => (args[4] as {_: string})._));
  await expect.poll(paidWith).toEqual(['inputPaymentCredentialsSaved', 'inputPaymentCredentials']);
});

test('a shipping option the bot no longer offers for a new address is not kept', async({page}) => {
  const checkout = await openCheckout(page, {savedInfo: 'fixture'});
  const prices = checkout.locator('.payment-item-prices');

  // the first press validates the saved address and asks for a shipping option
  await checkout.locator('.popup-footer-button').click();
  const methods = page.locator('.popup-payment-shipping-methods.active');
  await expect(methods).toBeVisible();
  await methods.locator('.popup-footer-button').click();
  await expect(methods).toHaveCount(0);
  await expect(checkout.locator('.payment-item-row', {hasText: 'Standard delivery'})).toBeVisible();
  await expect(prices).toContainText('Standard');

  // the bot answers the same address again, without that option
  await overrideManagers(page, 'dropStandardShipping');
  await checkout.locator('.payment-item-row', {hasText: 'Sandboxville'}).click();
  const shipping = page.locator('.popup-payment-shipping.active');
  await expect(shipping).toBeVisible();
  await shipping.locator('.popup-footer-button').click();
  await expect(shipping).toHaveCount(0);

  await expect(checkout.locator('.payment-item-row', {hasText: 'Standard delivery'})).toHaveCount(0);
  await expect(prices).not.toContainText('Standard');
});
