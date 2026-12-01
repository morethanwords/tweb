import {expect, Locator, Page} from '@playwright/test';
import {test} from './workerContext';
import {preparePopupSandbox} from './popupSandbox.helpers';

const PRICE = 1000;

type Attached = {
  files: [name: string, type: string][],
  // * typed in the composer before attaching: the popup takes it over as its caption
  draft?: string,
  // * typed in the popup
  caption?: string,
  ungroup?: boolean
};

/*
 * The popup over a chat whose peer charges PRICE Stars for a message. Its chat keeps the count the sender is asked
 * to pay for; the messages that go out are the calls the sandbox's managers record.
 */
async function attach(page: Page, {files, draft, caption, ungroup}: Attached) {
  await preparePopupSandbox(page, false);
  await page.evaluate(async({files, draft, price}) => {
    const {default: showNewMediaPopup} = await window.e2eImport('/src/components/popups/newMedia.tsx');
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
            return {starsAmount: price, canUndo: false};
          }
        }
      }
    }, files.map(([name, type]) => new File([type === 'audio/mpeg' ? makeMp3([]) : 'sandbox'], name, {type})), 'document');
  }, {files, draft, price: PRICE});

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

async function send(page: Page, popup: Locator) {
  await popup.locator('.simple-message-input-confirm').click();
  await expect(popup).toHaveCount(0);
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
