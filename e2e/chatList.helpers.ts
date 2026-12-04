import {expect, Page} from '@playwright/test';

// * what opening the list needs of a page: a Playwright page, or one driven over bare CDP (memory.helpers' BarePage)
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
  // * the list renders its rows in batches
  await page.waitForTimeout(3000);
}

/** the chat list's search field */
export const CHAT_LIST_SEARCH_FIELD = '#column-left .sidebar-header .input-search-input';

/** puts the keyboard on the chat list's search field the way a person gets there: Tab from the menu button before it */
export async function tabOntoChatListSearch(page: Page) {
  await page.locator('#column-left .sidebar-tools-button').first().focus();
  await page.keyboard.press('Tab');
  await expect(page.locator(CHAT_LIST_SEARCH_FIELD).first(), 'Tab from the menu button goes to the search field').toBeFocused();
}

/** opens the chat and waits for it to be on screen */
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
