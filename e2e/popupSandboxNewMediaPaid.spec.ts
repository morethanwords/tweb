import {expect, Locator, Page} from '@playwright/test';
import {test} from './workerContext';
import {getSentGroups, preparePopupSandbox} from './popupSandbox.helpers';

const PRICE = 1000;

type Attached = {
  files: [name: string, type: string][],
  // * typed in the composer before attaching: the popup takes it over as its caption
  draft?: string,
  // * typed in the popup
  caption?: string,
  ungroup?: boolean,
  // * how the payment is prepared: asked for in a popup of its own, which the test answers, or held until
  // * `window.releasePayment()` lets it be - one that can be undone, with Stars held back for it meanwhile
  payment?: 'confirm' | 'hold'
};

/*
 * The popup over a chat whose peer charges PRICE Stars for a message. Its chat keeps the count the sender is asked
 * to pay for; the messages that go out are the calls the sandbox's managers record.
 */
async function attach(page: Page, {files, draft, caption, ungroup, payment}: Attached) {
  await preparePopupSandbox(page, false);
  await page.evaluate(async({files, draft, price, payment}) => {
    const {default: showNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
    const {default: confirmationPopup} = await window.e2eImport('/src/components/confirmationPopup.ts');
    const {chatStub} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
    const {useMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    useMockManagers(); // * no story is opened to bring them: the popup is given a chat of its own
    const {makeMp3} = await window.e2eImport('/src/tests/fixtures/taggedMp3.ts');
    const {makeSendingChat} = await window.e2eImport('/src/components/popupSandbox/stories/misc.ts');
    const composer = {value: draft};
    const sendingChat = makeSendingChat(chatStub);
    showNewMediaPopup({
      ...sendingChat,
      starsAmount: price,
      input: {
        ...sendingChat.input,
        messageInputField: composer,
        getCurrentInputAsDraft: () => composer.value ? {_: 'draftMessage', pFlags: {}, message: composer.value, date: 0} : undefined,
        paidMessageInterceptor: {
          prepareStarsForPayment: async(messageCount: number) => {
            (window as any).paidMessagesConfirmed = messageCount;
            if(payment === 'confirm') {
              await confirmationPopup({
                titleLangKey: 'ConfirmPayment',
                button: {langKey: 'PaidMessages.PayForMessages', langArgs: [messageCount]}
              });
            } else if(payment === 'hold') {
              await new Promise((resolve) => (window as any).releasePayment = resolve);
              return {starsAmount: price, canUndo: true, reservationId: 'held'};
            }

            return {starsAmount: price, canUndo: false};
          },
          takeBackPayment: (result: {reservationId?: string}, messageCount: number) => {
            (window as any).paymentTakenBack = [result?.reservationId, messageCount];
          }
        }
      }
    }, files.map(([name, type]) => new File([type === 'audio/mpeg' ? makeMp3([]) : 'sandbox'], name, {type})), 'document');
  }, {files, draft, price: PRICE, payment});

  const popup = page.locator('.popup-new-media.active');
  await expect(popup.locator('.popup-item')).toHaveCount(files.length);

  if(ungroup) {
    await popup.locator('.btn-menu-toggle').click();
    await page.locator('.btn-menu-item', {hasText: 'Ungroup all media'}).click();
    await expect(popup.locator('.popup-item')).toHaveCount(files.length);
  }

  if(caption) {
    await popup.locator('.input-message-input').pressSequentially(caption);
  }

  return popup;
}

// * the Stars on the send button: the star's glyph, then the price of so many messages with its thousands set apart
const badge = (popup: Locator) => popup.locator('.simple-message-input-confirm-inner');
const stars = (messages: number) => new RegExp(`\\D${messages}\\s000$`);

// * what the popup's send asked to pay for, and the messages it sent
async function getPaidAndSent(page: Page) {
  return page.evaluate(() => ({
    confirmed: (window as any).paidMessagesConfirmed as number,
    sent: window.popupSandbox.calls().reduce((sent, {manager, method, args}) => {
      if(manager !== 'appMessagesManager') return sent;
      if(method === 'sendText') return sent + 1;
      if(method === 'sendGrouped') return sent + (args[0] as {sendFileDetails: unknown[]}).sendFileDetails.length;
      return sent;
    }, 0)
  }));
}

async function send(page: Page, popup: Locator) {
  await popup.locator('.simple-message-input-confirm').click();
  await expect(popup).toHaveCount(0);
  return getPaidAndSent(page);
}

/*
 * The sender pays for every message, and is asked to beforehand: the Stars on the send button and the count to
 * confirm are the messages that go out. A caption rides on the files when they leave as one album, and is a message
 * of its own - one more to pay for - when they leave in several batches.
 */
test('files of one album carry their caption: it is not paid for apart', async({page}) => {
  const popup = await attach(page, {files: [['a.txt', 'text/plain'], ['b.txt', 'text/plain']], caption: 'hello'});
  await expect(badge(popup)).toHaveText(stars(2));
  expect(await send(page, popup)).toEqual({confirmed: 2, sent: 2});
});

test('a caption is paid for when grouped files do not make one album', async({page}) => {
  // * an audio file and a document go out apart, and the menu offers no ungrouping for the two
  const popup = await attach(page, {files: [['a.mp3', 'audio/mpeg'], ['b.txt', 'text/plain']], caption: 'hello'});
  await expect(badge(popup)).toHaveText(stars(3));
  expect(await send(page, popup)).toEqual({confirmed: 3, sent: 3});
});

test('a caption taken over from the composer is paid for as one typed in the popup is', async({page}) => {
  const popup = await attach(page, {files: [['a.txt', 'text/plain'], ['b.txt', 'text/plain']], draft: 'hello', ungroup: true});
  await expect(popup.locator('.input-message-input')).toHaveText('hello');
  await expect(badge(popup)).toHaveText(stars(3));
  expect(await send(page, popup)).toEqual({confirmed: 3, sent: 3});
});

test('a caption of spaces is no message, and is not paid for', async({page}) => {
  const popup = await attach(page, {files: [['a.mp3', 'audio/mpeg'], ['b.txt', 'text/plain']], caption: '  '});
  await expect(badge(popup)).toHaveText(stars(2));
  // * sendText is asked for it and drops it, as it drops every text of spaces alone
  expect((await send(page, popup)).confirmed).toBe(2);
});

/*
 * What is paid for is what goes. Send takes the files the popup holds as it is pressed: a file added while the payment
 * for them is being confirmed goes neither with them, unpaid for, nor into the popup, which their send then closes.
 */
test('a file added while the payment is being confirmed is not sent with the files paid for', async({page}) => {
  const popup = await attach(page, {files: [['a.txt', 'text/plain'], ['b.txt', 'text/plain']], payment: 'confirm'});
  await page.evaluate(() => window.popupSandbox.calls().splice(0));
  await popup.locator('.simple-message-input-confirm').click();
  const pay = page.locator('.popup-confirmation.active').getByRole('button', {name: 'Pay for 2 messages'});
  await expect(pay).toBeVisible();

  await page.evaluate(async() => {
    const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
    getCurrentNewMediaPopup().addFiles([new File(['sandbox'], 'c.txt', {type: 'text/plain'})]);
  });
  await expect(popup.locator('.popup-item')).toHaveCount(2);

  await pay.click();
  await expect(popup).toHaveCount(0);
  expect(await getPaidAndSent(page)).toEqual({confirmed: 2, sent: 2});
  expect((await getSentGroups(page, 1)).flatMap(({files}) => files.map(({name}) => name))).toEqual(['a.txt', 'b.txt']);
});

/*
 * Send takes the files as it is pressed, before anything else happens: a file that comes the moment after (a paste
 * read by then) goes neither with them, unpaid for, nor into the popup.
 */
test('a file added the moment Send is pressed is not sent with the files paid for', async({page}) => {
  const popup = await attach(page, {files: [['a.txt', 'text/plain'], ['b.txt', 'text/plain']]});
  await page.evaluate(() => window.popupSandbox.calls().splice(0));
  await page.evaluate(async() => {
    const {getCurrentNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
    document.querySelector<HTMLElement>('.popup-new-media.active .simple-message-input-confirm').click();
    getCurrentNewMediaPopup().addFiles([new File(['sandbox'], 'c.txt', {type: 'text/plain'})]);
  });

  await expect(popup).toHaveCount(0);
  expect(await getPaidAndSent(page)).toEqual({confirmed: 2, sent: 2});
  expect((await getSentGroups(page, 1)).flatMap(({files}) => files.map(({name}) => name))).toEqual(['a.txt', 'b.txt']);
});

/*
 * The popup closed while the payment for its files is being prepared takes the send with it: nothing goes, and the
 * Stars held back for it are let go.
 */
test('the popup closed while the payment is being prepared sends nothing and holds nothing back', async({page}) => {
  const popup = await attach(page, {files: [['a.txt', 'text/plain'], ['b.txt', 'text/plain']], payment: 'hold'});
  await page.evaluate(() => window.popupSandbox.calls().splice(0));
  await popup.locator('.simple-message-input-confirm').click();
  await page.waitForFunction(() => (window as any).releasePayment);

  await popup.locator('.popup-close').click();
  await expect(popup).toHaveCount(0);
  await page.evaluate(() => (window as any).releasePayment());
  // * time for a send that should not happen
  await page.waitForTimeout(500);
  expect(await getPaidAndSent(page)).toEqual({confirmed: 2, sent: 0});
  expect(await page.evaluate(() => (window as any).paymentTakenBack)).toEqual(['held', 2]);
});

/*
 * The send button's menu, asked for just before Send and built after it (its message effects come late), is not shown
 * while the send is on its way: what it sets would go with that send.
 */
test('the send button\'s menu built after Send is pressed is not shown while it is on its way', async({page}) => {
  const popup = await attach(page, {files: [['a.txt', 'text/plain']], payment: 'hold'});
  await page.evaluate(async() => {
    const {getMockManagers} = await window.e2eImport('/src/components/popupSandbox/environment.ts');
    const effects = new Promise((resolve) => (window as any).releaseEffects = () => resolve([]));
    getMockManagers().override({appReactionsManager: {getAvailableEffects: () => effects}});
  });

  const sendButton = popup.locator('.simple-message-input-confirm');
  await sendButton.click({button: 'right'});
  await page.waitForFunction(() => (window as any).releaseEffects);
  await sendButton.click();
  await page.waitForFunction(() => (window as any).releasePayment);
  await page.evaluate(() => (window as any).releaseEffects());
  // * time for a menu that should not be shown
  await page.waitForTimeout(1000);
  await expect(page.locator('.btn-menu.active')).toHaveCount(0);

  await page.evaluate(() => (window as any).releasePayment());
  await expect(popup).toHaveCount(0);
  expect(await getPaidAndSent(page)).toEqual({confirmed: 1, sent: 1});
});
