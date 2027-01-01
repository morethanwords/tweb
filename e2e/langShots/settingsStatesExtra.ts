import {waitForKey} from './sandbox';
import type {State, Steps} from './settingsStates';

const ACTIVE_LEFT = '#column-left .sidebar-slider-item.active';
const RIGHT_ROOTS = ['.popup', '.btn-menu.active', '#column-right .sidebar-slider-item.active', '#column-right'];
const CENTER_ROOTS = ['.popup', '.btn-menu.active', '#column-center'];
const MOUNT_ROOT = '#langshots-se-mount';

const now = () => Math.floor(Date.now() / 1000);

/** A connected chatbot, made of a bot the test servers know */
export const openChatAutomation = (s: Steps, withBot: boolean) => s.run(async(h, withBot) => {
  const connectedBot = withBot ? {
    _: 'connectedBot',
    bot_id: await h.userId('BotFather'),
    recipients: {_: 'businessBotRecipients', pFlags: {existing_chats: true, contacts: true}, users: [] as number[]},
    rights: {_: 'businessBotRights', pFlags: {reply: true, read_messages: true}}
  } : undefined;
  await h.open('AppChatAutomationTab', {connectedBot});
}, withBot);

/** Pressing the back button of the tab on top: a screen with unsaved changes asks first */
export const tryClose = (s: Steps) => s.click('AccDescr.Back');

const PASSWORD_STATE = {
  _: 'account.password',
  hint: 'hint',
  email_unconfirmed_pattern: '',
  new_algo: {_: 'passwordKdfAlgoUnknown'},
  new_secure_algo: {_: 'securePasswordKdfAlgoUnknown'}
};

/**
 * A two-step verification screen on a made-up state: its steps take what they are given and send nothing unless
 * submitted. No recovery email by default: "Forgot password?" with one would ask the server to mail a code.
 */
// * the tabs ask for the password's state again, and would show the account's own hint: they get this one
export const openTwoStep = (s: Steps, name: string, payload: object, hasPassword = true, patch: {pending_reset_date?: number, pFlags?: {has_recovery: true}} = {}) => s.run(async(h, {name, payload, state}) => {
  const toolbox = (window as any).__langShotsApp;
  await toolbox.stubManager('passwordManager', 'getState', () => state);
  h.onCleanup(() => toolbox.unstubManagers());
  await h.open(name, {state, ...payload});
}, {name, payload, state: {...PASSWORD_STATE, ...patch, pFlags: {...patch.pFlags, has_password: hasPassword}}});

/**
 * The passcode screen as it stands with a passcode set: the tab is told so the way the worker tells it, in this page
 * only, and told back at cleanup. The account keeps having none.
 */
export function openPasscodeEnabled(s: Steps) {
  return s.run(async(h) => {
    const {PASSCODE_ENABLED_KEY} = await h.appImport('/src/lib/commonStateStorage.ts');
    await h.open('AppPasscodeLockTab');
    await h.sleep(500);
    const tell = (enabled: boolean) => h.rootScope.dispatchEventSingle('settings_updated', {
      key: PASSCODE_ENABLED_KEY,
      value: enabled,
      settings: {passcode: {enabled}}
    });
    tell(true);
    h.onCleanup(() => tell(false));
  });
}

/** The menu behind the ⋮ of the tab's header, found by its name where it has one */
export async function openHeaderMenu(s: Steps) {
  try {
    await s.click('MultiAccount.More');
  } catch{
    await s.page.locator('#column-left .sidebar-slider-item.active .sidebar-header .btn-menu-toggle:visible').first().click();
    await s.settle();
  }
}

/** Runs `s.run` with `rootScope.premium` temporarily set to `value` in this tab only */
export function setPremiumInTab(s: Steps, value: boolean) {
  return s.run(async(h, value) => h.onCleanup(await window.__langShotsApp!.setPremium(value)), value);
}

/** Opens `AppSpeechToTextTab` with a mocked on-device catalog (installed, updatable, downloading, and variants) */
function openSpeechToTextMock(s: Steps, nonPremium = false) {
  return s.run(async(h, nonPremium) => {
    const toolbox = (window as any).__langShotsApp;
    const [
      {getTinyAsrModels, getTinyAsrHelper, TINYASR_VAD, TINYASR_LID},
      {refreshTinyAsrCatalog},
      {TINYASR_API_VERSION},
      {TINYASR_CACHE_NAME},
      {shareTinyAsrTransfer},
      {bindManagersToSession}
    ] = await Promise.all([
      h.appImport('/src/lib/dictation/tinyasr/catalog.ts'),
      h.appImport('/src/lib/dictation/tinyasr/serverCatalog.ts'),
      h.appImport('/src/lib/dictation/tinyasr/wasm.ts'),
      h.appImport('/src/lib/dictation/tinyasr/modelStore.ts'),
      h.appImport('/src/lib/dictation/tinyasr/transfers.ts'),
      h.appImport('/src/lib/accounts/bindManagersToAccount.ts')
    ]);

    if(nonPremium) h.onCleanup(await toolbox.setPremium(false));

    const storageKey = 'tweb-tinyasr-catalog';
    const previous = localStorage.getItem(storageKey);
    const prevModels = [...getTinyAsrModels(), getTinyAsrHelper(TINYASR_VAD), getTinyAsrHelper(TINYASR_LID)].filter(Boolean);
    const entries = [
      {documentId: 'doc-vad', languages: [TINYASR_VAD], bytes: 2 * 1024 * 1024, version: TINYASR_API_VERSION},
      {documentId: 'doc-en-v1', languages: ['en'], bytes: 38 * 1024 * 1024, version: TINYASR_API_VERSION},
      {documentId: 'doc-de-v2', languages: ['de'], bytes: 42 * 1024 * 1024, version: TINYASR_API_VERSION},
      {documentId: 'doc-fr-v1', languages: ['fr'], bytes: 41 * 1024 * 1024, version: TINYASR_API_VERSION},
      {documentId: 'doc-no-v1', languages: ['no-Bokmal', 'no-Nynorsk'], bytes: 44 * 1024 * 1024, version: TINYASR_API_VERSION}
    ];
    const modelsFor = (files: typeof entries) => async() => files.map(({documentId, bytes, languages, version}) => ({
      document: {id: documentId, size: bytes}, languages, version
    }));
    // Refresh also keeps a copy in memory. Give each list its own owner to bypass the per-session refresh throttle.
    const apply = (files: typeof entries) => refreshTinyAsrCatalog({
      force: true, managers: {appTranscriptionModelsManager: {getTranscriptionModels: modelsFor(files)}}
    });
    h.onCleanup(async() => {
      toolbox.unstubManagers();
      await apply(prevModels);
      if(previous === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, previous);
    });
    await toolbox.stubManager('appTranscriptionModelsManager', 'getTranscriptionModels', modelsFor(entries));
    await toolbox.stubManager('appStateManager', 'setByKey', (): undefined => undefined);
    await apply(entries);

    const manifestUrl = 'https://tinyasr.invalid/manifest.json';
    const cache = await caches.open(TINYASR_CACHE_NAME);
    const prevManifest = await cache.match(manifestUrl);
    const prevManifestText = prevManifest ? await prevManifest.text() : undefined;
    const vadKey = 'https://tinyasr.invalid/document/doc-vad';
    const enKey = 'https://tinyasr.invalid/document/doc-en-v1';
    const deKey = 'https://tinyasr.invalid/document/doc-de-v1';
    const mockManifest = {
      lines: {
        'silero-vad': {documentId: 'doc-vad', key: vadKey, bytes: 1, gzip: false, languages: ['silero-vad']},
        en: {documentId: 'doc-en-v1', key: enKey, bytes: 1, gzip: false, languages: ['en']},
        de: {documentId: 'doc-de-v1', key: deKey, bytes: 1, gzip: false, languages: ['de']}
      }
    };
    await cache.put(vadKey, new Response('x', {headers: {'content-length': '1'}}));
    await cache.put(enKey, new Response('x', {headers: {'content-length': '1'}}));
    await cache.put(deKey, new Response('x', {headers: {'content-length': '1'}}));
    await cache.put(manifestUrl, new Response(JSON.stringify(mockManifest), {headers: {'content-type': 'application/json'}}));

    let finishTransfer!: () => void;
    const owner = bindManagersToSession(h.rootScope.managers);
    void shareTinyAsrTransfer({kind: 'install', modelId: 'fr', missingOnly: false, owner}, (transfer: any) => {
      transfer.report(16 * 1024 * 1024, 41 * 1024 * 1024);
      return new Promise<void>((resolve) => finishTransfer = resolve);
    }).catch(() => {});

    h.onCleanup(async() => {
      finishTransfer?.();
      const cleanupCache = await caches.open(TINYASR_CACHE_NAME);
      await cleanupCache.delete(vadKey);
      await cleanupCache.delete(enKey);
      await cleanupCache.delete(deKey);
      if(prevManifestText !== undefined) {
        await cleanupCache.put(manifestUrl, new Response(prevManifestText, {headers: {'content-type': 'application/json'}}));
      } else {
        await cleanupCache.delete(manifestUrl);
      }
    });

    await h.open('AppSpeechToTextTab');
  }, nonPremium);
}

const searchSettings = async(s: Steps, query: string) => {
  await s.run((h) => {
    h.onCleanup(() => {
      (document.querySelector('.settings-search-layer .sidebar-close-button') as HTMLElement)?.click();
    });
  });
  await s.page.locator(`${ACTIVE_LEFT} .sidebar-header .tgico-search, ${ACTIVE_LEFT} .sidebar-header button.btn-icon`).nth(1).click();
  await s.page.waitForTimeout(300);
  const input = s.page.locator('.settings-search-layer .input-search-input').first();
  await input.fill(query);
  await s.page.waitForTimeout(400);
  await s.settle();
};

const openForum = async(s: Steps, mode: 'admin' | 'join' | 'apply' | 'selection') => {
  await s.run(async(h, mode) => {
    const toolbox = window.__langShotsApp;
    const apiManagerProxy = (window as any).apiManagerProxy;
    const {GroupForumTab} = await h.appImport('/src/components/forumTab/groupForumTab.ts');
    const admin = mode === 'admin' || mode === 'selection';
    const chatId = {admin: 999888760, join: 999888761, apply: 999888762, selection: 999888763}[mode];
    const peerId = -chatId;
    const date = Math.floor(Date.now() / 1000);
    const chatObj = {
      _: 'channel',
      id: chatId,
      title: {admin: 'Forum Group', join: 'Public Forum', apply: 'Private Forum', selection: 'Topics Forum'}[mode],
      access_hash: '1',
      date,
      pFlags: {megagroup: true, forum: true, ...(admin ? {creator: true} : {left: true, join_request: mode === 'apply'})},
      admin_rights: admin ? {_: 'chatAdminRights', pFlags: {manage_topics: true, invite_users: true, delete_messages: true}} : undefined
    };
    const previous = apiManagerProxy.mirrors.peers[peerId];
    apiManagerProxy.mirrors.peers[peerId] = chatObj;
    h.onCleanup(() => {
      if(previous) apiManagerProxy.mirrors.peers[peerId] = previous;
      else delete apiManagerProxy.mirrors.peers[peerId];
      toolbox!.unstubManagers();
    });
    await toolbox!.stubManager('appChatsManager', 'getChat', (id: number) => id === chatId ? chatObj : apiManagerProxy.getChat(id));
    await toolbox!.stubManager('appChatsManager', 'hasRights', () => admin);
    await toolbox!.stubManager('appProfileManager', 'getChatFull', () => ({_: 'channelFull', id: chatId, pFlags: {}, participants_count: 12}), {cached: true});
    await toolbox!.stubManager('appProfileManager', 'getOnlines', () => 1, {cached: true});
    await toolbox!.stubManager('apiUpdatesManager', 'subscribeToChannelUpdates', () => {});
    await toolbox!.stubManager('apiUpdatesManager', 'unsubscribeFromChannelUpdates', () => {});
    const dialogs = mode === 'selection' ? [{
      _: 'forumTopic',
      id: 2,
      peerId,
      date,
      title: 'Announcements',
      icon_color: 0x6fb9f0,
      top_message: 2,
      read_inbox_max_id: 2,
      read_outbox_max_id: 2,
      unread_count: 0,
      unread_mentions_count: 0,
      unread_reactions_count: 0,
      from_id: {_: 'peerUser', user_id: h.rootScope.myId},
      notify_settings: {_: 'peerNotifySettings', pFlags: {}},
      pFlags: {}
    }] : [];
    await toolbox!.stubManager('dialogsStorage', 'getDialogs', () => ({dialogs, isEnd: true, count: dialogs.length}));
    await toolbox!.stubManager('appMessagesManager', 'getTopicsSelectionActions', () => ({
      read: false, pin: true, mute: true, close: true, delete: true
    }));
    const tab = h.slider.createTab(GroupForumTab);
    await tab.open({peerId, managers: h.rootScope.managers});
    if(mode === 'selection') {
      await h.sleep(400);
      const row = tab.container.querySelector('[data-thread-id]');
      if(!row) throw new Error('Forum topic not shown');
      tab.selection.toggleByElement(row);
    }
  }, mode);
  await s.settle();
  if(mode !== 'selection') await openHeaderMenu(s);
};

const openBotForum = (s: Steps, count: number) => s.run(async(h, count) => {
  const toolbox = (window as any).__langShotsApp;
  const {BotforumTab} = await h.appImport('/src/components/forumTab/botforumTab.ts');
  const botId = await h.userId('BotFather');
  await toolbox.stubManager('dialogsStorage', 'getDialogs', () => ({dialogs: [] as any[], isEnd: true, count}));
  h.onCleanup(() => toolbox.unstubManagers());
  const tab = h.slider.createTab(BotforumTab);
  await tab.open({peerId: botId, managers: h.rootScope.managers});
}, count);

const showChatsTip = (s: Steps, empty: boolean) => s.run(async(h, empty) => {
  const toolbox = (window as any).__langShotsApp;
  const [
    {mountSolidComponent},
    {getMiddleware},
    {default: SolidJSHotReloadGuardProvider},
    {default: ChatsTipCard},
    {appState, setAppStateSilent}
  ] = await Promise.all([
    h.appImport('/src/helpers/solid/wrapSolidComponent.ts'),
    h.appImport('/src/helpers/middleware.ts'),
    h.appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx'),
    h.appImport('/src/components/chatTips/chatsCard.tsx'),
    h.appImport('/src/stores/appState.ts')
  ]);
  const prevRecent = [...(appState.recentSearch || [])];
  const prevClosed = [...(appState.recentlyClosedChats || [])];
  const recent = empty ? [] : [await h.userId('BotFather')];
  setAppStateSilent('recentSearch', recent);
  setAppStateSilent('recentlyClosedChats', [...recent]);
  if(empty) await toolbox.stubManager('appUsersManager', 'getTopPeers', (): any[] => []);

  const mw = getMiddleware();
  const host = document.createElement('div');
  host.id = 'langshots-se-mount';
  host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--background-color-true);display:flex;align-items:center;justify-content:center;';
  const mounted = mountSolidComponent(() => SolidJSHotReloadGuardProvider({
    get children() {
      return ChatsTipCard();
    }
  }), mw.get());
  host.append(mounted.element);
  document.body.append(host);
  h.onCleanup(() => {
    mw.destroy();
    host.remove();
    setAppStateSilent('recentSearch', prevRecent);
    setAppStateSilent('recentlyClosedChats', prevClosed);
    if(empty) toolbox.unstubManagers();
  });
}, empty);

const RECOVERY = {pFlags: {has_recovery: true}} as const;

async function enterCode(s: Steps) {
  await s.settle();
  await s.page.locator(`${ACTIVE_LEFT} input`).first().click();
  await s.page.keyboard.type('123456', {delay: 30});
  await s.page.waitForTimeout(600);
  await s.settle();
}

async function confirmEmail(s: Steps, type: string) {
  await s.run((_h, type) => window.__langShotsApp!.stubManager('passwordManager', 'confirmPasswordEmail', () => Promise.reject({type})), type);
  await openTwoStep(s, 'AppTwoStepVerificationEmailConfirmationTab', {email: 'e***@example.com', length: 6}, true, RECOVERY);
  await enterCode(s);
}

async function changeLoginEmail(s: Steps, email: string, type?: string) {
  await s.run(async(h, type) => {
    const toolbox = window.__langShotsApp;
    await toolbox!.stubManager('appAccountManager', 'sendVerifyEmailCode', () => type ? Promise.reject({type}) : {
      _: 'account.sentEmailCode', email_pattern: 'user@example.com', length: 6
    });
    await toolbox!.stubManager('appAccountManager', 'verifyEmail', () => Promise.reject({type: 'CODE_INVALID'}));
    h.onCleanup(() => toolbox!.unstubManagers());
    const {openChangeLoginEmailTab} = await h.appImport('/src/components/sidebarLeft/tabs/changeLoginEmail.tsx');
    await openChangeLoginEmailTab(h.slider, {login_email_pattern: 'e***@example.com'});
  }, type);
  await s.settle();
  await s.type('EmailSetup.InputCaption', email);
  await s.click('Continue');
  if(!type) await enterCode(s);
}

async function mountFolderMenu(s: Steps) {
  await s.run(async(h) => {
    const {default: AddToFolderDropdownMenu} = await h.appImport('/src/components/addToFolderDropdownMenu/index.tsx');
    const host = document.createElement('div');
    host.id = 'langshots-se-mount';
    host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--surface-color);display:flex;align-items:center;justify-content:center;';
    const {default: makeDialogFilter} = await h.appImport('/src/tests/helpers/dialogFilter.ts');
    const filters = Array.from({length: 10}, (_, i) => makeDialogFilter(100 + i, 100 + i, {
      title: {_: 'textWithEntities', text: `Folder ${i + 1}`, entities: []}
    }));
    const menu = new AddToFolderDropdownMenu();
    menu.feedProps({
      dialog: {_: 'dialog', peerId: h.rootScope.myId} as any,
      filters: filters as any,
      currentFilter: () => 0
    });
    menu.classList.add('active', 'was-open');
    Object.assign(menu.style, {position: 'relative', inset: 'auto'});
    host.append(menu);
    document.body.append(host);
    h.onCleanup(() => host.remove());
  });
  await s.settle();
}

/** A user's profile with `patch` over what the server says of them */
const openPatchedProfile = (s: Steps, userId: number, patch: object) => s.run(async(h, {userId, patch}) => {
  const {appImManager, appSidebarRight, __langShotsApp: toolbox} = window as any;
  const full = await h.rootScope.managers.appProfileManager.getProfile(userId);
  h.onCleanup(() => {
    appSidebarRight.toggleSidebar(false);
    toolbox.unstubManagers();
    h.rootScope.dispatchEventSingle('peer_full_update', userId);
  });
  // * a copy each time, as from the worker: the store changes what it is given in place
  const getFull = (id: number) => ({...full, ...(id === userId && patch)});
  await toolbox.stubManager('appProfileManager', 'getProfile', getFull);
  await toolbox.stubManager('appProfileManager', 'getProfileByPeerId', getFull);
  // * on a phone the chat, open, takes the screen from the profile
  await appImManager.setInnerPeer({peerId: userId});
  await h.sleep(600);
  await toolbox.showProfile(userId);
  h.rootScope.dispatchEventSingle('peer_full_update', userId);
}, {userId, patch});

export const EXTRA_STATES: State[] = [
  // ── Speech to Text (21 keys) ─────────────────────────────────────────────
  {
    id: 'AppSpeechToTextTab.models',
    run: async(s) => {
      await openSpeechToTextMock(s, false);
      await s.settle();
    }
  },
  {
    id: 'AppSpeechToTextTab.cloudPremium',
    run: async(s) => {
      await openSpeechToTextMock(s, true);
      await s.settle();
      await s.click('SpeechToText.TranscriptionCloud');
    }
  },

  // ── Data & Storage: auto-download subtitles & storage quota errors ───────
  {
    id: 'AppDataAndStorageTab.autoDownloadSubtitles',
    run: (s) => s.run(async(h) => {
      const {appSettings, setAppSettingsSilent} = await h.appImport('/src/stores/appSettings.ts');
      const prevAuto = JSON.parse(JSON.stringify(appSettings.autoDownload));
      const prevNew = JSON.parse(JSON.stringify(appSettings.autoDownloadNew));
      setAppSettingsSilent('autoDownload', {
        contacts: true,
        private: true,
        groups: true,
        channels: true,
        photo: {contacts: true, private: true, groups: false, channels: false},
        video: {contacts: false, private: false, groups: true, channels: true},
        file: {contacts: true, private: false, groups: false, channels: false}
      });
      setAppSettingsSilent('autoDownloadNew', {
        ...prevNew,
        pFlags: {},
        file_size_max: 10 * 1024 * 1024
      });
      h.onCleanup(() => {
        setAppSettingsSilent('autoDownload', prevAuto);
        setAppSettingsSilent('autoDownloadNew', prevNew);
      });
      await h.open('AppDataAndStorageTab');
    })
  },
  {
    id: 'AppDataAndStorageTab.autoDownloadOff',
    run: (s) => s.run(async(h) => {
      const {appSettings, setAppSettingsSilent} = await h.appImport('/src/stores/appSettings.ts');
      const prevAuto = JSON.parse(JSON.stringify(appSettings.autoDownload));
      setAppSettingsSilent('autoDownload', {
        ...prevAuto,
        photo: {contacts: false, private: false, groups: false, channels: false}
      });
      h.onCleanup(() => setAppSettingsSilent('autoDownload', prevAuto));
      await h.open('AppDataAndStorageTab');
    })
  },
  {
    id: 'AppDataAndStorageTab.clearStreamChunks',
    run: async(s) => {
      await s.run((h) => h.open('AppDataAndStorageTab'));
      await s.settle();
      await s.click('StorageQuota.Clear', 1);
    }
  },
  {
    id: 'AppDataAndStorageTab.storageFailed',
    run: async(s) => {
      await s.run(async(h) => {
        const origOpen = caches.open.bind(caches);
        caches.open = () => Promise.reject(new Error('mock cache unavailable'));
        h.onCleanup(() => { caches.open = origOpen; });
        await h.open('AppDataAndStorageTab');
      });
      await s.settle();
      await s.click('StorageQuota.Clear', 0);
    }
  },

  // ── Chat Folders & Folder Tags ───────────────────────────────────────────
  {
    id: 'AppChatFoldersTab.filterTypes',
    run: (s) => s.run(async(h) => {
      const toolbox = (window as any).__langShotsApp;
      const {default: makeDialogFilter} = await h.appImport('/src/tests/helpers/dialogFilter.ts');
      const makeFilter = (id: number, title: string, flag: string) => makeDialogFilter(id, id, {
        title: {_: 'textWithEntities', text: title, entities: []},
        pFlags: {[flag]: true}
      });
      const fakeFilters = [
        makeFilter(10, 'Contacts', 'contacts'),
        makeFilter(11, 'Non-Contacts', 'non_contacts'),
        makeFilter(12, 'Groups', 'groups'),
        makeFilter(13, 'Channels', 'broadcasts'),
        makeFilter(14, 'Bots', 'bots')
      ];
      await toolbox.stubManager('filtersStorage', 'getDialogFilters', () => fakeFilters);
      await toolbox.stubManager('filtersStorage', 'getFiltersOrder', () => fakeFilters.map((f) => f.id));
      await toolbox.stubManager('filtersStorage', 'getSuggestedDialogsFilters', (): any[] => []);
      h.onCleanup(() => toolbox.unstubManagers());
      await h.open('AppChatFoldersTab', h.tabs.AppChatFoldersTab.getInitArgs());
    })
  },
  {
    id: 'AppChatFoldersTab.nonPremium',
    run: async(s) => {
      await setPremiumInTab(s, false);
      await s.run((h) => h.open('AppChatFoldersTab', h.tabs.AppChatFoldersTab.getInitArgs()));
    }
  },
  {
    id: 'AppEditFolderTab.nonPremiumColor',
    run: async(s) => {
      await setPremiumInTab(s, false);
      await s.run(async(h) => {
        const T = h.tabs.AppEditFolderTab;
        const {default: makeDialogFilter} = await h.appImport('/src/tests/helpers/dialogFilter.ts');
        const initFilter = makeDialogFilter(10, 10, {
          title: {_: 'textWithEntities', text: 'Work', entities: []},
          color: 0,
          pFlags: {contacts: true}
        });
        await h.open('AppEditFolderTab', {...T.getInitArgs(), initFilter});
      });
    }
  },
  {
    id: 'AppEditFolderTab.sidebarTip',
    run: (s) => s.run(async(h) => {
      const {appSettings, setAppSettingsSilent} = await h.appImport('/src/stores/appSettings.ts');
      const prev = appSettings.tabsInSidebar;
      setAppSettingsSilent('tabsInSidebar', true);
      h.onCleanup(() => setAppSettingsSilent('tabsInSidebar', prev));
      const T = h.tabs.AppEditFolderTab;
      await h.open('AppEditFolderTab', {...T.getInitArgs(), initFilter: undefined});
    })
  },

  // ── General Settings (a11y), Power Saving (reduced motion), Settings main ─
  {
    id: 'AppGeneralSettingsTab.a11y',
    run: (s) => s.run(async(h) => {
      const {default: Modes} = await h.appImport('/src/config/modes.ts');
      const prev = Modes.a11y;
      Modes.a11y = true;
      h.onCleanup(() => { Modes.a11y = prev; });
      await h.open('AppGeneralSettingsTab');
    })
  },
  {
    id: 'AppPowerSavingTab.expanded',
    run: async(s) => {
      await s.run((h) => h.open('AppPowerSavingTab').then(() => {}));
      for(const key of ['stickers', 'effects', 'chat']) await s.click(`LiteMode.Key.${key}.Title`);
    }
  },
  {
    id: 'AppPowerSavingTab.reducedMotion',
    run: async(s) => {
      await s.page.emulateMedia({reducedMotion: 'reduce'});
      await s.run(async(h) => {
        const {default: Modes} = await h.appImport('/src/config/modes.ts');
        const prev = Modes.a11y;
        Modes.a11y = true;
        h.onCleanup(() => { Modes.a11y = prev; });
        await h.open('AppPowerSavingTab');
      });
      await s.settle();
      // restore media emulation in the same state after capture? No, wait: capture happens AFTER run() returns!
      // Restored by next state or after — let's reset in next state? Better: keep a tiny cleanup state right after!
    }
  },
  {
    id: 'AppSettingsTab.ton',
    run: async(s) => {
      await s.page.emulateMedia({reducedMotion: 'no-preference'});
      await s.run(async(h) => {
        h.rootScope.dispatchEventSingle('stars_balance', {balance: '1500000000', ton: true});
        h.onCleanup(() => {
          h.rootScope.dispatchEventSingle('stars_balance', {balance: '0', ton: true});
        });
      });
    }
  },
  {
    id: 'AppSettingsTab.searchTimezone',
    run: (s) => searchSettings(s, 'timezone')
  },
  {
    id: 'AppSettingsTab.searchEmpty',
    run: (s) => searchSettings(s, 'zq9xnotfound')
  },
  {
    id: 'AppLanguageTab.nonPremium',
    run: async(s) => {
      await setPremiumInTab(s, false);
      await s.run((h) => h.open('AppLanguageTab'));
    }
  },
  {
    id: 'AppNotificationsTab.granted',
    run: (s) => s.run(async(h) => {
      const desc = Object.getOwnPropertyDescriptor(Notification, 'permission');
      Object.defineProperty(Notification, 'permission', {value: 'granted', configurable: true});
      h.onCleanup(() => {
        if(desc) Object.defineProperty(Notification, 'permission', desc);
      });
      await h.open('AppNotificationsTab');
    })
  },

  // ── Privacy & Security ───────────────────────────────────────────────────
  {
    id: 'AppPrivacyAndSecurityTab.paidAndMiniApps',
    run: (s) => s.run(async(h) => {
      const toolbox = (window as any).__langShotsApp;
      await toolbox.stubManager('appUsersManager', 'getBlocked', () => ({count: 0, peerIds: [] as any[]}));
      await toolbox.stubManager('appPrivacyManager', 'getGlobalPrivacySettings', () => ({
        _: 'globalPrivacySettings',
        pFlags: {},
        noncontact_peers_paid_stars: 10
      }));
      await toolbox.stubManager('appPrivacyManager', 'getPrivacy', (key: string) => {
        if(key === 'inputPrivacyKeyStarGiftsAutoSave') return [{_: 'privacyValueDisallowAll'}, {_: 'privacyValueAllowBots'}];
        if(key === 'inputPrivacyKeyAbout') return [{_: 'privacyValueAllowAll'}, {_: 'privacyValueDisallowBots'}];
        if(key === 'inputPrivacyKeyBirthday') return [{_: 'privacyValueAllowContacts'}, {_: 'privacyValueAllowBots'}];
        return [{_: 'privacyValueAllowAll'}];
      });
      h.onCleanup(() => toolbox.unstubManagers());
      await h.open('AppPrivacyAndSecurityTab', h.tabs.AppPrivacyAndSecurityTab.getInitArgs(h.slider.getTab(h.tabs.AppSettingsTab)));
    })
  },
  {
    id: 'AppPrivacyAndSecurityTab.groupsHelp',
    run: async(s) => {
      await setPremiumInTab(s, false);
      await s.run(async(h) => {
        const apiManagerProxy = (window as any).apiManagerProxy;
        const orig = apiManagerProxy.isPremiumPurchaseBlocked;
        apiManagerProxy.isPremiumPurchaseBlocked = () => true;
        h.onCleanup(() => { apiManagerProxy.isPremiumPurchaseBlocked = orig; });
        await h.open('AppPrivacyAndSecurityTab', h.tabs.AppPrivacyAndSecurityTab.getInitArgs(h.slider.getTab(h.tabs.AppSettingsTab)));
      });
    }
  },
  {
    id: 'AppPrivacyGiftsTab.miniAppsPicker',
    run: async(s) => {
      await s.run(async(h) => {
        const toolbox = (window as any).__langShotsApp;
        await toolbox.stubManager('appPrivacyManager', 'getPrivacy', () => [{_: 'privacyValueDisallowAll'}]);
        h.onCleanup(() => toolbox.unstubManagers());
        await h.open('AppPrivacyGiftsTab', {_: 'globalPrivacySettings', pFlags: {}});
      });
      await s.settle();
      await s.click('PrivacySettingsController.AlwaysAllow');
    }
  },
  {
    id: 'AppPrivacyMessagesTab.paid',
    run: (s) => s.run(async(h) => {
      const toolbox = (window as any).__langShotsApp;
      const botId = await h.userId('BotFather');
      await toolbox.stubManager('appPrivacyManager', 'getGlobalPrivacySettings', () => ({
        _: 'globalPrivacySettings',
        pFlags: {},
        noncontact_peers_paid_stars: 10
      }));
      await toolbox.stubManager('appPrivacyManager', 'getPrivacy', () => [
        {_: 'privacyValueAllowUsers', users: [botId]}
      ]);
      h.onCleanup(() => toolbox.unstubManagers());
      await h.open('AppPrivacyMessagesTab', {
        globalPrivacy: {_: 'globalPrivacySettings', pFlags: {}, noncontact_peers_paid_stars: 10},
        noPaidExceptionPrivacy: [{_: 'privacyValueAllowUsers', users: [botId]}]
      });
    })
  },
  {
    id: 'AppPrivacyMessagesTab.unsaved',
    run: async(s) => {
      await setPremiumInTab(s, true);
      await s.run(async(h) => {
        const toolbox = (window as any).__langShotsApp;
        await toolbox.stubManager('appPrivacyManager', 'getGlobalPrivacySettings', () => ({_: 'globalPrivacySettings', pFlags: {}}));
        await toolbox.stubManager('appPrivacyManager', 'getPrivacy', () => []);
        h.onCleanup(() => toolbox.unstubManagers());
        await h.open('AppPrivacyMessagesTab', {
          globalPrivacy: {_: 'globalPrivacySettings', pFlags: {}},
          noPaidExceptionPrivacy: []
        });
      });
      await s.settle();
      await s.click('PaidMessages.ChargeForMessages');
      await tryClose(s);
      await s.page.waitForSelector('.popup.active', {timeout: 10_000});
    }
  },
  {
    id: 'AppPrivacyVoicesTab.nonPremium',
    run: async(s) => {
      await setPremiumInTab(s, false);
      await s.run((h) => h.open('AppPrivacyVoicesTab'));
      await s.settle();
      await s.click('PrivacySettingsController.MyContacts');
    }
  },
  {
    id: 'AppPrivacyLastSeenTab.nonPremium',
    run: async(s) => {
      await setPremiumInTab(s, false);
      await s.run(async(h) => {
        const toolbox = (window as any).__langShotsApp;
        await toolbox.stubManager('appPrivacyManager', 'getPrivacy', () => [{_: 'privacyValueDisallowAll'}]);
        h.onCleanup(() => toolbox.unstubManagers());
        await h.open('AppPrivacyLastSeenTab', {_: 'globalPrivacySettings', pFlags: {}});
      });
    }
  },
  {
    id: 'AppPrivacyProfilePhotoTab.hasPublic',
    run: (s) => s.run(async(h) => {
      const toolbox = (window as any).__langShotsApp;
      const myUserId = h.rootScope.myId.toUserId();
      const origProfile = await h.rootScope.managers.appProfileManager.getProfile(myUserId);
      await toolbox.stubManager('appProfileManager', 'getProfile', (id: number) => {
        if(id === myUserId) {
          return {
            ...origProfile,
            fallback_photo: {
              _: 'photo',
              id: '999999',
              access_hash: '0',
              file_reference: new Uint8Array(),
              date: Math.floor(Date.now() / 1000),
              sizes: [] as any[],
              dc_id: 2
            }
          };
        }
        return origProfile;
      });
      h.onCleanup(() => toolbox.unstubManagers());
      await h.open('AppPrivacyProfilePhotoTab');
    })
  },
  {
    id: 'AppBlockedUsersTab.add',
    run: async(s) => {
      await s.run((h) => h.open('AppBlockedUsersTab', {peerIds: []}));
      await s.settle();
      await s.page.locator(`${ACTIVE_LEFT} .btn-corner`).click();
      await s.page.waitForSelector('.popup.active', {timeout: 10_000});
      await s.settle();
    }
  },

  // ── Chat Automation, Edit Profile, Business, Passcode, 2FA, Login Email ──
  {
    id: 'AppChatAutomationTab.giftsOnlyWarning',
    run: async(s) => {
      await openChatAutomation(s, true);
      await s.click('ChatAutomation.ManageGifts');
      await s.click('ChatAutomation.TransferGifts');
    }
  },
  {
    id: 'AppChatAutomationTab.giftsAndStarsWarning',
    run: async(s) => {
      await openChatAutomation(s, true);
      await s.run(() => {
        const point = window.__langShotsApp!.locate('ChatAutomation.ManageGifts', ['#column-left .sidebar-slider-item.active']);
        const row = point && document.elementFromPoint(point.x, point.y)?.closest('.row');
        const input = row?.querySelector('input[type="checkbox"]') as HTMLInputElement;
        input?.click();
      });
      await s.settle();
    }
  },
  {
    id: 'AppChatAutomationTab.excludeChats',
    run: async(s) => {
      await openChatAutomation(s, true);
      await s.click('ChatAutomation.AllExcept');
      await s.click('ChatAutomation.ExcludedChats');
    }
  },
  {
    id: 'AppChatAutomationTab.botSearching',
    run: async(s) => {
      await s.run(async(h) => {
        const toolbox = (window as any).__langShotsApp;
        await toolbox.stubManager('appBusinessManager', 'searchBusinessBots', () => new Promise(() => {}));
        h.onCleanup(() => toolbox.unstubManagers());
        await h.open('AppChatAutomationTab', {connectedBot: undefined});
      });
      await s.settle();
      const input = s.page.locator(`${ACTIVE_LEFT} .input-field-input`).first();
      await input.click();
      await input.fill('testbot');
      await s.page.waitForTimeout(500);
    }
  },
  {
    id: 'AppChatAutomationTab.botNotFoundStub',
    run: async(s) => {
      await s.run(async(h) => {
        const toolbox = (window as any).__langShotsApp;
        await toolbox.stubManager('appBusinessManager', 'searchBusinessBots', () => ({userIds: [] as any[], unsupportedUserId: undefined as number | undefined}));
        h.onCleanup(() => toolbox.unstubManagers());
        await h.open('AppChatAutomationTab', {connectedBot: undefined});
      });
      await s.settle();
      await s.type('ChatAutomation.BotPlaceholder', 'zq9xnotabot');
    }
  },
  {
    id: 'AppEditProfileTab.automationLoadFailed',
    run: (s) => s.run(async(h) => {
      const args = h.tabs.getEditProfileInitArgs(true);
      const userFull = await args.userFull;
      await h.open('AppEditProfileTab', {
        ...args,
        userFull: {
          ...userFull,
          business_work_hours: {
            _: 'businessWorkHours',
            timezone_id: 'UTC',
            weekly_open: [{_: 'businessWeeklyOpen', start_minute: 0, end_minute: 10080}]
          }
        },
        connectedBot: Promise.reject(new Error('load failed'))
      });
    })
  },
  {
    id: 'AppEditProfileTab.removePersonalChannel',
    run: async(s) => {
      await s.run(async(h) => {
        const toolbox = (window as any).__langShotsApp;
        const channelId = await h.channelId((chat) => chat.pFlags?.broadcast);
        await toolbox.stubManager('appProfileManager', 'getAdminedPersonalChannels', () => [channelId || 1]);
        h.onCleanup(() => toolbox.unstubManagers());
        const args = h.tabs.getEditProfileInitArgs(true);
        const userFull = await args.userFull;
        await h.open('AppEditProfileTab', {
          ...args,
          userFull: {...userFull, personal_channel_id: channelId || 1}
        });
      });
      await s.settle();
      await s.run(() => {
        const point = window.__langShotsApp!.locate('EditProfile.PersonalChannel.Title', ['#column-left .sidebar-slider-item.active']);
        const section = point && document.elementFromPoint(point.x, point.y)?.closest('.sidebar-left-section');
        (section?.querySelector('.row') as HTMLElement)?.click();
      });
      await s.settle();
    }
  },
  {
    id: 'AppBusinessChatLinksTab.oneLink',
    run: (s) => s.run(async(h) => {
      const toolbox = (window as any).__langShotsApp;
      await toolbox.stubManager('appPrivacyManager', 'getPrivacy', (key: string) => {
        if(key === 'inputPrivacyKeyPhoneNumber') return [{_: 'privacyValueDisallowAll'}];
        if(key === 'inputPrivacyKeyAddedByPhone') return [{_: 'privacyValueAllowContacts'}];
        return [{_: 'privacyValueAllowAll'}];
      });
      h.onCleanup(() => toolbox.unstubManagers());
      const T = h.tabs.AppBusinessChatLinksTab;
      await h.open('AppBusinessChatLinksTab', {...T.getInitArgs(), links: []});
    })
  },
  {
    id: 'AppBusinessHoursDayTab.unsaved',
    run: async(s) => {
      await s.run((h) => h.open('AppBusinessHoursDayTab', {
        dayName: 'Monday',
        periods: [{start: 9 * 60, end: 18 * 60}],
        min: 0,
        max: 24 * 60,
        maxPeriodsCount: 3,
        onSave: () => {}
      }));
      await s.settle();
      await s.click('BusinessHoursDayOpen');
      await tryClose(s);
    }
  },
  {
    id: 'AppBusinessLocationTab.unsaved',
    run: async(s) => {
      await setPremiumInTab(s, true);
      await s.run((h) => h.tabs.openBusinessEditorTab(h.slider, h.tabs.AppBusinessLocationTab));
      await s.settle();
      await s.type('BusinessLocationAddress', '123 Main St');
      await tryClose(s);
    }
  },
  {
    id: 'AppPasscodeLockTab.minutes',
    run: async(s) => {
      await openPasscodeEnabled(s);
      await s.run(async(h) => {
        const {joinDeepPath} = await h.appImport('/src/helpers/object/setDeepProperty.ts');
        await h.sleep(200);
        h.rootScope.dispatchEventSingle('settings_updated', {
          key: joinDeepPath('settings', 'passcode', 'autoLockTimeoutMins'),
          value: 5
        });
      });
    }
  },
  {
    id: 'AppPasscodeEnterPasswordTab.mismatch',
    run: async(s) => {
      await s.run((h) => h.open('AppPasscodeEnterPasswordTab', {
        onSubmit: () => Promise.reject(new Error('mismatch')),
        buttonText: 'PasscodeLock.SetPasscode',
        inputLabel: 'PasscodeLock.ReEnterPasscode'
      }, 'PasscodeLock.ReEnterPasscode'));
      await s.settle();
      const input = s.page.locator(`${ACTIVE_LEFT} .input-field-input`).first();
      await input.click({force: true});
      await s.page.keyboard.type('1234', {delay: 30});
      await s.page.locator(`${ACTIVE_LEFT} button[type="submit"]`).first().click();
      await s.page.waitForTimeout(400);
      await s.settle();
    }
  },
  {
    id: 'AppTwoStepVerificationTab.hasRecovery',
    run: (s) => openTwoStep(s, 'AppTwoStepVerificationTab', {plainPassword: 'x'}, true, RECOVERY)
  },
  {
    id: 'AppTwoStepVerificationEmailConfirmationTab.invalid',
    run: (s) => confirmEmail(s, 'CODE_INVALID')
  },
  {
    id: 'AppTwoStepVerificationEmailConfirmationTab.expired',
    run: (s) => confirmEmail(s, 'EMAIL_HASH_EXPIRED')
  },
  {
    id: 'ChangeLoginEmailTab.invalidEmail',
    run: (s) => changeLoginEmail(s, 'bad@email', 'EMAIL_INVALID')
  },
  {
    id: 'ChangeLoginEmailTab.badEmail',
    run: (s) => changeLoginEmail(s, 'blocked@example.com', 'EMAIL_NOT_ALLOWED')
  },
  {
    id: 'ChangeLoginEmailTab.wrongCode',
    run: (s) => changeLoginEmail(s, 'user@example.com')
  },

  // ── Contacts, Archived Stickers, Calls, Stories ──────────────────────────
  {
    id: 'AppContactsTab.selected',
    run: async(s) => {
      await s.run((h) => h.open('AppContactsTab'));
      await s.settle();
      await s.page.locator(`${ACTIVE_LEFT} .chatlist-chat[data-peer-id]`).first().click({button: 'right', timeout: 15_000});
      await s.settle();
      await s.click('Message.Context.Select');
    }
  },
  {
    id: 'AppArchivedStickersTab.list',
    run: (s) => s.run(async(h) => {
      const toolbox = (window as any).__langShotsApp;
      await toolbox.stubManager('appStickersManager', 'getArchivedStickers', () => ({
        count: 1,
        sets: [{
          _: 'stickerSet',
          pFlags: {archived: true},
          id: '123456789',
          access_hash: '1',
          title: 'Archived Pack',
          short_name: 'archived_pack',
          count: 12,
          hash: 1
        }]
      }));
      h.onCleanup(() => toolbox.unstubManagers());
      await h.open('AppArchivedStickersTab');
    })
  },
  {
    id: 'AppCallsTab.filled',
    run: (s) => s.run(async(h, ts) => {
      const toolbox = (window as any).__langShotsApp;
      const peerId = await h.userId('BotFather');
      const dialogs: any[] = await h.rootScope.managers.dialogsStorage.getCachedDialogs();
      const groupDialog = dialogs.find((d) => d.peerId < 0);
      const groupPeerId = groupDialog ? groupDialog.peerId : peerId;
      await toolbox.stubManager('appGroupCallsManager', 'getActiveGroupCalls', () => [{
        peerId: groupPeerId,
        rtmp: false
      }]);
      await toolbox.stubManager('appMessagesManager', 'getHistory', () => ({
        messages: [{
          _: 'messageService',
          pFlags: {out: true},
          id: 90001,
          mid: 90001,
          peerId,
          fromId: h.rootScope.myId,
          date: ts - 600,
          action: {_: 'messageActionPhoneCall', pFlags: {}, call_id: '1', duration: 42}
        }, {
          _: 'messageService',
          pFlags: {out: true},
          id: 90000,
          mid: 90000,
          peerId,
          fromId: h.rootScope.myId,
          date: ts - 1200,
          action: {_: 'messageActionPhoneCall', pFlags: {}, call_id: '2', duration: 15}
        }]
      }));
      h.onCleanup(() => toolbox.unstubManagers());
      await h.open('AppCallsTab');
    }, now())
  },
  {
    id: 'AppMyStoriesTab.archiveChannel',
    run: (s) => s.run(async(h) => {
      const chatId = await h.channelId((chat) => chat.pFlags?.broadcast);
      if(!chatId) throw new Error('no broadcast channel found');
      await h.open('AppMyStoriesTab', {...h.tabs.AppMyStoriesTab.getInitArgs(), isArchive: true, chatId});
    })
  },
  {
    id: 'AppMyStoriesTab.archiveGroup',
    run: (s) => s.run(async(h) => {
      const chatId = await h.channelId((chat) => chat.pFlags?.megagroup);
      if(!chatId) throw new Error('no supergroup found');
      await h.open('AppMyStoriesTab', {...h.tabs.AppMyStoriesTab.getInitArgs(), isArchive: true, chatId});
    })
  },
  {
    id: 'AppStoriesSearchTab.hashtagEmpty',
    run: (s) => s.run(async(h) => {
      const toolbox = (window as any).__langShotsApp;
      await toolbox.stubManager('appStoriesManager', 'searchStories', () => ({
        count: 0,
        nextOffset: undefined as string | undefined,
        stories: [] as any[]
      }));
      h.onCleanup(() => toolbox.unstubManagers());
      await h.open('AppStoriesSearchTab', {search: {hashtag: '#langshots'}});
    })
  },
  {
    id: 'AppStoriesSearchTab.venue',
    run: (s) => s.run(async(h) => {
      const toolbox = (window as any).__langShotsApp;
      const botId = await h.userId('BotFather');
      const ts = Math.floor(Date.now() / 1000);
      await toolbox.stubManager('appStoriesManager', 'searchStories', () => ({
        count: 3,
        nextOffset: undefined as string | undefined,
        stories: [{
          peerId: botId,
          story: {
            _: 'storyItem',
            id: 1,
            date: ts - 300,
            expire_date: ts + 86400,
            media: {_: 'messageMediaEmpty'},
            pFlags: {}
          }
        }]
      }));
      h.onCleanup(() => toolbox.unstubManagers());
      await h.open('AppStoriesSearchTab', {
        search: {
          area: {
            _: 'mediaAreaVenue',
            coordinates: {_: 'mediaAreaCoordinates', x: 50, y: 50, w: 20, h: 10, rotation: 0},
            geo: {_: 'geoPoint', lat: 52.373, long: 4.892, access_hash: '0'},
            title: 'Dam Square',
            address: 'Amsterdam, Netherlands',
            provider: '',
            venue_id: '',
            venue_type: ''
          }
        }
      });
    })
  },

  // ── Communities & Forums ─────────────────────────────────────────────────
  {
    id: 'CommunityForumTab.chats',
    run: async(s) => {
      await s.run(async(h) => {
        const toolbox = (window as any).__langShotsApp;
        const apiManagerProxy = (window as any).apiManagerProxy;
        const ts = Math.floor(Date.now() / 1000);
        const [
          {reconcileCommunityFull, reconcileCommunityDialog},
          {reconcilePeer},
          {appState, setAppStateSilent},
          {CommunityForumTab}
        ] = await Promise.all([
          h.appImport('/src/stores/communities.ts'),
          h.appImport('/src/stores/peers.ts'),
          h.appImport('/src/stores/appState.ts'),
          h.appImport('/src/components/forumTab/communityForumTab.tsx')
        ]);
        const dialogs: any[] = await h.rootScope.managers.dialogsStorage.getCachedDialogs();
        const chatIds = dialogs.filter((d) => d.peerId < 0).slice(0, 4).map((d) => -d.peerId);
        const c1 = chatIds[0] || 1;
        const communityId = 999888777;
        const communityPeerId = -communityId;
        const community = {
          _: 'community',
          id: communityId,
          title: 'Design Team',
          access_hash: '1',
          date: ts,
          pFlags: {creator: true},
          admin_rights: {_: 'chatAdminRights', pFlags: {change_info: true, invite_users: true, add_admins: true}}
        };
        const makeChatObj = (id: number, overrides: object) => ({
          _: 'channel',
          id,
          title: 'Channel ' + id,
          access_hash: '1',
          date: ts,
          pFlags: {megagroup: true, ...overrides}
        });
        const idView = 999888771;
        const idReq = 999888772;
        const idHid = 999888773;
        const chatView = makeChatObj(idView, {left: true});
        const chatReq = makeChatObj(idReq, {left: true, join_request: true});
        const chatHid = makeChatObj(idHid, {left: true});

        const addedPeerIds = [communityPeerId, -idView, -idReq, -idHid];
        apiManagerProxy.mirrors.peers[communityPeerId] = community;
        apiManagerProxy.mirrors.peers[-idView] = chatView;
        apiManagerProxy.mirrors.peers[-idReq] = chatReq;
        apiManagerProxy.mirrors.peers[-idHid] = chatHid;
        reconcilePeer(communityPeerId, community);
        reconcilePeer(-idView, chatView);
        reconcilePeer(-idReq, chatReq);
        reconcilePeer(-idHid, chatHid);

        const prevJoined = appState.joinedCommunityIds ? [...appState.joinedCommunityIds] : appState.joinedCommunityIds;
        setAppStateSilent('joinedCommunityIds', [...(prevJoined || []), communityId]);

        const linkedChats = [
          {_: 'communityLinkedChat', peer: {_: 'peerChannel', channel_id: c1}, pFlags: {visible: true}, visible: true},
          {_: 'communityLinkedChat', peer: {_: 'peerChannel', channel_id: idView}, pFlags: {visible: true}, visible: true},
          {_: 'communityLinkedChat', peer: {_: 'peerChannel', channel_id: idReq}, pFlags: {visible: true}, visible: true},
          {_: 'communityLinkedChat', peer: {_: 'peerChannel', channel_id: idHid}, pFlags: {}, visible: false}
        ];
        const full = {
          _: 'communityFull',
          id: communityId,
          about: '',
          linked_chats: linkedChats,
          pFlags: {can_view_participants: true}
        };
        reconcileCommunityFull(communityId, full as any);
        reconcileCommunityDialog(communityId, {communityId, dialogs: [{peerId: -c1}], unreadCount: 0} as any);

        await toolbox.stubManager('appCommunitiesManager', 'getCommunityFull', () => full);
        await toolbox.stubManager('appCommunitiesManager', 'toggleCommunityCollapsed', (): undefined => undefined);
        await toolbox.stubManager('appNotificationsManager', 'isPeerLocalMuted', () => false);
        await toolbox.stubManager('appChatsManager', 'getChat', (id: number) => apiManagerProxy.mirrors.peers[-id] || apiManagerProxy.getChat(id));

        h.onCleanup(() => {
          reconcileCommunityFull(communityId, undefined);
          reconcileCommunityDialog(communityId, undefined);
          setAppStateSilent('joinedCommunityIds', prevJoined);
          for(const pid of addedPeerIds) {
            delete apiManagerProxy.mirrors.peers[pid];
            reconcilePeer(pid, undefined);
          }
          toolbox.unstubManagers();
        });

        const tab = h.slider.createTab(CommunityForumTab);
        await tab.open({peerId: communityPeerId, managers: h.rootScope.managers});
      });
      await s.settle();
      await openHeaderMenu(s);
    }
  },
  {
    id: 'AppCommunityChatSettingsTab.settings',
    run: (s) => s.run(async(h) => {
      const dialogs: any[] = await h.rootScope.managers.dialogsStorage.getCachedDialogs();
      const chatDialog = dialogs.find((d) => d.peerId < 0);
      await h.open('AppCommunityChatSettingsTab', {
        peerId: chatDialog ? chatDialog.peerId : h.rootScope.myId,
        mode: 'settings',
        initialVisibility: 'visible',
        onSave: () => {}
      });
    })
  },
  {
    id: 'AppEditTopicTab.general',
    run: (s) => s.run(async(h) => {
      const toolbox = (window as any).__langShotsApp;
      const {GENERAL_TOPIC_ID} = await h.appImport('/src/lib/appManagers/constants.ts');
      const dialogs: any[] = await h.rootScope.managers.dialogsStorage.getCachedDialogs();
      const groupDialog = dialogs.find((d) => d.peerId < 0);
      const peerId = groupDialog ? groupDialog.peerId : h.rootScope.myId;
      await toolbox.stubManager('dialogsStorage', 'getForumTopic', () => ({
        _: 'forumTopic',
        id: GENERAL_TOPIC_ID,
        date: Math.floor(Date.now() / 1000),
        title: 'General',
        icon_color: 0x6fb9f0,
        top_message: 1,
        read_inbox_max_id: 1,
        read_outbox_max_id: 1,
        unread_count: 0,
        unread_mentions_count: 0,
        unread_reactions_count: 0,
        from_id: {_: 'peerUser', user_id: h.rootScope.myId},
        notify_settings: {_: 'peerNotifySettings', pFlags: {}},
        pFlags: {my: true}
      }));
      await toolbox.stubManager('appMessagesManager', 'editForumTopic', (): undefined => undefined);
      h.onCleanup(() => toolbox.unstubManagers());
      await h.open('AppEditTopicTab', {peerId, threadId: GENERAL_TOPIC_ID});
    })
  },
  {
    id: 'GroupForumTab.menuAdmin',
    run: (s) => openForum(s, 'admin')
  },
  {
    id: 'GroupForumTab.menuJoin',
    run: (s) => openForum(s, 'join')
  },
  {
    id: 'GroupForumTab.menuApply',
    run: (s) => openForum(s, 'apply')
  },
  {
    id: 'GroupForumTab.selection',
    run: (s) => openForum(s, 'selection')
  },
  {
    id: 'BotforumTab.empty',
    run: (s) => openBotForum(s, 0)
  },
  {
    id: 'BotforumTab.count',
    run: (s) => openBotForum(s, 4)
  },

  // ── Other Components: Search, Folder Menu, PiP, Menus, Tips, Call Topbar ─
  {
    id: 'OtherComponents.searchTypeAndEmpty',
    roots: [MOUNT_ROOT, '.btn-menu.active'],
    run: async(s) => {
      await s.run(async(h) => {
        const [{default: ChatTypeMenu}, {default: EmptySearchPlaceholder}] = await Promise.all([
          h.appImport('/src/components/chatTypeMenu/index.tsx'),
          h.appImport('/src/components/emptySearchPlaceholder/index.tsx')
        ]);
        const host = document.createElement('div');
        host.id = 'langshots-se-mount';
        host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--surface-color);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;padding:32px;';
        const typeMenu = new ChatTypeMenu();
        typeMenu.feedProps({selected: 'all', onChange: () => {}});
        const placeholder = new EmptySearchPlaceholder();
        placeholder.feedProps({onAllChats: () => {}});
        host.append(typeMenu, placeholder);
        document.body.append(host);
        h.onCleanup(() => host.remove());
      });
      await s.settle();
      await s.page.locator(`${MOUNT_ROOT} .btn-menu-toggle, ${MOUNT_ROOT} button, ${MOUNT_ROOT} [role="button"]`).first().click();
      await s.settle();
    }
  },
  {
    id: 'OtherComponents.addToFolderMenu',
    roots: [MOUNT_ROOT, '.btn-menu.active', '.tooltip'],
    run: async(s) => {
      await mountFolderMenu(s);
      const label = s.page.locator(`${MOUNT_ROOT} [class*="Label"]`).first();
      await label.dispatchEvent('pointerenter');
      await s.page.waitForTimeout(400);
      await s.settle();
    }
  },
  {
    id: 'OtherComponents.addToFolderEmpty',
    roots: [MOUNT_ROOT],
    run: async(s) => {
      await mountFolderMenu(s);
      await s.run(() => {
        const input = document.querySelector('#langshots-se-mount input') as HTMLInputElement;
        if(input) {
          input.value = 'zq9xnone';
          input.dispatchEvent(new Event('input', {bubbles: true}));
        }
      });
      await s.page.waitForTimeout(200);
      await s.settle();
    }
  },
  {
    id: 'OtherComponents.clientPipPlaceholder',
    roots: [MOUNT_ROOT],
    run: (s) => s.run(async(h) => {
      const [{mountSolidComponent}, {getMiddleware}, {default: ClientPipPlaceholder}] = await Promise.all([
        h.appImport('/src/helpers/solid/wrapSolidComponent.ts'),
        h.appImport('/src/helpers/middleware.ts'),
        h.appImport('/src/components/clientPipPlaceholder.tsx')
      ]);
      const mw = getMiddleware();
      const host = document.createElement('div');
      host.id = 'langshots-se-mount';
      host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--surface-color);display:flex;';
      const mounted = mountSolidComponent(() => ClientPipPlaceholder({onReturn: () => {}}), mw.get());
      host.append(mounted.element);
      document.body.append(host);
      h.onCleanup(() => {
        mw.destroy();
        host.remove();
      });
    })
  },
  {
    id: 'OtherComponents.bankCardAndZoomMenus',
    roots: [MOUNT_ROOT, '.btn-menu.active'],
    run: (s) => s.run(async(h) => {
      const toolbox = (window as any).__langShotsApp;
      await toolbox.stubManager('appPaymentsManager', 'getBankCardData', () => ({
        _: 'payments.bankCardData',
        title: 'Example Bank',
        open_urls: [] as any[]
      }));
      const [
        {default: openBankCardMenu},
        {ButtonMenuSync},
        {default: scaleMenuButton},
        {getPlaybackRateMenuButton}
      ] = await Promise.all([
        h.appImport('/src/components/bankCardMenu.ts'),
        h.appImport('/src/components/buttonMenu.ts'),
        h.appImport('/src/components/scaleMenuButton.tsx'),
        h.appImport('/src/components/playbackRateButton.ts')
      ]);
      const host = document.createElement('div');
      host.id = 'langshots-se-mount';
      host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--surface-color);display:flex;gap:32px;align-items:flex-start;padding:48px;';
      const link = document.createElement('a');
      link.dataset.bankCard = '4242424242424242';
      link.textContent = '4242 4242 4242 4242';
      const menu = ButtonMenuSync({
        buttons: [
          scaleMenuButton({scale: () => 1, onChange: () => {}}),
          {...getPlaybackRateMenuButton(1), onClick: () => {}},
          {...getPlaybackRateMenuButton(1.5), onClick: () => {}}
        ]
      });
      menu.classList.add('active', 'was-open');
      menu.style.position = 'relative';
      host.append(link, menu);
      document.body.append(host);
      const rect = link.getBoundingClientRect();
      openBankCardMenu(link, new MouseEvent('click', {clientX: rect.left + 20, clientY: rect.top + 10}));
      h.onCleanup(() => {
        host.remove();
        toolbox.unstubManagers();
      });
    })
  },
  {
    id: 'OtherComponents.buttonMenuSelectAll',
    roots: [MOUNT_ROOT, '.btn-menu.active'],
    run: (s) => s.run(async(h) => {
      const {createButtonMenuSelect} = await h.appImport('/src/components/buttonMenuSelect.tsx');
      const host = document.createElement('div');
      host.id = 'langshots-se-mount';
      host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--surface-color);padding:64px;';
      const anchor = document.createElement('button');
      anchor.textContent = 'Filter';
      host.append(anchor);
      document.body.append(host);
      const select = createButtonMenuSelect({
        direction: 'bottom-right',
        single: false,
        options: ['Option A', 'Option B'],
        value: ['Option A'],
        optionKey: (o: string) => o,
        onValueChange: () => {},
        renderOption: (o: {option: string}) => o.option
      });
      await select.open(anchor);
      h.onCleanup(() => {
        select.close();
        host.remove();
      });
    })
  },
  {
    id: 'OtherComponents.autoDeleteToasts',
    roots: [MOUNT_ROOT, '.toasts-container'],
    run: (s) => s.run(async(h) => {
      const [{i18n}, {findExistingOrCreateCustomOption}] = await Promise.all([
        h.appImport('/src/lib/langPack.ts'),
        h.appImport('/src/components/sidebarLeft/tabs/autoDeleteMessages/options.ts')
      ]);
      const host = document.createElement('div');
      host.id = 'langshots-se-mount';
      host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--surface-color);display:flex;flex-direction:column;gap:16px;align-items:center;justify-content:center;';
      const makeToastBox = (el: HTMLElement) => {
        const div = document.createElement('div');
        div.className = 'toast is-visible';
        div.style.position = 'relative';
        div.append(el);
        return div;
      };
      host.append(
        makeToastBox(i18n('AutodeleteTimerEnabledForChats', [findExistingOrCreateCustomOption(86400).label(), i18n('Chats', [3])])),
        makeToastBox(i18n('AutodeleteTimerDisabledForChats', [i18n('Chats', [3])]))
      );
      document.body.append(host);
      h.onCleanup(() => host.remove());
    })
  },
  {
    id: 'OtherComponents.chatsTipCard',
    roots: [MOUNT_ROOT],
    run: (s) => showChatsTip(s, false)
  },
  {
    id: 'OtherComponents.chatsTipCardEmpty',
    roots: [MOUNT_ROOT],
    run: (s) => showChatsTip(s, true)
  },
  {
    id: 'OtherComponents.topbarCallMigrating',
    roots: [MOUNT_ROOT, '.topbar-call'],
    run: (s) => s.run(async(h) => {
      const [{default: callsController}, {default: CallInstance}, {default: createTopbarCall}] = await Promise.all([
        h.appImport('/src/lib/calls/callsController.ts'),
        h.appImport('/src/lib/calls/callInstance.ts'),
        h.appImport('/src/components/topbarCall.tsx')
      ]);
      const peerId = await h.userId('BotFather');
      const host = document.createElement('div');
      host.id = 'langshots-se-mount';
      host.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:150;';
      document.body.append(host);
      const topbar = createTopbarCall(h.rootScope.managers);
      host.append(topbar.container);
      const fakeInstance = Object.create(CallInstance.prototype);
      Object.defineProperties(fakeInstance, {
        interlocutorUserId: {value: peerId, configurable: true},
        connectionState: {value: 2, configurable: true},
        isMuted: {value: false, configurable: true},
        isOutgoing: {value: true, configurable: true},
        addEventListener: {value: () => {}, configurable: true},
        removeEventListener: {value: () => {}, configurable: true}
      });
      callsController.dispatchEvent('instance', {instance: fakeInstance});
      callsController.dispatchEvent('conferenceMigration', {instance: fakeInstance, state: 'started'});
      h.onCleanup(() => {
        callsController.dispatchEvent('conferenceMigration', {instance: fakeInstance, state: 'finished'});
        callsController.dispatchEvent('close', fakeInstance);
        topbar.destroy?.();
        host.remove();
        document.body.classList.remove('is-calling');
      });
    })
  },
  {
    id: 'OtherComponents.badgesAndMemberTag',
    roots: [MOUNT_ROOT],
    run: (s) => s.run(async(h) => {
      const apiManagerProxy = (window as any).apiManagerProxy;
      const [
        {default: generateTitleIcons},
        {getMiddleware},
        {i18n}
      ] = await Promise.all([
        h.appImport('/src/components/generateTitleIcons.ts'),
        h.appImport('/src/helpers/middleware.ts'),
        h.appImport('/src/lib/langPack.ts')
      ]);
      const fakeId = 999888751;
      const scamId = 999888752;
      const monoId = 999888753;
      apiManagerProxy.mirrors.peers[fakeId] = {_: 'user', id: fakeId, first_name: 'Fake Account', pFlags: {fake: true}};
      apiManagerProxy.mirrors.peers[scamId] = {_: 'user', id: scamId, first_name: 'Scam Account', pFlags: {scam: true}};
      apiManagerProxy.mirrors.peers[-monoId] = {_: 'channel', id: monoId, title: 'Channel DM', pFlags: {monoforum: true}};

      const mw = getMiddleware();
      const [fakeIcons, scamIcons, monoIcons] = await Promise.all([
        generateTitleIcons({peerId: fakeId, wrapOptions: {middleware: mw.get()}}),
        generateTitleIcons({peerId: scamId, wrapOptions: {middleware: mw.get()}}),
        generateTitleIcons({peerId: -monoId, wrapOptions: {middleware: mw.get()}})
      ]);

      const host = document.createElement('div');
      host.id = 'langshots-se-mount';
      host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--surface-color);display:flex;flex-direction:column;gap:16px;padding:32px;font-size:16px;';
      const makeRow = (label: string, nodes: HTMLElement[]) => {
        const div = document.createElement('div');
        div.style.cssText = 'display:flex;align-items:center;gap:8px;';
        div.append(label, ...nodes);
        return div;
      };
      const tagAdd = document.createElement('span');
      tagAdd.className = 'member-tag-add member-tag-editable';
      tagAdd.append(i18n('MemberTag.AddMine'));
      host.append(
        makeRow('Fake Account', fakeIcons.elements),
        makeRow('Scam Account', scamIcons.elements),
        makeRow('Channel Direct Messages', monoIcons.elements),
        makeRow('You (Member)', [tagAdd])
      );
      document.body.append(host);
      h.onCleanup(() => {
        mw.destroy();
        host.remove();
        delete apiManagerProxy.mirrors.peers[fakeId];
        delete apiManagerProxy.mirrors.peers[scamId];
        delete apiManagerProxy.mirrors.peers[-monoId];
      });
    })
  },

  // ── Profile: BotAddTo*About (3 CL keys) & BusinessHoursProfile* (6 SE) ──
  ...(['channel', 'group', 'both'] as const).map((variant): State => ({
    id: `PeerProfile.botAddTo_${variant}`,
    roots: RIGHT_ROOTS,
    run: async(s) => {
      const rights = {_: 'chatAdminRights', pFlags: {post_messages: true, delete_messages: true}};
      await openPatchedProfile(s, await s.run((h) => h.userId('BotFather')), {
        bot_group_admin_rights: variant === 'channel' ? undefined : rights,
        bot_broadcast_admin_rights: variant === 'group' ? undefined : rights
      });
      await waitForKey(s.page, `BotAddTo${{channel: 'Channel', group: 'Group', both: 'GroupOrChannel'}[variant]}About`);
    }
  })),
  ...(['mins', 'hours', 'days', 'myTime'] as const).map((variant): State => ({
    id: `PeerProfile.businessHours_${variant}`,
    roots: RIGHT_ROOTS,
    run: async(s) => {
      const {userId, workHours} = await s.run(async(h, variant) => {
        const dialogs: any[] = await h.rootScope.managers.dialogsStorage.getCachedDialogs();
        const dialog = dialogs.find(({peerId}) => peerId > 0 && peerId !== h.rootScope.myId && peerId !== 777000);
        // * not the browser's own time, or there is nothing to switch between
        const tz = new Date().getTimezoneOffset() > 0 ? 'Asia/Tokyo' : 'America/New_York';
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          weekday: 'short',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23'
        }).formatToParts(new Date());
        const dayMap: Record<string, number> = {Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6};
        const day = dayMap[parts.find((p) => p.type === 'weekday')?.value || 'Mon'] ?? 0;
        const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
        const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
        const weekMin = day * 1440 + hour * 60 + minute;
        const offset = {mins: 25, hours: 180, days: 2880, myTime: 25}[variant];
        const start = (weekMin + offset) % 10080;
        const end = Math.min(start + 120, 10080);
        const workHours = {
          _: 'businessWorkHours',
          timezone_id: tz,
          weekly_open: [{_: 'businessWeeklyOpen', start_minute: start, end_minute: end}]
        };
        return {userId: dialog ? +dialog.peerId : await h.userId('BotFather'), workHours};
      }, variant);
      await openPatchedProfile(s, userId, {business_work_hours: workHours});
      await waitForKey(s.page, `BusinessHoursProfileOpensIn${{mins: 'Minutes', hours: 'Hours', days: 'Days', myTime: 'Minutes'}[variant]}`);
      await s.settle();
      // * it unfolds the days, which takes the time left till the opening away
      if(variant === 'myTime') {
        await s.page.locator('#column-right .business-hours-switch-time').click();
        await waitForKey(s.page, 'BusinessHoursProfileSwitchMy');
        await s.settle();
      }
    }
  })),

  // ── Chat: CL service messages (7 CL keys) + reply Media (1 SE key) ───────
  {
    id: 'Chat.clServiceAndMediaReply',
    roots: CENTER_ROOTS,
    run: (s) => s.run(async(h, ts) => {
      const toolbox = (window as any).__langShotsApp;
      const {hotReloadGuard} = await h.appImport('/src/lib/solidjs/hotReloadGuardProvider.tsx');
      const groupPeerId = -await h.channelId((chat) => chat.pFlags?.megagroup && !chat.pFlags?.forum) || h.rootScope.myId;
      const otherUserId = await h.userId('BotFather');
      const myId = h.rootScope.myId;

      await toolbox.stubMessageLookups();

      const appImManager = hotReloadGuard.appImManager;
      const lastMsgId = (await h.rootScope.managers.appMessagesManager.getDialogOnly(groupPeerId))?.top_message;
      appImManager.setInnerPeer({peerId: groupPeerId, ...(lastMsgId ? {lastMsgId} : {})});
      const isLoaded = () => {
        const {chat} = appImManager;
        return chat?.peerId === groupPeerId && chat.bubbles?.scrollable?.loadedAll?.bottom && !chat.setPeerPromise;
      };
      for(let i = 0; i < 60 && !isLoaded(); ++i) await h.sleep(200);
      if(!isLoaded()) throw new Error('the group did not open in 12 s');

      const baseMid = 0x7f100000;
      const todoMid = baseMid;
      const photoMid = baseMid + 1;
      const todoMsg = {
        _: 'message',
        id: todoMid,
        mid: todoMid,
        peerId: groupPeerId,
        fromId: otherUserId,
        date: ts - 600,
        pFlags: {},
        message: '',
        media: {
          _: 'messageMediaToDo',
          pFlags: {},
          todo: {
            _: 'todoList',
            pFlags: {},
            title: {_: 'textWithEntities', text: 'Sprint', entities: [] as any[]},
            list: [
              {_: 'todoItem', id: 1, title: {_: 'textWithEntities', text: 'Design', entities: [] as any[]}},
              {_: 'todoItem', id: 2, title: {_: 'textWithEntities', text: 'Test', entities: [] as any[]}}
            ]
          }
        }
      };
      const photoMsg = {
        _: 'message',
        id: photoMid,
        mid: photoMid,
        peerId: groupPeerId,
        fromId: otherUserId,
        date: ts - 500,
        pFlags: {},
        message: '',
        media: {_: 'messageMediaUnsupported'}
      };

      const shown = [
        {
          _: 'messageService',
          id: baseMid + 2,
          mid: baseMid + 2,
          peerId: groupPeerId,
          fromId: myId,
          date: ts - 400,
          pFlags: {out: true},
          action: {_: 'messageActionInviteToGroupCall', call: {_: 'inputGroupCall', id: '1', access_hash: '1'}, users: [otherUserId]}
        },
        {
          _: 'messageService',
          id: baseMid + 3,
          mid: baseMid + 3,
          peerId: groupPeerId,
          fromId: otherUserId,
          date: ts - 350,
          pFlags: {},
          action: {_: 'messageActionInviteToGroupCall', call: {_: 'inputGroupCall', id: '1', access_hash: '1'}, users: [myId]}
        },
        {
          _: 'messageService',
          id: baseMid + 4,
          mid: baseMid + 4,
          peerId: groupPeerId,
          fromId: myId,
          date: ts - 300,
          pFlags: {out: true},
          action: {_: 'messageActionGroupCallScheduled', call: {_: 'inputGroupCall', id: '1', access_hash: '1'}, schedule_date: ts + 7200}
        },
        {
          _: 'messageService',
          id: baseMid + 5,
          mid: baseMid + 5,
          peerId: groupPeerId,
          fromId: otherUserId,
          date: ts - 250,
          pFlags: {},
          reply_to_mid: todoMid,
          reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: todoMid},
          action: {_: 'messageActionTodoAppendTasks', list: [{_: 'todoItem', id: 3, title: {_: 'textWithEntities', text: 'Ship', entities: [] as any[]}}]}
        },
        {
          _: 'messageService',
          id: baseMid + 6,
          mid: baseMid + 6,
          peerId: groupPeerId,
          fromId: otherUserId,
          date: ts - 200,
          pFlags: {},
          reply_to_mid: todoMid,
          reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: todoMid},
          action: {_: 'messageActionTodoCompletions', completed: [1], incompleted: [] as number[]}
        },
        {
          _: 'messageService',
          id: baseMid + 7,
          mid: baseMid + 7,
          peerId: groupPeerId,
          fromId: otherUserId,
          date: ts - 150,
          pFlags: {},
          reply_to_mid: todoMid,
          reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: todoMid},
          action: {_: 'messageActionTodoCompletions', completed: [] as number[], incompleted: [2]}
        },
        {
          _: 'messageService',
          id: baseMid + 8,
          mid: baseMid + 8,
          peerId: groupPeerId,
          fromId: otherUserId,
          date: ts - 100,
          pFlags: {},
          reply_to_mid: todoMid,
          reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: todoMid},
          action: {_: 'messageActionTodoCompletions', completed: [1], incompleted: [2]}
        },
        {
          _: 'message',
          id: baseMid + 9,
          mid: baseMid + 9,
          peerId: groupPeerId,
          fromId: myId,
          date: ts - 50,
          pFlags: {out: true},
          message: 'Replying to media',
          reply_to_mid: photoMid,
          reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: photoMid}
        }
      ];

      const chat = appImManager.chat;
      h.onCleanup(() => {
        h.rootScope.dispatchEventSingle('history_delete', {
          peerId: groupPeerId,
          msgs: new Set(shown.map((m) => m.mid))
        });
        toolbox.unstubManagers();
      });
      await toolbox.injectMessages([todoMsg, photoMsg, ...shown], shown);
      await h.sleep(1000);
      await Promise.all([...(chat.bubbles.renderNewPromises || [])]).catch(() => {});
      const scrollable = chat.bubbles.scrollable.container as HTMLElement;
      scrollable.scrollTop = scrollable.scrollHeight;
      if(!shown.every(({mid}) => chat.bubbles.getBubble(groupPeerId, mid)?.isConnected)) throw new Error('not every made-up message was drawn');
    }, now())
  },

  // ── HTML Widget error/stopped placeholders (4 CL keys) ───────────────────
  {
    id: 'WidgetBlock.placeholderStates',
    roots: [MOUNT_ROOT],
    run: (s) => s.run(async(h) => {
      const [{mountSolidComponent}, {getMiddleware}, {default: WidgetBlock}] = await Promise.all([
        h.appImport('/src/helpers/solid/wrapSolidComponent.ts'),
        h.appImport('/src/helpers/middleware.ts'),
        h.appImport('/src/components/widgetSandbox/widgetBlock.tsx')
      ]);
      const mw = getMiddleware();
      const host = document.createElement('div');
      host.id = 'langshots-se-mount';
      host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--surface-color);display:flex;gap:24px;align-items:flex-start;padding:32px;';
      document.body.append(host);

      const makeBox = () => {
        const box = document.createElement('div');
        box.style.cssText = 'width:320px;min-height:160px;border-radius:12px;overflow:hidden;border:1px solid var(--border-color);';
        host.append(box);
        return box;
      };

      const boxFailed = makeBox();
      const mFailed = mountSolidComponent(() => WidgetBlock({
        html: '<!doctype html><p>hi</p>',
        widgetKey: 'langshots-se-failed',
        storage: {load: () => Promise.reject(new Error('load failed')), commit: () => {}, flush: () => {}},
        width: 300,
        height: 160
      }), mw.get());
      boxFailed.append(mFailed.element);

      const boxStopped = makeBox();
      const mStopped = mountSolidComponent(() => WidgetBlock({
        html: '<!doctype html><script>while(true){}</script>',
        widgetKey: 'langshots-se-stopped',
        width: 300,
        height: 160
      }), mw.get());
      boxStopped.append(mStopped.element);

      await h.sleep(6000);

      h.onCleanup(() => {
        mw.destroy();
        host.remove();
      });
    })
  },
  {
    id: 'OtherComponents.hiddenGift',
    roots: [MOUNT_ROOT],
    run: (s) => s.run(async(h) => {
      const [
        {mountSolidComponent},
        {getMiddleware},
        {TablePeer},
        {NULL_PEER_ID}
      ] = await Promise.all([
        h.appImport('/src/helpers/solid/wrapSolidComponent.ts'),
        h.appImport('/src/helpers/middleware.ts'),
        h.appImport('/src/components/table.tsx'),
        h.appImport('/src/lib/appManagers/constants.ts')
      ]);
      const mw = getMiddleware();
      const host = document.createElement('div');
      host.id = 'langshots-se-mount';
      host.style.cssText = 'position:fixed;inset:0;z-index:100;background:var(--surface-color);display:flex;align-items:center;justify-content:center;';
      const mounted = mountSolidComponent(() => TablePeer({peerId: NULL_PEER_ID}), mw.get());
      host.append(mounted.element);
      document.body.append(host);
      h.onCleanup(() => {
        mw.destroy();
        host.remove();
      });
    })
  }
];
