import type {Page} from '@playwright/test';
import {CHAT_LIST_SEARCH_FIELD} from '../chatList.helpers';

export type ChatKind = 'user' | 'bot' | 'groupAdmin' | 'groupMember' | 'channelAdmin' | 'channelMember' | 'basicGroup' | 'forum' | 'saved';
export type MessageKind = 'ownText' | 'otherText' | 'channelPost' | 'photo' | 'video' | 'sticker' | 'voice' | 'poll' | 'webPage' | 'service' | 'dice';
export type Plan = {
  kinds: Partial<Record<ChatKind, PeerId>>,
  /** The kinds the chat list shows a row of */
  rows: Partial<Record<ChatKind, boolean>>,
  unread: Partial<Record<ChatKind, number>>,
  messages: Partial<Record<MessageKind, {peerId: PeerId, mid: number}>>,
  archive: boolean,
  users?: PeerId[]
};

export type Shot = {
  item: string,
  open: (page: Page) => Promise<void>,
  /** Puts the page back for the next screen; a throw reloads the page */
  close?: (page: Page) => Promise<void>
};

type PeerId = number;
type Obj = {[key: string]: any};

const ACTIVE_MENU = '.btn-menu.active';

declare global {
  interface Window {
    __chatUiMocks?: {
      installWriteGuards(): Promise<void>,
      cleanup(): Promise<void>,
      run(name: string, arg?: any): Promise<any>
    }
  }
}

/** Runs in the page: installs `window.__chatUiMocks` */
export const CHAT_UI_MOCK_HELPERS = () => {
  const w = window as any;
  const {appImport, sleep, stubManager, unstubManagers} = window.__langShotsApp!;
  const ACTIVE_MENU = '.btn-menu.active';
  // Above any real message, and below chat.app.spec.ts's 0x7f000000
  const FAKE_MID_BASE = 0x7e000000;
  const SEND_WHEN_ONLINE_TIMESTAMP = 0x7ffffffe;

  const EXTRA_WRITE_GUARDS: [string, string][] = [
    ['appAccountManager', 'confirmUnconfirmedAuthorization'],
    ['appAccountManager', 'resetAuthorization'],
    ['appBusinessManager', 'confirmBotConnection'],
    ['appBusinessManager', 'rejectBotConnection'],
    ['appBusinessManager', 'toggleConnectedBotPaused'],
    ['appBusinessManager', 'disablePeerConnectedBot'],
    ['appPromoManager', 'dismissSuggestion'],
    ['appProfileManager', 'hidePeerSettingsBar'],
    ['appProfileManager', 'unarchiveFromSettingsBar'],
    ['appProfileManager', 'toggleNoForwards'],
    ['appUsersManager', 'acceptContact'],
    ['appUsersManager', 'updateEmojiStatus'],
    ['appEmojiManager', 'deleteRecentEmoji'],
    ['appUsersManager', 'removeRecentSearch'],
    ['appUsersManager', 'toggleNoPaidMessagesException'],
    ['appMessagesManager', 'reportSpam'],
    ['appMessagesManager', 'editForumTopic'],
    ['appMessagesManager', 'deleteAllWelcomeMessages'],
    ['appMessagesManager', 'saveDefaultSendAs'],
    ['appMessagesManager', 'editMessage'],
    ['appMessagesManager', 'updateTodo'],
    ['appMessagesManager', 'rateTranscribedAudio'],
    ['appMessagesManager', 'deleteEphemeralMessage'],
    ['appMessagesManager', 'sendScheduledMessages'],
    ['appMessagesManager', 'deleteMessages'],
    ['appMessagesManager', 'pinMessage'],
    ['appMessagesManager', 'sendReaction'],
    ['appMessagesManager', 'updateFactCheck'],
    ['appMessagesManager', 'saveLogsMessage'],
    ['appMessagesManager', 'setTyping'],
    ['appReactionsManager', 'updateSavedReactionTag'],
    ['appPollsManager', 'deletePollAnswer'],
    ['appPollsManager', 'sendVote'],
    ['appChatsManager', 'leave'],
    ['appCommunitiesManager', 'toggleCollapsedInDialogs'],
    ['appThemesManager', 'setChatTheme'],
    ['appPrivacyManager', 'setAutoDeletePeriodFor'],
    ['appStickersManager', 'faveSticker'],
    ['appGifsManager', 'saveGif'],
    ['appSavedMusicManager', 'saveMusic'],
    ['dialogsStorage', 'markFolderAsRead'],
    ['filtersStorage', 'hideChatlistUpdates'],
    ['appStateManager', 'setByKey'],
    ['appStateManager', 'pushToState']
  ];

  const stubAckedManager = (name: string, method: string, fn: (...args: any[]) => any) =>
    stubManager(name, method, fn, {cached: true});

  const cleanups: (() => Promise<void> | void)[] = [];
  let nextMid = FAKE_MID_BASE;

  const importCore = async() => {
    const [
      {default: rootScope},
      {default: apiManagerProxy},
      {seedMirror},
      {joinDeepPath},
      {appState, setAppState},
      {useAppSettings},
      {useIsSidebarCollapsed}
    ] = await Promise.all([
      appImport('/src/lib/rootScope.ts'),
      appImport('/src/lib/apiManagerProxy.ts'),
      appImport('/src/components/popupSandbox/bootstrapState.ts'),
      appImport('/src/helpers/object/setDeepProperty.ts'),
      appImport('/src/stores/appState.ts'),
      appImport('/src/stores/appSettings.ts'),
      appImport('/src/stores/foldersSidebar.ts')
    ]);
    return {rootScope, apiManagerProxy, seedMirror, joinDeepPath, appState, setAppState, useAppSettings, useIsSidebarCollapsed};
  };
  let core: ReturnType<typeof importCore>;
  const loadCore = () => core ??= importCore();

  const installWriteGuards = async() => {
    unstubManagers();
    for(const [name, method] of EXTRA_WRITE_GUARDS) {
      await stubManager(name, method, () => undefined);
    }
    await stubManager('appMessagesManager', 'getMessageReactionsListAndReadParticipants', () => ({
      combined: [], readParticipantDates: [], reactionsCount: 0
    }));
  };

  const cleanup = async() => {
    await w.__chatUi.closeAll();
    while(cleanups.length) {
      await cleanups.pop()!();
    }
    await installWriteGuards();
  };

  const addCleanup = (fn: () => Promise<void> | void) => {
    cleanups.push(fn);
  };

  const setPremiumLocal = async(value: boolean) => {
    addCleanup(await window.__langShotsApp!.setPremium(value));
  };

  const enableRecommendations = async() => {
    await setPremiumLocal(false);
    const {apiManagerProxy} = await loadCore();
    const config = await apiManagerProxy.getAppConfig();
    apiManagerProxy.appConfig = {...config, premium_purchase_blocked: false};
    addCleanup(() => {
      apiManagerProxy.appConfig = config;
    });
  };

  const setAnimLevelLocal = async(level: 0 | 1 | 2) => {
    const {useAppSettings} = await loadCore();
    const [appSettings, setAppSettings] = useAppSettings();
    const prev = {...appSettings.liteMode};
    setAppSettings('liteMode', {
      animations: level === 0,
      motion: level === 1
    });
    addCleanup(() => {
      setAppSettings('liteMode', prev);
    });
  };

  const injectFakeMessages = async(drafts: Obj[], options: {peerId?: PeerId, noForward?: boolean} = {}) => {
    const {rootScope, apiManagerProxy, seedMirror} = await loadCore();
    const chat = w.appImManager.chat;
    const peerId: PeerId = options.peerId ?? chat.peerId;
    const now = Math.floor(Date.now() / 1000);
    const messages: Obj[] = drafts.map((draft, i) => {
      const mid = draft.mid ?? (nextMid += 1);
      const isService = draft._ === 'messageService' || !!draft.action;
      const base: Obj = {
        _: isService ? 'messageService' : 'message',
        id: mid,
        mid,
        peerId,
        peer_id: peerId > 0 ? {_: 'peerUser', user_id: peerId} : {_: 'peerChannel', channel_id: -peerId},
        date: draft.date ?? (now - (drafts.length - i) * 5),
        pFlags: {out: draft.out ?? true, ...draft.pFlags},
        ...(isService ? {action: draft.action} : {message: draft.message ?? '', totalEntities: draft.entities || []})
      };
      if(draft.fromId !== undefined) {
        base.fromId = draft.fromId;
        base.from_id = draft.fromId > 0 ? {_: 'peerUser', user_id: draft.fromId} : {_: 'peerChannel', channel_id: -draft.fromId};
      } else if(!peerId.isUser?.() && !draft.noFromId) {
        const fid = draft.out === false ? (draft.senderId ?? peerId) : rootScope.myId;
        base.fromId = fid;
        base.from_id = fid > 0 ? {_: 'peerUser', user_id: fid} : {_: 'peerChannel', channel_id: -fid};
      } else if(draft.out !== false) {
        base.fromId = rootScope.myId;
      } else {
        base.fromId = peerId;
      }
      return {...base, ...draft, id: mid, mid, peerId, pFlags: base.pFlags};
    });

    await seedAndStubMsgs(messages, apiManagerProxy.getHistoryMessagesStorage(peerId));
    for(const {media} of messages) {
      const doc = media?.document;
      if(!doc) continue;
      const file = ({audio: 'audio.mp3', voice: 'voice.ogg', gif: 'video.mp4', sticker: 'sticker.webp'} as Obj)[doc.type];
      if(!file) continue;
      const key = 'document' + doc.id;
      seedMirror('thumbs', key, {'': {type: '', downloaded: doc.size, url: '/src/tests/fixtures/ephemeralBot/media/' + file}});
      await stubManager('appDocsManager', 'getDoc', () => doc);
      addCleanup(() => seedMirror('thumbs', key, undefined));
    }
    await stubManager('appMessagesManager', 'getMessagesByGroupedId', () => undefined);
    await stubManager('appMessagesManager', 'fetchMessageReplyTo', () => undefined);
    await stubManager('appReactionsManager', 'getMessagesReactions', () => undefined);
    if(!options.noForward) {
      await stubManager('appMessagesManager', 'canForward', () => true);
      await stubManager('appMessagesManager', 'canDeleteMessage', () => true);
    }

    addCleanup(() => {
      rootScope.dispatchEventSingle('history_delete', {peerId, msgs: new Set(messages.map((m) => m.mid))});
    });
    for(const message of messages) {
      rootScope.dispatchEventSingle('history_multiappend', message);
    }
    const deadline = Date.now() + 12_000;
    while(!messages.every((m) => chat.bubbles.getBubble(peerId, m.mid)?.isConnected)) {
      if(Date.now() >= deadline) throw new Error('mock bubble did not render');
      await sleep(120);
    }
    await sleep(350);
    chat.bubbles.getBubble(peerId, messages[messages.length - 1].mid).scrollIntoView({block: 'center'});
    return messages;
  };

  const seedAndStubMsgs = async(msgs: Obj[], storageKey: string) => {
    const {apiManagerProxy, seedMirror, joinDeepPath} = await loadCore();
    const key = storageKey.endsWith('_history') ? apiManagerProxy.getGlobalHistoryMessagesStorage() : storageKey;
    for(const m of msgs) {
      const path = joinDeepPath(key, m.mid);
      seedMirror('messages', path, m);
      addCleanup(() => seedMirror('messages', path, undefined));
    }
    await stubManager('appMessagesManager', 'getMessageByPeer', (p: PeerId, mid: number) => apiManagerProxy.getMessageByPeer(p, mid));
    await stubManager('appMessagesManager', 'getMessageFromStorage', (k: any, mid: number) => apiManagerProxy.getMessageFromStorage(k, mid));
  };

  const stubPinnedHistory = async(mid: number) => {
    await stubAckedManager('appMessagesManager', 'getPinnedMessage', () => ({maxId: mid, count: 1}));
    await stubAckedManager('appMessagesManager', 'getHistory', () => ({
      history: [mid], count: 1, offsetIdOffset: 0, isEnd: {top: true, bottom: true, both: true}
    }));
  };

  /** Dispatches a synthetic right-click (`contextmenu`) on an element without losing DOM selection */
  const dispatchContextMenu = (target: Element, rectOverride?: DOMRect) => {
    const rect = rectOverride || target.getBoundingClientRect();
    const x = Math.max(20, Math.min(window.innerWidth - 20, rect.left + Math.min(rect.width / 2, 24)));
    const y = Math.max(20, Math.min(window.innerHeight - 20, rect.top + Math.min(rect.height / 2, 16)));
    target.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      view: window,
      clientX: x,
      clientY: y,
      button: 2
    }));
  };

  const makeMockDoc = (id: string, type: string, extra: Obj = {}): Obj => ({
    _: 'document',
    pFlags: {},
    id,
    access_hash: '0',
    file_reference: [] as number[],
    date: Math.floor(Date.now() / 1000) - 60,
    mime_type: type === 'voice' ? 'audio/ogg' : type === 'audio' ? 'audio/mpeg' : type === 'gif' ? 'video/mp4' : 'application/pdf',
    size: 4096,
    dc_id: 2,
    attributes: [],
    type,
    ...extra
  });

  const makeCustomEmojiDoc = (id: string, setId: string): Obj => ({
    _: 'document',
    id,
    access_hash: '0',
    file_reference: [] as number[],
    date: Math.floor(Date.now() / 1000),
    mime_type: 'image/webp',
    size: 2048,
    dc_id: 2,
    type: 'sticker',
    sticker: 1,
    w: 512,
    h: 512,
    stickerSetInput: {_: 'inputStickerSetID', id: setId, access_hash: '0'},
    attributes: [
      {_: 'documentAttributeImageSize', w: 512, h: 512},
      {_: 'documentAttributeCustomEmoji', pFlags: {}, alt: '✨', stickerset: {_: 'inputStickerSetID', id: setId, access_hash: '0'}}
    ]
  });

  const stubEmojiPack = async(title: string, shortName: string) => {
    const doc1 = makeCustomEmojiDoc('5368324170671202286', '1001');
    const doc2 = makeCustomEmojiDoc('5368324170671202287', '1002');
    const documents = (ids: string[]) => ids.map((id) => id === doc2.id ? doc2 : doc1);
    await stubManager('appEmojiManager', 'getCachedCustomEmojiDocuments', documents);
    await stubManager('appEmojiManager', 'getCustomEmojiDocuments', documents);
    await stubAckedManager('appStickersManager', 'getStickerSet', () => ({
      _: 'messages.stickerSet',
      set: {_: 'stickerSet', id: '1001', access_hash: '0', title, short_name: shortName, count: 10, hash: 0, pFlags: {emojis: true}},
      packs: [],
      documents: [doc1]
    }));
    return {doc1, doc2};
  };

  // The test DC has no animated folder emoji. Give the sticker wrapper the bundled still.
  const hideDialogs = () => {
    const mgr = w.appDialogsManager;
    const list = mgr.xd.sortedList;
    const original = list.itemsLength;
    const chatList = mgr.chatList as HTMLElement;
    const display = chatList?.style.display;
    list.itemsLength = () => 0;
    if(chatList) chatList.style.display = 'none';
    mgr.checkIfPlaceholderNeeded();
    return () => {
      list.itemsLength = original;
      if(chatList) chatList.style.display = display;
    };
  };

  const stubFolderEmoji = async() => {
    const {seedMirror} = await loadCore();
    const doc = makeMockDoc('9000099', 'sticker', {mime_type: 'image/webp', sticker: 1, w: 128, h: 128, pFlags: {}});
    seedMirror('thumbs', 'document' + doc.id, {'': {type: '', downloaded: doc.size, url: '/assets/img/emoji/1f4c2.png'}});
    addCleanup(() => seedMirror('thumbs', 'document' + doc.id, undefined));
    await stubManager('appStickersManager', 'getAnimatedEmojiSticker', () => doc);
  };

  const handlers: Record<string, (arg?: any) => Promise<any>> = {
    async recentStatusEmoji() {
      const {rootScope, seedMirror} = await loadCore();
      await setPremiumLocal(true);
      const {doc1} = await stubEmojiPack('Animated Sparkles', 'sparkles');
      const key = 'document' + doc1.id;
      seedMirror('thumbs', key, {'': {type: '', downloaded: doc1.size, url: '/assets/img/emoji/2728.png'}});
      await stubManager('appDocsManager', 'getDoc', (id: DocId) => id === doc1.id ? doc1 : undefined);
      const emoji = {emoji: '✨', docId: doc1.id};
      rootScope.dispatchEventSingle('emoji_recent', {emoji});
      addCleanup(() => {
        rootScope.dispatchEventSingle('emoji_recent', {emoji, deleted: true});
        seedMirror('thumbs', key, undefined);
      });
      return doc1.id;
    },

    async moveToPip() {
      // The More menu chooses its PiP action when the submenu opens.
      const {moveAppToWindow, moveAppBack} = await appImport('/src/components/clientPip.tsx');
      const frame = document.createElement('iframe');
      frame.id = 'langshots-pip';
      frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;border:0;z-index:2147483647';
      document.body.append(frame);
      const toolbox = window.__langShotsApp;
      const scan = toolbox!.scan;
      addCleanup(() => {
        toolbox!.scan = scan;
        moveAppBack();
        frame.remove();
      });
      if(!moveAppToWindow(frame.contentWindow)) throw new Error('could not move the client to PiP');
      toolbox!.scan = () => window.__langMarks!.scan(frame.contentDocument!.body);
    },

    async setCollapsed(collapsed: boolean) {
      const {useIsSidebarCollapsed} = await loadCore();
      const [was, set] = useIsSidebarCollapsed();
      const prev = was();
      set(collapsed);
      w.appSidebarLeft.sidebarEl.classList.toggle('is-collapsed', collapsed);
      w.appSidebarLeft.onCollapsedChange?.(false);
      addCleanup(() => {
        set(prev);
        w.appSidebarLeft.sidebarEl.classList.toggle('is-collapsed', prev);
        w.appSidebarLeft.onCollapsedChange?.(false);
      });
    },

    async triggerPwaAndAnim(level: 0 | 1) {
      await setAnimLevelLocal(level);
      const ev: any = new Event('beforeinstallprompt');
      ev.prompt = () => {};
      ev.userChoice = Promise.resolve({outcome: 'dismissed'});
      window.dispatchEvent(ev);
    },

    async showAccountsLimit() {
      const {default: showAccountsLimitPopup} = await appImport('/src/components/sidebarLeft/accountsLimitPopup.tsx');
      showAccountsLimitPopup();
    },

    async showHeaderExtras() {
      const {rootScope} = await loadCore();
      await setPremiumLocal(true);
      rootScope.dispatchEventSingle('toggle_using_passcode', true);
      addCleanup(() => {
        rootScope.dispatchEventSingle('toggle_using_passcode', false);
      });
    },

    async hideArchiveSetting() {
      const {useAppSettings} = await loadCore();
      const [appSettings, setAppSettings] = useAppSettings();
      const prev = appSettings.showArchiveInChatList;
      setAppSettings('showArchiveInChatList', false);
      const {AppArchivedTab} = await appImport('/src/components/solidJsTabs/tabs.ts');
      const tab = w.appSidebarLeft.createTab(AppArchivedTab);
      tab.open();
      addCleanup(() => {
        setAppSettings('showArchiveInChatList', prev);
        w.appSidebarLeft.closeAllTabs();
      });
      await sleep(500);
      const btn = tab.header?.querySelector('.btn-menu-toggle') as HTMLElement;
      btn?.click();
    },

    async showNewAuth({action}: {action?: 'confirm' | 'deny'} = {}) {
      const {rootScope} = await loadCore();
      const auth = {
        hash: '999999999',
        date: Math.floor(Date.now() / 1000) - 60,
        device: 'Telegram Desktop',
        location: 'Berlin, Germany'
      };
      await stubManager('appAccountManager', 'confirmUnconfirmedAuthorization', () => true);
      await stubManager('appAccountManager', 'resetAuthorization', () => true);
      rootScope.dispatchEventSingle('unconfirmed_authorizations_update', [auth]);
      addCleanup(() => {
        rootScope.dispatchEventSingle('unconfirmed_authorizations_update', []);
      });
      await sleep(300);
      if(action) {
        const key = action === 'confirm' ? 'UnconfirmedAuthConfirm' : 'UnconfirmedAuthDeny';
        const pt = window.__langShotsApp!.locate(key, ['#column-left']);
        if(pt) {
          const btn = document.elementFromPoint(pt.x, pt.y)?.closest('button') as HTMLElement;
          btn?.click();
        }
      }
    },

    async showBotReview({botPeerId, withLocation}: {botPeerId: PeerId, withLocation: boolean}) {
      const {rootScope} = await loadCore();
      rootScope.dispatchEventSingle('bot_connection_reviews_update', [{
        botId: botPeerId.toUserId(),
        device: withLocation ? 'Telegram iOS' : undefined,
        location: withLocation ? 'London, UK' : undefined
      }]);
      addCleanup(() => {
        rootScope.dispatchEventSingle('bot_connection_reviews_update', []);
      });
    },

    async showFrozenSuggestion() {
      const {appState, setAppState} = await loadCore();
      const prev = appState.appConfig.freeze_since_date;
      setAppState('appConfig', 'freeze_since_date', Math.floor(Date.now() / 1000) - 3600);
      addCleanup(() => {
        setAppState('appConfig', 'freeze_since_date', prev);
      });
    },

    async showPromoSuggestion(key: string) {
      const {rootScope, useAppSettings} = await loadCore();
      const [appSettings, setAppSettings] = useAppSettings();
      const prevSuggested = appSettings.notifications?.suggested;
      setAppSettings('notifications', 'suggested', true);
      rootScope.dispatchEventSingle('promo_data_update', {
        pendingSuggestions: [key],
        dismissedSuggestions: []
      });
      addCleanup(() => {
        setAppSettings('notifications', 'suggested', prevSuggested);
        rootScope.dispatchEventSingle('promo_data_update', {
          pendingSuggestions: [],
          dismissedSuggestions: []
        });
      });
    },

    async showBirthdayContacts({users, openPicker}: {users: PeerId[], openPicker?: boolean}) {
      const {rootScope, appState, setAppState, useAppSettings} = await loadCore();
      const [appSettings, setAppSettings] = useAppSettings();
      const prevSuggested = appSettings.notifications?.suggested;
      setAppSettings('notifications', 'suggested', true);
      const u1 = users[0];
      const u2 = users[1] ?? u1;
      const u3 = users[2] ?? u2;
      const u4 = users[3] ?? u3;
      const state = users.length === 1 ? {
        contacts: [{peerId: u1, birthday: {_: 'birthday', day: 1, month: 1}}],
        today: [{peerId: u1, birthday: {_: 'birthday', day: 1, month: 1}}],
        yesterday: [],
        tomorrow: []
      } : {
        contacts: [
          {peerId: u1, birthday: {_: 'birthday', day: 1, month: 1}},
          {peerId: u2, birthday: {_: 'birthday', day: 1, month: 1}},
          {peerId: u3, birthday: {_: 'birthday', day: 31, month: 12}},
          {peerId: u4, birthday: {_: 'birthday', day: 2, month: 1}}
        ],
        today: [{peerId: u1, birthday: {_: 'birthday', day: 1, month: 1}}, {peerId: u2, birthday: {_: 'birthday', day: 1, month: 1}}],
        yesterday: [{peerId: u3, birthday: {_: 'birthday', day: 31, month: 12}}],
        tomorrow: [{peerId: u4, birthday: {_: 'birthday', day: 2, month: 1}}]
      };
      await stubManager('appPromoManager', 'getContactBirthdays', () => state);
      rootScope.dispatchEventSingle('promo_data_update', {
        pendingSuggestions: [],
        dismissedSuggestions: []
      });
      const prevBlocked = appState.appConfig.premium_purchase_blocked;
      setAppState('appConfig', 'premium_purchase_blocked', true);
      await sleep(50);
      setAppState('appConfig', 'premium_purchase_blocked', false);
      addCleanup(async() => {
        await stubManager('appPromoManager', 'getContactBirthdays', () => ({contacts: [], today: [], yesterday: [], tomorrow: []}));
        setAppState('appConfig', 'premium_purchase_blocked', true);
        await sleep(30);
        setAppState('appConfig', 'premium_purchase_blocked', prevBlocked);
        setAppSettings('notifications', 'suggested', prevSuggested);
      });
      await sleep(600);
      if(openPicker) {
        const pt = window.__langShotsApp!.locate('Suggestion.BirthdayContacts.Multiple', ['#column-left']);
        if(pt) {
          const el = document.elementFromPoint(pt.x, pt.y)?.closest('.row, [class*="suggestion"]') as HTMLElement;
          el?.click();
        }
      }
    },

    async showConnectionStatus(mode: 'waiting' | 'reconnecting' | 'reconnect-in' | 'updating') {
      const {rootScope} = await loadCore();
      const baseDcId = await rootScope.managers.apiManager.getBaseDcId();
      const key = 'NET-' + (baseDcId || 2);
      if(mode === 'waiting') {
        // A fresh indicator has not yet connected. Reuse its state transition without subscribing a second one.
        const {default: ConnectionStatus} = await appImport('/src/components/connectionStatus.ts');
        const status = new ConnectionStatus();
        status.log = () => {};
        status.inputSearch = w.appSidebarLeft.inputSearch;
        status.announcement = document.createElement('span');
        status.connecting = true;
        status.setState();
        addCleanup(() => {
          status.connecting = false;
          status.setState();
        });
        await sleep(650);
        return;
      }
      if(mode === 'updating') {
        rootScope.dispatchEventSingle('state_synchronizing', baseDcId || 2);
        addCleanup(() => {
          rootScope.dispatchEventSingle('state_synchronized', baseDcId || 2);
        });
        await sleep(600);
        return;
      }
      const statusObj: Obj = {
        status: 1,
        ...(mode === 'reconnect-in' ? {retryAt: Date.now() + 25_000} : {})
      };
      await stubManager('rootScope', 'getConnectionStatus', () => ({[key]: statusObj}));
      await stubManager('apiUpdatesManager', 'forceGetDifference', () => undefined);
      rootScope.dispatchEventSingle('connection_status_change', {_: 'networkerStatus', name: key, status: 1});
      addCleanup(async() => {
        await stubManager('rootScope', 'getConnectionStatus', () => ({[key]: {status: 0}}));
        rootScope.dispatchEventSingle('connection_status_change', {_: 'networkerStatus', name: key, status: 0});
      });
      await sleep(600);
    },

    async showUnreadOnlyEmpty() {
      const mgr = w.appDialogsManager;
      await stubFolderEmoji();
      await stubManager('dialogsStorage', 'getDialogs', () => ({dialogs: [], isEnd: true, count: 0}));
      await mgr.setUnreadOnly(true);
      await sleep(400);
      const restore = hideDialogs();
      addCleanup(async() => {
        restore();
        await installWriteGuards();
        await mgr.setUnreadOnly(false);
        mgr.checkIfPlaceholderNeeded();
        await sleep(400);
      });
    },

    async addFakeFolder({id, title, shared, peerId, select, openNotificationMenu}: {
      id: number,
      title: string,
      shared?: boolean,
      peerId?: PeerId,
      select?: boolean,
      openNotificationMenu?: boolean
    }) {
      const {rootScope} = await loadCore();
      const filter: Obj = shared ? {
        _: 'dialogFilterChatlist',
        pFlags: {has_my_invites: true},
        id,
        title: {_: 'textWithEntities', text: title, entities: []},
        include_peers: peerId ? [peerId > 0 ? {_: 'inputPeerUser', user_id: peerId, access_hash: '0'} : {_: 'inputPeerChannel', channel_id: -peerId, access_hash: '0'}] : [],
        localId: id
      } : {
        _: 'dialogFilter',
        pFlags: {},
        id,
        title: {_: 'textWithEntities', text: title, entities: []},
        pinned_peers: [],
        include_peers: [],
        exclude_peers: [],
        localId: id
      };

      const prevFilters = await rootScope.managers.filtersStorage.getDialogFilters();
      await stubManager('filtersStorage', 'getDialogFilters', () => [...prevFilters, filter]);
      await stubManager('filtersStorage', 'isFilterIdAvailable', () => true);
      await stubManager('filtersStorage', 'getFilter', (fid: number) => fid === id ? filter : prevFilters.find((f: any) => f.id === fid));
      if(shared && peerId) {
        await stubManager('filtersStorage', 'getChatlistUpdates', () => ({
          _: 'chatlists.chatlistUpdates',
          missing_peers: [peerId > 0 ? {_: 'peerUser', user_id: peerId} : {_: 'peerChannel', channel_id: -peerId}],
          chats: [],
          users: []
        }));
      }

      rootScope.dispatchEventSingle('filter_update', filter);
      addCleanup(async() => {
        await installWriteGuards();
        if(w.appDialogsManager.filterId === id) {
          w.appDialogsManager.foldersSlider(0, false);
          await sleep(400);
        }
        rootScope.dispatchEventSingle('filter_delete', filter);
        await sleep(400);
      });
      await sleep(300);
      if(select) {
        await stubFolderEmoji();
        await stubManager('dialogsStorage', 'getDialogs', () => ({dialogs: [], isEnd: true, count: 0}));
        const {default: useFolders} = await appImport('/src/stores/folders.ts');
        const index = useFolders().getFolderIndex(id);
        if(index < 0) throw new Error('folder not mounted');
        w.appDialogsManager.foldersSlider(index, false);
        await sleep(900);
        if(openNotificationMenu) {
          const notif = w.appDialogsManager.filtersRendered[id].topNotificationContainer?.querySelector('.chatlist-top-notification');
          if(notif) dispatchContextMenu(notif);
        }
      }
    },

    async showMainEmptyPlaceholder(withContacts: boolean) {
      const mgr = w.appDialogsManager;
      const prevPromise = mgr.updateContactsLengthPromise;
      mgr.updateContactsLengthPromise = undefined;
      await stubManager('appUsersManager', 'getContacts', () => withContacts ? [1, 2, 3] : []);
      const restore = hideDialogs();
      addCleanup(() => {
        restore();
        mgr.checkIfPlaceholderNeeded();
        mgr.updateContactsLengthPromise = prevPromise;
      });
      await sleep(500);
    },

    async showSpecialRowBadges({peerId, botId}: {peerId: PeerId, botId: PeerId}) {
      const row = document.querySelector(`#column-left .chatlist-chat[data-peer-id="${peerId}"]`) as any;
      if(!row) throw new Error('row not found');
      const dialogElement = row.dialogElement;
      if(dialogElement) {
        dialogElement.createGramBadge();
        dialogElement.dom.gramBadge?.classList.add('is-visible');
        addCleanup(() => {
          dialogElement.dom.gramBadge?.remove();
          dialogElement.dom.gramBadge = undefined;
        });
      }
      if(botId) {
        const {apiManagerProxy, seedMirror, rootScope} = await loadCore();
        const bot = structuredClone(apiManagerProxy.getPeer(botId));
        const dialog = await rootScope.managers.dialogsStorage.getDialogOnly(botId);
        seedMirror('peers', String(botId), {...bot, pFlags: {...bot.pFlags, bot_forum_view: true}});
        addCleanup(async() => {
          seedMirror('peers', String(botId), bot);
          await w.appDialogsManager.setLastMessageN({dialog});
        });
        await w.appDialogsManager.setLastMessageN({dialog: {...dialog, draft: undefined, topMessage: undefined, top_message: 0}});
      }
    },

    async stubUnreadDialog() {
      await stubManager('appMessagesManager', 'isDialogUnread', () => true);
    },

    async openRecentSearchWithPeer(peerId: PeerId) {
      const {appState, setAppState} = await loadCore();
      const prev = [...(appState.recentSearch || [])];
      setAppState('recentSearch', [peerId]);
      addCleanup(() => {
        setAppState('recentSearch', prev);
      });
    },

    async openForumTopicsForMenu(forumPeerId: PeerId) {
      await stubManager('appChatsManager', 'hasRights', () => true);
      const dialog = await w.rootScope.managers.dialogsStorage.getDialogOnly(forumPeerId);
      await stubManager('dialogsStorage', 'getDialogOnly', () => ({...dialog, pFlags: {...dialog.pFlags, view_forum_as_messages: false}}));
      const topic = {
          _: 'forumTopic',
          pFlags: {},
          id: 2,
          date: Math.floor(Date.now() / 1000),
          title: 'General Discussion',
          icon_color: 0x6fb9f0,
          top_message: 0,
          read_inbox_max_id: 0,
          read_outbox_max_id: 0,
          unread_count: 0,
          unread_mentions_count: 0,
          unread_reactions_count: 0,
          from_id: {_: 'peerUser', user_id: w.rootScope.myId},
          notify_settings: {_: 'peerNotifySettings', pFlags: {}},
          peerId: forumPeerId,
          index: 1
      };
      await stubManager('dialogsStorage', 'getDialogs', () => ({dialogs: [topic], count: 1, isEnd: true}));
      await stubManager('dialogsStorage', 'getAnyDialog', () => topic);
      await stubManager('dialogsStorage', 'canManageTopic', () => true);
      await w.appDialogsManager.toggleForumTabByPeerId(forumPeerId, true);
      addCleanup(() => {
        w.appDialogsManager.toggleForumTab();
      });
      const deadline = Date.now() + 10_000;
      while(Date.now() < deadline) {
        const row = document.querySelector('.topics-container .chatlist-chat[data-thread-id]');
        if(row) {
          dispatchContextMenu(row);
          return;
        }
        await sleep(150);
      }
      throw new Error('no topic row in topics-container');
    },

    async prepareMonoforumMenu(peerId: PeerId) {
      await stubManager('appPeersManager', 'getDeleteButtonText', () => 'ChatList.Context.LeaveMonoforum');
      await stubManager('appPeersManager', 'isMonoforum', (p: PeerId) => p === peerId);
    },

    async prepareCommunityMenu(groupPeerId: PeerId) {
      const {apiManagerProxy} = await loadCore();
      const row = document.querySelector(`#column-left .chatlist-chat[data-peer-id="${groupPeerId}"]`) as HTMLElement;
      if(!row) throw new Error('group row not found');
      const chatId = groupPeerId.toChatId();
      row.dataset.communityId = String(chatId);
      const origGetCommunityDialog = apiManagerProxy.getCommunityDialog.bind(apiManagerProxy);
      apiManagerProxy.getCommunityDialog = (id: any) => id === chatId ? {
        _: 'communityDialog',
        peerId: groupPeerId,
        communityId: chatId,
        unreadCount: 1,
        unreadMarked: false,
        pFlags: {}
      } : origGetCommunityDialog(id);
      addCleanup(() => {
        delete row.dataset.communityId;
        apiManagerProxy.getCommunityDialog = origGetCommunityDialog;
      });
    },

    async openGlobalSearchTab({type, query}: {type?: string, query?: string} = {}) {
      const sidebar = w.appSidebarLeft;
      if(type === 'channels') {
        const {rootScope} = await loadCore();
        const dialogs = await rootScope.managers.dialogsStorage.getCachedDialogs();
        const channels = dialogs.filter((d: Obj) => w.apiManagerProxy.getPeer(d.peerId)?.pFlags?.broadcast);
        await stubManager('dialogsStorage', 'getCachedDialogs', () => channels);
        await stubManager('appChatsManager', 'getChannelRecommendations', () => ({chats: []}));
      }
      const search = sidebar.initSearch();
      search.open();
      await sleep(400);
      if(type) {
        const idx = sidebar.searchSuper.mediaTabs.findIndex((t: any) => t.type === type);
        if(idx < 0) throw new Error(`Missing search tab: ${type}`);
        sidebar.searchSuper.selectTab(idx);
        await sleep(400);
      }
      if(query !== undefined) {
        w.appSidebarLeft.inputSearch.value = query;
        w.appSidebarLeft.inputSearch.onChange?.(query);
      }
    },

    async openArchiveSearch() {
      await w.appSidebarLeft.openArchiveSearch();
      addCleanup(() => {
        w.appSidebarLeft.closeSearch?.();
      });
    },

    async stubAppsSearch({botPeerId, userPeerId}: {botPeerId: PeerId, userPeerId: PeerId}) {
      const {apiManagerProxy, seedMirror} = await loadCore();
      const bot = structuredClone(apiManagerProxy.getUser(botPeerId.toUserId()));
      const user = structuredClone(apiManagerProxy.getUser(userPeerId.toUserId()));
      const botWithUsers = {_: 'user', id: bot.id, first_name: 'Travel Planner', pFlags: {bot: true}, bot_active_users: 42000};
      const botUnknown = {_: 'user', id: user.id, first_name: 'Daily Quiz', pFlags: {bot: true}};
      seedMirror('peers', String(bot.id), botWithUsers);
      seedMirror('peers', String(user.id), botUnknown);
      await stubManager('appPeersManager', 'getPeer', (id: PeerId) => apiManagerProxy.getPeer(id));
      await stubManager('appPeersManager', 'getPeerUsername', (id: PeerId) => apiManagerProxy.getPeer(id)?.username);
      await stubManager('appUsersManager', 'getTopPeers', (type: string) => type === 'bots_app' ? [botWithUsers] : []);
      await stubManager('appAttachMenuBotsManager', 'getPopularAppBots', () => ({nextOffset: '', userIds: [user.id]}));
      addCleanup(() => {
        seedMirror('peers', String(bot.id), bot);
        seedMirror('peers', String(user.id), user);
      });
    },

    async stubSponsoredPeerSearch(channelPeerId: PeerId) {
      await stubManager('appUsersManager', 'searchContacts', () => ({my_results: [], results: []}));
      await stubManager('appMessagesManager', 'getHistory', () => ({
        history: [], messages: [], count: 0, isEnd: {top: true, bottom: true, both: true}
      }));
      await stubManager('appChatsManager', 'getSponsoredPeers', () => [{
        _: 'sponsoredPeer',
        random_id: new Uint8Array([1, 2, 3]),
        peer: channelPeerId,
        sponsor_info: 'Sponsored'
      }]);
    },

    async stubPostsFlood({premium, limited}: {premium: boolean, limited: boolean}) {
      await setPremiumLocal(premium);
      const now = Math.floor(Date.now() / 1000);
      await stubManager('appMessagesManager', 'checkSearchPostsFlood', () => ({
        _: 'searchPostsFlood',
        pFlags: {},
        total_daily: 10,
        remains: limited ? 0 : 10,
        wait_till: limited ? now + 3600 : 0,
        stars_amount: 10
      }));
      await stubManager('appMessagesManager', 'getHistory', () => ({
        history: [], messages: [], count: 0, isEnd: {top: true, bottom: true, both: true}
      }));
    },

    async openProfileSimilar({peerId, isBots, channelPeerIds, botPeerIds}: {
      peerId: PeerId,
      isBots: boolean,
      channelPeerIds: PeerId[],
      botPeerIds: PeerId[]
    }) {
      const {apiManagerProxy, seedMirror} = await loadCore();
      await enableRecommendations();
      await stubManager('apiManager', 'getLimit', () => 10);
      if(isBots) {
        const id = botPeerIds[0];
        const original = structuredClone(apiManagerProxy.getPeer(id));
        const bot = {_: 'user', id, first_name: 'Travel Planner', username: 'travel_planner_bot', pFlags: {bot: true}, bot_active_users: 42000};
        seedMirror('peers', String(id), bot);
        addCleanup(() => seedMirror('peers', String(id), original));
        await stubManager('appBotsManager', 'getBotRecommendations', () => ({
          _: 'users.usersSlice',
          users: [bot],
          count: 10
        }));
      } else {
        const full = await w.rootScope.managers.appProfileManager.getChatFull(peerId.toChatId());
        await stubAckedManager('appProfileManager', 'getChatFull', () => ({
          ...full, pFlags: {...full.pFlags, stories_pinned_available: true}
        }));
        const chats = channelPeerIds.filter((id) => id !== peerId).map((id) => apiManagerProxy.getChat(id.toChatId())).filter(Boolean);
        await stubManager('appChatsManager', 'getChannelRecommendations', () => ({
          _: 'messages.chatsSlice',
          chats: chats.slice(0, 1),
          count: 10
        }));
      }
      const {default: SharedMediaTab} = await appImport('/src/components/sidebarRight/tabs/sharedMediaTab.tsx');
      const tab = w.appSidebarRight.createTab(SharedMediaTab, true);
      tab.setPeer(peerId);
      await tab.ensureLoaded();
      addCleanup(() => {
        tab.close();
        w.appSidebarRight.toggleSidebar(false, false);
      });
      await tab.open();
      await w.appSidebarRight.toggleSidebar(true, false);
      await tab.setSearchTab('similar');
      await tab.searchSuper.load(true);
      await sleep(800);
      tab.container.querySelector('.similar-channels-paywall')?.scrollIntoView({block: 'center'});
    },

    async openChatSimilarChannels({channelPeerId, recPeerIds}: {channelPeerId: PeerId, recPeerIds: PeerId[]}) {
      const {apiManagerProxy, appState, setAppState} = await loadCore();
      await enableRecommendations();
      const prev = [...appState.hiddenSimilarChannels];
      setAppState('hiddenSimilarChannels', prev.filter((id) => id !== channelPeerId));
      addCleanup(() => setAppState('hiddenSimilarChannels', prev));
      const chats = recPeerIds.filter((id) => id !== channelPeerId).map((id) => apiManagerProxy.getChat(id.toChatId())).filter(Boolean);
      await stubAckedManager('apiManager', 'getLimit', (_, premium) => premium ? 10 : chats.length);
      await stubAckedManager('appChatsManager', 'getChannelRecommendations', () => ({
        _: 'messages.chatsSlice',
        chats: chats.slice(0, 2),
        count: 10
      }));
      await injectFakeMessages([{
        _: 'messageService',
        out: false,
        noFromId: true,
        action: {_: 'messageActionChannelJoined'}
      }], {peerId: channelPeerId});
      await sleep(600);
    },

    async openPrivateSearchTab({peerId}: {peerId: PeerId}) {
      const {apiManagerProxy} = await loadCore();
      const messages = [
        {
          _: 'message',
          id: 9001,
          mid: 9001,
          peerId,
          fromId: peerId,
          date: Math.floor(Date.now() / 1000) - 60,
          message: 'Test search hit one',
          pFlags: {}
        },
        {
          _: 'message',
          id: 9002,
          mid: 9002,
          peerId,
          fromId: peerId,
          date: Math.floor(Date.now() / 1000) - 120,
          message: 'Test search hit two',
          pFlags: {}
        }
      ];
      await stubManager('appMessagesManager', 'getHistory', () => ({
        history: messages.map((m) => m.mid),
        messages,
        count: messages.length,
        isEnd: {top: true, bottom: true, both: true}
      }));
      const origGetMsg = apiManagerProxy.getMessageByPeer.bind(apiManagerProxy);
      await stubManager('appMessagesManager', 'getMessageByPeer', (pId: PeerId, mid: number) =>
        messages.find((m) => m.mid === mid) || origGetMsg(pId, mid)
      );
      const {AppPrivateSearchTab} = await appImport('/src/components/solidJsTabs/tabs.ts');
      const tab = w.appSidebarRight.createTab(AppPrivateSearchTab);
      await tab.open({peerId, query: 'test'});
      await w.appSidebarRight.toggleSidebar(true, false);
      addCleanup(() => {
        tab.close();
        w.appSidebarRight.toggleSidebar(false, true);
      });
      await sleep(1200);
    },

    async showChatActionsPlate({mode, peerId}: {mode: string, peerId: PeerId}) {
      const {apiManagerProxy, seedMirror} = await loadCore();
      const chat = w.appImManager.chat;
      const actions = chat.topbar.plates.actions;
      const now = Math.floor(Date.now() / 1000);

      if(mode === 'peer-emoji') {
        const user = apiManagerProxy.getUser(peerId.toUserId());
        const patched = {
          ...user,
          pFlags: {...user.pFlags, contact: undefined},
          emoji_status: {
            _: 'emojiStatusCollectible',
            collectible_id: '1',
            document_id: '5368324170671202286',
            title: 'Plush Pepe',
            slug: 'PlushPepe-1',
            pattern_document_id: '5368324170671202286',
            center_color: 0x5ac8fa,
            edge_color: 0x1c7ed6,
            pattern_color: 0x0b5394,
            text_color: 0xffffff
          }
        };
        seedMirror('peers', String(user.id), patched);
        actions.set(peerId, {_: 'peerSettings', pFlags: {autoarchived: true, block_contact: true}})();
        addCleanup(() => {
          seedMirror('peers', String(user.id), user);
          actions.unset(peerId);
        });
      } else if(mode === 'share-phone') {
        const user = apiManagerProxy.getUser(peerId.toUserId());
        seedMirror('peers', String(user.id), {...user, pFlags: {...user.pFlags, contact: true}});
        actions.set(peerId, {_: 'peerSettings', pFlags: {share_contact: true}})();
        addCleanup(() => {
          seedMirror('peers', String(user.id), user);
          actions.unset(peerId);
        });
      } else if(mode === 'reopen-topic') {
        await stubAckedManager('dialogsStorage', 'canReopenTopic', () => true);
        await stubAckedManager('appProfileManager', 'getPeerSettings', () => ({_: 'peerSettings', pFlags: {}}));
        const prevThread = chat.threadId;
        chat.threadId = 2;
        const acked = await actions.setPeerId(peerId);
        (await acked.result)();
        addCleanup(() => {
          chat.threadId = prevThread;
          actions.unset(peerId);
        });
      } else if(mode === 'bot-photo') {
        const user = apiManagerProxy.getUser(peerId.toUserId());
        const patched = {...user, pFlags: {...user.pFlags, bot: true, bot_can_edit: true}, photo: undefined};
        seedMirror('peers', String(user.id), patched);
        await stubAckedManager('appMessagesManager', 'getDialogOnly', () => ({top_message: 0}));
        await stubAckedManager('appProfileManager', 'getPeerSettings', () => ({_: 'peerSettings', pFlags: {}}));
        const acked = await actions.setPeerId(peerId);
        (await acked.result)();
        addCleanup(() => {
          seedMirror('peers', String(user.id), user);
          actions.unset(peerId);
        });
      } else if(mode === 'req-channel' || mode === 'req-group') {
        const user = apiManagerProxy.getUser(peerId.toUserId());
        seedMirror('peers', String(user.id), {...user, pFlags: {...user.pFlags, contact: undefined}});
        actions.set(peerId, {
          _: 'peerSettings',
          pFlags: mode === 'req-channel' ? {request_chat_broadcast: true} : {},
          request_chat_title: mode === 'req-channel' ? 'Telegram News' : 'Design Chat',
          request_chat_date: now - 3600
        })();
        addCleanup(() => {
          seedMirror('peers', String(user.id), user);
          actions.unset(peerId);
        });
      }
    },

    async showChatAutomationPlate({peerId, botPeerId, mode, openMenu}: {
      peerId: PeerId,
      botPeerId: PeerId,
      mode: 'active' | 'paused' | 'readonly',
      openMenu?: boolean
    }) {
      const topbar = w.appImManager.chat.topbar;
      const automation = topbar.plates.automation;
      automation.set(peerId, {
        _: 'peerSettings',
        pFlags: mode === 'active' ? {business_bot_can_reply: true} :
          mode === 'paused' ? {business_bot_paused: true} : {},
        business_bot_id: botPeerId.toUserId(),
        business_bot_manage_url: 'https://t.me/bot'
      })();
      addCleanup(() => {
        automation.unset(peerId);
      });
      if(openMenu) {
        await sleep(250);
        const btn = topbar.container.querySelector('.pinned-automation-menu') as HTMLElement;
        btn?.click();
      }
    },

    async showTopbarLive({channelPeerId, watching}: {channelPeerId: PeerId, watching: number}) {
      const {rootScope, apiManagerProxy, seedMirror} = await loadCore();
      const chatId = channelPeerId.toChatId();
      const origChat = structuredClone(apiManagerProxy.getChat(chatId));
      const patchedChat = {...origChat, pFlags: {...origChat.pFlags, broadcast: true, call_active: true, call_not_empty: true}};
      seedMirror('peers', String(channelPeerId), patchedChat);
      const origFull = await rootScope.managers.appProfileManager.getChannelFull(chatId);
      const callId = '88888888';
      const patchedFull = {
        ...origFull,
        call: {_: 'inputGroupCall', id: callId, access_hash: '0'}
      };
      await stubManager('appGroupCallsManager', 'getGroupCallFull', () => ({
        _: 'groupCall',
        pFlags: {rtmp_stream: true},
        id: callId,
        access_hash: '0',
        chat_id: chatId,
        participants_count: watching
      }));
      await stubManager('appProfileManager', 'getProfileByPeerId', () => patchedFull);
      await stubManager('appProfileManager', 'getChannelFull', () => patchedFull);
      const live = w.appImManager.chat.topbar.plates.live;
      live?.setPeerId(0);
      rootScope.dispatchEventSingle('chat_update', chatId);
      rootScope.dispatchEventSingle('peer_full_update', channelPeerId);
      await sleep(200);
      live?.setPeerId(channelPeerId);
      addCleanup(async() => {
        await stubManager('appProfileManager', 'getProfileByPeerId', () => origFull);
        await stubManager('appProfileManager', 'getChannelFull', () => origFull);
        seedMirror('peers', String(channelPeerId), origChat);
        rootScope.dispatchEventSingle('chat_update', chatId);
        rootScope.dispatchEventSingle('peer_full_update', channelPeerId);
      });
    },

    async showTopbarSponsored({botPeerId, openMenu}: {botPeerId: PeerId, openMenu?: boolean}) {
      await setPremiumLocal(false);
      await stubManager('appMessagesManager', 'getSponsoredMessage', () => ({
        _: 'messages.sponsoredMessages',
        pFlags: {},
        messages: [{
          _: 'sponsoredMessage',
          pFlags: {can_report: true},
          random_id: new Uint8Array([1, 2, 3, 4]),
          url: 'https://t.me/telegram',
          title: 'Telegram Channel',
          message: 'Discover useful news and updates right in Telegram.',
          entities: []
        }],
        chats: [],
        users: []
      }));
      const topbar = w.appImManager.chat.topbar;
      const sponsored = topbar.plates.sponsored;
      sponsored.setPeerId(0);
      await sleep(50);
      sponsored.setPeerId(botPeerId);
      addCleanup(() => {
        sponsored.setPeerId(0);
      });
      if(openMenu) {
        await sleep(400);
        const plate = topbar.container.querySelector('.pinned-sponsored .quote-like-hoverable') as HTMLElement;
        if(plate) dispatchContextMenu(plate);
      }
    },

    async showTopbarRemoveFee(userPeerId: PeerId) {
      const {rootScope} = await loadCore();
      const origFull = await rootScope.managers.appProfileManager.getProfile(userPeerId.toUserId());
      await stubAckedManager('appProfileManager', 'getProfile', () => ({
        ...origFull,
        settings: {_: 'peerSettings', pFlags: {}, charge_paid_message_stars: 50}
      }));
      const removeFee = w.appImManager.chat.topbar.plates.removeFee;
      const acked = await removeFee.setPeerId(userPeerId);
      (await acked.result)();
      addCleanup(() => {
        removeFee.hide();
      });
    },

    async showPinnedCallAndMenu() {
      const chat = w.appImManager.chat;
      const [msg] = await injectFakeMessages([{
        out: true,
        pFlags: {pinned: true},
        message: 'https://t.me/call/abc123',
        entities: [{_: 'messageEntityUrl', offset: 0, length: 24}],
        media: {
          _: 'messageMediaWebPage',
          pFlags: {},
          webpage: {
            _: 'webPage',
            id: '77777777',
            url: 'https://t.me/call/abc123',
            display_url: 't.me/call/abc123',
            hash: 0,
            type: 'telegram_call',
            attributes: [],
            site_name: 'Telegram',
            title: 'Group Call',
            pFlags: {}
          }
        }
      }]);
      const origHides = chat.bubbles.hidesMessageLinks.bind(chat.bubbles);
      chat.bubbles.hidesMessageLinks = () => false;
      const pinned = chat.topbar.pinnedMessage;
      await stubPinnedHistory(msg.mid);
      w.rootScope.dispatchEventSingle('peer_pinned_messages', {peerId: chat.peerId, mids: [msg.mid]});
      addCleanup(() => {
        chat.bubbles.hidesMessageLinks = origHides;
        pinned.setUserHidden(true);
      });
    },

    async showAudioUnknownArtist(peerId: PeerId) {
      const {default: appMediaPlaybackController} = await appImport('/src/components/appMediaPlaybackController.ts');
      const media = document.createElement('audio');
      const doc = makeMockDoc('9000010', 'audio', {
        duration: 185,
        attributes: [{_: 'documentAttributeAudio', duration: 185, title: 'Midnight Echo', pFlags: {}}]
      });
      appMediaPlaybackController.dispatchEvent('play', {
        doc,
        message: {_: 'message', id: 1, mid: 1, peerId, fromId: peerId, date: Math.floor(Date.now() / 1000), pFlags: {}},
        media,
        playbackParams: appMediaPlaybackController.getPlaybackParams(),
        isSavedMusic: false,
        isLocal: true,
        isSlotted: false
      });
      addCleanup(() => {
        appMediaPlaybackController.dispatchEvent('stop');
      });
    },

    async openThemeChooser(pickOther: boolean) {
      const chat = w.appImManager.chat;
      chat.toggleThemeChooser();
      addCleanup(() => {
        chat.themeChooser?.close();
      });
      await sleep(700);
      if(pickOther) {
        const tiles = document.querySelectorAll<HTMLElement>('.chat-input .theme-container');
        tiles[1]?.click();
      }
    },

    async showAgentComposer(effortId: string) {
      // The provider API is disabled. Mount the actual chip and menu with an in-memory selection for a fixture peer.
      const [{AgentModelChip, attachAgentModelMenu}, options, {mountSolidComponent}, {getManagersSession}] = await Promise.all([
        appImport('/src/components/chat/agent/agentComposer.tsx'),
        appImport('/src/components/chat/agent/agentOptions.ts'),
        appImport('/src/helpers/solid/wrapSolidComponent.ts'),
        appImport('/src/lib/accounts/getCurrentAccount.ts')
      ]);
      const chat = w.appImManager.chat;
      const {attachMenu, chatInput} = chat.input;
      const account = getManagersSession(chat.managers).accountNumber;
      const peerId = () => effortId === 'connect' ? 9000081 : 9000082;
      if(effortId !== 'connect') {
        options.connectAgentProvider(peerId(), account, 'anthropic');
        const effort = options.AGENT_EFFORTS.find(({id}: {id: string}) => id === effortId);
        options.setAgentSelection(peerId(), account, {effort});
      }
      const {element: chip, middleware, dispose} = mountSolidComponent(
        () => AgentModelChip({peerId, account}), chat.destroyMiddlewareHelper.get()
      );
      addCleanup(() => {
        dispose();
        chip.remove();
        chatInput.classList.remove('is-agent-composer', 'has-agent-chip');
      });
      attachAgentModelMenu({chip, peerId, account, middleware, onConnect: () => {}});
      chatInput.classList.add('is-agent-composer', 'has-agent-chip');
      attachMenu.after(chip);
    },

    async showSendAsMenu(groupPeerId: PeerId) {
      const {rootScope} = await loadCore();
      const myId = rootScope.myId;
      const origFull = await rootScope.managers.appProfileManager.getChannelFull(groupPeerId.toChatId());
      await stubAckedManager('appProfileManager', 'getChannelFull', () => ({
        ...origFull,
        default_send_as: {_: 'peerUser', user_id: myId}
      }));
      await stubManager('appChatsManager', 'getSendAs', () => [
        {_: 'sendAsPeer', pFlags: {}, peer: {_: 'peerUser', user_id: myId}},
        {_: 'sendAsPeer', pFlags: {}, peer: {_: 'peerChannel', channel_id: -groupPeerId}}
      ]);
      const input = w.appImManager.chat.input;
      if(!input.sendAs) throw new Error('sendAs not initialized');
      input.sendAs.setPeerId(groupPeerId);
      await input.sendAs.update(true);
      await sleep(400);
      const btn = input.chatInput.querySelector('.new-message-send-as-container') as HTMLElement;
      btn?.click();
    },

    async showPaidTooltip(kind: 'reaction' | 'messages' | 'price-changed') {
      if(kind === 'price-changed') {
        const {default: showPriceChangedTooltip} = await appImport('/src/components/chat/priceChangedInterceptor/priceChangedTooltip.tsx');
        const {hide} = showPriceChangedTooltip({starsAmount: 25, onResend: () => {}});
        addCleanup(() => hide?.());
        return;
      }
      const {default: showUndoablePaidTooltip, paidReactionLangKeys, paidMessagesLangKeys} = await appImport('/src/components/chat/undoablePaidTooltip.tsx');
      const solidRes = performance.getEntriesByType('resource').map(({name}) => name)
      .find((name) => /\/src\/vendor\/solid\/dist\/(dev|solid)\.js/.test(name));
      const solidMod = await appImport(solidRes ? new URL(solidRes).pathname : '/src/vendor/solid/dist/dev.js');
      const [sendTime, setSendTime] = solidMod.createSignal(Date.now() + 60_000);
      showUndoablePaidTooltip({
        sendTime,
        titleCount: () => 2,
        subtitleCount: () => 50,
        onUndo: () => setSendTime(0),
        ...(kind === 'reaction' ? paidReactionLangKeys : paidMessagesLangKeys)
      });
      addCleanup(() => setSendTime(0));
    },

    async openAutoDeleteCustomPopup() {
      await w.appImManager.chat.openAutoDeleteMessagesCustomTimePopup();
    },

    async prepareBotAddBoth(botPeerId: PeerId) {
      const {rootScope, apiManagerProxy, seedMirror} = await loadCore();
      const userId = botPeerId.toUserId();
      const origUser = apiManagerProxy.getUser(userId);
      const origFull = await rootScope.managers.appProfileManager.getProfile(userId);
      const patchedUser = {...origUser, pFlags: {...origUser.pFlags, bot: true, bot_nochats: undefined}};
      seedMirror('peers', String(userId), patchedUser);
      const adminRights = {_: 'chatAdminRights', pFlags: {post_messages: true}};
      const patchedFull = {
        ...origFull,
        bot_group_admin_rights: adminRights,
        bot_broadcast_admin_rights: adminRights
      };
      await stubManager('appProfileManager', 'getProfileByPeerId', () => patchedFull);
      await stubManager('appProfileManager', 'getProfile', () => patchedFull);
      rootScope.dispatchEventSingle('peer_full_update', botPeerId);
      addCleanup(() => {
        seedMirror('peers', String(userId), origUser);
        rootScope.dispatchEventSingle('peer_full_update', botPeerId);
      });
      await sleep(400);
    },

    async prepareChannelTopbarLinks({channelPeerId, groupPeerId}: {channelPeerId: PeerId, groupPeerId: PeerId}) {
      const {rootScope, apiManagerProxy, seedMirror} = await loadCore();
      const chatId = channelPeerId.toChatId();
      const origChat = structuredClone(apiManagerProxy.getChat(chatId));
      const origFull = await rootScope.managers.appProfileManager.getChannelFull(chatId);
      const patchedChat = {
        ...origChat,
        pFlags: {...origChat.pFlags, creator: true, broadcast: true, has_link: true},
        linked_monoforum_id: groupPeerId.toChatId()
      };
      const patchedFull = {
        ...origFull,
        linked_chat_id: groupPeerId.toChatId()
      };
      seedMirror('peers', String(channelPeerId), patchedChat);
      await stubManager('appProfileManager', 'getCachedFullChat', () => patchedFull);
      await stubManager('appProfileManager', 'getProfileByPeerId', () => patchedFull);
      await stubManager('appProfileManager', 'getChannelFull', () => patchedFull);
      const chat = w.appImManager.chat;
      const canManage = chat.canManageDirectMessages;
      await stubManager('appPeersManager', 'canManageDirectMessages', () => true);
      chat.canManageDirectMessages = true;
      rootScope.dispatchEventSingle('chat_update', chatId);
      rootScope.dispatchEventSingle('peer_full_update', channelPeerId);
      addCleanup(() => {
        seedMirror('peers', String(channelPeerId), origChat);
        chat.canManageDirectMessages = canManage;
        rootScope.dispatchEventSingle('chat_update', chatId);
        rootScope.dispatchEventSingle('peer_full_update', channelPeerId);
      });
      await sleep(300);
    },

    async openChatMode({peerId, mode, monoforumThreadId, userPeerId}: {
      peerId: PeerId,
      mode: 'pinned' | 'scheduled' | 'discussion' | 'topic' | 'monoforum' | 'monoforum-thread' | 'logs' | 'welcome',
      monoforumThreadId?: PeerId,
      userPeerId?: PeerId
    }) {
      const {rootScope, apiManagerProxy, seedMirror, joinDeepPath} = await loadCore();
      const {ChatType} = await appImport('/src/components/chat/chatType.ts');
      const now = Math.floor(Date.now() / 1000);
      const origPeer = structuredClone(apiManagerProxy.getPeer(peerId));
      const depth = w.appImManager.chats.length;
      addCleanup(async() => {
        if(w.appImManager.chats.length > depth) await w.appImManager.setPeer({}, false);
        await sleep(350);
      });

      if(mode === 'pinned') {
        const fakeMid = nextMid += 1;
        const fakeMsg = {_: 'message', id: fakeMid, mid: fakeMid, peerId, fromId: rootScope.myId, date: now - 60, message: 'Pinned announcement', pFlags: {out: true, pinned: true}};
        await seedAndStubMsgs([fakeMsg], apiManagerProxy.getHistoryMessagesStorage(peerId));
        await stubPinnedHistory(fakeMid);
        await w.appImManager.setInnerPeer({peerId, type: ChatType.Pinned});
      } else if(mode === 'scheduled') {
        const m1 = nextMid += 1;
        const m2 = nextMid += 1;
        const m3 = nextMid += 1;
        const msgs = [
          {_: 'message', id: m1, mid: m1, peerId, fromId: rootScope.myId, date: now + 1800, message: 'Reminder for today', pFlags: {out: true, is_scheduled: true}},
          {_: 'message', id: m2, mid: m2, peerId, fromId: rootScope.myId, date: now + 3 * 86400, message: 'Reminder for later', pFlags: {out: true, is_scheduled: true}},
          {_: 'message', id: m3, mid: m3, peerId, fromId: rootScope.myId, date: SEND_WHEN_ONLINE_TIMESTAMP, message: 'Send when online', pFlags: {out: true, is_scheduled: true}}
        ];
        await seedAndStubMsgs(msgs, `${peerId}_scheduled`);
        await stubAckedManager('appMessagesManager', 'getScheduledMessages', () => msgs.map((m) => m.mid));
        await stubManager('appMessagesManager', 'canDeleteMessage', () => true);
        await stubManager('appMessagesManager', 'canForward', () => true);
        await w.appImManager.setInnerPeer({peerId, type: ChatType.Scheduled});
      } else if(mode === 'discussion') {
        const fakeMid = nextMid += 1;
        const fakeMsg = {_: 'message', id: fakeMid, mid: fakeMid, peerId, fromId: rootScope.myId, date: now - 60, message: 'First comment', pFlags: {out: true}};
        await seedAndStubMsgs([fakeMsg], apiManagerProxy.getHistoryMessagesStorage(peerId));
        await stubAckedManager('appMessagesManager', 'getHistory', () => ({history: [fakeMid], count: 5, isEnd: {top: true, bottom: true, both: true}}));
        await w.appImManager.setInnerPeer({peerId, threadId: fakeMid, type: ChatType.Discussion});
        const storage = w.appImManager.chat.getHistoryStorage();
        if(storage) {
          const key = joinDeepPath(storage.key, 'count');
          const count = storage.count;
          seedMirror('historyStorage', key, 5);
          addCleanup(() => seedMirror('historyStorage', key, count));
        }
      } else if(mode === 'topic') {
        const fakeMid = nextMid += 1;
        const fakeMsg = {_: 'message', id: fakeMid, mid: fakeMid, peerId, fromId: rootScope.myId, date: now - 60, message: 'Topic message', pFlags: {out: true}};
        await seedAndStubMsgs([fakeMsg], apiManagerProxy.getHistoryMessagesStorage(peerId));
        await stubAckedManager('appMessagesManager', 'getHistory', () => ({history: [fakeMid], count: 1, isEnd: {top: true, bottom: true, both: true}}));
        const {GENERAL_TOPIC_ID} = await appImport('/src/lib/appManagers/constants.ts');
        await w.appImManager.setInnerPeer({peerId, threadId: GENERAL_TOPIC_ID});
      } else if(mode === 'monoforum' || mode === 'monoforum-thread') {
        const chatId = peerId.toChatId();
        seedMirror('peers', String(peerId), {
          ...origPeer,
          pFlags: {...origPeer.pFlags, monoforum: true, creator: true},
          admin_rights: {_: 'chatAdminRights', pFlags: {manage_direct_messages: true}}
        });
        await stubAckedManager('monoforumDialogsStorage', 'getDialogs', () => ({dialogs: [], count: 4}));
        await stubManager('appPeersManager', 'isMonoforum', (p: PeerId) => p === peerId);
        await stubManager('appChatsManager', 'hasRights', () => true);
        if(mode === 'monoforum-thread') {
          const fakeMid = nextMid += 1;
          const fakeMsg = {
            _: 'message',
            id: fakeMid,
            mid: fakeMid,
            peerId,
            fromId: peerId,
            from_id: {_: 'peerChannel', channel_id: chatId},
            date: now - 60,
            message: 'Channel admin reply in direct messages',
            pFlags: {}
          };
          await seedAndStubMsgs([fakeMsg], apiManagerProxy.getHistoryMessagesStorage(peerId));
          await stubAckedManager('appMessagesManager', 'getHistory', () => ({history: [fakeMid], count: 7, isEnd: {top: true, bottom: true, both: true}}));
          await stubManager('appChatsManager', 'getMessageAuthor', () => userPeerId || rootScope.myId);
          await w.appImManager.setInnerPeer({peerId, monoforumThreadId});
        } else {
          await w.appImManager.setInnerPeer({peerId});
        }
        addCleanup(() => {
          seedMirror('peers', String(peerId), origPeer);
        });
      } else if(mode === 'logs') {
        const fakeMid = nextMid += 1;
        const doc = makeMockDoc('9000020', 'pdf', {
          file_name: 'admin_log_attachment.pdf',
          attributes: [{_: 'documentAttributeFilename', file_name: 'admin_log_attachment.pdf'}]
        });
        const logMsg: Obj = {
          _: 'message',
          id: fakeMid,
          mid: fakeMid,
          peerId,
          fromId: userPeerId || rootScope.myId,
          peer_id: {_: 'peerChannel', channel_id: peerId.toChatId()},
          from_id: {_: 'peerUser', user_id: userPeerId || rootScope.myId},
          totalEntities: [],
          date: now - 60,
          message: 'Deleted message with file',
          media: {_: 'messageMediaDocument', pFlags: {}, document: doc},
          pFlags: {}
        };
        await seedAndStubMsgs([logMsg], apiManagerProxy.getLogsMessagesStorage(peerId));
        await stubManager('appMessagesManager', 'saveLogsMessage', (_: any, message: any) => message);
        await stubManager('appChatsManager', 'getAdminLogs', () => ({
          items: [{
            _: 'channelAdminLogEvent',
            id: String(fakeMid),
            date: now - 60,
            user_id: (userPeerId || rootScope.myId).toUserId(),
            action: {_: 'channelAdminLogEventActionDeleteMessage', message: logMsg}
          }],
          isStart: true,
          isEnd: true
        }));
        await w.appImManager.setInnerPeer({peerId, type: ChatType.Logs});
      } else if(mode === 'welcome') {
        const fakeMid = nextMid += 1;
        const fakeMsg = {_: 'message', id: fakeMid, mid: fakeMid, peerId, fromId: rootScope.myId, date: now - 60, message: 'Welcome to the group!', pFlags: {out: true, welcome_template: true}};
        await seedAndStubMsgs([fakeMsg], `${peerId}_welcome`);
        await stubManager('appMessagesManager', 'getWelcomeMessagesMids', () => [fakeMid]);
        await stubManager('appMessagesManager', 'getWelcomeMessagesCount', () => 1);
        await stubAckedManager('appMessagesManager', 'getWelcomeMessages', () => [fakeMid]);
        await stubManager('appChatsManager', 'hasRights', () => true);
        await w.appImManager.setInnerPeer({peerId, type: ChatType.Welcome});
      }

      const deadline = Date.now() + 15_000;
      while(Date.now() < deadline) {
        if(!w.appImManager.chat?.setPeerPromise) break;
        await sleep(150);
      }
      await sleep(600);
    },

    async openChannelReplies(channelPeerId: PeerId) {
      const m1 = nextMid += 1;
      const m2 = nextMid += 1;
      const m3 = nextMid += 1;
      const messages = [
        {
          mid: m1,
          out: false,
          noFromId: true,
          message: 'Post with comments',
          replies: {_: 'messageReplies', pFlags: {comments: true}, replies: 5, replies_pts: 1}
        },
        {
          mid: m2,
          out: false,
          noFromId: true,
          message: 'Post ready for a first comment',
          replies: {_: 'messageReplies', pFlags: {comments: true}, replies: 0, replies_pts: 1}
        },
        {
          mid: m3,
          out: false,
          noFromId: true,
          message: 'Forwarded reply link',
          replies: {_: 'messageReplies', pFlags: {comments: true}, replies: 0, replies_pts: 1}
        }
      ];
      await stubManager('appMessagesManager', 'getMessageWithCommentReplies', (message: any) => {
        if(message.mid === m1 || message.mid === m2) return message;
        if(message.mid === m3) return {...message, replies: undefined};
        return undefined;
      });
      await stubManager('appMessagesManager', 'subscribeRepliesThread', () => undefined);
      await stubManager('appMessagesManager', 'updateMessage', () => undefined);
      await injectFakeMessages(messages, {peerId: channelPeerId});
    },

    async setupTopbarSearch({mode, filterPeerId, userPeerId, toggleList}: {
      mode: 'empty' | 'empty-from' | 'hashtag-help' | 'hashtag-empty' | 'hashtag-stories' | 'mobile-results' | 'mobile-empty',
      filterPeerId?: PeerId,
      userPeerId?: PeerId,
      toggleList?: boolean
    }) {
      const chat = w.appImManager.chat;
      await stubManager('appMessagesManager', 'checkSearchPostsFlood', () => ({
        _: 'searchPostsFlood', pFlags: {}, total_daily: 10, remains: 10, wait_till: 0, stars_amount: 10
      }));
      if(mode !== 'mobile-results') {
        await stubManager('appMessagesManager', 'getHistory', () => ({
          history: [],
          messages: [],
          count: 0,
          isEnd: {top: true, bottom: true, both: true}
        }));
      }
      if(mode === 'hashtag-stories') {
        await stubManager('appStoriesManager', 'searchStories', () => ({
          count: 4,
          nextOffset: 'next',
          stories: [{peerId: userPeerId || chat.peerId, id: 1}]
        }));
      } else if(mode === 'mobile-results') {
        const [fakeMsg] = await injectFakeMessages([{
          out: false,
          fromId: userPeerId,
          message: 'The test starts at ten.'
        }]);
        await stubManager('appMessagesManager', 'getHistory', () => ({
          history: [fakeMsg.mid],
          messages: [fakeMsg],
          count: 1,
          isEnd: {top: true, bottom: true, both: true}
        }));
      }

      chat.initSearch({
        focus: true,
        query: mode === 'hashtag-help' ? '#' :
          mode === 'hashtag-empty' ? '#nonexistenttag' :
          mode === 'hashtag-stories' ? '#travel' :
          mode === 'empty' || mode === 'mobile-empty' ? 'zzznomatch' :
          mode === 'mobile-results' ? 'test' : '',
        filterPeerId: mode === 'empty-from' ? filterPeerId : undefined
      });
      addCleanup(() => {
        chat.searchSignal(undefined);
      });
      await sleep(800);
      if(mode === 'hashtag-stories') {
        const tabs = chat.topbar.container.querySelectorAll('.topbar-search-left-search-types [role="tab"]');
        tabs[2]?.click();
        await sleep(600);
      }
      if(toggleList) {
        const btn = document.querySelector('.chat-search-footer-type') as HTMLElement;
        btn?.click();
        await sleep(500);
      }
      if(!mode.startsWith('mobile-')) chat.topbar.container.querySelector('.topbar-search-input')?.focus();
    },

    async enterReportSelection() {
      const chat = w.appImManager.chat;
      chat.selection.enterReportSelection({option: new Uint8Array([1])});
      const bubbles: HTMLElement[] = [...chat.bubbles.chatInner.querySelectorAll('.bubble:not(.service)[data-mid]')];
      const target = bubbles[bubbles.length - 1];
      if(target) chat.selection.toggleByElement(target);
      addCleanup(() => {
        chat.selection.cancelSelection();
      });
      await sleep(300);
    },

    async openFakeMsgMenu({variant, userPeerId, groupPeerId}: {variant: string, userPeerId?: PeerId, groupPeerId?: PeerId}) {
      const {rootScope} = await loadCore();
      const chat = w.appImManager.chat;
      const peerId = chat.peerId;
      const openDocumentMenu = async(doc: Obj) => {
        const [msg] = await injectFakeMessages([{
          message: '',
          media: {_: 'messageMediaDocument', pFlags: {}, document: doc}
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      };
      const now = Math.floor(Date.now() / 1000);

      if(variant === 'text-email' || variant === 'text-username' || variant === 'text-hashtag' || variant === 'text-selected') {
        const msgText = 'Reach alice@example.com or @telegram about #updates today.';
        const [msg] = await injectFakeMessages([{
          message: msgText,
          ttl_period: 86400,
          entities: [
            {_: 'messageEntityEmail', offset: 6, length: 17},
            {_: 'messageEntityMention', offset: 27, length: 9},
            {_: 'messageEntityHashtag', offset: 43, length: 8}
          ]
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        if(variant === 'text-selected') {
          const messageEl = bubble.querySelector('.message')!;
          const walker = document.createTreeWalker(messageEl, NodeFilter.SHOW_TEXT);
          let node: Node;
          while((node = walker.nextNode()!) && node.textContent!.trim().length < 4);
          const range = document.createRange();
          range.setStart(node, 0);
          range.setEnd(node, Math.min(node.textContent!.length, 5));
          const sel = document.getSelection();
          sel!.removeAllRanges();
          sel!.addRange(range);
          dispatchContextMenu(node.parentElement!, range.getBoundingClientRect());
          addCleanup(() => document.getSelection()!.removeAllRanges());
        } else {
          const sel = variant === 'text-email' ? 'a[href^="mailto:"]' :
            variant === 'text-username' ? 'a.mention' : 'a.anchor-hashtag';
          const target = bubble.querySelector(sel) || bubble.querySelector('.message');
          dispatchContextMenu(target!);
        }
      } else if(variant === 'selection-copy') {
        await stubManager('appMessagesManager', 'cantForwardDeleteMids', () => ({cantForward: false, cantDelete: false}));
        const doc = makeMockDoc('9000055', 'pdf', {
          file_name: 'notes.pdf',
          attributes: [{_: 'documentAttributeFilename', file_name: 'notes.pdf'}]
        });
        const [msg] = await injectFakeMessages([{
          message: 'Here are the meeting notes.',
          media: {_: 'messageMediaDocument', pFlags: {}, document: doc}
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        await chat.selection.toggleByElement(bubble);
        addCleanup(() => chat.selection.cancelSelection());
        await sleep(300);
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      } else if(variant === 'pinned-replies') {
        await stubManager('appPeersManager', 'canPinMessage', () => true);
        await stubManager('appMessagesManager', 'subscribeRepliesThread', () => undefined);
        const [msg] = await injectFakeMessages([{
          message: 'Our next meeting is on Friday.',
          pFlags: {out: true, pinned: true},
          replies: {_: 'messageReplies', pFlags: {}, replies: 4, replies_pts: 1}
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      } else if(variant === 'reply-thread') {
        const [msg] = await injectFakeMessages([{
          message: 'Reply inside a thread',
          reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 1, reply_to_top_id: 1}
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      } else if(variant === 'ephemeral-anchored') {
        const [msg] = await injectFakeMessages([{
          message: 'We will be there at noon.',
          pFlags: {out: true, ephemeral_anchored: true},
          ephemeral_id: 12345,
          ephemeral_receiver_id: rootScope.myId.toUserId()
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      } else if(variant === 'factcheck' || variant === 'factcheck-popup') {
        await stubManager('appMessagesManager', 'canUpdateFactCheck', () => true);
        const [msg] = await injectFakeMessages([{
          message: 'The museum will be open all weekend.',
          factcheck: variant === 'factcheck-popup' ? undefined :
            {_: 'factCheck', pFlags: {}, country: 'US', text: {_: 'textWithEntities', text: 'Sunday hours are 10 am to 4 pm.', entities: []}}
        }]);
        if(variant === 'factcheck-popup') {
          const menu = chat.contextMenu;
          const prev = menu.mainMessage;
          menu.mainMessage = msg;
          void menu.onEditFactCheckClick();
          menu.mainMessage = prev;
        } else {
          const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
          dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
        }
      } else if(variant === 'checklist-item') {
        await stubManager('appMessagesManager', 'canEditMessage', () => true);
        const [msg] = await injectFakeMessages([{
          message: '',
          media: {
            _: 'messageMediaToDo',
            todo: {
              _: 'todoList',
              pFlags: {others_can_append: true, others_can_complete: true},
              title: {_: 'textWithEntities', text: 'Release Checklist', entities: []},
              list: [
                {_: 'todoItem', id: 1, title: {_: 'textWithEntities', text: 'Review translations', entities: []}},
                {_: 'todoItem', id: 2, title: {_: 'textWithEntities', text: 'Ship build', entities: []}}
              ]
            },
            completions: [{_: 'todoCompletion', id: 1, completed_by: {_: 'peerUser', user_id: rootScope.myId}, date: now - 120}]
          }
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        const deadline = Date.now() + 5_000;
        let itemEl: Element | null = null;
        while(Date.now() < deadline && !(itemEl = bubble.querySelector('[data-checklist-item-id="1"]') || bubble.querySelector('[data-checklist-item-id]'))) {
          await sleep(100);
        }
        dispatchContextMenu(itemEl || bubble.querySelector('.bubble-content')!);
      } else if(variant === 'poll-option') {
        const pollId = '9876543210';
        const pollObj: Obj = {
          _: 'poll',
          id: pollId,
          pFlags: {public_voters: true, open_answers: true, creator: true},
          question: {_: 'textWithEntities', text: 'When should we meet?', entities: []},
          answers: [
            {
              _: 'pollAnswer',
              text: {_: 'textWithEntities', text: 'Tomorrow morning', entities: []},
              option: new Uint8Array([48]),
              added_by: {_: 'peerUser', user_id: (userPeerId || rootScope.myId).toUserId()},
              date: now - 300
            },
            {
              _: 'pollAnswer',
              text: {_: 'textWithEntities', text: 'Friday afternoon', entities: []},
              option: new Uint8Array([49])
            }
          ],
          chosenIndexes: [0],
          correctIndexes: []
        };
        const resultsObj = {
          _: 'pollResults',
          pFlags: {can_view_stats: true},
          total_voters: 3,
          results: [
            {_: 'pollAnswerVoters', pFlags: {chosen: true}, option: new Uint8Array([48]), voters: 2},
            {_: 'pollAnswerVoters', pFlags: {}, option: new Uint8Array([49]), voters: 1}
          ]
        };
        await stubManager('appPollsManager', 'getPoll', () => ({poll: pollObj, results: resultsObj}));
        const [msg] = await injectFakeMessages([{
          message: '',
          media: {_: 'messageMediaPoll', poll: pollObj, results: resultsObj}
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        const deadline = Date.now() + 5_000;
        let optEl: Element | null = null;
        while(Date.now() < deadline && !(optEl = bubble.querySelector('[data-poll-option-idx="0"]') || bubble.querySelector('[data-poll-option-idx]'))) {
          await sleep(100);
        }
        dispatchContextMenu(optEl || bubble.querySelector('.bubble-content')!);
      } else if(variant === 'views-pm') {
        await stubManager('appMessagesManager', 'canViewMessageReadParticipants', () => true);
        await stubManager('appMessagesManager', 'getOutboxReadDate', () => Promise.reject({type: 'YOUR_PRIVACY_RESTRICTED'}));
        const [msg] = await injectFakeMessages([{message: 'Message with restricted read time', pFlags: {out: true}}]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      } else if(variant === 'views-nobody' || variant === 'views-seen' || variant === 'views-reacted' || variant === 'views-reacted-fast') {
        const u1 = userPeerId || rootScope.myId;
        const u2 = rootScope.myId;
        await stubManager('appMessagesManager', 'canViewMessageReadParticipants', () => variant !== 'views-reacted-fast');
        const hasReactions = variant === 'views-reacted' || variant === 'views-reacted-fast';
        const reaction = {_: 'reactionEmoji', emoticon: '👍'};
        const combined = variant === 'views-nobody' ? [] :
          variant === 'views-seen' ? [{peerId: u1}, {peerId: u2}] :
          variant === 'views-reacted' ? [{peerId: u1, reaction}, {peerId: u2}] :
          [{peerId: u1, reaction}, {peerId: u2, reaction}];
        await stubManager('appMessagesManager', 'getMessageReactionsListAndReadParticipants', () => ({
          combined,
          readParticipantDates: combined.map((x) => ({peerId: x.peerId, date: now - 30})),
          reactionsCount: combined.filter((x: any) => x.reaction).length
        }));
        const [msg] = await injectFakeMessages([{
          message: 'Group message with views and reactions',
          pFlags: {out: true},
          ...(hasReactions ? {
            reactions: {
              _: 'messageReactions',
              pFlags: {can_see_list: true},
              results: [{_: 'reactionCount', reaction, count: 2}],
              recent_reactions: [
                {_: 'messagePeerReaction', pFlags: {}, peer_id: {_: 'peerUser', user_id: u1.toUserId()}, reaction, date: now - 30},
                {_: 'messagePeerReaction', pFlags: {}, peer_id: {_: 'peerUser', user_id: u2.toUserId()}, reaction, date: now - 20}
              ]
            }
          } : {})
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      } else if(variant === 'custom-emoji-one' || variant === 'custom-emoji-many' || variant === 'reaction-pack') {
        const {doc1, doc2} = await stubEmojiPack('Animated Sparkles', 'sparkles');
        if(variant === 'reaction-pack') {
          const reaction = {_: 'reactionCustomEmoji', document_id: doc1.id};
          await stubManager('appReactionsManager', 'getMessageReactionsList', () => ({
            _: 'messages.messageReactionsList',
            count: 1,
            reactions: [{_: 'messagePeerReaction', pFlags: {}, peer_id: {_: 'peerUser', user_id: (userPeerId || rootScope.myId).toUserId()}, reaction, date: now - 60}],
            chats: [],
            users: []
          }));
          const [msg] = await injectFakeMessages([{
            message: 'Message with custom emoji reaction',
            reactions: {
              _: 'messageReactions',
              pFlags: {can_see_list: true},
              results: [{_: 'reactionCount', reaction, count: 1}],
              recent_reactions: [{_: 'messagePeerReaction', pFlags: {}, peer_id: {_: 'peerUser', user_id: (userPeerId || rootScope.myId).toUserId()}, reaction, date: now - 60}]
            }
          }]);
          const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
          const reactEl = bubble.querySelector('reaction-element') || bubble.querySelector('.bubble-content');
          dispatchContextMenu(reactEl!);
        } else {
          const entities = variant === 'custom-emoji-one' ?
            [{_: 'messageEntityCustomEmoji', offset: 0, length: 1, document_id: doc1.id}] :
            [
              {_: 'messageEntityCustomEmoji', offset: 0, length: 1, document_id: doc1.id},
              {_: 'messageEntityCustomEmoji', offset: 2, length: 1, document_id: doc2.id}
            ];
          const [msg] = await injectFakeMessages([{
            message: variant === 'custom-emoji-one' ? '✨ Custom emoji message' : '✨ ✨ Two emoji packs',
            entities
          }]);
          const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
          dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
        }
      } else if(variant === 'saved-tag' || variant === 'saved-tag-label') {
        await setPremiumLocal(true);
        const {doc1} = await stubEmojiPack('Tag Icons', 'tags');
        const reaction = {_: 'reactionCustomEmoji', document_id: doc1.id};
        const [msg] = await injectFakeMessages([{
          message: 'Saved note with custom tag',
          reactions: {
            _: 'messageReactions',
            pFlags: {reactions_as_tags: true},
            results: [{_: 'reactionCount', reaction, count: 1, chosen_order: 0}]
          }
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        const tagEl = bubble.querySelector('reaction-element.reaction-tag') || bubble.querySelector('reaction-element') || bubble.querySelector('.bubble-content');
        dispatchContextMenu(tagEl!);
        if(variant === 'saved-tag-label') {
          await sleep(400);
          const pt = window.__langShotsApp!.locate('SavedTagLabelTag', [ACTIVE_MENU]) ||
            window.__langShotsApp!.locate('SavedTagRenameTag', [ACTIVE_MENU]);
          if(pt) (document.elementFromPoint(pt.x, pt.y)?.closest('.btn-menu.active .btn-menu-item') as HTMLElement)?.click();
        }
      } else if(variant === 'attached-stickers') {
        const [msg] = await injectFakeMessages([{
          message: 'Photo with stickers',
          media: {
            _: 'messageMediaPhoto',
            pFlags: {},
            photo: {
              _: 'photo',
              pFlags: {has_stickers: true},
              id: '9000040',
              access_hash: '0',
              file_reference: [],
              date: now - 60,
              sizes: [{_: 'photoSize', type: 'm', w: 320, h: 240, size: 1000}],
              dc_id: 2
            }
          }
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      } else if(variant === 'copy-filename') {
        const doc = makeMockDoc('9000050', 'pdf', {
          file_name: 'quarterly_report.pdf',
          attributes: [{_: 'documentAttributeFilename', file_name: 'quarterly_report.pdf'}]
        });
        await openDocumentMenu(doc);
      } else if(variant === 'saved-music') {
        await stubManager('appSavedMusicManager', 'isInProfile', () => false);
        const doc = makeMockDoc('9000060', 'audio', {
          duration: 180,
          attributes: [{_: 'documentAttributeAudio', duration: 180, title: 'Sunset Drive', performer: 'Synthwave', pFlags: {}}]
        });
        await openDocumentMenu(doc);
      } else if(variant === 'gif-save' || variant === 'gif-remove') {
        const doc = makeMockDoc('9000070', 'gif', {
          w: 240,
          h: 180,
          duration: 3,
          attributes: [
            {_: 'documentAttributeAnimated'},
            {_: 'documentAttributeVideo', pFlags: {}, duration: 3, w: 240, h: 180}
          ]
        });
        await stubAckedManager('appGifsManager', 'getGifs', () => variant === 'gif-remove' ? [doc] : []);
        await openDocumentMenu(doc);
      } else if(variant === 'sticker-unfav') {
        const doc = makeMockDoc('9000080', 'sticker', {
          mime_type: 'image/webp',
          sticker: 1,
          w: 512,
          h: 512,
          attributes: [
            {_: 'documentAttributeImageSize', w: 512, h: 512},
            {_: 'documentAttributeSticker', pFlags: {}, alt: '😀', stickerset: {_: 'inputStickerSetEmpty'}}
          ]
        });
        await stubAckedManager('appStickersManager', 'getFavedStickersStickers', () => [doc]);
        await openDocumentMenu(doc);
      } else if(variant === 'avatar-add-tag' || variant === 'avatar-edit-tag' || variant === 'avatar-open-group') {
        const sender = variant === 'avatar-open-group' ? groupPeerId : userPeerId;
        const [msg] = await injectFakeMessages([{
          out: false,
          fromId: sender,
          message: 'I can bring the sketches on Friday.'
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        const group = chat.bubbles.bubbleGroups.getItemByBubble(bubble)?.group;
        if(group && !group.avatar && chat.isAnyGroup) await group.createAvatar(msg, {peerId: sender});
        const avatarEl = group?.avatar?.node as HTMLElement;
        if(!avatarEl) throw new Error('bubbles-group-avatar not found');
        if(avatarEl.dataset.peerId !== String(sender)) throw new Error('unexpected avatar');
        if(variant === 'avatar-edit-tag') {
          const origGetRank = chat.bubbles.getAvatarAuthorRank.bind(chat.bubbles);
          chat.bubbles.getAvatarAuthorRank = () => ({role: 'member', text: 'Designer'});
          addCleanup(() => {
            chat.bubbles.getAvatarAuthorRank = origGetRank;
          });
        }
        dispatchContextMenu(avatarEl);
      } else if(variant === 'gift-another') {
        const [msg] = await injectFakeMessages([{
          _: 'messageService',
          out: true,
          action: {
            _: 'messageActionGiftStars',
            currency: 'USD',
            amount: '499',
            stars: '250'
          }
        }]);
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      } else if(variant.startsWith('noforwards-')) {
        await stubManager('appMessagesManager', 'canForward', () => false);
        await stubManager('appPeersManager', 'noForwards', () => true);
        if(variant === 'noforwards-user-you' || variant === 'noforwards-user-peer' || variant === 'noforwards-user') {
          const pFlags = variant === 'noforwards-user-you' ? {noforwards_my_enabled: true} :
            variant === 'noforwards-user-peer' ? {noforwards_peer_enabled: true} : {};
          await stubManager('appProfileManager', 'getCachedFullUser', () => ({_: 'userFull', pFlags}));
        }
        const [msg] = await injectFakeMessages([{
          message: 'The meeting starts at noon.',
          out: false,
          pFlags: {noforwards: true}
        }], {noForward: true});
        const bubble = chat.bubbles.getBubble(peerId, msg.mid) as HTMLElement;
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      } else if(variant === 'scheduled-msg' || variant === 'scheduled-selected') {
        const bubbles: HTMLElement[] = [...chat.bubbles.chatInner.querySelectorAll('.bubble:not(.service)[data-mid]')];
        const bubble = bubbles[bubbles.length - 1];
        if(!bubble) throw new Error('no scheduled bubble');
        if(variant === 'scheduled-selected') {
          await chat.selection.toggleByElement(bubble);
          addCleanup(() => chat.selection.cancelSelection());
          await sleep(250);
        }
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      } else if(variant === 'logs-media' || variant === 'monoforum-author') {
        const bubbles: HTMLElement[] = [...chat.bubbles.chatInner.querySelectorAll('.bubble:not(.service)[data-mid]')];
        const bubble = bubbles[bubbles.length - 1];
        if(!bubble) throw new Error('no bubble for ' + variant);
        dispatchContextMenu(bubble.querySelector('.bubble-content') || bubble);
      }
    },

    async allowTranscriptionRating() {
      await stubManager('appMessagesManager', 'canRateTranscription', () => true);
    },

    async dispatchTyping({peerId, userIds, action}: {peerId: PeerId, userIds: PeerId[], action: Obj}) {
      const {rootScope, appImManager} = w;
      const typings = userIds.map((id) => ({userId: id.toUserId(), action}));
      await stubManager('appProfileManager', 'getPeerTypings', (id: PeerId) => id === peerId ? typings : []);
      addCleanup(async() => {
        await stubManager('appProfileManager', 'getPeerTypings', () => []);
        rootScope.dispatchEventSingle('peer_typings', {peerId, typings: []});
      });
      rootScope.dispatchEventSingle('peer_typings', {peerId, typings});
      await sleep(400);
      const {subtitle} = appImManager.chat.topbar;
      if(!subtitle.querySelector('.peer-typing-description')) {
        // A peer change can still have an earlier status queued for the first frame.
        const apply = await appImManager.setPeerStatus({
          peerId, element: subtitle, needClear: true, useWhitespace: false, middleware: () => true
        });
        apply?.();
      }
    }
  };

  window.__chatUiMocks = {
    installWriteGuards,
    cleanup,
    run: (name, arg) => {
      const fn = handlers[name];
      if(!fn) throw new Error('unknown mock handler: ' + name);
      return fn(arg);
    }
  };
};

const mockCleanup = async(page: Page) => {
  await page.evaluate(() => window.__chatUiMocks!.cleanup());
  await page.locator(ACTIVE_MENU).first().waitFor({state: 'detached', timeout: 3000});
};

const runMock = (page: Page, name: string, arg?: any) => page.evaluate(({name, arg}) => window.__chatUiMocks!.run(name, arg), {name, arg});

const TYPING_ACTIONS: [string, Obj][] = [
  ['typing', {_: 'sendMessageTypingAction'}],
  ['photo', {_: 'sendMessageUploadPhotoAction', progress: 50}],
  ['rec-video', {_: 'sendMessageRecordVideoAction'}],
  ['video', {_: 'sendMessageUploadVideoAction', progress: 50}],
  ['rec-audio', {_: 'sendMessageRecordAudioAction'}],
  ['file', {_: 'sendMessageUploadDocumentAction', progress: 50}],
  ['game', {_: 'sendMessageGamePlayAction'}],
  ['sticker', {_: 'sendMessageChooseStickerAction'}],
  ['animations', {_: 'sendMessageEmojiInteractionSeen', emoticon: '🎉'}]
];

export function buildMockShots(plan: Plan, helpers: {
  menuOpened: (page: Page, count?: number) => Promise<void>,
  openPeer: (page: Page, peerId: PeerId, mid?: number) => Promise<void>,
  openMessageMenu: (page: Page, target: {peerId: PeerId, mid: number}) => Promise<void>,
  openToolsMenu: (page: Page) => Promise<void>,
  hoverSubmenu: (page: Page, key: string) => Promise<void>,
  clickMenuItem: (page: Page, key: string) => Promise<void>
}): Shot[] {
  const {kinds, rows} = plan;
  const {menuOpened} = helpers;
  const peer = (kind: ChatKind) => kinds[kind];
  const row = (peerId: PeerId) => `#column-left .chatlist-chat[data-peer-id="${peerId}"]`;
  const users = (plan.users?.length ? plan.users : [peer('user'), peer('bot'), peer('saved')]).filter(Boolean);
  const shots: Shot[] = [];
  const resizeMobile = async(page: Page) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.waitForTimeout(300);
  };
  const add = (shot: Shot) => shots.push({close: mockCleanup, ...shot});

  const closeSearch = async(page: Page) => {
    await page.evaluate(() => (window as any).appSidebarLeft.closeSearch());
    await page.waitForFunction(() => !(window as any).appSidebarLeft.searchSuper, null, {timeout: 3000});
    await mockCleanup(page);
  };

  add({item: 'cl--main-menu-pip', open: async(page) => {
    await runMock(page, 'moveToPip');
    const pip = page.frameLocator('#langshots-pip');
    await pip.locator('#column-left .sidebar-tools-button').first().click();
    await pip.locator(`${ACTIVE_MENU} .submenu-trigger`).last().hover();
    await pip.locator(ACTIVE_MENU).nth(1).waitFor();
    await page.waitForTimeout(500);
  }});

  add({item: 'cl--main-menu-collapsed', open: async(page) => {
    await runMock(page, 'setCollapsed', true);
    await helpers.openToolsMenu(page);
    await helpers.hoverSubmenu(page, 'CreateANew');
  }});
  for(const level of [1, 0]) {
    add({item: `cl--main-menu-more-${level ? 'reduced' : 'off'}`, open: async(page) => {
      await runMock(page, 'triggerPwaAndAnim', level);
      await page.waitForTimeout(300);
      await helpers.openToolsMenu(page);
      await page.waitForTimeout(200);
      await helpers.hoverSubmenu(page, 'MultiAccount.More');
    }});
  }
  add({item: 'cl--accounts-limit', open: async(page) => {
    await runMock(page, 'showAccountsLimit');
    await page.waitForSelector('.popup.active', {timeout: 10_000});
  }});
  add({item: 'cl--header-extras', open: async(page) => {
    await runMock(page, 'showHeaderExtras');
    await page.waitForSelector('#column-left .sidebar-lock-button', {timeout: 5_000});
    await page.locator('#column-left .sidebar-lock-button').hover();
    await page.waitForTimeout(700);
  }});
  if(plan.archive) {
    add({item: 'cl--archive-details', open: async(page) => {
      await page.locator('#column-left .chatlist-chat:not([data-peer-id])').first().click({button: 'right'});
      await menuOpened(page);
      await helpers.clickMenuItem(page, 'ArchiveFeatureDetails.MenuOption');
      await page.waitForSelector('.popup.active', {timeout: 10_000});
    }});
    add({item: 'cl--archive-menu-hidden', open: async(page) => {
      await runMock(page, 'hideArchiveSetting');
      await menuOpened(page);
    }});
  }

  // Tip cards & suggestions
  add({item: 'cl--tip-new-auth', open: (page) => runMock(page, 'showNewAuth')});
  add({item: 'cl--tip-new-auth-confirm', open: async(page) => {
    await runMock(page, 'showNewAuth', {action: 'confirm'});
    await page.waitForSelector('.toast', {timeout: 5_000});
  }});
  add({item: 'cl--tip-new-auth-deny', open: async(page) => {
    await runMock(page, 'showNewAuth', {action: 'deny'});
    await page.waitForSelector('.popup.active', {timeout: 10_000});
  }});
  if(peer('bot') !== undefined) {
    add({item: 'cl--tip-bot-review', open: (page) => runMock(page, 'showBotReview', {botPeerId: peer('bot'), withLocation: true})});
    add({item: 'cl--tip-bot-review-noloc', open: (page) => runMock(page, 'showBotReview', {botPeerId: peer('bot'), withLocation: false})});
  }
  add({item: 'cl--tip-frozen', open: (page) => runMock(page, 'showFrozenSuggestion')});
  add({item: 'cl--tip-passkey', open: (page) => runMock(page, 'showPromoSuggestion', 'SETUP_PASSKEY')});
  add({item: 'cl--tip-birthday-setup', open: (page) => runMock(page, 'showPromoSuggestion', 'BIRTHDAY_SETUP')});
  if(users.length >= 1) {
    add({item: 'cl--tip-birthday-single', open: (page) => runMock(page, 'showBirthdayContacts', {users: [users[0]]})});
    add({item: 'cl--tip-birthday-multi', open: (page) => runMock(page, 'showBirthdayContacts', {users: users.slice(0, 4)})});
    add({item: 'cl--tip-birthday-picker', open: async(page) => {
      await runMock(page, 'showBirthdayContacts', {users: users.slice(0, 4), openPicker: true});
      await page.waitForSelector('.popup.active', {timeout: 10_000});
    }});
  }

  // Connection status
  for(const mode of ['waiting', 'reconnecting', 'reconnect-in', 'updating'] as const) {
    add({item: `cl--conn-${mode}`, open: (page) => runMock(page, 'showConnectionStatus', mode)});
  }

  // Unread-only, folders, shared folder updates, empty placeholders, special dialog menus
  add({item: 'cl--unread-only', open: (page) => runMock(page, 'showUnreadOnlyEmpty')});
  add({item: 'cl--folder-menu-all', open: async(page) => {
    await runMock(page, 'addFakeFolder', {id: 201, title: 'Work'});
    const allTab = page.locator('#column-left [data-filter-id="0"]').first();
    await allTab.click({button: 'right'});
    await menuOpened(page);
  }});
  add({item: 'cl--folder-menu-custom', open: async(page) => {
    await runMock(page, 'addFakeFolder', {id: 202, title: 'Work'});
    const tab = page.locator('#column-left [data-filter-id="202"]').first();
    await tab.click({button: 'right'});
    await menuOpened(page);
  }});
  add({item: 'cl--folder-empty', open: async(page) => {
    await runMock(page, 'addFakeFolder', {id: 203, title: 'Empty', select: true});
  }});
  if(peer('user') !== undefined) {
    add({item: 'cl--folder-shared', open: async(page) => {
      await runMock(page, 'addFakeFolder', {id: 204, title: 'Shared', shared: true, peerId: peer('user'), select: true, openNotificationMenu: true});
      await menuOpened(page).catch(() => {});
    }});
  }
  add({item: 'cl--empty-contacts', open: (page) => runMock(page, 'showMainEmptyPlaceholder', true)});
  add({item: 'cl--empty-no-contacts', open: (page) => runMock(page, 'showMainEmptyPlaceholder', false)});
  if(peer('user') !== undefined && rows.user) {
    add({item: 'cl--special-badges', open: (page) => runMock(page, 'showSpecialRowBadges', {peerId: peer('user'), botId: peer('bot')})});
    add({item: 'cl--dialog-menu-unread', open: async(page) => {
      await runMock(page, 'stubUnreadDialog');
      await page.locator(row(peer('user')!)).first().click({button: 'right'});
      await menuOpened(page);
    }});
    add({item: 'cl--dialog-menu-recent', close: closeSearch, open: async(page) => {
      await runMock(page, 'openRecentSearchWithPeer', peer('user'));
      await page.locator(CHAT_LIST_SEARCH_FIELD).first().click();
      await page.waitForSelector('#column-left .search-group-recent .chatlist-chat', {timeout: 10_000});
      await page.locator('#column-left .search-group-recent .chatlist-chat').first().click({button: 'right'});
      await menuOpened(page);
    }});
  }
  if(peer('forum') !== undefined) {
    add({item: 'cl--dialog-menu-topic', open: async(page) => {
      await runMock(page, 'openForumTopicsForMenu', peer('forum'));
      await menuOpened(page);
    }});
  }
  if(peer('groupAdmin') !== undefined && rows.groupAdmin) {
    add({item: 'cl--dialog-menu-monoforum', open: async(page) => {
      await runMock(page, 'prepareMonoforumMenu', peer('groupAdmin'));
      await page.locator(row(peer('groupAdmin')!)).first().click({button: 'right'});
      await menuOpened(page);
    }});
    add({item: 'cl--dialog-menu-community', open: async(page) => {
      await runMock(page, 'prepareCommunityMenu', peer('groupAdmin'));
      await page.locator(row(peer('groupAdmin')!)).first().click({button: 'right'});
      await menuOpened(page);
    }});
  }

  add({item: 'gs--archive-filter', close: closeSearch, open: async(page) => {
    await runMock(page, 'openArchiveSearch');
    await page.waitForTimeout(500);
  }});
  add({item: 'gs--channels-joined', close: closeSearch, open: async(page) => {
    await runMock(page, 'openGlobalSearchTab', {type: 'channels'});
    await page.waitForTimeout(1000);
  }});
  if(peer('bot') !== undefined && peer('user') !== undefined) {
    add({item: 'gs--apps-empty', close: closeSearch, open: async(page) => {
      await runMock(page, 'stubAppsSearch', {botPeerId: peer('bot'), userPeerId: peer('user')});
      await runMock(page, 'openGlobalSearchTab', {type: 'apps'});
      await page.waitForFunction(() => window.__langShotsApp!.locate('UnknownBotUsers', ['.search-group-apps']), null, {timeout: 10_000});
    }});
  }
  if(peer('channelAdmin') !== undefined) {
    add({item: 'gs--sponsored-peer', close: closeSearch, open: async(page) => {
      await runMock(page, 'stubSponsoredPeerSearch', peer('channelAdmin'));
      await runMock(page, 'openGlobalSearchTab', {type: 'chats', query: 'test'});
      await page.waitForTimeout(1000);
    }});
  }
  add({item: 'gs--posts-nonpremium', close: closeSearch, open: async(page) => {
    await runMock(page, 'stubPostsFlood', {premium: false, limited: false});
    await runMock(page, 'openGlobalSearchTab', {type: 'posts'});
    await page.waitForTimeout(800);
  }});
  add({item: 'gs--posts-limited', close: closeSearch, open: async(page) => {
    await runMock(page, 'stubPostsFlood', {premium: true, limited: true});
    await runMock(page, 'openGlobalSearchTab', {type: 'posts', query: 'test'});
    await page.waitForTimeout(1000);
  }});
  if(peer('channelAdmin') !== undefined) {
    const channelPeers = [peer('channelMember')].filter(Boolean);
    add({item: 'gs--profile-similar-channels', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'openProfileSimilar', {peerId: peer('channelAdmin'), isBots: false, channelPeerIds: channelPeers, botPeerIds: []});
    }});
    add({item: 'gs--chat-similar-channels', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'openChatSimilarChannels', {channelPeerId: peer('channelAdmin'), recPeerIds: channelPeers});
    }});
  }
  if(peer('bot') !== undefined) {
    add({item: 'gs--profile-similar-bots', open: async(page) => {
      await helpers.openPeer(page, peer('bot')!);
      await runMock(page, 'openProfileSimilar', {peerId: peer('bot'), isBots: true, channelPeerIds: [], botPeerIds: users.filter((id) => id !== peer('user'))});
    }});
  }
  if(peer('user') !== undefined) {
    add({item: 'gs--private-search-found', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'openPrivateSearchTab', {peerId: peer('user')});
      await page.waitForTimeout(800);
    }});
  }

  if(peer('user') !== undefined) {
    for(const mode of ['peer-emoji', 'share-phone', 'req-channel', 'req-group']) {
      const open = async(page: Page) => {
        await helpers.openPeer(page, peer('user')!);
        await runMock(page, 'showChatActionsPlate', {mode, peerId: peer('user')});
      };
      add({item: `ct--actions-${mode}`, open});
      if(mode.startsWith('req-')) {
        add({item: `ct--actions-${mode}-popup`, open: async(page) => {
          await open(page);
          await page.locator('.pinned-actions-info').first().click();
          await page.waitForSelector('.popup.active', {timeout: 10_000});
        }});
      }
    }
  }
  if(peer('forum') !== undefined) {
    add({item: 'ct--actions-reopen-topic', open: async(page) => {
      await helpers.openPeer(page, peer('forum')!);
      await runMock(page, 'showChatActionsPlate', {mode: 'reopen-topic', peerId: peer('forum')});
    }});
  }
  if(peer('bot') !== undefined) {
    for(const effort of ['connect', 'low', 'medium', 'high', 'xhigh', 'max']) {
      add({item: `ct--agent-${effort}`, open: async(page) => {
        await helpers.openPeer(page, peer('bot')!);
        await runMock(page, 'showAgentComposer', effort);
        if(effort !== 'connect') {
          await page.locator('.agent-model-chip').click();
          await menuOpened(page);
        }
      }});
    }
    add({item: 'ct--actions-bot-photo', open: async(page) => {
      await helpers.openPeer(page, peer('bot')!);
      await runMock(page, 'showChatActionsPlate', {mode: 'bot-photo', peerId: peer('bot')});
    }});
  }

  // Chat automation plate
  if(peer('user') !== undefined && peer('bot') !== undefined) {
    add({item: 'ct--auto-active', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'showChatAutomationPlate', {peerId: peer('user'), botPeerId: peer('bot'), mode: 'active', openMenu: true});
      await menuOpened(page);
    }});
    add({item: 'ct--auto-paused', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'showChatAutomationPlate', {peerId: peer('user'), botPeerId: peer('bot'), mode: 'paused'});
    }});
    add({item: 'ct--auto-readonly', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'showChatAutomationPlate', {peerId: peer('user'), botPeerId: peer('bot'), mode: 'readonly', openMenu: true});
      await menuOpened(page);
    }});
  }

  // Other topbar plates
  if(peer('channelAdmin') !== undefined) {
    add({item: 'ct--live-watching', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'showTopbarLive', {channelPeerId: peer('channelAdmin'), watching: 42});
      await page.waitForTimeout(500);
    }});
    add({item: 'ct--live-noviewers', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'showTopbarLive', {channelPeerId: peer('channelAdmin'), watching: 0});
      await page.waitForTimeout(500);
    }});
  }
  if(peer('bot') !== undefined) {
    add({item: 'ct--sponsored-plate', open: async(page) => {
      await helpers.openPeer(page, peer('bot')!);
      await runMock(page, 'showTopbarSponsored', {botPeerId: peer('bot'), openMenu: true});
      await menuOpened(page);
    }});
  }
  if(peer('user') !== undefined) {
    add({item: 'ct--remove-fee', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'showTopbarRemoveFee', peer('user'));
    }});
    add({item: 'ct--pinned-call-menu', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'showPinnedCallAndMenu');
      await page.waitForSelector('.pinned-message-action-button', {timeout: 8000});
      await page.locator('.pinned-message-menu').last().click();
      await menuOpened(page);
    }});
    add({item: 'ct--audio-unknown', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'showAudioUnknownArtist', peer('user'));
    }});
    add({item: 'ct--theme-chooser', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'openThemeChooser', false);
    }});
    add({item: 'ct--theme-chooser-picked', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'openThemeChooser', true);
    }});
    add({item: 'ct--paid-tooltip-reaction', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'showPaidTooltip', 'reaction');
    }});
    add({item: 'ct--paid-tooltip-messages', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'showPaidTooltip', 'messages');
    }});
    add({item: 'ct--price-changed', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'showPaidTooltip', 'price-changed');
    }});
  }
  if(peer('groupAdmin') !== undefined) {
    add({item: 'ct--send-as', open: async(page) => {
      await helpers.openPeer(page, peer('groupAdmin')!);
      await runMock(page, 'showSendAsMenu', peer('groupAdmin'));
      await menuOpened(page);
    }});
  }

  // Topbar menus, auto-delete, modes
  if(peer('user') !== undefined) {
    add({item: 'ct--topbar-autodelete-menu', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await page.evaluate(() => (window as any).appImManager.chat.topbar.btnMore.click());
      await menuOpened(page);
      await helpers.hoverSubmenu(page, 'AutoDeleteMessagesShort');
    }});
    add({item: 'ct--topbar-autodelete-chat', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'openAutoDeleteCustomPopup');
      await page.waitForSelector('.popup.active', {timeout: 10_000});
    }});
  }
  if(peer('channelAdmin') !== undefined) {
    add({item: 'ct--topbar-autodelete-channel', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'openAutoDeleteCustomPopup');
      await page.waitForSelector('.popup.active', {timeout: 10_000});
    }});
    add({item: 'ct--topbar-channel-rtmp', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await page.evaluate(() => {
        const topbar = (window as any).appImManager.chat.topbar;
        (topbar.btnGroupCallMenu || topbar.container.querySelector('.chat-utils .btn-menu-toggle:not(.btn-more)'))?.click();
      });
      await menuOpened(page);
    }});
    if(peer('groupAdmin') !== undefined) {
      add({item: 'ct--topbar-channel-links', open: async(page) => {
        await helpers.openPeer(page, peer('channelAdmin')!);
        await runMock(page, 'prepareChannelTopbarLinks', {channelPeerId: peer('channelAdmin'), groupPeerId: peer('groupAdmin')});
        await page.evaluate(() => (window as any).appImManager.chat.topbar.btnMore.click());
        await menuOpened(page);
      }});
    }
    add({item: 'ct--channel-replies', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'openChannelReplies', peer('channelAdmin'));
    }});
    add({item: 'ct--mode-logs', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'openChatMode', {peerId: peer('channelAdmin'), mode: 'logs', userPeerId: peer('user')});
      await page.evaluate(() => (window as any).appImManager.chat.topbar.btnMore.click());
      await menuOpened(page);
    }});
    add({item: 'ct--mode-logs-mobile', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await resizeMobile(page);
      await runMock(page, 'openChatMode', {peerId: peer('channelAdmin'), mode: 'logs', userPeerId: peer('user')});
      await page.evaluate(() => (window as any).appImManager.chat.topbar.btnMore.click());
      await menuOpened(page);
    }});
    add({item: 'ct--mode-logs-media-menu', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'openChatMode', {peerId: peer('channelAdmin'), mode: 'logs', userPeerId: peer('user')});
      await runMock(page, 'openFakeMsgMenu', {variant: 'logs-media'});
      await menuOpened(page);
    }});
  }
  if(peer('bot') !== undefined) {
    add({item: 'ct--topbar-bot-add-both', open: async(page) => {
      await helpers.openPeer(page, peer('bot')!);
      await runMock(page, 'prepareBotAddBoth', peer('bot'));
      await page.evaluate(() => (window as any).appImManager.chat.topbar.btnMore.click());
      await menuOpened(page);
    }});
  }
  const selPeer = peer('groupMember') ?? peer('user');
  if(selPeer !== undefined) {
    add({item: 'ct--topbar-selection-clear', open: async(page) => {
      await helpers.openPeer(page, selPeer);
      await runMock(page, 'enterReportSelection');
      await page.evaluate(() => (window as any).appImManager.chat.topbar.btnMore.click());
      await menuOpened(page);
    }});
  }
  if(peer('user') !== undefined) {
    add({item: 'ct--mode-pinned', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'openChatMode', {peerId: peer('user'), mode: 'pinned'});
    }});
  }
  if(peer('saved') !== undefined) {
    add({item: 'ct--mode-scheduled', open: async(page) => {
      await helpers.openPeer(page, peer('saved')!);
      await runMock(page, 'openChatMode', {peerId: peer('saved'), mode: 'scheduled'});
    }});
    add({item: 'ct--mode-scheduled-menu', open: async(page) => {
      await helpers.openPeer(page, peer('saved')!);
      await runMock(page, 'openChatMode', {peerId: peer('saved'), mode: 'scheduled'});
      await runMock(page, 'openFakeMsgMenu', {variant: 'scheduled-msg'});
      await menuOpened(page);
    }});
    add({item: 'ct--mode-scheduled-selected', open: async(page) => {
      await helpers.openPeer(page, peer('saved')!);
      await runMock(page, 'openChatMode', {peerId: peer('saved'), mode: 'scheduled'});
      await runMock(page, 'openFakeMsgMenu', {variant: 'scheduled-selected'});
      await menuOpened(page);
    }});
  }
  if(peer('groupAdmin') !== undefined) {
    add({item: 'ct--mode-discussion', open: async(page) => {
      await helpers.openPeer(page, peer('groupAdmin')!);
      await runMock(page, 'openChatMode', {peerId: peer('groupAdmin'), mode: 'discussion'});
    }});
    add({item: 'ct--mode-welcome', open: async(page) => {
      await helpers.openPeer(page, peer('groupAdmin')!);
      await runMock(page, 'openChatMode', {peerId: peer('groupAdmin'), mode: 'welcome'});
      await page.evaluate(() => (window as any).appImManager.chat.topbar.btnMore.click());
      await menuOpened(page);
    }});
  }
  if(peer('forum') !== undefined) {
    add({item: 'ct--mode-topic', open: async(page) => {
      await helpers.openPeer(page, peer('forum')!);
      await runMock(page, 'openChatMode', {peerId: peer('forum'), mode: 'topic'});
    }});
  }
  if(peer('channelAdmin') !== undefined && peer('user') !== undefined) {
    add({item: 'ct--mode-monoforum', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'openChatMode', {peerId: peer('channelAdmin'), mode: 'monoforum'});
      await page.evaluate(() => (window as any).appImManager.chat.topbar.btnMore.click());
      await menuOpened(page);
    }});
    add({item: 'ct--mode-monoforum-thread', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'openChatMode', {peerId: peer('channelAdmin'), mode: 'monoforum-thread', monoforumThreadId: peer('user'), userPeerId: peer('user')});
      await runMock(page, 'openFakeMsgMenu', {variant: 'monoforum-author'});
      await menuOpened(page);
    }});
  }

  // In-chat topbar search
  if(selPeer !== undefined) {
    add({item: 'ct--search-empty', open: async(page) => {
      await helpers.openPeer(page, selPeer);
      await runMock(page, 'setupTopbarSearch', {mode: 'empty'});
    }});
    if(peer('user') !== undefined) {
      add({item: 'ct--search-empty-from', open: async(page) => {
        await helpers.openPeer(page, selPeer);
        await runMock(page, 'setupTopbarSearch', {mode: 'empty-from', filterPeerId: peer('user')});
      }});
    }
    add({item: 'ct--search-hashtag-help', open: async(page) => {
      await helpers.openPeer(page, selPeer);
      await runMock(page, 'setupTopbarSearch', {mode: 'hashtag-help'});
    }});
    add({item: 'ct--search-hashtag-empty', open: async(page) => {
      await helpers.openPeer(page, selPeer);
      await runMock(page, 'setupTopbarSearch', {mode: 'hashtag-empty'});
    }});
    add({item: 'ct--search-hashtag-stories', open: async(page) => {
      await helpers.openPeer(page, selPeer);
      await runMock(page, 'setupTopbarSearch', {mode: 'hashtag-stories', userPeerId: peer('user')});
    }});
    for(const variant of ['list', 'chat', 'empty']) {
      add({item: `ct--search-mobile-${variant}`, open: async(page) => {
        await resizeMobile(page);
        await helpers.openPeer(page, selPeer);
        await runMock(page, 'setupTopbarSearch', variant === 'empty' ? {mode: 'mobile-empty'} :
          {mode: 'mobile-results', userPeerId: peer('user'), toggleList: variant === 'chat'});
      }});
    }
  }

  if(plan.messages.voice) {
    add({item: 'mm--rate-transcription', open: async(page) => {
      await runMock(page, 'allowTranscriptionRating');
      await helpers.openMessageMenu(page, plan.messages.voice!);
    }});
  }
  const msgTarget = peer('groupAdmin') ?? peer('user');
  if(msgTarget !== undefined) {
    for(const variant of [
      'text-email', 'text-username', 'text-hashtag', 'text-selected',
      'selection-copy', 'pinned-replies', 'reply-thread', 'ephemeral-anchored',
      'views-nobody', 'views-seen', 'views-reacted', 'views-reacted-fast',
      'custom-emoji-one', 'custom-emoji-many', 'reaction-pack',
      'attached-stickers', 'copy-filename', 'saved-music', 'gif-save', 'gif-remove', 'sticker-unfav'
    ]) {
      add({item: `mm--${variant}`, open: async(page) => {
        await helpers.openPeer(page, msgTarget);
        await runMock(page, 'openFakeMsgMenu', {variant, userPeerId: peer('user'), groupPeerId: peer('groupMember') ?? peer('groupAdmin')});
        await menuOpened(page);
      }});
    }
    for(const variant of ['checklist-item', 'poll-option']) {
      add({item: `mm--${variant}`, open: async(page) => {
        await helpers.openPeer(page, msgTarget);
        await runMock(page, 'openFakeMsgMenu', {variant, userPeerId: peer('user')});
        await menuOpened(page);
        const trigger = page.locator(`${ACTIVE_MENU} .btn-menu-item.submenu-trigger`).first();
        if(await trigger.count()) {
          await trigger.hover();
          await menuOpened(page, 2).catch(() => {});
        }
      }});
    }
  }
  if(peer('channelAdmin') !== undefined) {
    add({item: 'mm--factcheck', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'factcheck'});
      await menuOpened(page);
    }});
    add({item: 'mm--factcheck-popup', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'factcheck-popup'});
      await page.waitForSelector('.popup.active', {timeout: 10_000});
    }});
    add({item: 'mm--noforwards-channel', open: async(page) => {
      await helpers.openPeer(page, peer('channelAdmin')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'noforwards-channel'});
      await menuOpened(page);
    }});
  }
  if(peer('groupAdmin') !== undefined && peer('user') !== undefined) {
    add({item: 'mm--avatar-add-tag', open: async(page) => {
      await helpers.openPeer(page, peer('groupAdmin')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'avatar-add-tag', userPeerId: peer('user')});
      await menuOpened(page);
    }});
    add({item: 'mm--avatar-edit-tag', open: async(page) => {
      await helpers.openPeer(page, peer('groupAdmin')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'avatar-edit-tag', userPeerId: peer('user')});
      await menuOpened(page);
    }});
    if(peer('groupMember') !== undefined) {
      add({item: 'mm--avatar-open-group', open: async(page) => {
        await helpers.openPeer(page, peer('groupAdmin')!);
        await runMock(page, 'openFakeMsgMenu', {variant: 'avatar-open-group', groupPeerId: peer('groupMember')});
        await menuOpened(page);
      }});
    }
    add({item: 'mm--noforwards-group', open: async(page) => {
      await helpers.openPeer(page, peer('groupAdmin')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'noforwards-group'});
      await menuOpened(page);
    }});
  }
  if(peer('bot') !== undefined) {
    add({item: 'mm--noforwards-bot', open: async(page) => {
      await helpers.openPeer(page, peer('bot')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'noforwards-bot'});
      await menuOpened(page);
    }});
  }
  if(peer('user') !== undefined) {
    add({item: 'mm--views-pm', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'views-pm'});
      await menuOpened(page);
    }});
    add({item: 'mm--gift-another', open: async(page) => {
      await helpers.openPeer(page, peer('user')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'gift-another'});
      await menuOpened(page);
    }});
    for(const variant of ['noforwards-user', 'noforwards-user-you', 'noforwards-user-peer']) {
      add({item: `mm--${variant}`, open: async(page) => {
        await helpers.openPeer(page, peer('user')!);
        await runMock(page, 'openFakeMsgMenu', {variant});
        await menuOpened(page);
      }});
    }
  }
  if(peer('saved') !== undefined) {
    add({item: 'mm--emoji-status', open: async(page) => {
      await helpers.openPeer(page, peer('saved')!);
      const dropdown = (show: boolean) => page.evaluate((show) =>
        (window as any).appImManager.chat.input.emoticonsDropdown.toggle(show), show);
      await dropdown(true);
      await page.locator('.emoji-dropdown.active .emoji-tabs-emoji').first().click();
      await page.waitForSelector('.emoji-dropdown.active .super-emoji');
      await dropdown(false);
      await page.waitForFunction(() => !(window as any).appImManager.chat.input.emoticonsDropdown.isDisplayed());
      const id = await runMock(page, 'recentStatusEmoji');
      await dropdown(true);
      const emoji = page.locator(`.emoji-dropdown.active .super-emoji-custom:has([data-doc-id="${id}"])`).first();
      await emoji.click({button: 'right', timeout: 8000});
      await menuOpened(page);
    }});
    add({item: 'mm--saved-tag', open: async(page) => {
      await helpers.openPeer(page, peer('saved')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'saved-tag'});
      await menuOpened(page);
    }});
    add({item: 'mm--saved-tag-label', open: async(page) => {
      await helpers.openPeer(page, peer('saved')!);
      await runMock(page, 'openFakeMsgMenu', {variant: 'saved-tag-label'});
      await page.waitForSelector('.popup.active', {timeout: 10_000});
    }});
  }

  const otherShots = shots.splice(0);
  if(peer('user') !== undefined) {
    const uid = peer('user');
    for(const [name, action] of TYPING_ACTIONS) {
      add({item: `ty--user-${name}`, open: async(page) => {
        await helpers.openPeer(page, peer('user')!);
        await runMock(page, 'dispatchTyping', {peerId: peer('user'), userIds: [uid], action});
      }});
    }
  }
  const groupForTyping = peer('groupAdmin') ?? peer('groupMember');
  if(groupForTyping !== undefined && users.length >= 1) {
    const u1 = users[0];
    const u2 = users[1] ?? users[0];
    const u3 = users[2] ?? users[1] ?? users[0];
    for(const [name, action] of TYPING_ACTIONS) {
      add({item: `ty--chat-${name}`, open: async(page) => {
        await helpers.openPeer(page, groupForTyping);
        await runMock(page, 'dispatchTyping', {peerId: groupForTyping, userIds: [u1], action});
      }});
    }
    for(const [name, action] of TYPING_ACTIONS.filter(([n]) => n !== 'animations')) {
      add({item: `ty--pair-${name}`, open: async(page) => {
        await helpers.openPeer(page, groupForTyping);
        await runMock(page, 'dispatchTyping', {peerId: groupForTyping, userIds: [u1, u2], action});
      }});
      add({item: `ty--multi-${name}`, open: async(page) => {
        await helpers.openPeer(page, groupForTyping);
        await runMock(page, 'dispatchTyping', {peerId: groupForTyping, userIds: [u1, u2, u3], action});
      }});
    }
  }

  return shots.concat(otherShots);
}
