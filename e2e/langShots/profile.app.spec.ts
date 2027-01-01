import {expect, test, type Page} from '@playwright/test';
import chunk from '../../src/helpers/array/chunk';
import {bootApp, clickKey, HungError, settledRoots, walkScreens, type AppScreen, type AppToolbox} from './app';
import {finishRun, startRun} from './output';
import {inlinePhoto} from './chatMessages';
import {
  makeAdminLogEvents,
  makeBoostsFixtures,
  makeBroadcastStats,
  makeCommunityFixtures,
  makeExceptionParticipants,
  makeGroupStickerSets,
  makeInviteImporters,
  makeInviteLinkFixtures,
  makeMegagroupStats,
  makeMessageStats,
  makePollFixtures,
  makePollStats,
  makePublicForwards,
  makeSavedMusicDocs,
  makeStarGiftFixtures,
  makeStatsMessage,
  makeStatsStory,
  makeStoryStats,
  makeTopic,
  type AdminLogPeers
} from './profileFixtures';

/*
 * The right column of a supergroup and a channel the test account owns, a user's and a bot's profile, Recent Actions
 * answered in the tab with every kind of action, statistics, permissions, invite links, gifts and communities answered
 * with stubs. Every write manager method is guarded so nothing is ever saved or created on Telegram.
 */

// LANGSHOTS_SCREENS=a,b (or `prefix*`) narrows the walk to those items
const ONLY = process.env.LANGSHOTS_SCREENS?.split(',');
const ACTIVE_TAB = '#column-right .sidebar-slider-item.active';
// a popup or a menu first, so that a click by key finds it before the tab under it
const RIGHT_ROOTS = ['.popup', '.btn-menu.active', ACTIVE_TAB];
const OVERLAY_ROOTS = ['.toast', '.tooltip', ...RIGHT_ROOTS];
const CHAT_ROOTS = ['#column-center .chat.active .bubbles'];
const LOG_CHUNK = 10;
const BANNED_RIGHTS_UNTIL_FOREVER = 0x7fffffff;
const SYNTHETIC_COMMUNITY_ID = 900001;

type Peers = AdminLogPeers & {groupId: number, botId: number, ownBotId: number, userIds: number[]};

/** What a screen's page function gets */
type Toolbox = AppToolbox & {
  peers: Peers,
  tabs: any,
  hotReloadGuard: any,
  rootScope: any,
  slider: any,
  /** Registers a cleanup callback run on `back()` after `unstubManagers` */
  addCleanup: (fn: () => any) => void,
  stubParticipants: (result: object) => Promise<void>,
  /** Patches a peer in `apiManagerProxy.mirrors.peers` and `@stores/peers`, restored on `back()` */
  patchPeer: (peerId: number, patch: Record<string, any> | undefined) => Promise<any>,
  /** Stubs full-peer getters for `peerId` and fires `peer_full_update`, restored on `back()` */
  patchFullPeer: (peerId: number, patch: Record<string, any>) => Promise<any>,
  /** Updates a setting in `@stores/appSettings` without persisting to storage, restored on `back()` */
  patchSetting: (key: string, value: any) => Promise<void>,
  /** Installs synthetic community stores and peers, restored on `back()` */
  installCommunity: (opts: {
    communityId: number,
    community: any,
    communityFull: any,
    requests?: any[],
    requestsLoaded?: boolean,
    joinedIds?: number[]
  }) => Promise<void>,
  /** Dispatches a contextmenu event at the center of `el` and waits for `.btn-menu.active` */
  rightClick: (el: Element) => Promise<void>,
  /** The row of the tab on top that `key` is drawn in */
  row: (key: string) => Element,
  /** The chat of `peerId` in the middle column */
  openChat: (peerId: number, type?: string) => Promise<void>,
  /** The chat with its profile in the right column */
  openProfile: (peerId: number) => Promise<void>,
  /** A tab of the tab registry (`tabs[name]`) or a module's default export, opened over the right column */
  open: (tab: string, ...args: any[]) => Promise<any>,
  /** Scrolls the tab on top to `fraction` of its height */
  scrollTab: (fraction: number) => void,
  /** Waits for `selector` to match, 10 s at most */
  waitFor: (selector: string) => Promise<void>,
  /** What stands on top: the tabs of the column, the popups and the menus open, the profile's media tab */
  where: () => string,
  /** Whether `key` names the profile's media tab already selected: a click on it opens nothing new */
  isSelectedTab: (key: string) => boolean
};

type Steps = {
  page: Page,
  run: <A, T>(fn: (t: Toolbox, arg: A) => T | Promise<T>, arg?: A) => Promise<T>,
  /** Clicks the visible text of a lang key in a popup, a menu or the tab on top, and waits for what it opened */
  click: (key: string, nth?: number) => Promise<void>,
  settle: (roots?: string[]) => Promise<void>
};

/** Runs in the page, once per boot: finds the existing peers and installs write guards + local patch helpers */
const installProfileHelpers = async() => {
  const app = window.__langShotsApp;
  const [
    {hotReloadGuard, hotReloadGuardReady},
    {default: rootScope},
    peersStore,
    fullPeersStore,
    appSettingsStore,
    appStateStore,
    communitiesStore,
    {default: copy}
  ] = await Promise.all([
    app!.appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx'),
    app!.appImport('/src/lib/rootScope.ts'),
    app!.appImport('/src/stores/peers.ts'),
    app!.appImport('/src/stores/fullPeers.ts'),
    app!.appImport('/src/stores/appSettings.ts'),
    app!.appImport('/src/stores/appState.ts'),
    app!.appImport('/src/stores/communities.ts'),
    app!.appImport('/src/helpers/object/copy.ts')
  ]);
  await hotReloadGuardReady();
  const managers = rootScope.managers;
  const slider = hotReloadGuard.appSidebarRight;
  const apiManagerProxy = (window as any).apiManagerProxy;

  const WRITE_GUARDS: [string, string, (...args: any[]) => any][] = [
    ...[
      'createChannel', 'editChatDefaultBannedRights', 'updateChannelPaidMessagesPrice', 'toggleSlowMode',
      'setBoostsToUnblockRestrictions', 'toggleParticipantsHidden', 'toggleAntiSpam', 'setChatAvailableReactions',
      'setDiscussionGroup', 'setGroupStickerSet', 'toggleJoinToSend', 'toggleJoinRequest', 'updateUsername',
      'makeChannelPrivate', 'editAdmin', 'editBanned', 'clearChannelParticipantBannedRights', 'editParticipantRank',
      'kickFromChat', 'addToChat', 'hideChatJoinRequest', 'hideAllChatJoinRequests', 'editTitle', 'editPhoto',
      'editAbout', 'toggleSignatures', 'toggleAutotranslation', 'togglePreHistoryHidden', 'toggleForum',
      'deleteChannel', 'migrateChat', 'updateEmojiStatus'
    ].map((method): [string, string, () => undefined] => ['appChatsManager', method, () => undefined]),
    ['appChatsManager', 'inviteToChannel', () => []],
    ['appChatsManager', 'addChatUser', () => []],
    // On a cache miss the getter exports a new permanent link.
    ['appProfileManager', 'getChatInviteLink', () => 'https://t.me/+LangShotsInvite'],
    ...['toggleNoForwards', 'setMainProfileTab', 'uploadContactProfilePhoto', 'updateUserNote']
    .map((method): [string, string, () => undefined] => ['appProfileManager', method, () => undefined]),
    ...['addContact', 'deleteContacts', 'updateEmojiStatus']
    .map((method): [string, string, () => undefined] => ['appUsersManager', method, () => undefined]),
    ...['exportChatInvite', 'editExportedChatInvite', 'deleteExportedChatInvite', 'deleteRevokedExportedChatInvites']
    .map((method): [string, string, () => undefined] => ['appChatInvitesManager', method, () => undefined]),
    ...['createCommunity', 'togglePeerLink', 'editDefaultBannedRightsMode', 'togglePeerLinkRequestApproval',
      'toggleAllPeerLinkRequestApproval', 'editAdmin', 'deleteCommunity', 'banParticipant', 'unbanParticipant']
    .map((method): [string, string, () => undefined] => ['appCommunitiesManager', method, () => undefined]),
    ...['createCollection', 'updateCollection', 'deleteCollection', 'reorderCollections',
      'toggleChatGiftNotifications', 'togglePinnedGift', 'toggleGiftHidden']
    .map((method): [string, string, () => undefined] => ['appGiftsManager', method, () => undefined]),
    ...['sendText', 'addBotToChat', 'startBot', 'togglePeerMute', 'editForumTopic', 'createForumTopic']
    .map((method): [string, string, () => undefined] => ['appMessagesManager', method, () => undefined]),
    ['appStickersManager', 'readFeaturedStickerSets', () => undefined],
    ['appSavedMusicManager', 'reorderMusic', () => undefined],
    ['appBotsManager', 'toggleEmojiStatusPermission', () => undefined],
    ['appBotsManager', 'writeBotInternalStorage', () => undefined]
  ];

  const applyWriteGuards = async() => {
    for(const [name, method, fn] of WRITE_GUARDS) {
      await app!.stubManager(name, method, fn);
    }
  };
  await applyWriteGuards();

  const {dialogs} = await managers.dialogsStorage.getDialogs({filterId: 0, limit: 200});
  const chats: any[] = [];
  const users: any[] = [];
  for(const {peerId} of dialogs) {
    if(peerId < 0) chats.push(await managers.appChatsManager.getChat(-peerId));
    else users.push(await managers.appUsersManager.getUser(peerId));
  }

  const groupId = await app!.ownChat('group');
  const channelId = await app!.ownChat('channel');

  const myId = +rootScope.myId;
  const people = users.filter((user) => user._ === 'user' && +user.id !== myId && +user.id !== 777000 &&
    !user.pFlags.bot && !user.pFlags.deleted && user.first_name);
  const userId = +(people.find((user) => !user.username && !user.usernames?.length) || people[0])?.id || 0;
  const usernameUserId = +(people.find((user) => user.username && +user.id !== userId) || people[1])?.id || 0;
  const ownBot = users.find((user) => user.pFlags?.bot && user.pFlags.bot_can_edit);
  const botId = +(await managers.appUsersManager.resolveUsername('BotFather')).id;
  const linkedChannelId = +(chats.find((chat) => chat._ === 'channel' && chat.pFlags.broadcast && +chat.id !== channelId) || {id: channelId}).id;
  const userIds = [userId, usernameUserId, ...people.map((u) => +u.id).filter((id) => id !== userId && id !== usernameUserId)].filter(Boolean);

  const peers: Peers = {groupId, channelId, myId, userId, usernameUserId, linkedChannelId, botId, ownBotId: ownBot ? +ownBot.id : 0, userIds};
  const settle = () => app!.sleep(600);

  const cleanups: (() => any)[] = [];
  const patchedPeers = new Map<number, any>();
  const patchedFulls = new Map<number, any>();

  const installPeerGetters = async() => {
    await app!.stubManager('appPeersManager', 'getPeer', (peerId: number) =>
      patchedPeers.has(peerId) ? patchedPeers.get(peerId) : apiManagerProxy.getPeer(peerId)
    );
    await app!.stubManager('appChatsManager', 'getChat', (chatId: number) =>
      patchedPeers.has(-chatId) ? patchedPeers.get(-chatId) : apiManagerProxy.getChat(chatId)
    );
    await app!.stubManager('appUsersManager', 'getUser', (uid: number) =>
      patchedPeers.has(uid) ? patchedPeers.get(uid) : apiManagerProxy.getUser(uid)
    );
  };

  const installFullGetters = async() => {
    const getFull = (peerId: number) => patchedFulls.has(peerId) ? patchedFulls.get(peerId) : fullPeersStore.getCachedFullPeer(peerId);
    await app!.stubManager('appProfileManager', 'getProfileByPeerId', (peerId: number) => getFull(peerId));
    await app!.stubManager('appProfileManager', 'getProfile', (uid: number) => getFull(uid));
    await app!.stubManager('appProfileManager', 'getChatFull', (cid: number) => getFull(-cid));
    await app!.stubManager('appProfileManager', 'getChannelFull', (cid: number) => getFull(-cid));
    await app!.stubManager('appProfileManager', 'getCachedFullChat', (cid: number) => getFull(-cid));
  };

  const toolbox: Omit<Toolbox, keyof AppToolbox> = {
    peers,
    tabs: hotReloadGuard.tabs,
    hotReloadGuard,
    rootScope,
    slider,
    stubParticipants: async(result) => {
      await app!.stubManager('appProfileManager', 'getParticipants', () => result);
      await app!.stubManager('appProfileManager', 'getChannelParticipants', () => result);
    },
    addCleanup: (fn) => {
      cleanups.push(fn);
    },
    patchPeer: async(peerId, patch) => {
      // * a copy: the store holds the same object, and reconciling it with the next one changes it in place
      const orig = copy(apiManagerProxy.mirrors.peers[peerId]);
      const next = patch === undefined ? undefined : {
        ...(orig || {}),
        ...patch,
        ...(patch.pFlags ? {pFlags: {...(orig?.pFlags || {}), ...patch.pFlags}} : {})
      };
      if(!patchedPeers.has(peerId)) {
        cleanups.push(() => {
          if(orig === undefined) {
            delete apiManagerProxy.mirrors.peers[peerId];
            peersStore.reconcilePeer(peerId, undefined);
          } else {
            apiManagerProxy.mirrors.peers[peerId] = orig;
            peersStore.reconcilePeer(peerId, orig);
          }
        });
      }
      patchedPeers.set(peerId, next);
      if(next === undefined) delete apiManagerProxy.mirrors.peers[peerId];
      else apiManagerProxy.mirrors.peers[peerId] = next;
      peersStore.reconcilePeer(peerId, next);
      await installPeerGetters();
      return next;
    },
    patchFullPeer: async(peerId, patch) => {
      let base = patchedFulls.get(peerId) ?? fullPeersStore.getCachedFullPeer(peerId);
      if(!base) {
        try {
          base = await managers.appProfileManager.getProfileByPeerId(peerId);
        } catch{}
      }
      const next = {
        ...(base || {}),
        ...patch,
        ...(patch.pFlags ? {pFlags: {...(base?.pFlags || {}), ...patch.pFlags}} : {})
      };
      if(!patchedFulls.has(peerId)) {
        cleanups.push(() => {
          rootScope.dispatchEventSingle('peer_full_update', peerId);
        });
      }
      patchedFulls.set(peerId, next);
      await installFullGetters();
      rootScope.dispatchEventSingle('peer_full_update', peerId);
      return next;
    },
    patchSetting: async(key, value) => {
      const prev = appSettingsStore.appSettings[key];
      appSettingsStore.setAppSettingsSilent(key, value);
      cleanups.push(() => appSettingsStore.setAppSettingsSilent(key, prev));
    },
    installCommunity: async({communityId, community, communityFull, requests, requestsLoaded = true, joinedIds}) => {
      const prevJoined = appStateStore.appState.joinedCommunityIds ? [...appStateStore.appState.joinedCommunityIds] : appStateStore.appState.joinedCommunityIds;
      await toolbox.patchPeer(-communityId, community);
      apiManagerProxy.mirrors.communityFull[communityId] = communityFull;
      communitiesStore.reconcileCommunityFull(communityId, communityFull);
      if(requests !== undefined) {
        const reqState = {
          loaded: requestsLoaded,
          totalCount: requests.length,
          requests,
          nextOffset: undefined as any
        };
        apiManagerProxy.mirrors.communityPeerLinkRequests[communityId] = reqState;
        communitiesStore.reconcileCommunityPeerLinkRequestsState(communityId, reqState);
      }
      appStateStore.setAppStateSilent('joinedCommunityIds', joinedIds ?? [communityId]);
      await app!.stubManager('appCommunitiesManager', 'getJoinedCommunities', () => (joinedIds ?? [communityId]).length ? [community] : []);
      await app!.stubManager('appCommunitiesManager', 'reloadCommunity', () => communityFull);
      await app!.stubManager('appCommunitiesManager', 'getPeerLinkRequests', () => requests || []);
      await app!.stubManager('appCommunitiesManager', 'canManageLinkedPeers', () => true);
      await app!.stubManager('appCommunitiesManager', 'hasRights', () => true);
      await app!.stubManager('appCommunitiesManager', 'togglePeerLink', () => ({status: 'linked'}));
      await app!.stubManager('appCommunitiesManager', 'togglePeerLinkRequestApproval', () => undefined);
      await app!.stubManager('appCommunitiesManager', 'getChatsToAdd', () => [apiManagerProxy.getChat(groupId), apiManagerProxy.getChat(channelId)].filter(Boolean));
      await app!.stubManager('appCommunitiesManager', 'getBotsToAdd', () => [apiManagerProxy.getUser(botId)].filter(Boolean));
      cleanups.push(() => {
        delete apiManagerProxy.mirrors.communityFull[communityId];
        delete apiManagerProxy.mirrors.communityPeerLinkRequests[communityId];
        communitiesStore.reconcileCommunityFull(communityId, undefined);
        communitiesStore.reconcileCommunityPeerLinkRequestsState(communityId, undefined);
        appStateStore.setAppStateSilent('joinedCommunityIds', prevJoined);
      });
    },
    rightClick: async(el) => {
      el.scrollIntoView({block: 'center'});
      await app!.sleep(150);
      const rect = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: rect.left + Math.min(rect.width / 2, 80),
        clientY: rect.top + rect.height / 2
      }));
      await toolbox.waitFor('.btn-menu.active');
      await app!.sleep(250);
    },
    row: (key) => {
      const row = [...document.querySelectorAll('#column-right .sidebar-slider-item.active .row')].find((row) =>
        window.__langMarks!.lookup(row).some((occurrence) => occurrence.key === key));
      if(!row) throw new Error(`no row with ${key}`);
      return row;
    },
    openChat: async(peerId, type) => {
      const {appImManager, ChatType} = hotReloadGuard;
      const chatType = type ? ChatType[type] : undefined;
      appImManager.setInnerPeer({peerId, type: chatType});
      const opened = () => {
        const chat = appImManager.chat;
        return chat?.peerId === peerId && (!chatType || chat.type === chatType) && chat.bubbles?.container?.isConnected;
      };
      for(let i = 0; i < 40 && !opened(); ++i) await app!.sleep(250);
      if(!opened()) throw new Error(`the chat of ${peerId} did not open in 10 s`);
      await settle();
    },
    openProfile: async(peerId) => {
      await toolbox.openChat(peerId);
      await app!.showProfile(peerId);
      await settle();
    },
    open: async(name, ...args) => {
      const ctor = name.startsWith('/') ? (await app!.appImport(name)).default : hotReloadGuard.tabs[name];
      const tab = slider.createTab(ctor);
      let waited = true;
      tab.openMiddleware = () => waited;
      await Promise.race([tab.open(...args), app!.sleep(5000)]);
      if(!tab.container.classList.contains('active')) {
        waited = false;
        throw new Error(`${name} did not open in 5 s`);
      }
      await settle();
      return tab;
    },
    waitFor: async(selector) => {
      for(let i = 0; i < 40 && !document.querySelector(selector); ++i) await app!.sleep(250);
      if(!document.querySelector(selector)) throw new Error(`no ${selector} in 10 s`);
    },
    isSelectedTab: (key) => {
      const active = document.querySelector('#column-right .search-super-tabs .active');
      return !!active && window.__langMarks!.lookup(active).some((occurrence) => occurrence.key === key);
    },
    where: () => [
      slider.getHistory().length,
      document.querySelectorAll('.popup.active').length,
      document.querySelectorAll('.btn-menu.active').length,
      document.querySelector('#column-right .search-super-tabs .active')?.textContent
    ].join(' '),
    scrollTab: (fraction) => {
      const scrollable = document.querySelector('#column-right .sidebar-slider-item.active .scrollable-y');
      if(scrollable) scrollable.scrollTop = (scrollable.scrollHeight - scrollable.clientHeight) * fraction;
    }
  };

  (window as any).__langShotsProfile = {
    toolbox: () => ({...app, ...toolbox}),
    peers,
    /** Everything the last screen opened goes, without a question answered or a change saved; false when something may be left */
    back: async() => {
      await app!.dismissOverlays();
      for(const el of document.querySelectorAll('.toast, .tooltip')) el.remove();
      for(const tab of slider.getHistory()) {
        if(typeof(tab) === 'object') tab.isConfirmationNeededOnClose = undefined;
      }
      const inTime = (work: Promise<any>, ms: number) => Promise.race([work.then((done) => done !== false), app!.sleep(ms).then(() => false)]);
      let clean = !slider.sharedMediaTab || await inTime(slider.closeTabsUntilTab(slider.sharedMediaTab), 5000);
      clean = await inTime(Promise.resolve(slider.toggleSidebar(false)), 3000) && clean;
      app!.unstubManagers();
      await applyWriteGuards();
      patchedPeers.clear();
      patchedFulls.clear();
      const pending = cleanups.splice(0).reverse();
      for(const fn of pending) {
        try {
          await fn();
        } catch{
          clean = false;
        }
      }
      return clean;
    }
  };
  return peers;
};

function makeSteps(page: Page): Steps {
  const settle = (roots = RIGHT_ROOTS) => settledRoots(page, roots, [...roots, '#column-right', '#column-center']);
  return {
    page,
    run: (fn, arg) => page.evaluate(async({source, arg}) => {
      const t = (window as any).__langShotsProfile.toolbox();
      return new Function('t', 'arg', `return (${source})(t, arg)`)(t, arg);
    }, {source: fn.toString(), arg}),
    click: async(key, nth = 0) => {
      await clickKey(page, key, OVERLAY_ROOTS, nth);
      await page.waitForTimeout(600);
      await settle();
    },
    settle
  };
}

/** Recent Actions of `chatId` answered in this tab with `events`, and a probe that the answer comes from here */
const stubAdminLog = async(t: Toolbox, {chatId, events}: {chatId: number, events: any[]}) => {
  await t.stubManager('appChatsManager', 'getAdminLogs', ({offsetId}: {offsetId?: string}) => ({
    items: offsetId ? [] : events,
    isStart: true,
    isEnd: true
  }));
  const probe = await t.rootScope.managers.appChatsManager.getAdminLogs({channelId: chatId, limit: 1});
  if(probe.items.length !== events.length) throw new Error('the Recent Actions stub does not answer');
};

const ADD_MEMBERS_TAB = '#column-right .sidebar-slider-item.active.add-members-container';

function makeScreens(peers: Peers): AppScreen<Steps>[] {
  const screens: AppScreen<Steps>[] = [];
  const add = (item: string, open: AppScreen<Steps>['open'], roots?: string[]) => screens.push({item, open, roots});
  const pickMembers = async(s: Steps, peerId: number, users?: readonly number[], options: {legacy?: boolean, errType?: string} = {}) => {
    await profile(peerId)(s);
    await s.run(async(t, {peerId, users, selector, legacy, errType}) => {
      if(legacy) await t.stubManager('appChatsManager', 'isChannel', () => false);
      if(errType) await t.stubManager('appChatsManager', 'inviteToChannel', () => Promise.reject({type: errType}));
      const {default: addChatUsers} = await t.appImport('/src/components/addChatUsers.ts');
      addChatUsers({peerId, slider: t.slider});
      await t.waitFor(selector);
      if(!users) return;
      const tab = t.slider.getHistory().at(-1);
      if(!tab.container.classList.contains('add-members-container')) throw new Error('the tab on top is not the add-members one');
      tab.payload.takeOut(users);
      await t.waitFor('.popup.active');
    }, {peerId, users, selector: ADD_MEMBERS_TAB, ...options});
  };

  const profile = (peerId: number) => (s: Steps) => s.run((t, peerId) => t.openProfile(peerId), peerId);
  const tab = (peerId: number, name: string, ...args: any[]) => async(s: Steps) => {
    await profile(peerId)(s);
    await s.run((t, {name, args}) => t.open(name, ...args).then(() => {}), {name, args});
  };
  const fromTab = (open: (s: Steps) => Promise<void>, ...keys: string[]) => async(s: Steps) => {
    await open(s);
    for(const key of keys) {
      const before = await s.run((t) => t.where());
      const selected = await s.run((t, key) => t.isSelectedTab(key), key);
      await s.click(key);
      if(!selected && await s.run((t) => t.where()) === before) throw new HungError(`"${key}" opened nothing in time`);
    }
  };

  add('group', profile(-peers.groupId));
  add('channel', profile(-peers.channelId));
  add('user', profile(peers.userId));
  add('user-username', profile(peers.usernameUserId));
  add('bot', profile(peers.botId));
  add('user-edit', tab(peers.userId, 'AppEditContactTab', peers.userId));
  add('user-menu', fromTab(profile(peers.userId), 'MultiAccount.More'));
  if(peers.ownBotId) {
    add('own-bot', profile(peers.ownBotId));
    add('own-bot-edit', tab(peers.ownBotId, 'AppEditBotTab', peers.ownBotId));
  }

  const setupRichUserProfile = async(s: Steps) => {
    await profile(peers.usernameUserId)(s);
    await s.run(async(t, peerId) => {
      await t.patchSetting('showPeerIds', true);
      await t.patchPeer(peerId, {
        phone: '88801234567',
        photo: {_: 'userProfilePhoto', pFlags: {}, photo_id: '1', dc_id: 2},
        status: {_: 'userStatusRecently', pFlags: {by_me: true}}
      });
      await t.patchFullPeer(peerId, {
        about: 'Product designer exploring languages and typography.',
        birthday: {_: 'birthday', pFlags: {}, day: 15, month: 6, year: 1995},
        note: {_: 'textWithEntities', text: 'Met at the design summit', entities: []},
        pFlags: {unofficial_security_risk: true}
      });
      await t.sleep(400);
      // * whose it is can be told from it
      const id = document.createTreeWalker(t.row('PeerInfo.Id'), NodeFilter.SHOW_TEXT, (node) => node.nodeValue === '' + peerId ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP).nextNode();
      if(!id) throw new Error('the account\'s number is not where it is replaced');
      id.nodeValue = '1000000000';
    }, peers.usernameUserId);
  };
  add('user-profile-rich', setupRichUserProfile);
  for(const [suffix, rowKey] of [
    ['phone-menu', 'AnonymousNumber'],
    ['note-menu', 'ContactNoteRow'],
    ['id-menu', 'PeerInfo.Id'],
    ['username-menu', 'Username'],
    ['bio-menu', 'UserBio']
  ] as const) {
    add(`user-profile-${suffix}`, async(s) => {
      await setupRichUserProfile(s);
      await s.run((t, rowKey) => t.rightClick(t.row(rowKey)), rowKey);
    });
  }

  const setupVerifiedChannelProfile = async(s: Steps) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t, peerId) => {
      await t.patchPeer(peerId, {username: 'langshots_channel', pFlags: {verified: true}});
      await t.patchFullPeer(peerId, {about: 'Official updates and announcements.'});
      await t.sleep(400);
    }, -peers.channelId);
  };
  add('channel-profile-verified-about-menu', async(s) => {
    await setupVerifiedChannelProfile(s);
    await s.run(async(t) => {
      const tabEl = document.querySelector('#column-right .sidebar-slider-item.active');
      const hit = [...tabEl!.querySelectorAll('.row')].find((row) =>
        row.textContent?.includes('Official updates')
      );
      if(!hit) throw new Error('no channel about row');
      await t.rightClick(hit);
    });
  });
  add('channel-profile-link-menu', async(s) => {
    await setupVerifiedChannelProfile(s);
    await s.run((t) => t.rightClick(t.row('SetUrlPlaceholder')));
  });

  const communityFixture = makeCommunityFixtures(
    SYNTHETIC_COMMUNITY_ID, peers.myId, peers.userId, peers.usernameUserId, peers.groupId, peers.channelId, peers.botId
  );
  add('group-profile-verified-community', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, communityId, fixture}) => {
      await t.installCommunity({communityId, community: fixture.community, communityFull: fixture.communityFull});
      await t.patchPeer(-groupId, {
        pFlags: {verified: true},
        linked_community_id: communityId
      });
      await t.sleep(400);
    }, {groupId: peers.groupId, communityId: SYNTHETIC_COMMUNITY_ID, fixture: communityFixture});
  }, ['#column-left .chatlist-chat', ...RIGHT_ROOTS]);

  const fastBotId = peers.ownBotId || peers.botId;
  add('bot-profile-verified-access', async(s) => {
    await s.run((t) => t.stubManager('appBotsManager', 'readBotInternalStorage', () => 'true'));
    await profile(fastBotId)(s);
    await s.run(async(t, botId) => {
      await t.patchPeer(botId, {pFlags: {bot: true, verified: true, bot_can_edit: true, bot_has_main_app: true}});
      await t.patchFullPeer(botId, {
        bot_info: {_: 'botInfo', pFlags: {}, user_id: botId, description: 'Helper bot'},
        pFlags: {bot_can_manage_emoji_status: true}
      });
      // The chat may still have the permissions resource from an earlier visit.
      const tab = t.slider.createTab(t.slider.sharedMediaTab.constructor);
      tab.setPeer(botId);
      await tab.open();
    }, fastBotId);
  });

  add('group-topic-profile', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, topic}) => {
      const peerId = -groupId;
      await t.patchPeer(peerId, {pFlags: {forum: true}});
      await t.stubManager('appPeersManager', 'isForum', () => true);
      await t.stubManager('dialogsStorage', 'getForumTopic', () => topic);
      await t.stubManager('dialogsStorage', 'canManageTopic', () => true);
      const tab = t.slider.createTab(t.slider.sharedMediaTab.constructor);
      tab.setPeer(peerId, 7);
      await tab.open();
      await t.sleep(500);
    }, {groupId: peers.groupId, topic: makeTopic(peers.groupId, peers.myId, 'Design feedback')});
  });

  add('user-edit-new-contact', async(s) => {
    await profile(peers.usernameUserId)(s);
    await s.run(async(t, userId) => {
      await t.stubManager('appUsersManager', 'isContact', () => false);
      await t.stubManager('appPrivacyManager', 'getPrivacy', () => [{_: 'privacyValueDisallowAll'}]);
      await t.patchPeer(userId, {phone: undefined});
      await t.open('AppEditContactTab', userId);
    }, peers.usernameUserId);
  });
  add('user-edit-personal-photo', async(s) => {
    await profile(peers.usernameUserId)(s);
    await s.run(async(t, userId) => {
      await t.stubManager('appUsersManager', 'isContact', () => true);
      await t.patchFullPeer(userId, {personal_photo: {_: 'photoEmpty', id: '1'}});
      await t.open('AppEditContactTab', userId);
    }, peers.usernameUserId);
  });

  // The chat's profile may already have loaded its counters before the fixture was installed.
  const openSharedMedia = async<A>(s: Steps, peerId: number, type: string, setup: (t: Toolbox, data: A) => Promise<void>, data?: A) => {
    await profile(peerId)(s);
    await s.run(setup, data);
    await s.run(async(t, {peerId, type}) => {
      const tab = t.slider.createTab(t.slider.sharedMediaTab.constructor);
      tab.noProfile = true;
      tab.setPeer(peerId);
      await tab.open();
      await tab.setSearchTab(type);
    }, {peerId, type});
  };
  add('shared-media-header-user-media', async(s) => {
    await openSharedMedia(s, peers.userId, 'media', async(t, photo) => {
      await t.stubManager('appMessagesManager', 'getSearchCounters', (_, filters) => filters.map((filter: any) => ({
        _: 'messages.searchCounter', pFlags: {}, filter,
        count: ['inputMessagesFilterPhotos', 'inputMessagesFilterPhotoVideo'].includes(filter._) ? 1 : 0
      })));
      const peerId = t.peers.userId;
      const message = {
        _: 'message', pFlags: {}, id: 2, mid: 2, peerId, fromId: peerId,
        peer_id: {_: 'peerUser', user_id: peerId}, date: Math.floor(Date.now() / 1000),
        message: '', media: {_: 'messageMediaPhoto', pFlags: {}, photo}
      };
      await t.stubManager('appMessagesManager', 'getHistory', ({inputFilter}) => {
        const messages = inputFilter ? [message] : [];
        return {messages, history: messages.map(({mid}) => mid), count: messages.length, isEnd: {top: true, bottom: true}};
      });
    }, inlinePhoto('990316'));
  });
  add('shared-media-header-user-groups', (s) => openSharedMedia(s, peers.usernameUserId, 'groups', async(t) => {
    await t.patchFullPeer(t.peers.usernameUserId, {common_chats_count: 1});
    await t.stubManager('appUsersManager', 'getCommonChats', () => ({
      _: 'messages.chats',
      chats: [t.peers.groupId].map((id) => (window as any).apiManagerProxy.getChat(id)).filter(Boolean)
    }));
  }));
  add('shared-media-header-channel-similar', (s) => openSharedMedia(s, -peers.channelId, 'similar', async(t) => {
    const ch = (window as any).apiManagerProxy.getChat(t.peers.linkedChannelId || t.peers.channelId);
    await t.stubManager('appChatsManager', 'getChannelRecommendations', () => ({
      _: 'messages.chats',
      chats: ch ? [ch] : []
    }));
  }));
  add('shared-media-header-bot-similar', (s) => openSharedMedia(s, fastBotId, 'similar', async(t) => {
    const bot = (window as any).apiManagerProxy.getUser(t.peers.botId);
    await t.stubManager('appBotsManager', 'getBotRecommendations', () => ({
      _: 'users.users',
      users: bot ? [bot] : []
    }));
  }));
  add('shared-media-header-bot-previews', async(s) => {
    await openSharedMedia(s, fastBotId, 'botPreviews', async(t, photo) => {
      const id = t.peers.ownBotId || t.peers.botId;
      await t.patchFullPeer(id, {bot_info: {_: 'botInfo', pFlags: {has_preview_medias: true}, user_id: id}});
      await t.stubManager('appBotsManager', 'getPreviewMedias', () => [
        {_: 'botPreviewMedia', date: Math.floor(Date.now() / 1000), media: {_: 'messageMediaPhoto', pFlags: {}, photo}}
      ]);
    }, inlinePhoto('990315'));
  });
  add('shared-media-header-saved', (s) => openSharedMedia(s, peers.userId, 'saved', async(t) => {
    const {userId, myId} = t.peers;
    const message = {
      _: 'message', pFlags: {}, id: 1, mid: 1, peerId: myId, fromId: userId,
      peer_id: {_: 'peerUser', user_id: myId}, from_id: {_: 'peerUser', user_id: userId},
      date: Math.floor(Date.now() / 1000), message: 'Meet at the library at 4 pm.'
    };
    await t.stubManager('appMessagesManager', 'getHistory', () => ({
      history: [message.mid],
      messages: [message],
      count: 1,
      isEnd: {top: true, bottom: true}
    }));
  }));
  add('shared-media-set-main-tab', async(s) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t) => {
      const nav = document.querySelector('#column-right .search-super-tabs');
      const items = nav ? [...nav.querySelectorAll('.menu-horizontal-div-item')] : [];
      const target = items[1] || items[0];
      if(!target) throw new Error('no shared media nav tabs');
      await t.rightClick(target);
    });
  });

  const savedMusicDocs = makeSavedMusicDocs();
  const savedMusic = (userId: number) => async(s: Steps) => {
    await profile(userId)(s);
    await s.run(async(t, {userId, docs}) => {
      await t.stubManager('appSavedMusicManager', 'getSavedMusic', () => ({count: docs.length, documents: docs}));
      const tab = t.slider.createTab((await t.appImport('/src/components/sidebarRight/tabs/savedMusic.tsx')).default);
      await tab.open(userId);
      await t.waitFor('#column-right .sidebar-slider-item.active .audio');
      if(userId === t.peers.myId) {
        await t.sleep(300);
        await t.rightClick(document.querySelector('#column-right .sidebar-slider-item.active .audio')!);
      }
    }, {userId, docs: savedMusicDocs});
  };
  add('saved-music-mine', savedMusic(peers.myId));
  add('saved-music-user', savedMusic(peers.userId));

  add('private-search', async(s) => {
    await profile(peers.usernameUserId)(s);
    await s.run(async(t, peerId) => {
      const msg = {
        _: 'message',
        pFlags: {},
        id: 1,
        mid: 1,
        peerId,
        fromId: peerId,
        peer_id: {_: 'peerUser', user_id: peerId},
        from_id: {_: 'peerUser', user_id: peerId},
        date: Math.floor(Date.now() / 1000),
        message: 'Hello from private search',
        entities: [] as any[]
      };
      await t.stubManager('appMessagesManager', 'getHistory', () => ({history: [msg.mid], messages: [msg], count: 1, isEnd: {top: true, bottom: true}}));
      await t.open('AppPrivateSearchTab', {peerId, query: 'hello'});
      await t.sleep(600);
    }, peers.usernameUserId);
  });
  add('search-gifs', async(s) => {
    await profile(peers.userId)(s);
    await s.run(async(t) => {
      await t.stubManager('appUsersManager', 'resolveUsername', () => ({id: t.peers.botId}));
      await t.stubManager('appInlineBotsManager', 'getInlineResults', () => ({results: [], next_offset: ''}));
      await t.open('AppGifsTab');
    });
  });
  add('search-stickers', async(s) => {
    await profile(peers.userId)(s);
    await s.run(async(t) => {
      await t.stubManager('appStickersManager', 'getFeaturedStickers', () => []);
      await t.stubManager('appStickersManager', 'getOldFeaturedStickers', () => ({sets: []}));
      await t.open('AppStickersTab');
    });
  });

  const groupStickers = makeGroupStickerSets();
  for(const [kind, chatId, isBroadcast] of [['group', peers.groupId, false], ['channel', peers.channelId, true]] as const) {
    const peerId = -chatId;
    const edit = tab(peerId, 'AppEditChatTab', {chatId});
    add(`${kind}-edit`, edit);
    if(isBroadcast) add(`${kind}-menu`, fromTab(profile(peerId), 'MultiAccount.More'));
    const rows: [string, string][] = isBroadcast ? [
      ['type', 'ChannelType'],
      ['discussion', 'PeerInfo.Discussion'],
      ['direct-messages', 'ChannelDirectMessages.Settings.Title'],
      ['invite-links', 'InviteLinks'],
      ['reactions', 'Reactions'],
      ['admins', 'PeerInfo.Administrators'],
      ['subscribers', 'PeerInfo.Subscribers'],
      ['removed', 'ChannelBlockedUsers']
    ] : [
      ['type', 'GroupType'],
      ['invite-links', 'InviteLinks'],
      ['reactions', 'Reactions'],
      ['permissions', 'ChannelPermissions'],
      ['emoji-pack', 'GroupEmojiPack'],
      ['admins', 'PeerInfo.Administrators'],
      ['members', 'GroupMembers'],
      ['removed', 'ChannelBlockedUsers']
    ];
    for(const [item, key] of rows) add(`${kind}-edit-${item}`, fromTab(edit, key));
    add(`${kind}-edit-invite-links-new`, fromTab(edit, 'InviteLinks', 'CreateNewLink'));
    if(!isBroadcast) add(`${kind}-edit-permissions-exception`, fromTab(edit, 'ChannelPermissions', 'ChannelAddException'));

    const admin = (participant: object, extra: object = {}) => tab(peerId, 'AppUserPermissionsTab', {
      participant,
      chatId,
      userId: (participant as any).user_id ?? (participant as any).peer.user_id,
      ...extra
    });
    const date = Math.floor(Date.now() / 1000);
    add(`${kind}-admin-rights`, admin({
      _: 'channelParticipantAdmin',
      pFlags: {can_edit: true},
      user_id: peers.usernameUserId,
      promoted_by: peers.myId,
      date,
      admin_rights: {_: 'chatAdminRights', pFlags: {change_info: true, delete_messages: true, invite_users: true, pin_messages: true}}
    }, {editingAdmin: true}));
    add(`${kind}-add-bot-admin`, admin({_: 'channelParticipant', pFlags: {}, user_id: peers.botId, date}, {editingAdmin: true, addingBot: {}}));
    if(!isBroadcast) {
      add(`${kind}-user-restrictions`, admin({
        _: 'channelParticipantBanned',
        pFlags: {},
        peer: {_: 'peerUser', user_id: peers.userId},
        kicked_by: peers.myId,
        date,
        banned_rights: {_: 'chatBannedRights', pFlags: {send_media: true, send_polls: true, embed_links: true}, until_date: date + 86400}
      }));
    }

    add(`${kind}-boosts`, tab(peerId, '/src/components/sidebarRight/tabs/boosts.tsx', peerId));

    add(`${kind}-add-members`, async(s) => {
      await pickMembers(s, peerId);
    });
    for(const [item, users] of [['one', [peers.userId]], ['many', [peers.userId, peers.usernameUserId]]] as const) {
      add(`${kind}-add-members-confirm-${item}`, async(s) => {
        await pickMembers(s, peerId, users);
      });
    }
    for(const mode of ['ordinary', 'premium', isBroadcast ? 'locked' : 'skip']) {
      add(`${kind}-invite-via-link${mode === 'ordinary' ? '' : '-' + mode}`, async(s) => {
        await profile(peerId)(s);
        await s.run(async(t, {chatId, mode}) => {
          const syntheticIds = [990201, 990202];
          for(const [idx, uid] of syntheticIds.entries()) {
            await t.patchPeer(uid, {
              _: 'user',
              pFlags: {},
              id: uid,
              first_name: idx ? 'Elena' : 'Alex',
              photo: {_: 'userProfilePhotoEmpty'},
              status: {_: 'userStatusRecently', pFlags: {}}
            });
          }
          await t.stubManager('appUsersManager', 'getRequirementToContact', () => undefined);
          await t.stubManager('appPeersManager', 'getStarsAmount', () => 0);
          const {handleMissingInvitees} = await t.appImport('/src/components/addChatUsers.ts');
          // A synchronous initial selection calls the picker's onChange before its footer ref exists.
          // Deliver the fixture selection once the picker has mounted, before its first render.
          const {default: Selector} = await t.appImport('/src/components/appSelectPeers.tsx');
          const initial = Selector.prototype.addInitial;
          Selector.prototype.addInitial = function(ids: number[]) {
            queueMicrotask(() => initial.call(this, ids));
          };
          try {
            await handleMissingInvitees(chatId, syntheticIds.map((userId) => ({
              _: 'missingInvitee',
              user_id: userId,
              pFlags: {
                premium_would_allow_invite: mode === 'premium' || mode === 'locked',
                premium_required_for_pm: mode === 'locked'
              }
            })));
          } finally {
            Selector.prototype.addInitial = initial;
          }
          await t.waitFor('.popup-forward.active');
        }, {chatId, mode});
        if(mode === 'skip') {
          const rows = s.page.locator('.popup-forward.active .chatlist-chat');
          for(const row of await rows.all()) await row.click();
          await s.page.waitForFunction(() => !!window.__langShotsApp!.locate('InviteViaLink.Skip', ['.popup.active']), null, {timeout: 3000});
        }
      });
    }

    const events = makeAdminLogEvents({...peers, channelId: chatId});
    const logTab = async(s: Steps, events: any[]) => {
      await profile(peerId)(s);
      await s.run(stubAdminLog, {chatId, events});
      await s.run((t, payload) => t.open('AppAdminRecentActionsTab', payload).then(() => {}), {channelId: chatId, isBroadcast});
    };
    chunk(events, LOG_CHUNK).forEach((part, idx) => {
      add(`${kind}-recent-actions-${idx + 1}`, (s) => logTab(s, part));
      add(`${kind}-recent-actions-chat-${idx + 1}`, async(s) => {
        await s.run(stubAdminLog, {chatId, events: part});
        await s.run((t, peerId) => t.openChat(peerId, 'Logs'), peerId);
        await s.settle(CHAT_ROOTS);
      }, CHAT_ROOTS);
    });
    add(`${kind}-recent-actions-filters`, async(s) => {
      await profile(peerId)(s);
      await s.run(stubAdminLog, {chatId, events: events.slice(0, 2)});
      await s.run(async(t, {myId, usernameUserId}) => {
        await t.stubManager('appProfileManager', 'getChannelParticipants', () => ({
          _: 'channels.channelParticipants',
          count: 55,
          participants: [
            {_: 'channelParticipantCreator', pFlags: {}, user_id: myId, admin_rights: {_: 'chatAdminRights', pFlags: {}}},
            {_: 'channelParticipantAdmin', pFlags: {}, user_id: usernameUserId, promoted_by: myId, date: 1, admin_rights: {_: 'chatAdminRights', pFlags: {}}}
          ],
          chats: [],
          users: []
        }));
      }, {myId: peers.myId, usernameUserId: peers.usernameUserId});
      await s.run((t, payload) => t.open('AppAdminRecentActionsTab', payload).then(() => {}), {channelId: chatId, isBroadcast});
      await s.click('AdminRecentActionsFilters.ByType');
      for(const key of [
        'AdminRecentActionsFilters.MembersAndAdmins',
        isBroadcast ? 'AdminRecentActionsFilters.ChannelSettings' : 'AdminRecentActionsFilters.GroupSettings',
        'AdminRecentActionsFilters.Messages'
      ]) await s.click(key);
    });
    add(`${kind}-recent-actions-empty`, (s) => logTab(s, []));

    const stats = isBroadcast ? makeBroadcastStats(true) : makeMegagroupStats(peers);
    const statsMsg = makeStatsMessage(chatId);
    const statsStory = makeStatsStory();
    const statistics = async(s: Steps) => {
      await profile(peerId)(s);
      await s.run(async(t, {chatId, stats, isBroadcast, statsMsg, statsStory}) => {
        await t.stubManager('appStatisticsManager', isBroadcast ? 'getBroadcastStats' : 'getMegagroupStats', () => ({stats, dcId: 2}));
        await t.stubManager('appMessagesManager', 'reloadMessage', () => statsMsg);
        await t.stubManager('appStoriesManager', 'getStoryById', () => statsStory);
        await t.open('/src/components/sidebarRight/tabs/statistics.tsx', chatId);
        await t.sleep(1500);
      }, {chatId, stats, isBroadcast, statsMsg, statsStory});
    };
    if(isBroadcast) add('channel-statistics-recent-story-menu', async(s) => {
      await statistics(s);
      await s.run(async(t) => {
        t.scrollTab(1);
        await t.sleep(300);
        const storyRow = document.querySelector('#column-right .sidebar-slider-item.active .statistics-post-story');
        if(!storyRow) throw new Error('no recent story row');
        await t.rightClick(storyRow);
      });
    });
    for(let part = 0; part < 3; ++part) {
      add(`${kind}-statistics-${part + 1}`, async(s) => {
        await statistics(s);
        await s.run((t, fraction) => t.scrollTab(fraction), part / 2);
      });
    }
  }

  add('group-edit-public-linked', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, channelId}) => {
      await t.patchPeer(-groupId, {username: 'langshots_group'});
      await t.patchFullPeer(-groupId, {linked_chat_id: channelId});
      await t.open('AppEditChatTab', {chatId: groupId});
    }, {groupId: peers.groupId, channelId: peers.channelId});
  });
  add('channel-edit-public-signed', async(s) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t, {channelId}) => {
      const monoforumId = 900111;
      await t.patchPeer(-monoforumId, {
        _: 'channel',
        pFlags: {monoforum: true},
        id: monoforumId,
        title: 'Direct Messages',
        photo: {_: 'chatPhotoEmpty'},
        date: Math.floor(Date.now() / 1000),
        send_paid_messages_stars: 0
      });
      await t.patchPeer(-channelId, {
        username: 'langshots_channel',
        linked_monoforum_id: monoforumId,
        pFlags: {signatures: true, signature_profiles: true}
      });
      await t.open('AppEditChatTab', {chatId: channelId});
    }, {channelId: peers.channelId});
  });
  add('channel-edit-autotranslation-boost', async(s) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t, {channelId, boostsStatus}) => {
      await t.patchPeer(-channelId, {level: 0});
      await t.stubManager('apiManager', 'getAppConfig', () => ({channel_autotranslation_level_min: 3}));
      await t.stubManager('appProfileManager', 'canViewStatistics', () => false);
      await t.stubManager('appBoostsManager', 'getBoostsStatus', () => boostsStatus);
      await t.stubManager('appBoostsManager', 'getMyBoosts', () => ({_: 'premium.myBoosts', my_boosts: [], chats: [], users: []}));
      await t.open('AppEditChatTab', {chatId: channelId});
    }, {channelId: peers.channelId, boostsStatus: makeBoostsFixtures(peers.userId, peers.usernameUserId).status});
    await s.click('ChannelAutotranslation');
    await s.run(async(t) => {
      await t.waitFor('.toast a');
      (document.querySelector('.toast a') as HTMLElement).click();
      await t.waitFor('.popup.active');
    });
  }, OVERLAY_ROOTS);

  for(const [suffix, result] of [
    ['available', {ok: true}],
    ['invalid', {err: 'USERNAME_INVALID'}],
    ['taken', {ok: false}]
  ] as const) {
    add(`group-edit-type-public-${suffix}`, async(s) => {
      await profile(-peers.groupId)(s);
      await s.run(async(t, {groupId, channelId, botId, result}) => {
        await t.stubManager('appChatsManager', 'checkUsername', () => {
          if('err' in result) return Promise.reject({type: result.err});
          return result.ok;
        });
        const full = await t.patchFullPeer(-groupId, {linked_chat_id: channelId, guard_bot_id: botId});
        await t.open('AppChatTypeTab', {chatId: groupId, chatFull: full});
      }, {groupId: peers.groupId, channelId: peers.channelId, botId: peers.botId, result});
      await s.click('MegaPublic');
      await s.run(async(t) => {
        const input = document.querySelector('#column-right .sidebar-slider-item.active .input-field-input') as HTMLElement;
        if(!input) throw new Error('no username input');
        if(input instanceof HTMLInputElement) input.value = 't.me/langshots_demo';
        else input.textContent = 't.me/langshots_demo';
        input.dispatchEvent(new Event('input', {bubbles: true}));
        await t.sleep(700);
      });
    });
  }

  add('group-edit-discussion-linked', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, channelId}) => {
      await t.patchFullPeer(-groupId, {linked_chat_id: channelId});
      await t.open('AppChatDiscussionTab', {chatId: groupId, linkedChatId: channelId});
    }, {groupId: peers.groupId, channelId: peers.channelId});
  });
  add('channel-edit-discussion-linked', async(s) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t, {groupId, channelId}) => {
      await t.open('AppChatDiscussionTab', {chatId: channelId, linkedChatId: groupId});
    }, {groupId: peers.groupId, channelId: peers.channelId});
  });
  add('channel-edit-discussion-confirm', async(s) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t, {groupId, channelId}) => {
      const group = (window as any).apiManagerProxy.getChat(groupId);
      await t.stubManager('appChatsManager', 'getGroupsForDiscussion', () => [group]);
      await t.stubManager('appChatsManager', 'isPublic', () => false);
      await t.patchFullPeer(-groupId, {pFlags: {hidden_prehistory: true}});
      await t.open('AppChatDiscussionTab', {chatId: channelId, linkedChatId: undefined});
      const row = document.querySelector('#column-right .sidebar-slider-item.active .chatlist-chat') as HTMLElement;
      if(!row) throw new Error('no discussion group row');
      row.click();
      await t.waitFor('.popup.active');
    }, {groupId: peers.groupId, channelId: peers.channelId});
  });

  const confirmUnsaved = (s: Steps) => s.run(async(t) => {
    const current = t.slider.getHistory().at(-1);
    current.isConfirmationNeededOnClose?.().catch(() => {});
    await t.waitFor('.popup.active');
  });
  const toggleDirectMessages = async(s: Steps) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t, channelId) => {
      const chat = (window as any).apiManagerProxy.getChat(channelId);
      await t.open('AppDirectMessagesTab', {chat});
    }, peers.channelId);
    await s.click('ChannelDirectMessages.Settings.SwitchLabel');
  };
  add('channel-edit-direct-messages-enabled', toggleDirectMessages);
  add('channel-edit-direct-messages-unsaved', async(s) => {
    await toggleDirectMessages(s);
    await confirmUnsaved(s);
  });

  add('group-edit-reactions-some', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run((t, chatId) => t.open('AppChatReactionsTab', {chatId}), peers.groupId);
    await s.click('SomeReactions');
  });
  add('group-edit-reactions-none', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run((t, chatId) => t.open('AppChatReactionsTab', {chatId}), peers.groupId);
    await s.click('NoReactions');
  });
  add('channel-edit-reactions-unsaved', async(s) => {
    await profile(-peers.channelId)(s);
    await s.run((t, chatId) => t.open('AppChatReactionsTab', {chatId}), peers.channelId);
    await s.click('AllowReactions');
    await confirmUnsaved(s);
  });

  add('group-edit-stickers', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, stickerSet}) => {
      await t.patchFullPeer(-groupId, {stickerset: stickerSet});
      await t.stubManager('appStickersManager', 'getAllStickers', () => ({_: 'messages.allStickers', hash: '1', sets: [stickerSet]}));
      await t.stubManager('appStickersManager', 'getStickerSet', () => ({_: 'messages.stickerSet', set: stickerSet, packs: [], documents: []}));
      await t.open('AppGroupStickersTab', {chatId: groupId});
    }, {groupId: peers.groupId, stickerSet: groupStickers.stickerSet});
  });
  add('group-edit-stickers-not-found', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, groupId) => {
      await t.stubManager('appStickersManager', 'getAllStickers', () => ({_: 'messages.allStickers', hash: '1', sets: []}));
      await t.stubManager('appStickersManager', 'getStickerSet', () => undefined);
      await t.open('AppGroupStickersTab', {chatId: groupId});
      const input = document.querySelector('#column-right .sidebar-slider-item.active .input-field-input') as HTMLElement;
      if(input instanceof HTMLInputElement) input.value = 'nonexistent_pack_xyz';
      else input.textContent = 'nonexistent_pack_xyz';
      input.dispatchEvent(new Event('input', {bubbles: true}));
      await t.sleep(700);
    }, peers.groupId);
  });
  add('group-edit-emoji-pack-current', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, emojiSet}) => {
      await t.patchFullPeer(-groupId, {emojiset: emojiSet});
      await t.stubManager('appStickersManager', 'getEmojiStickers', () => ({_: 'messages.allStickers', hash: '1', sets: [emojiSet]}));
      await t.stubManager('appStickersManager', 'getStickerSet', () => ({_: 'messages.stickerSet', set: emojiSet, packs: [], documents: []}));
      await t.open('AppGroupStickersTab', {chatId: groupId, isEmoji: true});
    }, {groupId: peers.groupId, emojiSet: groupStickers.emojiSet});
  });
  add('group-edit-emoji-pack-boost', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, emojiSet, boostsStatus}) => {
      await t.patchPeer(-groupId, {level: 0});
      await t.stubManager('apiManager', 'getAppConfig', () => ({group_emoji_stickers_level_min: 4}));
      await t.stubManager('appProfileManager', 'canViewStatistics', () => false);
      await t.stubManager('appBoostsManager', 'getBoostsStatus', () => boostsStatus);
      await t.stubManager('appBoostsManager', 'getMyBoosts', () => ({_: 'premium.myBoosts', my_boosts: [], chats: [], users: []}));
      await t.stubManager('appStickersManager', 'getEmojiStickers', () => ({_: 'messages.allStickers', hash: '1', sets: [emojiSet]}));
      await t.stubManager('appStickersManager', 'getStickerSet', () => ({_: 'messages.stickerSet', set: emojiSet, packs: [], documents: []}));
      await t.open('AppGroupStickersTab', {chatId: groupId, isEmoji: true});
      const radio = document.querySelector('#column-right .sidebar-slider-item.active input[type="radio"]') as HTMLElement;
      if(!radio) throw new Error('no emoji pack radio');
      radio.click();
      await t.waitFor('.toast a');
      (document.querySelector('.toast a') as HTMLElement).click();
      await t.waitFor('.popup.active');
    }, {groupId: peers.groupId, emojiSet: groupStickers.emojiSet, boostsStatus: makeBoostsFixtures(peers.userId, peers.usernameUserId).status});
  }, OVERLAY_ROOTS);

  add('group-topic-create', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, groupId) => {
      await t.open('AppEditTopicTab', {peerId: -groupId});
    }, peers.groupId);
  });
  add('group-topic-edit-general', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, topic}) => {
      const {GENERAL_TOPIC_ID} = await t.appImport('/src/lib/appManagers/constants.ts');
      await t.stubManager('dialogsStorage', 'getForumTopic', () => ({...topic, id: GENERAL_TOPIC_ID}));
      await t.open('AppEditTopicTab', {peerId: -groupId, threadId: GENERAL_TOPIC_ID});
    }, {groupId: peers.groupId, topic: makeTopic(peers.groupId, peers.myId, 'General')});
  });

  const boostsFixtures = makeBoostsFixtures(peers.userId, peers.usernameUserId);
  const openPopulatedBoosts = async(s: Steps, switchGifts?: boolean) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t, {peerId, boostsFixtures, switchGifts}) => {
      await t.stubManager('appBoostsManager', 'getBoostsStatus', () => boostsFixtures.status);
      await t.stubManager('appBoostsManager', 'getBoostsList', ({gifts}: {gifts?: boolean}) =>
        gifts ? boostsFixtures.giftsBoostsList : boostsFixtures.boostsList
      );
      await t.open('/src/components/sidebarRight/tabs/boosts.tsx', peerId);
      if(switchGifts) {
        const tabs = document.querySelectorAll('#column-right .sidebar-slider-item.active .boosts-users-tab');
        if(tabs[1]) {
          (tabs[1] as HTMLElement).click();
          await t.sleep(400);
        }
      }
    }, {peerId: -peers.channelId, boostsFixtures, switchGifts});
  };
  add('channel-boosts-populated', (s) => openPopulatedBoosts(s, false));
  add('channel-boosts-gifts', (s) => openPopulatedBoosts(s, true));

  const exceptionUserIds = Array.from({length: 6}, (_, i) => peers.userIds[i] || (990100 + i));
  const exceptionParticipants = makeExceptionParticipants(peers.myId, exceptionUserIds);

  add('group-permissions-exceptions', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, exceptionParticipants, exceptionUserIds}) => {
      for(let i = 0; i < exceptionUserIds.length; ++i) {
        const uid = exceptionUserIds[i];
        if(!(window as any).apiManagerProxy.getUser(uid)) {
          await t.patchPeer(uid, {_: 'user', pFlags: {}, id: uid, first_name: `Member ${i + 1}`, photo: {_: 'userProfilePhotoEmpty'}});
        }
      }
      await t.patchPeer(-groupId, {default_banned_rights: {_: 'chatBannedRights', pFlags: {}, until_date: 0}});
      await t.patchFullPeer(-groupId, {slowmode_seconds: 60, boosts_unrestrict: undefined});
      await t.stubManager('appProfileManager', 'getChannelParticipants', () => ({
        _: 'channels.channelParticipants',
        count: exceptionParticipants.length,
        participants: exceptionParticipants,
        chats: [],
        users: []
      }));
      await t.open('AppGroupPermissionsTab', {chatId: groupId});
      await t.sleep(500);
    }, {groupId: peers.groupId, exceptionParticipants, exceptionUserIds});
  });

  add('group-permissions-paid-boosters', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, groupId) => {
      await t.patchFullPeer(-groupId, {slowmode_seconds: 60, boosts_unrestrict: undefined});
      await t.open('AppGroupPermissionsTab', {chatId: groupId});
    }, peers.groupId);
    await s.click('DoNotRestrictBoosters');
    await s.click('PaidMessages.ChargeForMessages');
  });

  add('group-permissions-unsaved', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, groupId) => {
      await t.open('AppGroupPermissionsTab', {chatId: groupId});
    }, peers.groupId);
    await s.click('PaidMessages.ChargeForMessages');
    await confirmUnsaved(s);
  });

  add('group-permissions-public-locked', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, groupId) => {
      await t.patchPeer(-groupId, {username: 'langshots_public'});
      await t.open('AppGroupPermissionsTab', {chatId: groupId});
    }, peers.groupId);
    await s.click('UserRestrictionsChangeInfo');
    await s.run((t) => t.waitFor('.toast'));
  }, OVERLAY_ROOTS);

  const openUserRestrictionsForever = async(s: Steps, locked = false) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, userId, myId, forever, locked}) => {
      if(locked) await t.patchPeer(-groupId, {default_banned_rights: {_: 'chatBannedRights', pFlags: {send_polls: true}, until_date: 0}});
      await t.open('AppUserPermissionsTab', {
        chatId: groupId,
        userId,
        participant: {
          _: 'channelParticipantBanned',
          pFlags: {},
          peer: {_: 'peerUser', user_id: userId},
          kicked_by: myId,
          date: Math.floor(Date.now() / 1000),
          banned_rights: {_: 'chatBannedRights', pFlags: {send_polls: true}, until_date: forever}
        }
      });
    }, {groupId: peers.groupId, userId: peers.userId, myId: peers.myId, forever: BANNED_RIGHTS_UNTIL_FOREVER, locked});
  };
  add('group-user-restrictions-locked', async(s) => {
    await openUserRestrictionsForever(s, true);
    await s.click('UserRestrictionsSendMedia');
    await s.click('UserRestrictionsSendPolls');
    await s.run((t) => t.waitFor('.toast'));
  }, OVERLAY_ROOTS);
  add('group-user-restrictions-duration-menu', async(s) => {
    await openUserRestrictionsForever(s);
    await s.click('UserPermissions.Duration');
  });
  add('group-user-restrictions-duration-custom', async(s) => {
    await openUserRestrictionsForever(s);
    await s.click('UserPermissions.Duration');
    await s.click('UserPermissions.Duration.Custom');
  });

  add('group-admin-rights-full-locked', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, myId}) => {
      await t.open('AppUserPermissionsTab', {
        chatId: groupId,
        userId: myId,
        editingAdmin: true,
        participant: {
          _: 'channelParticipantCreator',
          pFlags: {},
          user_id: myId,
          admin_rights: {_: 'chatAdminRights', pFlags: {change_info: true, delete_messages: true, ban_users: true, invite_users: true, pin_messages: true, add_admins: true}}
        }
      });
    }, {groupId: peers.groupId, myId: peers.myId});
    await s.click('EditAdminChangeGroupInfo');
    await s.run((t) => t.waitFor('.toast'));
  }, OVERLAY_ROOTS);

  add('group-admin-rights-readonly', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, usernameUserId, userId}) => {
      await t.patchPeer(-groupId, {pFlags: {creator: false}, admin_rights: {_: 'chatAdminRights', pFlags: {}}});
      await t.open('AppUserPermissionsTab', {
        chatId: groupId,
        userId: usernameUserId,
        editingAdmin: true,
        participant: {
          _: 'channelParticipantAdmin',
          pFlags: {can_edit: false},
          user_id: usernameUserId,
          promoted_by: userId,
          date: Math.floor(Date.now() / 1000),
          admin_rights: {_: 'chatAdminRights', pFlags: {change_info: true, delete_messages: true}}
        }
      });
    }, {groupId: peers.groupId, usernameUserId: peers.usernameUserId, userId: peers.userId});
  });

  add('group-admin-guard-bot', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, botId}) => {
      await t.patchPeer(botId, {pFlags: {bot: true, bot_guard: true}});
      await t.open('AppUserPermissionsTab', {
        chatId: groupId,
        userId: botId,
        editingAdmin: true,
        participant: {_: 'channelParticipant', pFlags: {}, user_id: botId, date: Math.floor(Date.now() / 1000)}
      });
    }, {groupId: peers.groupId, botId: peers.botId});
  });

  add('group-members-hide-and-menu', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, userId, myId}) => {
      await t.patchPeer(-groupId, {participants_count: 500});
      await t.stubManager('apiManager', 'getAppConfig', () => ({hidden_members_group_size_min: 100}));
      const res = {
        _: 'channels.channelParticipants',
        count: 2,
        participants: [
          {_: 'channelParticipantCreator', pFlags: {}, user_id: myId, rank: 'Founder', admin_rights: {_: 'chatAdminRights', pFlags: {}}},
          {_: 'channelParticipant', pFlags: {}, user_id: userId, date: Math.floor(Date.now() / 1000)}
        ],
        chats: [] as any[],
        users: [] as any[]
      };
      await t.stubParticipants(res);
      await t.open('AppChatMembersTab', groupId);
      const row = document.querySelector(`#column-right .sidebar-slider-item.active .chatlist-chat[data-peer-id="${userId}"]`);
      if(!row) throw new Error('no member row');
      await t.rightClick(row);
    }, {groupId: peers.groupId, userId: peers.userId, myId: peers.myId});
  });

  add('group-members-self-tag-menu', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, myId}) => {
      const res = {
        _: 'channels.channelParticipants',
        count: 1,
        participants: [
          {_: 'channelParticipantCreator', pFlags: {}, user_id: myId, rank: 'Founder', admin_rights: {_: 'chatAdminRights', pFlags: {}}}
        ],
        chats: [] as any[],
        users: [] as any[]
      };
      await t.stubParticipants(res);
      await t.open('AppChatMembersTab', groupId);
      const row = document.querySelector(`#column-right .sidebar-slider-item.active .chatlist-chat[data-peer-id="${myId}"]`);
      if(!row) throw new Error('no self member row');
      await t.rightClick(row);
    }, {groupId: peers.groupId, myId: peers.myId});
  });

  add('group-admins-list-menu', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, myId, usernameUserId}) => {
      const res = {
        _: 'channels.channelParticipants',
        count: 2,
        participants: [
          {_: 'channelParticipantCreator', pFlags: {}, user_id: myId, admin_rights: {_: 'chatAdminRights', pFlags: {}}},
          {
            _: 'channelParticipantAdmin',
            pFlags: {can_edit: true},
            user_id: usernameUserId,
            promoted_by: myId,
            date: Math.floor(Date.now() / 1000),
            admin_rights: {_: 'chatAdminRights', pFlags: {change_info: true, delete_messages: true}}
          }
        ],
        chats: [] as any[],
        users: [] as any[]
      };
      await t.stubParticipants(res);
      await t.open('AppChatAdministratorsTab', {chatId: groupId});
      const row = document.querySelector(`#column-right .sidebar-slider-item.active .chatlist-chat[data-peer-id="${usernameUserId}"]`);
      if(!row) throw new Error('no admin row');
      await t.rightClick(row);
    }, {groupId: peers.groupId, myId: peers.myId, usernameUserId: peers.usernameUserId});
  });

  add('group-admins-add-picker', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, groupId) => {
      await t.open('AppChatAdministratorsTab', {chatId: groupId});
      const btn = document.querySelector('#column-right .sidebar-slider-item.active .btn-circle.btn-corner') as HTMLElement;
      if(!btn) throw new Error('no add admin button');
      btn.click();
      await t.waitFor('.popup.active');
    }, peers.groupId);
  });

  add('group-removed-list', async(s) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, userId, myId}) => {
      const res = {
        _: 'channels.channelParticipants',
        count: 1,
        participants: [{
          _: 'channelParticipantBanned',
          pFlags: {left: true},
          peer: {_: 'peerUser', user_id: userId},
          kicked_by: myId,
          date: Math.floor(Date.now() / 1000),
          banned_rights: {_: 'chatBannedRights', pFlags: {view_messages: true}, until_date: 0}
        }],
        chats: [] as any[],
        users: [] as any[]
      };
      await t.stubParticipants(res);
      await t.open('AppRemovedUsersTab', {chatId: groupId});
    }, {groupId: peers.groupId, userId: peers.userId, myId: peers.myId});
  });

  const inviteFixtures = makeInviteLinkFixtures(peers.myId, peers.usernameUserId);
  const openRichInviteLinks = async(s: Steps, adminId?: number) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {groupId, inviteFixtures, adminId}) => {
      await t.stubManager('appChatInvitesManager', 'getExportedChatInvites', ({revoked}: {revoked?: boolean}) => ({
        _: 'messages.exportedChatInvites',
        count: revoked ? 1 : 6,
        invites: revoked ?
          [inviteFixtures.revoked] :
          [
            inviteFixtures.permanent,
            inviteFixtures.activePaid,
            inviteFixtures.activeUnusedLimit,
            inviteFixtures.activeUnusedOpen,
            inviteFixtures.expired,
            inviteFixtures.limitReached
          ],
        users: []
      }));
      await t.stubManager('appChatInvitesManager', 'getAdminsWithInvites', () => inviteFixtures.adminsWithInvites);
      await t.patchFullPeer(-groupId, {exported_invite: inviteFixtures.permanent});
      await t.open('AppChatInviteLinksTab', {chatId: groupId, adminId});
    }, {groupId: peers.groupId, inviteFixtures, adminId});
  };
  add('group-invite-links-rich', (s) => openRichInviteLinks(s));
  add('group-invite-links-active-menu', async(s) => {
    await openRichInviteLinks(s);
    await s.run(async(t) => {
      const row = document.querySelector('#column-right .sidebar-slider-item.active .is-link');
      if(!row) throw new Error('no active invite link row');
      await t.rightClick(row);
    });
  });
  add('group-invite-links-revoked-menu', async(s) => {
    await openRichInviteLinks(s);
    await s.run(async(t) => {
      const rows = [...document.querySelectorAll('#column-right .sidebar-slider-item.active .is-link')];
      const revoked = rows.find((el) => el.textContent?.includes('Old Link')) || rows[rows.length - 1];
      if(!revoked) throw new Error('no revoked invite link row');
      await t.rightClick(revoked);
    });
  });
  add('group-invite-links-by-admin', (s) => openRichInviteLinks(s, peers.usernameUserId));

  const openInviteLinkDetail = async(s: Steps, chatId: number, chatInvite: any) => {
    await profile(-chatId)(s);
    await s.run(async(t, {chatId, chatInvite, importers}) => {
      await t.stubManager('appChatInvitesManager', 'getChatInviteImporters', () => importers);
      await t.open('AppChatInviteLinkTab', {
        chatId,
        chatInvite,
        menuButtons: [],
        actions: {revokeLink: () => {}, deleteLink: () => {}, editLink: () => {}}
      });
    }, {
      chatId,
      chatInvite,
      importers: makeInviteImporters([peers.userId, peers.usernameUserId])
    });
  };
  add('channel-invite-link-detail-paid', (s) => openInviteLinkDetail(s, peers.channelId, inviteFixtures.activePaid));
  add('group-invite-link-detail-unused', (s) => openInviteLinkDetail(s, peers.groupId, inviteFixtures.activeUnusedLimit));
  add('group-invite-link-detail-expired', (s) => openInviteLinkDetail(s, peers.groupId, inviteFixtures.expired));
  add('group-invite-link-detail-limit', (s) => openInviteLinkDetail(s, peers.groupId, inviteFixtures.limitReached));
  add('channel-invite-link-edit-paid', async(s) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t, {channelId, invite}) => {
      await t.open('AppEditChatInviteLinkTab', {chatId: channelId, invite});
    }, {channelId: peers.channelId, invite: inviteFixtures.activePaid});
  });

  for(const [kind, chatId] of [['group', peers.groupId], ['channel', peers.channelId]] as const) {
    add(`${kind}-join-requests`, async(s) => {
      await profile(-chatId)(s);
      await s.run(async(t, {chatId, importers}) => {
        await t.stubManager('appChatInvitesManager', 'getChatInviteImporters', () => importers);
        await t.open('AppChatRequestsTab', chatId);
      }, {chatId, importers: makeInviteImporters([peers.userId, peers.usernameUserId])});
    });
  }

  for(const [item, users] of [['one', [peers.userId]], ['many', [peers.userId, peers.usernameUserId]]] as const) {
    add(`group-add-members-legacy-${item}`, async(s) => {
      await pickMembers(s, -peers.groupId, users, {legacy: true});
    });
  }

  const addMemberErrors: [string, number, string][] = [
    ['group-blacklisted', peers.groupId, 'USER_KICKED'],
    ['group-blocked', peers.groupId, 'YOU_BLOCKED_USER'],
    ['group-cant-bot', peers.groupId, 'BOTS_TOO_MUCH'],
    ['group-privacy', peers.groupId, 'USER_PRIVACY_RESTRICTED'],
    ['channel-cant-bot', peers.channelId, 'BOTS_TOO_MUCH'],
    ['channel-privacy', peers.channelId, 'USER_PRIVACY_RESTRICTED']
  ];
  for(const [name, chatId, errType] of addMemberErrors) {
    add(`add-members-error-${name}`, async(s) => {
      await pickMembers(s, -chatId, [peers.userId], {errType});
      await s.click('Add');
      await s.run((t) => t.waitFor('.toast'));
    }, OVERLAY_ROOTS);
  }

  const channelGiftFixtures = makeStarGiftFixtures(-peers.channelId, peers.userId);
  const stubGiftSticker = async(t: Toolbox, sticker: any) => {
    const proxy = (window as any).apiManagerProxy;
    const {THUMB_TYPE_FULL} = await t.appImport('/src/lib/appManagers/constants.ts');
    const {default: getThumbKey} = await t.appImport('/src/lib/storages/utils/thumbs/getThumbKey.ts');
    const key = getThumbKey(sticker);
    const thumbs = proxy.mirrors.thumbs;
    const prev = thumbs[key];
    thumbs[key] = {[THUMB_TYPE_FULL]: {url: '/assets/img/emoji/1f381.png', type: THUMB_TYPE_FULL, downloaded: sticker.size}};
    t.addCleanup(() => prev ? thumbs[key] = prev : delete thumbs[key]);
    await t.stubManager('appDocsManager', 'getDoc', (id) => id === sticker.id ? sticker : undefined);
  };
  const openGifts = async(s: Steps, peerId = -peers.channelId) => {
    const fixtures = peerId < 0 ? channelGiftFixtures : makeStarGiftFixtures(peerId, peers.usernameUserId);
    await s.run(stubGiftSticker, fixtures.gifts[0].sticker);
    await openSharedMedia(s, peerId, 'gifts', async(t, {peerId, fixtures}) => {
      await t.patchFullPeer(peerId, {stargifts_count: fixtures.gifts.length});
      await t.stubManager('appGiftsManager', 'getCollections', () => fixtures.collections);
      await t.stubManager('appGiftsManager', 'getProfileGifts', ({collectionId}) => {
        const gifts = fixtures.gifts.filter(({saved}) => !collectionId || saved.collection_id.includes(collectionId));
        return {gifts, count: gifts.length, next: '', collections: fixtures.collections, chatNotificationsEnabled: peerId < 0 ? true : undefined};
      });
      await t.stubManager('appGiftsManager', 'getPinnedGifts', () => [fixtures.gifts[0]]);
      await t.stubManager('appGiftsManager', 'getSavedGiftBySlug', (slug) => fixtures.gifts.find(({raw}) => raw.slug === slug));
      await t.stubManager('appGiftsManager', 'getGiftValue', () => null);
    }, {peerId, fixtures});
    await s.run((t) => t.waitFor('#column-right .sidebar-slider-item.active .gift-collection-chip'));
    await s.settle();
  };
  add('user-gifts', (s) => openGifts(s, peers.userId));
  add('user-gifts-menu', fromTab((s) => openGifts(s, peers.userId), 'MultiAccount.More'));
  add('channel-gifts-collections', (s) => openGifts(s));
  add('channel-gifts-more-menu-date', async(s) => {
    await openGifts(s);
    await s.click('MultiAccount.More');
  });
  add('channel-gifts-more-menu-value', async(s) => {
    await openGifts(s);
    await s.click('MultiAccount.More');
    await s.click('StarGiftSortByValue');
    await s.click('MultiAccount.More');
  });
  add('channel-gifts-collection-empty', async(s) => {
    await openGifts(s);
    await s.run(async(t) => {
      const chip = [...document.querySelectorAll('#column-right .gift-collection-chip')].find((el) => el.textContent?.includes('Rare')) as HTMLElement;
      if(!chip) throw new Error('no Rare collection chip');
      chip.click();
      await t.sleep(400);
    });
  });
  add('channel-gifts-collection-menu', async(s) => {
    await openGifts(s);
    await s.run(async(t) => {
      const chip = document.querySelector('#column-right .gift-collection-chip');
      if(!chip) throw new Error('no collection chip');
      await t.rightClick(chip);
    });
  });
  add('channel-gifts-collection-create', async(s) => {
    await openGifts(s);
    await s.click('MultiAccount.More');
    await s.click('StarGiftCollectionsAdd');
  });
  for(const [index, state] of ['pinned', 'unpinned'].entries()) {
    add(`channel-gifts-item-menu-${state}`, async(s) => {
      await openGifts(s);
      await s.run(async(t, index) => {
        const items = document.querySelectorAll('#column-right [role="button"][aria-label="Star Lantern"]');
        if(!items[index]) throw new Error('no gift item');
        await t.rightClick(items[index]);
      }, index);
    });
  }
  add('channel-gifts-item-info-tooltip', async(s) => {
    await openGifts(s);
    await s.run(async(t) => {
      const item = document.querySelector('#column-right [role="button"][aria-label="Star Lantern"]') as HTMLElement;
      if(!item) throw new Error('no gift item');
      item.click();
      await t.waitFor('.popup.active');
    });
    await s.page.locator('.popup-star-gift-info.active span[dir="ltr"]').filter({hasText: '%'}).first().click({timeout: 5000});
    await s.run((t) => t.waitFor('.tooltip'));
  }, OVERLAY_ROOTS);
  add('user-send-gift-badges', async(s) => {
    await profile(peers.usernameUserId)(s);
    await s.run(stubGiftSticker, channelGiftFixtures.listGifts[0].sticker);
    await s.run(async(t, {userId, listGifts}) => {
      await t.stubManager('appGiftsManager', 'getStarGiftOptions', () => listGifts);
      await t.stubManager('appGiftsManager', 'getPremiumGiftOptions', () => []);
      const {default: showSendGiftPopup} = await t.appImport('/src/components/popups/sendGift.tsx');
      await showSendGiftPopup({peerId: userId});
      await t.waitFor('.popup.active');
    }, {userId: peers.usernameUserId, listGifts: channelGiftFixtures.listGifts});
  });

  const setupCommunity = (opts: {joinedIds?: number[], requests?: any[], requestsLoaded?: boolean} = {}) => async(s: Steps) => {
    await profile(-peers.groupId)(s);
    await s.run(async(t, {communityId, fixture, opts}) => {
      // Synthetic peer for the 4th pending request (hidden, unknown requester)
      await t.patchPeer(-(t.peers.groupId + 99999), {
        _: 'channel',
        pFlags: {megagroup: true},
        id: t.peers.groupId + 99999,
        title: 'Secret Lab',
        photo: {_: 'chatPhotoEmpty'},
        date: Math.floor(Date.now() / 1000)
      });
      await t.installCommunity({
        communityId,
        community: fixture.community,
        communityFull: fixture.communityFull,
        requests: opts.requests,
        requestsLoaded: opts.requestsLoaded,
        joinedIds: opts.joinedIds
      });
    }, {communityId: SYNTHETIC_COMMUNITY_ID, fixture: communityFixture, opts});
  };
  add('community-add-group-empty', async(s) => {
    await setupCommunity({joinedIds: []})(s);
    await s.run((t, peerId) => t.open('AppAddGroupToCommunityTab', {peerId}), -peers.channelId);
  });
  add('community-add-group-list', async(s) => {
    await setupCommunity({joinedIds: [SYNTHETIC_COMMUNITY_ID]})(s);
    await s.run((t, peerId) => t.open('AppAddGroupToCommunityTab', {peerId}), -peers.groupId);
  });
  add('community-create', async(s) => {
    await setupCommunity()(s);
    await s.run((t, peerId) => t.open('AppCreateCommunityTab', {peerId}), -peers.groupId);
  });
  add('community-edit', async(s) => {
    await setupCommunity()(s);
    await s.run(async(t, {communityId, groupId, channelId}) => {
      // Omitting participants_count on linked peers exercises the plain "Group" and "Channel" fallback labels
      await t.patchPeer(-groupId, {participants_count: undefined});
      await t.patchPeer(-channelId, {participants_count: undefined});
      await t.open('AppEditCommunityTab', {communityId});
    }, {communityId: SYNTHETIC_COMMUNITY_ID, groupId: peers.groupId, channelId: peers.channelId});
  });
  add('community-add-chat', async(s) => {
    await setupCommunity()(s);
    await s.run((t, communityId) => t.open('AppAddChatToCommunityTab', {communityId}), SYNTHETIC_COMMUNITY_ID);
  });
  add('community-chat-settings', async(s) => {
    await setupCommunity()(s);
    await s.run((t, {communityId, peerId}) => t.open('AppCommunityChatSettingsTab', {
      communityId,
      peerId,
      mode: 'settings',
      initialVisibility: 'visible'
    }), {communityId: SYNTHETIC_COMMUNITY_ID, peerId: -peers.groupId});
  });
  for(const [kind, targetPeerId] of [['group', -peers.groupId], ['channel', -peers.channelId], ['bot', peers.botId]] as const) {
    add(`community-chat-added-${kind}`, async(s) => {
      await setupCommunity()(s);
      await s.run((t, {communityId, peerId}) => t.open('AppCommunityChatSettingsTab', {
        communityId,
        peerId,
        mode: 'add',
        initialVisibility: 'visible'
      }), {communityId: SYNTHETIC_COMMUNITY_ID, peerId: targetPeerId});
      await s.click('Community.AddTo');
      await s.run((t) => t.waitFor('.toast'));
    }, OVERLAY_ROOTS);
  }
  const openRequests = async(s: Steps) => {
    await setupCommunity({requests: communityFixture.requests, requestsLoaded: true})(s);
    await s.run((t, communityId) => t.open('AppCommunityPendingRequestsTab', {communityId}), SYNTHETIC_COMMUNITY_ID);
  };
  add('community-pending-requests', openRequests);
  for(const [action, key] of [['added', 'Add'], ['declined', 'Decline']] as const) {
    add(`community-pending-request-${action}`, async(s) => {
      await openRequests(s);
      await s.run(async(t, key) => {
        const buttons = document.querySelectorAll<HTMLButtonElement>('#column-right .sidebar-slider-item.active button.btn-control-small');
        const button = [...buttons].find((el) => window.__langMarks!.lookup(el).some((o) => o.key === key));
        if(!button) throw new Error(`Missing request action: ${key}`);
        button.click();
        await t.waitFor('.toast.is-visible');
      }, key);
    }, OVERLAY_ROOTS);
  }
  add('community-pending-requests-empty', async(s) => {
    await setupCommunity({requests: [], requestsLoaded: true})(s);
    await s.run((t, communityId) => t.open('AppCommunityPendingRequestsTab', {communityId}), SYNTHETIC_COMMUNITY_ID);
  });
  add('community-pending-requests-error', async(s) => {
    await setupCommunity({requests: [], requestsLoaded: false})(s);
    await s.run(async(t, communityId) => {
      await t.stubManager('appCommunitiesManager', 'getPeerLinkRequests', () => Promise.reject(new Error('NETWORK')));
      await t.open('AppCommunityPendingRequestsTab', {communityId});
    }, SYNTHETIC_COMMUNITY_ID);
  }, OVERLAY_ROOTS);
  add('community-admin-rights', async(s) => {
    await setupCommunity()(s);
    await s.run((t, {communityId, participantId, participant}) => t.open('AppUserPermissionsTab', {
      communityId,
      participantId,
      participant
    }), {communityId: SYNTHETIC_COMMUNITY_ID, participantId: peers.usernameUserId, participant: communityFixture.adminParticipant});
  });
  add('community-removed-users', async(s) => {
    await setupCommunity()(s);
    await s.run(async(t, communityId) => {
      const res = {
        _: 'channels.channelParticipants',
        count: 0,
        participants: [] as any[],
        chats: [] as any[],
        users: [] as any[]
      };
      await t.stubParticipants(res);
      await t.open('AppRemovedUsersTab', {communityId});
    }, SYNTHETIC_COMMUNITY_ID);
  });

  const msgStats = makeMessageStats();
  const storyStats = makeStoryStats();
  const statsMsg = makeStatsMessage(peers.channelId);
  const statsStory = makeStatsStory();
  const publicForwards = makePublicForwards(peers.channelId, peers.linkedChannelId);

  add('channel-statistics-post', async(s) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t, {chatId, msgStats, statsMsg, publicForwards}) => {
      await t.stubManager('appStatisticsManager', 'getMessageStats', () => ({stats: msgStats, dcId: 2}));
      await t.stubManager('appStatisticsManager', 'getMessagePublicForwards', () => publicForwards);
      await t.stubManager('appMessagesManager', 'reloadMessage', () => statsMsg);
      await t.stubManager('appMessagesManager', 'getMessageByPeer', () => statsMsg);
      await t.open('/src/components/sidebarRight/tabs/statistics.tsx', chatId, statsMsg.mid);
      await t.sleep(1500);
      const canvas = document.querySelector('#column-right .sidebar-slider-item.active .tchart--graph canvas');
      if(canvas) {
        const rect = canvas.getBoundingClientRect();
        canvas.dispatchEvent(new MouseEvent('mousemove', {
          bubbles: true,
          clientX: rect.left + rect.width * 0.5,
          clientY: rect.top + rect.height * 0.5
        }));
        await t.sleep(300);
      }
    }, {chatId: peers.channelId, msgStats, statsMsg, publicForwards});
  });

  add('channel-statistics-story', async(s) => {
    await profile(-peers.channelId)(s);
    await s.run(async(t, {chatId, storyStats, statsStory, publicForwards}) => {
      await t.stubManager('appStatisticsManager', 'getStoryStats', () => ({stats: storyStats, dcId: 2}));
      await t.stubManager('appStatisticsManager', 'getStoryPublicForwards', () => publicForwards);
      await t.stubManager('appStoriesManager', 'getStoryById', () => statsStory);
      await t.open('/src/components/sidebarRight/tabs/statistics.tsx', chatId, undefined, statsStory.id);
      await t.sleep(1500);
    }, {chatId: peers.channelId, storyStats, statsStory, publicForwards});
  });

  for(const empty of [false, true]) {
    add(`channel-statistics-poll${empty ? '-empty' : ''}`, async(s) => {
      await profile(-peers.channelId)(s);
      await s.run(async(t, {peerId, pollStats}) => {
        await t.stubManager('appStatisticsManager', 'getPollStats', () => ({stats: pollStats, dcId: 2}));
        await t.open('/src/components/sidebarRight/tabs/statistics.tsx', peerId, 101, undefined, 'poll');
        await t.sleep(1500);
      }, {peerId: -peers.channelId, pollStats: makePollStats(empty)});
    });
  }

  for(const quiz of [false, true]) {
    const pollFixture = makePollFixtures(peers.channelId, peers.userId, peers.usernameUserId, quiz);
    add(`channel-${quiz ? 'quiz' : 'poll'}-results`, async(s) => {
      await profile(-peers.channelId)(s);
      await s.run(async(t, pollFixture) => {
        await t.stubManager('appPollsManager', 'getPoll', () => pollFixture.poll);
        await t.stubManager('appPollsManager', 'getVotes', () => pollFixture.votesList);
        await t.open('/src/components/sidebarRight/tabs/pollResults.tsx', pollFixture.message);
      }, pollFixture);
    });
  }

  return screens.filter(({item}) => !ONLY || ONLY.some((pattern) =>
    pattern.endsWith('*') ? item.startsWith(pattern.slice(0, -1)) : item === pattern));
}

test.afterAll(() => {
  finishRun();
});

// Separate pages bound the renderer's memory on a full walk.
const isRecentActions = (item: string) => item.includes('-recent-actions-');
const isStats = (item: string) => item.includes('-statistics-') || item.endsWith('-results');
const isGiftsOrCommunity = (item: string) => item.startsWith('community-') || item.includes('-gifts') || item.includes('-gift-');
const isPermissionsOrLinks = (item: string) =>
  item.includes('-permissions-') || item.includes('-user-restrictions') || item.includes('-admin-') ||
  item.includes('-admins-') || item.includes('-members-') || item.includes('-removed-') ||
  item.includes('-invite-link') || item.includes('-join-requests') || item.includes('-add-members') ||
  item.includes('-invite-via-link');

const PARTS: [string, (item: string) => boolean][] = [
  ['profiles and editing', (item) => !isRecentActions(item) && !isStats(item) && !isGiftsOrCommunity(item) && !isPermissionsOrLinks(item)],
  ['permissions and links', (item) => !isRecentActions(item) && !isStats(item) && !isGiftsOrCommunity(item) && isPermissionsOrLinks(item)],
  ['gifts and communities', (item) => !isRecentActions(item) && !isStats(item) && isGiftsOrCommunity(item)],
  ['Recent Actions', isRecentActions],
  ['statistics', isStats]
];

// Expand prefix filters against the same catalog before signing in. Only the optional bot changes its item names.
const requestedItems = ONLY && makeScreens({
  groupId: 0, channelId: 0, linkedChannelId: 0, myId: 0, userId: 0, usernameUserId: 0, botId: 0, ownBotId: 1, userIds: []
}).map(({item}) => item);

function hasRequiredChats(item: string, {groupId, channelId}: Peers) {
  if(item.startsWith('community-') || item.includes('-edit-discussion-') || item.startsWith('group-edit-type-public-') ||
    item === 'group-edit-public-linked' || item === 'group-profile-verified-community') return !!groupId && !!channelId;
  if(item === 'group' || item.startsWith('group-') || item.startsWith('add-members-error-group-') ||
    item === 'shared-media-header-user-groups') return !!groupId;
  if(item === 'channel' || item.startsWith('channel-') || item.startsWith('add-members-error-channel-') ||
    item === 'shared-media-header-channel-similar' || item === 'shared-media-set-main-tab') return !!channelId;
  return true;
}

for(const [part, inPart] of PARTS) test(`Right column: ${part}`, async({page}, testInfo) => {
  const {width, height} = page.viewportSize()!;
  startRun({runner: 'profile', viewport: {name: testInfo.project.name, w: width, h: height}});
  test.skip(!!requestedItems && !requestedItems.some(inPart), 'no screen of this part is asked for');

  let peers!: Peers;
  const boot = async(page: Page) => {
    const marked = await bootApp(page);
    peers = await page.evaluate(installProfileHelpers);
    return marked;
  };
  const marked = await boot(page);
  console.log('LANGSHOTS peers', JSON.stringify(peers));

  const selected = makeScreens(peers).filter(({item}) => inPart(item));
  const screens = selected.filter(({item}) => hasRequiredChats(item, peers));
  if(screens.length < selected.length) {
    const missing = [!peers.groupId && 'group', !peers.channelId && 'channel'].filter(Boolean);
    console.log(`LANGSHOTS profile (${part}) skipped=${selected.length - screens.length}: missing creator-owned ${missing.join(', ')}`);
  }
  test.skip(!screens.length, 'no selected screen has its required peers');
  const {captured, failed, overlaid} = await walkScreens({
    page,
    testInfo,
    surface: 'profile',
    screens,
    makeSteps,
    roots: RIGHT_ROOTS,
    back: (page) => page.evaluate(() => (window as any).__langShotsProfile.back()),
    boot,
    marked
  });

  await testInfo.attach('langshots-profile.json', {body: JSON.stringify({captured, failed}, null, 2), contentType: 'application/json'});
  console.log(`LANGSHOTS profile (${part}) captured=${captured.length} failed=${failed.length}`);
  for(const line of failed) console.log('  ' + line);

  expect(overlaid, 'the dev server\'s error overlay kept screens from being photographed').toBe(false);
  expect(captured.length, 'the walk barely opened anything').toBeGreaterThan(screens.length / 2);
});
