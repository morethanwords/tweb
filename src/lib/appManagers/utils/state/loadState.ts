import App from '@config/app';
import {whilePasscodeStays, whileSlotsStay} from '@config/broadcastChannel';
import DEBUG from '@config/debug';
import {CommonState as StateCommon, State, COMMON_STATE_INIT, STATE_INIT, AppTheme} from '@config/state';
import compareVersion from '@helpers/compareVersion';
import copy from '@helpers/object/copy';
import validateInitObject from '@helpers/object/validateInitObject';
import {UserAuth} from '@appManagers/constants';
import sessionStorage from '@lib/sessionStorage';
import {recordPromiseBound} from '@helpers/recordPromise';
import {StoragesResults} from '@appManagers/utils/storages/loadStorages';
import {LogTypes, logger} from '@lib/logger';
import {AccountSessionData, ActiveAccountNumber} from '@lib/accounts/types';
import StateStorage from '@lib/stateStorage';
import AccountController from '@lib/accounts/accountController';
import getAuthKeyFingerprint from '@lib/accounts/authKeyFingerprint';
import commonStateStorage, {readIsUsingPasscode, type SettingsChange} from '@lib/commonStateStorage';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import {TrueDcId} from '@types';
import {getOldDatabaseState} from '@config/databases/state';
import {IDB} from '@lib/files/idb';
import createStorages, {ACCOUNT_STORAGE_NAMES} from '@appManagers/utils/storages/createStorages';
import isObject from '@helpers/object/isObject';
import {changedDeepPaths} from '@helpers/object/deepEqual';
import AppStorage from '@lib/storage';
import isStateOfAnotherUser from '@appManagers/utils/state/isStateOfAnotherUser';

export type LoadStateResult = {
  state: State,
  common: StateCommon,
  resetStorages: Map<keyof StoragesResults, (PeerId | UserId | ChatId)[]>,
  newVersion: string | undefined,
  oldVersion: string | undefined,
  pushedKeys: Set<keyof State>,
  userId: UserId | undefined,
  unreadable?: boolean,
  settingsChange?: SettingsChange
};

const TEST_MULTI_MIGRATION = false;

const REFRESH_EVERY = 24 * 60 * 60 * 1000;

const STATE_VERSION = STATE_INIT.version;
const BUILD = STATE_INIT.build;

const ALL_KEYS = Object.keys(STATE_INIT) as any as Array<keyof State>;
const COMMON_KEYS = Object.keys(COMMON_STATE_INIT) as any as Array<keyof StateCommon>;

// * not the folders: the chat list takes the server's once a session (filtersStorage.syncDialogFilters), and a start
// * without them would wait for the server's and put the tabs over rows already on screen
const REFRESH_KEYS: Array<keyof State> = [
  'contactsListCachedTime',
  'stateCreatedTime',
  'maxSeenMsgId'
];

// * the version is not among them: it is kept as seen once its message is in the "Telegram" chat
// * (apiUpdatesManager.deliverChangelog), so a start that stops on the way leaves the message for the next one
const RESET_WITH_BUILD: Array<keyof State> = [
  'appConfig',
  'build'
];

function AnyStateWriter<S extends object>(log: ReturnType<typeof logger>, keys: string[], init: S) {
  const pushedKeys: Set<keyof S> = new Set();
  const pushToState = <T extends keyof S>(key: T, value: S[T]) => {
    state[key] = value;
    pushedKeys.add(key);
  };

  const replaceState = (_state: S) => {
    pushedKeys.clear();
    state = _state;
    (Object.keys(state) as any as Array<keyof S>).forEach((key) => pushedKeys.add(key));
  };

  let state: S = {} as any;

  const readFromArray = (arr: any[]) => {
    // ! then can't store false values
    for(let i = 0, length = keys.length; i < length; ++i) {
      const key = keys[i];
      const value = arr[i];
      if(value !== undefined) {
        // @ts-ignore
        state[key] = value;
      } else {
        // @ts-ignore
        pushToState(key, copy(init[key]));
      }
    }
  };

  return {
    push: pushToState,
    replace: replaceState,
    readFromArray,
    get state() {
      return state;
    },
    set state(_state: S) {
      state = _state;
    },
    pushedKeys,
    log
  };
}

function StateWriter(log: ReturnType<typeof logger>) {
  const w = AnyStateWriter<State>(log, ALL_KEYS, STATE_INIT);

  const resetStorages: Map<keyof StoragesResults, []> = new Map();
  const resetState = ({
    preserveKeys = []
  }: Partial<{
    preserveKeys: (keyof State)[]
  }> = {}) => {
    preserveKeys.push('authState');
    const preserve: Map<keyof State, State[keyof State]> = new Map(
      preserveKeys.map((key) => [key, w.state[key]])
    );

    w.state = copy(STATE_INIT);

    preserve.forEach((value, key) => {
      // @ts-ignore
      w.state[key] = value;
    });

    for(const key of ACCOUNT_STORAGE_NAMES) {
      resetStorages.set(key, []);
    }

    w.replace(w.state);
  };

  return {
    ...w,
    get state() {
      return w.state;
    },
    set state(_state) {
      w.state = _state;
    },
    resetStorages,
    reset: resetState
  };
}

function CommonStateWriter(log: ReturnType<typeof logger>) {
  const w = AnyStateWriter<StateCommon>(log, COMMON_KEYS, COMMON_STATE_INIT);
  return w;
}

const STATE_STEPS = {
  REFRESH: (writer: ReturnType<typeof StateWriter>) => {
    const time = Date.now();
    if((writer.state.stateCreatedTime + REFRESH_EVERY) < time) {
      if(DEBUG) {
        writer.log('will refresh state', writer.state.stateCreatedTime, time);
      }

      REFRESH_KEYS.forEach((key) => {
        writer.push(key, copy(STATE_INIT[key]));
      });
    }
  },
  VALIDATE: <T extends object>(writer: ReturnType<typeof AnyStateWriter<T>>, init: T) => {
    const SKIP_VALIDATING_PATHS: Set<string> = new Set([
      'settings.themes'
    ]);

    validateInitObject(init, writer.state, (missingKey) => {
      writer.push(
        missingKey as keyof typeof init,
        writer.state[missingKey as keyof typeof init]
      );
    }, undefined, SKIP_VALIDATING_PATHS);
  },
  MIGRATE_THEMES: (writer: ReturnType<typeof CommonStateWriter>) => {
    const themes = writer.state.settings?.themes as AppTheme[] | undefined;
    if(!themes) return;
    let migrated = false;
    themes.forEach((theme) => {
      if(theme.settings && !Array.isArray(theme.settings)) {
        theme.settings = [theme.settings as any];
        migrated = true;
      }
    });
    if(migrated) {
      writer.push('settings', writer.state.settings);
    }
  },
  RESET_DIALOG_LIST: (writer: ReturnType<typeof StateWriter>) => {
    writer.resetStorages.set('dialogs', []);
    writer.push('allDialogsLoaded', copy(STATE_INIT.allDialogsLoaded));
    writer.push('dialogsPaginationOffsets', copy(STATE_INIT.dialogsPaginationOffsets));
    writer.push('pinnedOrders', copy(STATE_INIT.pinnedOrders));
  },
  VERSION: (writer: ReturnType<typeof StateWriter>) => {
    let newVersion: string | undefined, oldVersion: string | undefined;
    // * the migrations go with the build, which is written at once; the version stays as it was until its
    // * message has come, and every start until then finds it new
    if(writer.state.build !== BUILD) {
      if(writer.state.build < 526) {
        writer.reset();
      } else if(writer.state.build < 562) {
        writer.push('filtersArr', copy(STATE_INIT.filtersArr));
      } else if(writer.state.build < 677) {
        STATE_STEPS.RESET_DIALOG_LIST(writer);
        writer.push('botCommands', copy(STATE_INIT.botCommands));
      } else if(writer.state.build < 687) {
        // * the dialogs the old pagination skipped (a dialog out of date order made the next page jump over
        // * everything between) were marked as loaded: load the list again
        STATE_STEPS.RESET_DIALOG_LIST(writer);
      }

      RESET_WITH_BUILD.forEach((key) => {
        writer.push(key, copy(STATE_INIT[key]));
      });
    }

    if(compareVersion(writer.state.version, STATE_VERSION) !== 0) {
      newVersion = STATE_VERSION;
      oldVersion = writer.state.version;
    }

    return {newVersion, oldVersion};
  },
  CHANGED_USER: (writer: ReturnType<typeof StateWriter>, userId: UserId | undefined) => {
    const {state} = writer;
    if(isStateOfAnotherUser(state, userId)) {
      writer.log.warn('the account has changed', state.userId, userId);
      writer.reset();
      if(!userId) {
        writer.push('authState', copy(STATE_INIT.authState));
      }
    }
  },
  CHANGED_AUTH: async(writer: ReturnType<typeof StateWriter>) => {
    const [authKeyFingerprint, baseDcAuthKey] = await Promise.all([
      sessionStorage.get('auth_key_fingerprint'),
      sessionStorage.get(`dc${App.baseDcId}_auth_key`)
    ]);

    if(!baseDcAuthKey) {
      return;
    }

    const _authKeyFingerprint = getAuthKeyFingerprint(baseDcAuthKey);
    if(!authKeyFingerprint) {
      writer.reset();
    } else if(authKeyFingerprint !== _authKeyFingerprint) {
      writer.reset();
    }

    if(authKeyFingerprint !== _authKeyFingerprint) {
      await sessionStorage.set({
        auth_key_fingerprint: _authKeyFingerprint
      });
    }
  }
};

// every storage made is kept for good (`AppStorage.STORAGES`), and the states are loaded again after each lock
const stateStorages: {[accountNumber in ActiveAccountNumber | 'old']?: StateStorage} = {};
const getStateStorage = (accountNumber: ActiveAccountNumber | 'old') => stateStorages[accountNumber] ??= new StateStorage(accountNumber);

async function loadStateForAccount(accountNumber: ActiveAccountNumber): Promise<LoadStateResult> {
  const log = logger(`STATE-LOADER-ACCOUNT-${accountNumber}`);
  const stateStorage = getStateStorage(accountNumber);

  const [accountData, ...arr] = await Promise.all([
    AccountController.get(accountNumber),
    ...COMMON_KEYS.map((key) => commonStateStorage.get(key)),
    ...ALL_KEYS.map((key) => stateStorage.get(key))
  ]);

  const commonWriter = CommonStateWriter(log);
  commonWriter.readFromArray(arr.splice(0, COMMON_KEYS.length));

  const writer = StateWriter(log);
  writer.readFromArray(arr);

  const userId = AccountController.getSignedInUserId(accountData);
  STATE_STEPS.CHANGED_USER(writer, userId);

  // * a slot with a DC is a signed-in account to Web A: what an older version kept of a sign-in, finished or
  // * not, goes where a sign-in keeps it now (see ApiManager.setBaseDcId). Web A's own slots are left alone
  if(!accountData.userId && accountData.dcId && !AccountController.isForeign(accountData)) {
    await AccountController.update(accountNumber, (data) => {
      return !data.userId && data.dcId ? {dcId: undefined, sign_in_dc_id: data.sign_in_dc_id || data.dcId} : undefined;
    });
  }

  if(userId) {
    writer.state.authState = {_: 'authStateSignedIn'};
  }

  if(accountNumber === 1) await STATE_STEPS.CHANGED_AUTH(writer);
  STATE_STEPS.REFRESH(writer);
  STATE_STEPS.VALIDATE(writer, STATE_INIT);
  STATE_STEPS.VALIDATE(commonWriter, COMMON_STATE_INIT);
  STATE_STEPS.MIGRATE_THEMES(commonWriter);
  // * a state that could not be read (its database did not open: an older version's tab held it at its own
  // * version) is not a new one: the defaults it was filled with are not written over what is kept, and its
  // * version is not taken for one the app was updated from
  const unreadable = !stateStorage.isAvailable();
  const {newVersion, oldVersion} = unreadable ? {newVersion: undefined, oldVersion: undefined} : STATE_STEPS.VERSION(writer);

  if(writer.state.userId !== userId) {
    writer.push('userId', userId);
  }

  if(unreadable) {
    log.error('the state could not be read: nothing of it is written');
    writer.pushedKeys.clear();
    writer.resetStorages.clear();
  }

  return {
    state: writer.state,
    pushedKeys: writer.pushedKeys,
    newVersion,
    oldVersion,
    resetStorages: writer.resetStorages,
    common: commonWriter.state,
    userId,
    unreadable
  };
}

async function loadOldState(): Promise<LoadStateResult> {
  const log = logger('STATE-LOADER');
  const stateStorage = getStateStorage('old');

  const totalPerf = performance.now();
  const recordPromise = recordPromiseBound(log);

  const migrateToStateKeys = [
    'playbackParams',
    'chatContextMenuHintWasShown',
    'seenTooltips',
    'translations'
  ];
  const commonKeys = migrateToStateKeys.concat(COMMON_KEYS);

  const [common, arr] = await Promise.all([
    Promise.all(COMMON_KEYS.map((key) => commonStateStorage.get(key))),
    Promise.all([
      ...commonKeys.map((key) => (stateStorage as typeof commonStateStorage).get(key as any)),
      ...ALL_KEYS.map((key) => recordPromise(stateStorage.get(key), 'state ' + key)),
      (stateStorage as typeof commonStateStorage).get('langPack'),
      recordPromise(sessionStorage.get('user_auth'), 'auth')
    ])
  ]);

  log.warn('promises', performance.now() - totalPerf);

  const commonWriter = CommonStateWriter(log);
  const migrateToStateSettingsValues = arr.splice(0, migrateToStateKeys.length);
  const settingsKeyIndex = COMMON_KEYS.indexOf('settings');
  if(isObject(arr[settingsKeyIndex])) {
    migrateToStateSettingsValues.forEach((value, i) => {
      arr[settingsKeyIndex][migrateToStateKeys[i]] = value;
    });
  }
  // * an empty first slot is not only a client from before the accounts: the first account was logged out with
  // * the others left in later slots, or Web A signed it out. The old database is empty by then, and what is kept
  // * for all accounts since (whether there is a passcode is in it) must not be written over with its defaults
  common.forEach((value, i) => {
    if(value !== undefined) {
      arr[i] = value;
    }
  });
  commonWriter.readFromArray(arr.splice(0, COMMON_KEYS.length));

  const writer = StateWriter(log);
  writer.readFromArray(arr.splice(0, ALL_KEYS.length));

  const langPack = arr.shift();
  const auth = arr.shift() as UserAuth | number;
  if(auth) {
    // ! Warning ! DON'T delete this
    writer.state.authState = {_: 'authStateSignedIn'};
  } else {
    // * signed out, maybe by Web A, which knows nothing of what is kept of the first account: none of it
    writer.reset();
  }

  await STATE_STEPS.CHANGED_AUTH(writer);
  STATE_STEPS.REFRESH(writer);
  STATE_STEPS.VALIDATE(writer, STATE_INIT);
  STATE_STEPS.VALIDATE(commonWriter, COMMON_STATE_INIT);
  STATE_STEPS.MIGRATE_THEMES(commonWriter);
  const {newVersion, oldVersion} = STATE_STEPS.VERSION(writer);
  // * the old database's users, chats and dialogs are not brought over to the account's: the chat list the state
  // * counts as loaded is loaded anew (an old build's state has it reset already)
  if(!writer.resetStorages.has('dialogs')) STATE_STEPS.RESET_DIALOG_LIST(writer);

  if(DEBUG) {
    log('state res', writer.state, copy(writer.state));
  }

  log.warn('total', performance.now() - totalPerf);

  for(const key in writer.state) {
    writer.push(key as keyof State, writer.state[key as keyof State]);
  }

  if(langPack) {
    await commonStateStorage.set({langPack});
  }

  const oldDb = getOldDatabaseState();
  const clearPromises = oldDb.stores.map((store) => {
    const stateStorage = new AppStorage(oldDb, store.name);
    return stateStorage.clear();
  });
  await Promise.all(clearPromises);

  return {
    state: writer.state,
    pushedKeys: writer.pushedKeys,
    newVersion,
    oldVersion,
    resetStorages: writer.resetStorages,
    common: commonWriter.state,
    userId: typeof(auth) === 'number' ? auth : (auth?.id ? +auth.id : undefined)
  };
}

async function moveAccessKeysToMultiAccountFormat() {
  const data: Partial<AccountSessionData> = {};

  const resetKeysPromise = (async() => {
    const callbacks: (() => Promise<any>)[] = [];
    for(let i = 1; i <= 5; i++) {
      const authKeyKey = `dc${i as TrueDcId}_auth_key` as const;
      const serverSaltKey = `dc${i as TrueDcId}_server_salt` as const;

      [data[authKeyKey], data[serverSaltKey]] = await Promise.all([
        sessionStorage.get(authKeyKey),
        sessionStorage.get(serverSaltKey)
      ]);

      callbacks.push(() => {
        return Promise.all([
          sessionStorage.delete(authKeyKey),
          sessionStorage.delete(serverSaltKey)
        ]);
      });
    }

    return () => {
      return Promise.all(callbacks.map((cb) => cb()));
    };
  })();

  const [userAuth, fingerprint, dc, resetKeys] = await Promise.all([
    sessionStorage.get(`user_auth`),
    sessionStorage.get(`auth_key_fingerprint`),
    sessionStorage.get('dc'),
    resetKeysPromise
  ]);

  data['auth_key_fingerprint'] = fingerprint;
  data['userId'] = typeof(userAuth) === 'string' || typeof(userAuth) === 'number' ? +userAuth : (userAuth?.id ? +userAuth.id : undefined);
  // * without it the base DC would be asked, where an account of another one is not signed in
  const dcId = +(isObject<UserAuth>(userAuth) && userAuth.dcID) || +dc;
  if(dcId) {
    data['dcId'] = dcId as TrueDcId;
  }

  // * into a slot that is empty as it is written, not only as it was read: Web A may have signed in to it since, and
  // * the first account is the slot's then. Answers whether the state of the old way is the first account's: also when
  // * the slot holds this very account, moved by another tab of the site meanwhile - which may not have handed its
  // * state to the worker yet, and the slot's own store has nothing of it
  let isFirstAccounts = false;
  await AccountController.update(1, (accountData) => {
    if(hasFirstAccount(accountData) && !TEST_MULTI_MIGRATION) {
      isFirstAccounts = data.userId !== undefined && accountData.userId === data.userId;
      return;
    }

    isFirstAccounts = true;
    return data;
  }, true);
  return isFirstAccounts;
}

// Web A can sign in through a link on another DC, leaving the slot without a key for the base DC.
function hasFirstAccount(accountData: AccountSessionData) {
  return !!accountData.userId || AccountController.hasAuthKey(accountData);
}

async function checkIfHasMultiAccount() {
  return hasFirstAccount(await AccountController.get(1));
}

// Settings are read before the passcode, so move chat-specific AI requests to account state and retain those for unreadable accounts until the next start.
function moveAiSendStylesToAccounts(loaded: LoadStateResult[]) {
  const kept: State['aiSendStyles'] = {};
  for(const {common: {settings}} of loaded) {
    Object.assign(kept, settings.aiSendStyles);
  }

  const waiting: State['aiSendStyles'] = {};
  for(const key in kept) {
    const account = loaded.find(({userId}) => userId && key.startsWith(userId + ':'));
    if(account?.unreadable) {
      waiting[key] = kept[key];
    } else if(account && account.state.aiSendStyles[key] === undefined) {
      account.state.aiSendStyles[key] = kept[key];
      account.pushedKeys.add('aiSendStyles');
    }
  }

  for(const {common: {settings}} of loaded) {
    settings.aiSendStyles = {...waiting};
  }
}

// These say nothing of whose they are: every account signed in takes what it showed so far. All of them at once, so with one unreadable they wait for the next start
function moveChatSettingsToAccounts(loaded: LoadStateResult[]) {
  const accounts = loaded.filter(({userId}) => userId);
  if(accounts.some(({unreadable}) => unreadable)) {
    return;
  }

  const {savedAsForum, translations, stickers} = loaded[0].common.settings;
  const kept = {
    translationLanguages: translations.peers,
    translatedPeers: translations.enabledPeers,
    hiddenGroupSets: stickers.hiddenGroupSets,
    hiddenGroupEmojiSets: stickers.hiddenGroupEmojiSets
  };

  for(const {state, pushedKeys} of accounts) {
    if(savedAsForum) {
      state.savedAsForum = true;
      pushedKeys.add('savedAsForum');
    }

    for(const key of Object.keys(kept) as (keyof typeof kept)[]) {
      if(Object.keys(kept[key]).length) {
        Object.assign(state[key], {...kept[key], ...state[key]});
        pushedKeys.add(key);
      }
    }
  }

  for(const {common: {settings}} of loaded) {
    settings.savedAsForum = false;
    settings.translations.peers = {};
    settings.translations.enabledPeers = {};
    settings.stickers.hiddenGroupSets = {};
    settings.stickers.hiddenGroupEmojiSets = {};
  }
}

function deleteOldDatabase() {
  return IDB.deleteDatabaseByName(getOldDatabaseState().name);
}

async function applyBuildVersionToStorage() {
  const sessionBuild = await sessionStorage.get('k_build');
  if(sessionBuild !== BUILD && (!sessionBuild || sessionBuild < BUILD)) {
    await sessionStorage.set({k_build: BUILD});
  }
}

async function loadStateForAllAccounts() {
  if(TEST_MULTI_MIGRATION) {
    await Promise.all([1, 2, 3, 4].map(async(i) => {
      const storages = createStorages(i as ActiveAccountNumber);
      for(const key in storages) {
        await storages[key as keyof typeof storages].clear();
      }
      await new StateStorage(i as ActiveAccountNumber).clear();
    }));
    await commonStateStorage.clear();
  }

  // * whether the passcode is on is read anew: this tab read it as it started, maybe before a worker of the site turned
  // * it on or off, and was not told (a worker of another URL), and the accounts are read where it says
  const isUsingPasscode = await readIsUsingPasscode();
  if(isUsingPasscode !== undefined) {
    DeferredIsUsingPasscode.resolveDeferred(isUsingPasscode);
  }

  const settingsRead = copy(commonStateStorage.getFromCache('settings'));

  const perf = performance.now();
  const hasMultiAccount = await checkIfHasMultiAccount() && !TEST_MULTI_MIGRATION;

  let stateForFirstAccount: LoadStateResult | undefined;

  const restPromise = Promise.all([
    loadStateForAccount(2),
    loadStateForAccount(3),
    loadStateForAccount(4)
  ]);

  if(!hasMultiAccount) {
    stateForFirstAccount = await loadOldState();
    if(!await moveAccessKeysToMultiAccountFormat()) {
      stateForFirstAccount = undefined;
    }

    if(!TEST_MULTI_MIGRATION) {
      deleteOldDatabase();
    }
  }

  if(!stateForFirstAccount) {
    // * before its auth key is compared with the copy kept for Web A, which may be left behind a passcode turned on
    await AccountController.removeLegacyCopyBehindPasscode();
    stateForFirstAccount = await loadStateForAccount(1);
  }

  applyBuildVersionToStorage();

  const [...rest] = await restPromise;

  moveAiSendStylesToAccounts([stateForFirstAccount, ...rest]);
  moveChatSettingsToAccounts([stateForFirstAccount, ...rest]);
  // * settings that could not be read are not written over with the defaults they were taken for
  stateForFirstAccount.settingsChange = commonStateStorage.isAvailable() ? {
    keys: changedDeepPaths(settingsRead, stateForFirstAccount.common.settings),
    from: {settings: settingsRead}
  } : {keys: []};

  if(DEBUG) {
    console.log('loadStateForAllAccounts time', performance.now() - perf);
  }

  return {
    1: stateForFirstAccount,
    2: rest[0],
    3: rest[1],
    4: rest[2]
  };
}

let promise: ReturnType<typeof loadStateForAllAccounts> | undefined;

/** The next load reads the disk anew: the client was locked, and what was read before is not to be kept through it */
export function forgetLoadedStates() {
  promise = undefined;
}

export default function loadStateForAllAccountsOnce() {
  // * a worker of the site turning the passcode on or off moves the accounts and their states between the encrypted
  // * stores and the clear: read half way through, a slot would look signed out - signed out for that start, its old
  // * keys taken for the first account's, and what is kept of it reset. So does a sign-out that moves the slots: a slot
  // * whose record has moved and what is kept of it not yet would be taken for another user's, and the first one's slot
  // * emptied before its old keys are would be filled from them again
  return promise ??= whilePasscodeStays(() => whileSlotsStay(loadStateForAllAccounts));
}
