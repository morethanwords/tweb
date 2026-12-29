import {expect, Page} from '@playwright/test';

type ChatListPage = {
  goto(url: string): Promise<unknown>,
  waitForFunction<A>(pageFunction: (arg: A) => unknown, arg: A, options?: {timeout?: number}): Promise<unknown>,
  waitForTimeout(timeout: number): Promise<void>
};

/**
 * Opens the signed-in client of an authorized preview and waits for its chat list to show at least
 * `minRows` rows, and a moment more for the rest of the batch
 */
export async function openChatList(page: ChatListPage, {query = '', minRows = 1}: {query?: string, minRows?: number} = {}) {
  await page.goto('/' + query);
  await page.waitForFunction((minRows) => {
    const w = window as any;
    return w.appDialogsManager?.xd && w.apiManagerProxy && w.rootScope?.managers && w.appImManager &&
      document.querySelectorAll('#column-left .chatlist-chat').length >= minRows;
  }, minRows, {timeout: 180_000});
  await page.waitForTimeout(3000);
}

export function chatListRow(page: Page, peerId: number) {
  return page.locator(`#column-left .chatlist-chat[data-peer-id="${peerId}"]`);
}

export const CHAT_LIST_SEARCH_FIELD = '#column-left .main-search-row .input-search-input';

/** From the menu button through the header's buttons (the lock, the news - those the account has) to the field under them */
export async function tabOntoChatListSearch(page: Page) {
  await page.locator('#column-left .sidebar-tools-button').first().focus();
  const field = page.locator(CHAT_LIST_SEARCH_FIELD).first();
  for(let i = 0; i < 4 && !(await field.evaluate((element) => element === document.activeElement)); ++i) {
    await page.keyboard.press('Tab');
  }

  await expect(field, 'Tab from the menu button, past the header\'s buttons, goes to the search field').toBeFocused();
}

export async function openChat(page: Page, peerId: number) {
  await page.evaluate((peerId) => (window as any).appImManager.setInnerPeer({peerId}), peerId);
  await page.waitForFunction((peerId) => {
    const chat = (window as any).appImManager.chat;
    return chat?.peerId === peerId && chat.bubbles.chatInner.isConnected && !chat.setPeerPromise;
  }, peerId);
}

/**
 * Hands `message` to the update pipeline as an edit from the server would come - in this tab only, nothing
 * is sent. With `linkPreview` the message becomes the link `url` with a preview of a web page of these fields
 */
export function editMessageLocally(page: Page, message: any, linkPreview?: {url: string, webpage: Record<string, any>}) {
  return page.evaluate(({message, linkPreview}) => {
    if(linkPreview) {
      const {url, webpage} = linkPreview;
      message = {
        ...message,
        message: url,
        entities: [{_: 'messageEntityUrl', offset: 0, length: url.length}],
        media: {
          _: 'messageMediaWebPage',
          pFlags: {},
          webpage: {_: 'webPage', pFlags: {}, id: '' + Date.now(), url, hash: 0, ...webpage}
        }
      };
    }

    return (window as any).rootScope.managers.apiUpdatesManager.processLocalUpdate({_: 'updateEditMessage', message, pts: 0, pts_count: 0});
  }, {message, linkPreview});
}
