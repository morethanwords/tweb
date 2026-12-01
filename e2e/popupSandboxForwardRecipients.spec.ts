import {expect, Page} from '@playwright/test';
import {test} from './workerContext';
import {openStory, preparePopupSandbox} from './popupSandbox.helpers';

/*
 * A forward goes to the chats its picker shows as chosen - each once. A forum's topics open as a list of their own,
 * handed what is ticked so far, and hand their selection back on the way out; a chat unticked after that is no
 * recipient, and one that stays ticked gets the forward once.
 */

type Keys = {alice: string, bob: string, forum: string, topic: string};

async function openForwardPopup(page: Page): Promise<Keys> {
  await preparePopupSandbox(page, false);
  const keys = await page.evaluate(async() => {
    const [{CONTACT_PEER_ID, PREMIUM_PEER_ID, MEGAGROUP_PEER_ID, megagroupChat, dialogs}, {seedMirror}, {getMockManagers}] = await Promise.all([
      window.e2eImport('/src/components/popupSandbox/fixtures.ts'),
      window.e2eImport('/src/components/popupSandbox/bootstrapState.ts'),
      window.e2eImport('/src/components/popupSandbox/environment.ts')
    ]);
    // * the sandbox's supergroup as a forum of one topic
    seedMirror('peers', '' + MEGAGROUP_PEER_ID, {...megagroupChat, pFlags: {...megagroupChat.pFlags, forum: true}});
    const topic = {_: 'forumTopic', pFlags: {}, id: 2 ** 32 + 5, title: 'Plans', icon_color: 0x6FB9F0, index_0: 1};
    getMockManagers().override({
      dialogsStorage: {
        // * a forum's peer id as the folder asks for its topics
        getDialogs: ({filterId, query}: {filterId?: number, query?: string} = {}) => ({
          dialogs: filterId === MEGAGROUP_PEER_ID ? [topic] : query ? [] : dialogs.slice(),
          isEnd: true
        }),
        getForumTopic: () => topic
      },
      appMessagesManager: {forwardMessages: (): void => undefined}
    });
    return {
      alice: '' + CONTACT_PEER_ID,
      bob: '' + PREMIUM_PEER_ID,
      forum: '' + MEGAGROUP_PEER_ID,
      topic: MEGAGROUP_PEER_ID + '_' + topic.id
    };
  });
  expect(await openStory(page, 'forward')).toBeNull();
  await expect(row(page, keys.alice)).toBeVisible();
  await page.locator('.popup-forward .popup-forward-multiselect').click();
  return keys;
}

// * the list on screen: the chats, or a forum's topics over them
const LIST = '.popup-forward .selector.active';
const row = (page: Page, key: string) => page.locator(`${LIST} .row[data-peer-id="${key}"]`);
const chips = (page: Page) => page.locator(`${LIST} .selector-user`).evaluateAll((chips) => {
  return chips.map((chip) => (chip as HTMLElement).dataset.key);
});

async function openTopics(page: Page, keys: Keys) {
  await row(page, keys.forum).click();
  await expect(row(page, keys.topic)).toBeVisible();
}

// * Send, and every chat or topic the message then went to, in order
async function send(page: Page) {
  await page.locator('.popup-forward .simple-message-input-confirm').click();
  await expect(page.locator('.popup-forward')).toHaveCount(0);
  return page.evaluate(() => window.popupSandbox.calls()
  .filter((call) => call.manager === 'appMessagesManager' && call.method === 'forwardMessages')
  .map((call) => {
    const {peerId, threadId} = call.args[0] as {peerId: number, threadId?: number};
    return threadId ? peerId + '_' + threadId : '' + peerId;
  }));
}

test('a chat unticked after a forum\'s topics were looked into is not forwarded to', async({page}) => {
  const keys = await openForwardPopup(page);
  await row(page, keys.alice).click();
  await row(page, keys.bob).click();
  await openTopics(page, keys);
  await page.locator('.popup-forward .popup-close').click();
  await expect(row(page, keys.forum)).toBeVisible();
  await row(page, keys.alice).click();

  await expect.poll(() => chips(page)).toEqual([keys.bob]);
  expect(await send(page)).toEqual([keys.bob]);
});

test('a chat unticked by its chip among a forum\'s topics is not forwarded to', async({page}) => {
  const keys = await openForwardPopup(page);
  await row(page, keys.alice).click();
  await openTopics(page, keys);
  await row(page, keys.topic).click();
  await page.locator(`${LIST} .selector-user[data-key="${keys.alice}"]`).click();

  await expect.poll(() => chips(page)).toEqual([keys.topic]);
  expect(await send(page)).toEqual([keys.topic]);
});

test('a chat ticked before a forum\'s topic is forwarded to once', async({page}) => {
  const keys = await openForwardPopup(page);
  await row(page, keys.alice).click();
  await openTopics(page, keys);
  await row(page, keys.topic).click();

  await expect.poll(() => chips(page)).toEqual([keys.alice, keys.topic]);
  expect(await send(page)).toEqual([keys.alice, keys.topic]);
});
