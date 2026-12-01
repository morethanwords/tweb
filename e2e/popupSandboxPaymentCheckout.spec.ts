import {expect, type Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';
import type {PaymentRequestedInfo, PaymentsPaymentForm} from '@layer';

declare global {
  interface Window {
    paymentResult: string,
    answerHeldShippingQuery: () => void,
    answerHeldPasswordCheck: () => void,
    pageMessages: number
  }
}

/*
 * The invoice checkout: what it shows from saved information, what it says when the payment is
 * refused, that a shipping option the bot no longer offers (or no longer at that price) is not paid
 * for, that it pays with the card chosen last, and what it takes from the provider's own page: a card
 * with a name to show it by, and not the press the user meant for that page.
 */

/** longer than the moment Pay holds presses once a provider's page has gone (`PRESS_HOLD_DURATION`) */
const PRESS_HOLD_SETTLED = 700;

const CHECKOUT = '.popup-payment:not(.popup-payment-card):not(.popup-payment-shipping):not(.popup-payment-shipping-methods)';

type FormPatch = {
  invoiceFlags?: PaymentsPaymentForm.paymentsPaymentForm['invoice']['pFlags'],
  savedInfo?: PaymentRequestedInfo | 'fixture',
  nativeParams?: object,
  savedCredentials?: PaymentsPaymentForm.paymentsPaymentForm['saved_credentials'],
  /** the provider takes the card on a page of its own, at this address, and offers no saving of it */
  url?: string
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
        saved_credentials: patch.savedCredentials,
        ...(patch.url && {url: patch.url, native_provider: undefined, pFlags: {}})
      },
      inputInvoice: {_: 'inputInvoiceMessage', peer: {_: 'inputPeerSelf'}, msg_id: 1}
    });
    handle.addEventListener('finish', (result: string) => window.paymentResult = result);
  }, patch);

  const checkout = page.locator(`${CHECKOUT}.active`);
  await expect(checkout).toBeVisible();
  return checkout;
}

/** Serves the provider's own card page at `url`, with `body` in it; its `postSubmit(eventData)` hands a card over. */
async function routeProviderPage(page: Page, url: string, body: string) {
  await page.route(url, (route) => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<script>
      function postSubmit(eventData) {
        parent.postMessage(JSON.stringify({eventType: 'payment_form_submit', eventData}), '*');
      }
    </script>${body}`
  }));
}

/** Counts the messages that reach the page: once it counts one, the checkout has handled it too. */
async function countPageMessages(page: Page) {
  await page.evaluate(() => {
    window.pageMessages = 0;
    window.addEventListener('message', () => ++window.pageMessages);
  });
}

/** A 2-Step Verification password the saved card asks for; `held` keeps its check waiting until released. */
async function overridePassword(page: Page, held?: boolean) {
  await page.evaluate(async(held) => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    // valid for a minute, as the server gives it
    const tmpPassword = () => ({_: 'account.tmpPassword', tmp_password: new Uint8Array([1]), valid_until: Math.floor(Date.now() / 1000) + 60});
    getMockManagers().override({passwordManager: {
      getState: () => ({_: 'account.password', pFlags: {has_password: true}, hint: ''}),
      getInputCheckPassword: () => ({_: 'inputCheckPasswordEmpty'}),
      getTmpPassword: () => held ? new Promise((resolve) => window.answerHeldPasswordCheck = () => resolve(tmpPassword())) : tmpPassword()
    }});
  }, held);
}

const SAVED_CARD: FormPatch['savedCredentials'] = [{_: 'paymentSavedCredentialsCard', id: 'sandbox-saved-card', title: 'Visa *1111'}];

const payments = (page: Page) => page.evaluate(() => window.popupSandbox.calls()
.filter(({manager, method}) => manager === 'appPaymentsManager' && method === 'sendPaymentForm'));

/** Fills in the card form the checkout opened, and waits for it to hand the provider's token over. */
async function fillCardForm(page: Page) {
  await page.route('https://api.stripe.com/**', (route) => route.fulfill({json: {id: 'tok_sandbox', type: 'card'}}));
  const card = await submitCard(page);
  await expect(card).toHaveCount(0);
}

/** Types a card into the card form the checkout opened, and presses its button; gives the form back. */
async function submitCard(page: Page) {
  const card = page.locator('.popup-payment-card.active');
  await expect(card).toBeVisible();
  await card.locator('input[autocomplete="cc-number"]').pressSequentially('4242424242424242');
  await card.locator('input[autocomplete="cc-exp"]').pressSequentially('1230');
  await card.locator('input.input-field-input[type="password"]').pressSequentially('123');
  await card.locator('.popup-footer-button').click();
  return card;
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
  // the password stays valid for a minute: it outlives the declined payment
  await overridePassword(page);
  const checkout = await openCheckout(page, {
    invoiceFlags: {},
    nativeParams: {publishable_key: 'pk_test_sandbox'},
    savedCredentials: SAVED_CARD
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

test('the bot\'s answer to an address form the user has closed is not what the payment goes by', async({page}) => {
  // the bot holds its answer to the first shipping query, and asks a hundred times more in it
  await page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    const {validatedRequestedInfo, shippingOptions} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    getMockManagers().override({appPaymentsManager: {
      validateRequestedInfo: () => window.answerHeldShippingQuery ? validatedRequestedInfo : new Promise((resolve) => {
        window.answerHeldShippingQuery = () => resolve({
          ...validatedRequestedInfo,
          id: 'sandbox-info-held',
          shipping_options: shippingOptions.map((option: {prices: {amount: number}[]}) => ({
            ...option,
            prices: option.prices.map((price) => ({...price, label: 'Held', amount: price.amount * 100}))
          }))
        });
      }),
      sendPaymentForm: () => ({_: 'payments.paymentResult'})
    }});
  });

  const checkout = await openCheckout(page, {savedInfo: 'fixture', nativeParams: {publishable_key: 'pk_test_sandbox'}});
  const prices = checkout.locator('.payment-item-prices');
  const pay = checkout.locator('.popup-footer-button');

  // Done in the address form does not finish, so the user closes the form
  await checkout.locator('.payment-item-row', {hasText: 'Sandboxville'}).click();
  const shipping = page.locator('.popup-payment-shipping.active');
  await shipping.locator('.popup-footer-button').click();
  await shipping.locator('.popup-close').click();
  await expect(shipping).toHaveCount(0);

  // Pay validates the saved address itself, and asks for a shipping option
  await pay.click();
  const methods = page.locator('.popup-payment-shipping-methods.active');
  await expect(methods).toBeVisible();

  // the held answer comes while the list is open
  await page.evaluate(() => window.answerHeldShippingQuery());
  await methods.locator('.popup-footer-button').click();
  await expect(methods).toHaveCount(0);
  await expect(prices).toContainText('Standard');
  await expect(prices).not.toContainText('Held');

  await pay.click();
  await fillCardForm(page);

  // the payment names the validation whose price the checkout shows
  await pay.click();
  await expect.poll(() => page.evaluate(() => window.popupSandbox.calls()
  .find(({method}) => method === 'sendPaymentForm')?.args.slice(2, 4))).toEqual(['sandbox-info', 'standard']);
});

test('what the provider\'s page hands over without a title to show it by is not the payment method', async({page}) => {
  const url = 'https://provider.example/pay';
  await routeProviderPage(page, url, `<button onclick="
    postSubmit({credentials: {type: 'card', token: 'tok_untitled'}});
    postSubmit({credentials: {type: 'card', token: 'tok_number'}, title: 4242});
    postSubmit({credentials: {type: 'card', token: 'tok_blank'}, title: '   '});
    postSubmit({title: 'Visa *2222'});
    postSubmit({credentials: 'tok_string', title: 'Visa *3333'});
  ">Continue</button>`);
  await overridePassword(page);
  const checkout = await openCheckout(page, {invoiceFlags: {}, url, savedCredentials: SAVED_CARD});
  const methodRow = checkout.locator('.payment-item-method-row');

  await methodRow.click();
  const card = page.locator('.popup-payment-card.active');
  await expect(card).toBeVisible();
  await countPageMessages(page);
  await card.frameLocator('iframe').locator('button').click();
  await expect.poll(() => page.evaluate(() => window.pageMessages)).toBe(5);

  // none of them closed the page or changed the method
  await expect(card).toBeVisible();
  await card.locator('.popup-close').click();
  await expect(card).toHaveCount(0);
  await expect(methodRow).toContainText('Visa *1111');

  // so Pay is still the saved card's, and asks for its password
  await checkout.locator('.popup-footer-button').click();
  await expect(page.locator('.popup-payment-card-confirmation.active')).toBeVisible();
  expect(await payments(page)).toEqual([]);
});

test('the payment method\'s name from the provider\'s page is no longer than a method\'s name', async({page}) => {
  const url = 'https://provider.example/pay';
  // a name of a hundred thousand letters changing direction at every one of them
  await routeProviderPage(page, url, `<button onclick="postSubmit({
    credentials: {type: 'card', token: 'tok_page'},
    title: 'Visa ' + 'אa'.repeat(50000)
  })">Continue</button>`);
  const checkout = await openCheckout(page, {invoiceFlags: {}, url});
  const methodRow = checkout.locator('.payment-item-method-row');

  await methodRow.click();
  await page.locator('.popup-payment-card.active').frameLocator('iframe').locator('button').click();
  await expect(page.locator('.popup-payment-card')).toHaveCount(0);
  await expect(methodRow).toContainText('Visa אa');
  // what the row lays out is bounded: a method's name and an ellipsis
  expect((await methodRow.textContent()).length).toBeLessThanOrEqual(100);
});

test('a card the user takes back by closing its form while it is checked is not the payment method', async({page}) => {
  let answerStripe: () => void;
  await page.route('https://api.stripe.com/**', async(route) => {
    await new Promise<void>((resolve) => answerStripe = resolve);
    await route.fulfill({json: {id: 'tok_sandbox', type: 'card'}});
  });
  const checkout = await openCheckout(page, {invoiceFlags: {}, nativeParams: {publishable_key: 'pk_test_sandbox'}});
  const methodRow = checkout.locator('.payment-item-method-row');

  await methodRow.click();
  const card = await submitCard(page);
  await expect.poll(() => !!answerStripe).toBe(true);
  await card.locator('.popup-close').click();
  await expect(card).toHaveCount(0);

  // the provider answers once the form is gone
  const answered = page.waitForResponse('https://api.stripe.com/**');
  answerStripe();
  await answered;
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  await expect(methodRow).not.toContainText('4242');

  // and Pay asks for a card again
  await checkout.locator('.popup-footer-button').click();
  await expect(page.locator('.popup-payment-card.active')).toBeVisible();
  expect(await payments(page)).toEqual([]);
});

test('a password prompt closed while the password is checked does not pay when the answer comes', async({page}) => {
  await overridePassword(page, true);
  await page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    getMockManagers().override({appPaymentsManager: {sendPaymentForm: () => ({_: 'payments.paymentResult'})}});
  });
  const checkout = await openCheckout(page, {invoiceFlags: {}, savedCredentials: SAVED_CARD});
  const pay = checkout.locator('.popup-footer-button');

  await pay.click();
  const confirmation = page.locator('.popup-payment-card-confirmation.active');
  await confirmation.locator('input.input-field-input[type="password"]').pressSequentially('password');
  await confirmation.locator('.popup-footer-button').click();
  await expect.poll(() => page.evaluate(() => !!window.answerHeldPasswordCheck)).toBe(true);

  // the user changes their mind
  await confirmation.locator('.popup-close').click();
  await expect(confirmation).toHaveCount(0);

  // the answer comes to the closed prompt: nothing is paid, and the next Pay asks for the password again
  await page.evaluate(() => window.answerHeldPasswordCheck());
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 100)));
  expect(await payments(page)).toEqual([]);
  await pay.click();
  await expect(confirmation).toBeVisible();
  expect(await payments(page)).toEqual([]);
});

test('Pay hands over only the saved information the invoice asks for', async({page}) => {
  const checkout = await openCheckout(page, {invoiceFlags: {name_requested: true}, savedInfo: 'fixture'});
  await expect(checkout).toContainText('Sandbox Buyer');
  await expect(checkout).not.toContainText('Sandboxville');

  await checkout.locator('.popup-footer-button').click();
  await expect.poll(() => page.evaluate(() => window.popupSandbox.calls()
  .filter(({method}) => method === 'validateRequestedInfo')
  .map(({args}) => args[1]))).toEqual([{_: 'paymentRequestedInfo', name: 'Sandbox Buyer'}]);
});

test('a press meant for the provider\'s page does not press Pay', async({page}) => {
  // the page takes the card on a click of its button, and its popup goes from over the checkout
  const url = 'https://provider.example/pay';
  await routeProviderPage(page, url, `<button style="position: fixed; inset: 0" onclick="postSubmit({
    credentials: {type: 'card', token: 'tok_page'},
    title: 'Visa *4242'
  })">Continue</button>`);
  await overrideManagers(page, 'refusePayment');
  const checkout = await openCheckout(page, {invoiceFlags: {}, url});
  const pay = checkout.locator('.popup-footer-button');
  const {x, y, width, height} = await pay.boundingBox();

  await checkout.locator('.payment-item-method-row').click();
  const card = page.locator('.popup-payment-card');
  await card.locator('iframe').contentFrame().locator('button').waitFor();

  // the user keeps clicking where the page's button is, which is where Pay is under it, until the page has gone,
  // and an Enter meant for the page then reaches the checkout's shortcut for Pay
  do {
    await page.mouse.click(x + width / 2, y + height / 2);
    await page.waitForTimeout(50);
  } while(await card.count());
  await page.keyboard.press('Enter');
  await expect(checkout.locator('.payment-item-method-row')).toContainText('4242');
  expect(await payments(page)).toEqual([]);

  // a press of their own, once they have left the checkout alone for a moment, pays as ever
  await page.waitForTimeout(PRESS_HOLD_SETTLED);
  await pay.click();
  await expect(page.locator('.toast')).toContainText('Sorry, the payment was declined.');
  expect(await payments(page)).toHaveLength(1);
});
