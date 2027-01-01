import {expect, test, type Page} from '@playwright/test';
import {CHAT_LIST_SEARCH_FIELD} from '../chatList.helpers';
import {bootApp, clickKey, steadyPoint, walkScreens, type AppScreen} from './app';
import {CHAT_UI_MOCK_HELPERS, buildMockShots, type ChatKind, type MessageKind, type Plan, type Shot} from './chatUiMocks';
import {finishRun, startRun} from './output';

/*
 * The chat's interface and the chat list on a signed-in test-DC preview: composer, its menus and panels, message and
 * topbar menus, in-chat search, selection, the main menu, chat-list menus and global search. Only opens and closes
 * things: nothing is sent, saved or changed on the account.
 */

// LANGSHOTS_ITEMS=a,b narrows the walk to the screens whose item starts with one of them
const ONLY = process.env.LANGSHOTS_ITEMS?.split(',');
const ON_LIST = /^(archive-menu|chatlist|cl--|dialog-menu|gs--(?!profile|chat|private)|main-menu|new-menu|search--|confirm--)/;
/** The left column collapses on a desktop alone */
const DESKTOP_ONLY = 'cl--main-menu-collapsed';
const SURFACE = 'chatui';
const ACTIVE_MENU = '.btn-menu.active';

type PeerId = number;

declare global {
  interface Window {
    __chatUi?: {
      plan(): Promise<Plan>,
      guard(): boolean,
      closeAll(): Promise<void>,
      toast(key: string): Promise<void>,
      postingNotAllowedKeys(): Promise<string[]>
    }
  }
}

/** Runs in the page */
const CHAT_UI_HELPERS = () => {
  const w = window as any;
  const {appImport} = window.__langShotsApp!;

  // Nothing here sends: whatever would (a send button's press, Enter in any field) is stopped before the app sees it
  const isSendButton = (e: Event) => (e.target as Element)?.closest?.('.btn-send');
  for(const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'touchstart', 'touchend']) {
    window.addEventListener(type, (e) => {
      if(isSendButton(e) && (e as MouseEvent).button !== 2) {
        e.stopImmediatePropagation();
        e.preventDefault();
      }
    }, true);
  }
  window.addEventListener('keydown', (e) => {
    if(e.key === 'Enter') {
      e.stopImmediatePropagation();
      e.preventDefault();
    }
  }, true);

  const noop = () => {};
  const noopAsync = async() => {};

  window.__chatUi = {
    async plan() {
      const {rootScope} = w;
      const managers = rootScope.managers;
      const myId: PeerId = rootScope.myId;
      const dialogs: any[] = await managers.dialogsStorage.getCachedDialogs();
      const kinds: Plan['kinds'] = {saved: myId};
      const rows: Plan['rows'] = {};
      const unread: Plan['unread'] = {};
      const hasRow = (peerId: PeerId) => !!document.querySelector(`#column-left .chatlist-chat[data-peer-id="${peerId}"]`);

      const candidates: {peerId: PeerId, kind: ChatKind, unread: number}[] = [];
      for(const dialog of dialogs.slice(0, 80)) {
        const peerId: PeerId = dialog.peerId;
        if(peerId === myId || peerId === 777000) continue;
        const peer = await managers.appPeersManager.getPeer(peerId);
        const flags = peer.pFlags || {};
        const admin = !!(flags.creator || peer.admin_rights);
        let kind: ChatKind | undefined;
        if(peer._ === 'user') kind = flags.deleted ? undefined : flags.bot ? 'bot' : 'user';
        else if(peer._ === 'chat') kind = flags.deactivated || flags.left ? undefined : 'basicGroup';
        else if(flags.monoforum) kind = undefined;
        else if(flags.broadcast) kind = admin ? 'channelAdmin' : 'channelMember';
        else if(flags.forum) kind = 'forum';
        else kind = admin ? 'groupAdmin' : 'groupMember';
        if(kind) candidates.push({peerId, kind, unread: (dialog.unread_count || 0) + (dialog.pFlags?.unread_mark ? 1 : 0)});
      }

      // * a chat with nothing unread only: opening one marks what it shows as read, on the account
      for(const candidate of [...candidates].sort((a, b) => +hasRow(b.peerId) - +hasRow(a.peerId))) {
        if(kinds[candidate.kind] || candidate.unread) continue;
        kinds[candidate.kind] = candidate.peerId;
        unread[candidate.kind] = candidate.unread;
      }
      for(const [kind, own] of [['groupAdmin', 'group'], ['channelAdmin', 'channel']] as const) {
        const id = !kinds[kind] && await window.__langShotsApp!.ownChat(own);
        if(!id) continue;
        kinds[kind] = -id;
        unread[kind] = 0;
      }
      for(const kind in kinds) rows[kind as ChatKind] = hasRow(kinds[kind as ChatKind]!);

      const messages: Plan['messages'] = {};
      const order: ChatKind[] = ['user', 'groupMember', 'channelAdmin', 'saved', 'basicGroup', 'groupAdmin', 'channelMember', 'bot'];
      for(const kind of order) {
        const peerId = kinds[kind];
        if(peerId === undefined || unread[kind]) continue;
        // * a chat that went private since it was cached is left out, not the whole walk
        const history: number[] = await managers.appMessagesManager.getHistory({peerId, limit: 100}).then(({history}: any) => history, (): number[] => []);
        for(const mid of history as number[]) {
          const message = await managers.appMessagesManager.getMessageByPeer(peerId, mid);
          // * of an album only its first message has a bubble: one alone is looked for
          if(!message || message.grouped_id) continue;
          const media = message.media;
          const documentType: string = media?.document?.type;
          const found: MessageKind | undefined =
            message._ === 'messageService' ? 'service' :
            kind === 'channelAdmin' || kind === 'channelMember' ? 'channelPost' :
            media?._ === 'messageMediaPhoto' ? 'photo' :
            media?._ === 'messageMediaPoll' ? 'poll' :
            media?._ === 'messageMediaDice' ? 'dice' :
            media?._ === 'messageMediaWebPage' ? 'webPage' :
            documentType === 'sticker' ? 'sticker' :
            documentType === 'voice' ? 'voice' :
            documentType === 'video' || documentType === 'round' ? 'video' :
            !media && message.message ? (message.pFlags?.out ? 'ownText' : 'otherText') :
            undefined;
          if(found && !messages[found]) messages[found] = {peerId, mid};
        }
      }

      const archive = !!document.querySelector('#column-left .chatlist-chat:not([data-peer-id])');
      const users = [
        ...candidates.filter((c) => c.kind === 'user').map((c) => c.peerId),
        ...candidates.filter((c) => c.kind === 'bot').map((c) => c.peerId)
      ].filter((id, i, arr) => arr.indexOf(id) === i).slice(0, 4);
      return {kinds, rows, unread, messages, archive, users};
    },

    guard() {
      const input = w.appImManager.chat?.input;
      if(!input) return false;
      input.saveDraft = noop;
      input.sendMessage = noopAsync;
      return input.saveDraft === noop && input.sendMessage === noopAsync;
    },

    async closeAll() {
      await window.__langShotsApp!.dismissOverlays();
      (await appImport('/src/components/toast.ts')).hideToast();
      const dropdown = w.appImManager.chat?.input?.emoticonsDropdown;
      if(dropdown?.isActive()) await dropdown.toggle(false);
    },

    async toast(key: string) {
      const {toastNew} = await appImport('/src/components/toast.ts');
      // * for longer than the screen may take to settle: closeAll hides it
      toastNew({langPackKey: key, duration: 60_000});
    },

    async postingNotAllowedKeys() {
      const {POSTING_NOT_ALLOWED_MAP} = await appImport('/src/components/chat/postingNotAllowedMap.ts');
      return [...new Set(Object.values(POSTING_NOT_ALLOWED_MAP) as string[])];
    }
  };
};

const chat = (page: Page) => ({
  /** Clicks what the page function returns, as a person would */
  async click(pick: (arg: any) => Element, arg?: unknown, options: {button?: 'right'} = {}) {
    const handle = (await page.evaluateHandle(pick, arg)).asElement();
    if(!handle) throw new Error('nothing to click');
    await handle.scrollIntoViewIfNeeded().catch(() => {});
    await handle.click({...options, timeout: 10_000});
  }
});

async function menuOpened(page: Page, count = 1) {
  await page.waitForFunction(({selector, count}) => document.querySelectorAll(selector).length >= count, {selector: ACTIVE_MENU, count}, {timeout: 10_000});
}

async function closeAll(page: Page) {
  await page.evaluate(() => window.__chatUi!.closeAll());
  await page.waitForFunction((selector) => !document.querySelector(selector), ACTIVE_MENU, {timeout: 5_000});
}

/** The chat open, at `mid` when given, with its composer unable to save a draft or send */
async function openPeer(page: Page, peerId: PeerId, mid?: number) {
  await page.evaluate(() => window.__chatUi!.closeAll());
  if(mid === undefined) {
    // Replace the previous chat instead of stacking a new history and composer under every screen.
    await page.evaluate((peerId) => {
      const im = (window as any).appImManager;
      if(im.chat?.peerId !== peerId) return im.setPeer({peerId}, false);
    }, peerId);
    await page.waitForFunction((peerId) => {
      const chat = (window as any).appImManager.chat;
      return chat?.peerId === peerId && chat.bubbles.chatInner.isConnected && !chat.setPeerPromise;
    }, peerId, {timeout: 10_000});
  } else {
    await page.evaluate(({peerId, mid}) => (window as any).appImManager.setInnerPeer({peerId, lastMsgId: mid}), {peerId, mid});
    await page.waitForFunction(({peerId, mid}) => {
      const chat = (window as any).appImManager.chat;
      return chat?.peerId === peerId && !chat.setPeerPromise && !!chat.bubbles.getBubble(peerId, mid);
    }, {peerId, mid}, {timeout: 30_000});
  }
  const guarded = await page.evaluate(() => window.__chatUi!.guard());
  if(!guarded) throw new Error('the composer could not be kept from sending');
}

async function setComposerText(page: Page, text: string) {
  await page.evaluate((text) => {
    const input = (window as any).appImManager.chat.input;
    if(!window.__chatUi!.guard()) throw new Error('the composer could not be kept from sending');
    input.setInputValue(text, true, false);
  }, text);
}

const composerEmpty = (page: Page) => setComposerText(page, '');

function buildShots(plan: Plan): Shot[] {
  const {kinds, rows, messages} = plan;
  const shots: Shot[] = [];
  const add = (shot: Shot) => shots.push({close: closeAll, ...shot});
  const chatKinds = Object.keys(kinds) as ChatKind[];
  const peer = (kind: ChatKind) => kinds[kind];
  const row = (peerId: PeerId) => `#column-left .chatlist-chat[data-peer-id="${peerId}"]`;
  // a menu turns active before the items its checks let in are there; they are found by their key, in any language
  const menuItem = async(page: Page, key: string) => {
    const point = await page.waitForFunction(
      ({key, roots}) => window.__langShotsApp!.locate(key, roots),
      {key, roots: [ACTIVE_MENU]},
      {timeout: 10_000}
    ).then((handle) => handle.jsonValue(), (): undefined => undefined);
    if(!point) throw new Error(`no "${key}" in the menu`);
    return point;
  };
  const clickMenuItem = async(page: Page, key: string) => {
    await menuItem(page, key);
    await clickKey(page, key, [ACTIVE_MENU]);
  };
  const hoverSubmenu = async(page: Page, key: string) => {
    await menuItem(page, key);
    const {x, y} = await steadyPoint(page, key, [ACTIVE_MENU]);
    await page.mouse.move(x, y);
    await menuOpened(page, 2);
  };

  // the chat list and its menus
  // the walk's first screen: no chat has been opened yet
  add({item: 'chatlist', open: async() => {}});
  // a menu closed from outside its button may take the next press for a close: it is pressed again then
  const openToolsMenu = async(page: Page) => {
    const button = page.locator('#column-left .sidebar-tools-button').first();
    await button.click();
    await menuOpened(page).catch(async() => {
      await button.click();
      await menuOpened(page);
    });
  };
  add({item: 'main-menu', open: openToolsMenu});
  add({item: 'main-menu-more', open: async(page) => {
    await openToolsMenu(page);
    await hoverSubmenu(page, 'MultiAccount.More');
  }});
  add({item: 'new-menu', open: async(page) => {
    await page.locator('#column-left').hover();
    await page.locator('#new-menu').click({force: true});
    await menuOpened(page);
  }});
  if(plan.archive) {
    add({item: 'archive-menu', open: async(page) => {
      await page.locator('#column-left .chatlist-chat:not([data-peer-id])').first().click({button: 'right'});
      await menuOpened(page);
    }});
  }
  const openDialogMenu = async(page: Page, kind: ChatKind) => {
    // * a list scrolled down has not the rows of its top
    await page.evaluate(() => document.querySelector('#column-left .chatlist-chat')?.closest('.scrollable')?.scrollTo({top: 0, behavior: 'instant'}));
    await page.locator(row(peer(kind)!)).first().click({button: 'right'});
    await menuOpened(page);
  };
  for(const kind of chatKinds) {
    if(!rows[kind]) continue;
    add({item: `dialog-menu--${kind}`, open: (page) => openDialogMenu(page, kind)});
  }
  // a confirmation opened from the menu and dismissed without its buttons
  // the delete item's text depends on the chat (`getDeleteButtonText`): it is the menu's one dangerous item
  const confirmations: [ChatKind, string][] = [
    ['groupAdmin', 'ClearHistory'], ['user', 'ClearHistory'], ['user', 'delete'], ['groupMember', 'delete'], ['channelMember', 'delete'],
    ['channelAdmin', 'delete'], ['bot', 'delete']
  ];
  for(const [kind, key] of confirmations) {
    if(!rows[kind]) continue;
    add({item: `confirm--${kind}--${key}`, open: async(page) => {
      await openDialogMenu(page, kind);
      if(key === 'delete') await page.locator(`${ACTIVE_MENU} .btn-menu-item.danger`).first().click();
      else await clickMenuItem(page, key);
      await page.waitForSelector('.popup.active', {timeout: 10_000});
    }});
  }

  // global search: the posts tab only with no query, since a query there may spend one of the day's searches
  const searchTabs = async(page: Page) => page.evaluate(() => (window as any).appSidebarLeft.searchSuper?.mediaTabs.map((tab: any) => tab.type) as string[]);
  const selectSearchTab = (page: Page, type: string) => page.evaluate((type) => {
    const searchSuper = (window as any).appSidebarLeft.searchSuper;
    searchSuper.selectTab(searchSuper.mediaTabs.findIndex((tab: any) => tab.type === type));
  }, type);
  const closeSearch = async(page: Page) => {
    await page.evaluate(() => window.__chatUi!.closeAll());
    const back = page.locator('#column-left .sidebar-back-button.is-visible');
    if(await back.count()) await back.first().click();
  };
  add({item: 'search--recent', close: closeSearch, open: async(page) => {
    await page.locator(CHAT_LIST_SEARCH_FIELD).first().click();
    await page.waitForTimeout(1500);
  }});
  add({item: 'search--posts-empty', close: closeSearch, open: async(page) => {
    await page.locator(CHAT_LIST_SEARCH_FIELD).first().click();
    await page.waitForTimeout(500);
    if(!(await searchTabs(page))?.includes('posts')) throw new Error('no posts tab');
    await selectSearchTab(page, 'posts');
    await page.waitForTimeout(1500);
  }});
  for(const type of ['chats', 'channels', 'apps', 'media', 'links', 'files', 'music', 'voice']) {
    add({item: `search--${type}`, close: closeSearch, open: async(page) => {
      const field = page.locator(CHAT_LIST_SEARCH_FIELD).first();
      await field.click();
      await page.waitForTimeout(300);
      const types = await searchTabs(page);
      if(!types?.includes(type)) throw new Error(`no ${type} tab (${types?.join(', ')})`);
      await selectSearchTab(page, 'chats');
      await field.fill('test');
      await page.waitForTimeout(800);
      await selectSearchTab(page, type);
      await page.waitForTimeout(2000);
    }});
  }

  // every kind of chat: what it shows and its topbar's menu
  for(const kind of chatKinds) {
    add({item: `chat--${kind}`, open: (page) => openPeer(page, peer(kind)!)});
    add({item: `topbar-menu--${kind}`, open: async(page) => {
      await openPeer(page, peer(kind)!);
      await chat(page).click(() => (window as any).appImManager.chat.topbar.btnMore);
      await menuOpened(page);
    }});
  }

  // the composer
  for(const kind of ['user', 'groupAdmin', 'saved', 'channelAdmin'] as ChatKind[]) {
    if(peer(kind) === undefined) continue;
    add({item: `attach-menu--${kind}`, open: async(page) => {
      await openPeer(page, peer(kind)!);
      await chat(page).click(() => (window as any).appImManager.chat.input.attachMenu);
      await menuOpened(page);
    }});
  }
  for(const kind of ['saved', 'user', 'channelAdmin'] as ChatKind[]) {
    if(peer(kind) === undefined) continue;
    add({
      item: `send-menu--${kind}`,
      open: async(page) => {
        await openPeer(page, peer(kind)!);
        await setComposerText(page, 'Lorem ipsum dolor sit amet');
        await chat(page).click(() => (window as any).appImManager.chat.input.btnSend, undefined, {button: 'right'});
        await menuOpened(page);
      },
      close: async(page) => {
        await closeAll(page);
        await composerEmpty(page);
      }
    });
  }
  if(peer('saved') !== undefined) {
    add({
      item: 'markup-tooltip',
      open: async(page) => {
        await openPeer(page, peer('saved')!);
        await setComposerText(page, 'Lorem ipsum dolor sit amet');
        await page.evaluate(() => {
          const input: HTMLElement = (window as any).appImManager.chat.input.messageInput;
          input.focus();
          const range = document.createRange();
          range.selectNodeContents(input);
          const selection = document.getSelection();
          selection!.removeAllRanges();
          selection!.addRange(range);
          document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
        });
        await page.waitForSelector('.markup-tooltip.is-visible', {timeout: 5_000});
      },
      close: async(page) => {
        await page.evaluate(() => document.getSelection()!.removeAllRanges());
        await composerEmpty(page);
      }
    });
    for(const tab of ['emoji', 'stickers', 'gifs']) {
      add({item: `emoji-panel--${tab}`, open: async(page) => {
        await openPeer(page, peer('saved')!);
        await chat(page).click(() => (window as any).appImManager.chat.input.btnToggleEmoticons);
        await page.waitForSelector('.emoji-dropdown.active', {timeout: 10_000});
        // only the tab buttons are pressed: a press inside the panel would send what it shows
        await page.locator(`.emoji-dropdown.active .emoji-tabs-${tab}`).first().click();
        await page.waitForTimeout(2000);
      }});
    }
  }
  if(peer('groupAdmin') !== undefined) {
    add({item: 'posting-not-allowed', open: async(page) => {
      await openPeer(page, peer('groupAdmin')!);
    }});
  }

  // in-chat search and selection
  const closeChatSearch = (page: Page) => page.evaluate(() => (window as any).appImManager.chat.searchSignal(undefined));
  const searchKind: ChatKind = peer('groupMember') !== undefined ? 'groupMember' : 'user';
  // * an account with neither kind of chat has none to search in
  if(peer(searchKind) !== undefined) {
    add({item: `chat-search--${searchKind}`, open: async(page) => {
      await openPeer(page, peer(searchKind)!);
      await page.evaluate(() => (window as any).appImManager.chat.initSearch());
      await page.waitForTimeout(1500);
    }, close: closeChatSearch});
    add({item: `chat-search-query--${searchKind}`, open: async(page) => {
      await openPeer(page, peer(searchKind)!);
      await page.evaluate(() => (window as any).appImManager.chat.initSearch());
      await page.waitForTimeout(800);
      const focused = await page.evaluate(() => {
        const active = document.activeElement as HTMLElement;
        return active?.tagName === 'INPUT' && !active.closest('.chat-input');
      });
      if(!focused) throw new Error('the search field is not focused');
      await page.keyboard.insertText('test');
      await page.waitForTimeout(2500);
    }, close: closeChatSearch});
    add({
      item: `selection--${searchKind}`,
      open: async(page) => {
        await openPeer(page, peer(searchKind)!);
        await chat(page).click(() => (window as any).appImManager.chat.topbar.btnMore);
        await menuOpened(page);
        await clickMenuItem(page, 'Chat.Menu.SelectMessages');
        await page.waitForTimeout(600);
        await chat(page).click(() => {
          const bubbles = [...(window as any).appImManager.chat.bubbles.chatInner.querySelectorAll('.bubble:not(.service)[data-mid]')];
          return bubbles[bubbles.length - 1];
        });
      },
      close: (page) => page.evaluate(() => (window as any).appImManager.chat.selection.cancelSelection())
    });
  }

  const openMessageMenu = async(page: Page, target: {peerId: PeerId, mid: number}) => {
    await openPeer(page, target.peerId, target.mid);
    await chat(page).click((target) => {
      const bubble: HTMLElement = (window as any).appImManager.chat.bubbles.getBubble(target.peerId, target.mid);
      return bubble && (bubble.querySelector('.bubble-content') || bubble);
    }, target, {button: 'right'});
    await menuOpened(page);
  };
  for(const [kind, target] of Object.entries(messages)) {
    add({item: `message-menu--${kind}`, open: (page) => openMessageMenu(page, target)});
  }
  const textTarget = messages.otherText || messages.ownText;
  if(textTarget) {
    add({item: 'message-menu--text-selection', open: async(page) => {
      await openPeer(page, textTarget.peerId, textTarget.mid);
      await chat(page).click((target) => {
        const bubble: HTMLElement = (window as any).appImManager.chat.bubbles.getBubble(target.peerId, target.mid);
        const walker = document.createTreeWalker(bubble.querySelector('.message')!, NodeFilter.SHOW_TEXT);
        let node: Node;
        while((node = walker.nextNode()!) && node.textContent!.trim().length < 2);
        const range = document.createRange();
        range.setStart(node, 0);
        range.setEnd(node, Math.min(node.textContent!.length, 6));
        document.getSelection()!.removeAllRanges();
        document.getSelection()!.addRange(range);
        return node.parentElement!;
      }, textTarget, {button: 'right'});
      await menuOpened(page);
    }, close: async(page) => {
      await closeAll(page);
      await page.evaluate(() => document.getSelection()!.removeAllRanges());
    }});
  }

  shots.push(...buildMockShots(plan, {openPeer, openMessageMenu, openToolsMenu, hoverSubmenu, clickMenuItem, menuOpened}));

  return shots;
}

test.afterAll(() => {
  finishRun();
});

test('Chat interface', async({page}, testInfo) => {
  const {width, height} = page.viewportSize()!;
  startRun({runner: 'chatUi', viewport: {name: testInfo.project.name, w: width, h: height}});

  const boot = async(page: Page) => {
    const marked = await bootApp(page);
    await page.evaluate(CHAT_UI_HELPERS);
    await page.evaluate(CHAT_UI_MOCK_HELPERS);
    await page.evaluate(() => window.__chatUiMocks!.installWriteGuards());
    // * the walks' own group and channel stand in no page of dialogs: a page opened anew has to be told of them again
    await page.evaluate(() => (window as any).rootScope.managers.appUsersManager.searchContacts('LangShots', 50).catch(() => {}));
    return marked;
  };
  const marked = await boot(page);
  const plan: Plan = await page.evaluate(() => window.__chatUi!.plan());
  console.log('LANGSHOTS chatUi plan ' + JSON.stringify(plan));

  let shots = buildShots(plan);
  // the composer's restriction notices are toasts the chat shows on a refused action: each one in a chat of a group
  const restrictionKeys = await page.evaluate(() => window.__chatUi!.postingNotAllowedKeys());
  const at = shots.findIndex(({item}) => item === 'posting-not-allowed');
  if(at !== -1) {
    const [base] = shots.splice(at, 1);
    shots.splice(at, 0, ...restrictionKeys.map((key): Shot => ({
      item: `posting-not-allowed--${key}`,
      open: async(page) => {
        await base.open(page);
        await page.evaluate((key) => window.__chatUi!.toast(key), key);
        await page.waitForSelector('.toast', {timeout: 5_000});
      },
      close: async(page) => {
        await page.evaluate(() => document.querySelectorAll('.toast').forEach((toast) => toast.remove()));
      }
    })));
  }
  const isPhone = page.viewportSize()!.width < 600;
  if(isPhone) shots = shots.filter(({item}) => item !== DESKTOP_ONLY);
  if(ONLY) shots = shots.filter(({item}) => ONLY.some((prefix) => item.startsWith(prefix)));

  const missing = (['user', 'bot', 'groupAdmin', 'groupMember', 'channelAdmin', 'channelMember', 'basicGroup', 'forum'] as ChatKind[])
  .filter((kind) => plan.kinds[kind] === undefined);
  const missingMessages = (['ownText', 'otherText', 'channelPost', 'photo', 'video', 'sticker', 'voice', 'poll', 'webPage', 'service'] as MessageKind[])
  .filter((kind) => !plan.messages[kind]);

  let close: Shot['close'];
  const screens = shots.map((shot): AppScreen<Page> => ({
    item: shot.item,
    open: async(page) => {
      close = shot.close;
      // * on a phone an open chat stands over the list
      if(isPhone && ON_LIST.test(shot.item)) {
        await page.evaluate(async() => {
          const im = (window as any).appImManager;
          // * asked to close when none is open, it shows the empty chat instead
          if(im.chat?.peerId) await im.setPeer({}, false);
          im.selectTab(0, false);
        });
        await page.waitForTimeout(500);
      }
      return shot.open(page);
    }
  }));
  const {page: lastPage, captured, failed, overlaid} = await walkScreens({
    page,
    testInfo,
    surface: SURFACE,
    screens,
    makeSteps: (page) => page,
    roots: ['body'],
    back: (page) => (close?.(page) ?? Promise.resolve()).then(() => true),
    boot,
    marked
  });

  // nothing of the walk may be left in a composer
  const leftover = await lastPage.evaluate(() => (window as any).appImManager.chat?.input?.isInputEmpty?.() === false);

  const summary = {plan, missing, missingMessages, captured: captured.length, failed, leftover};
  await testInfo.attach('langshots-chatui.json', {body: JSON.stringify(summary, null, 2), contentType: 'application/json'});
  console.log(`LANGSHOTS chatUi captured=${captured.length} failed=${failed.length} missing kinds=${missing.join(',') || '-'} messages=${missingMessages.join(',') || '-'}`);
  for(const line of failed) console.log('  ' + line);

  expect(leftover, 'text was left in a composer').toBe(false);
  expect(overlaid, 'the dev server\'s error overlay kept screens from being photographed').toBe(false);
  expect(captured.length, 'the walk barely opened anything').toBeGreaterThan(shots.length / 2);
});
