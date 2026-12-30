/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import type {ActiveAccountNumber} from '@lib/accounts/types';
import {Database} from '@config/databases';
import {CommonDatabase, getCommonDatabaseState} from '@config/databases/state';
import {getNotificationTag, getNotificationTagAccount, getPushMessageKey, NOTIFICATION_BADGE_PATH, NOTIFICATION_ICON_PATH} from '@config/notifications';
import {IS_FIREFOX} from '@environment/userAgent';
import noop from '@helpers/noop';
import deepEqual from '@helpers/object/deepEqual';
import IDBStorage from '@lib/files/idb';
import {log, serviceMessagePort} from '@lib/serviceWorker/index.service';
import {ServicePushPingTaskPayload} from '@lib/serviceWorker/serviceMessagePort';
import {ACCOUNT_NUMBERS, setURLAccount} from '@lib/accounts/constants';
import getClientAccount from '@lib/serviceWorker/clientAccounts';
import DeferredIsUsingPasscode from '@lib/passcode/deferredIsUsingPasscode';
import EncryptionKeyStore from '@lib/passcode/keyStore';
import withTimeout from '@helpers/schedulers/withTimeout';
import {getWindowClients} from '@helpers/context';
import getLoginCodeEntity from '@appManagers/utils/messages/getLoginCodeEntity';
import encodeSpoiler from '@lib/richTextProcessor/encodeSpoiler';

const ctx = self as any as ServiceWorkerGlobalScope;
const defaultBaseUrl = new URL('./', location.href).href;
let localNotificationsAvailable = true;

export type EncryptedPushNotificationObject = {
  p: string | false
};

export type PushNotificationObject = {
  loc_key: string,
  loc_args: string[],
  custom: {
    channel_id?: string,
    chat_id?: string,
    from_id?: string,
    msg_id: string,
    topic_id?: string | number,
    monoforum_thread_id?: string,
    story_id?: string,
    peerId?: string,
    silent?: string
  },
  sound?: string,
  random_id: number,
  badge?: string,
  description: string,
  mute: string,
  title: string,
  message?: string,
  user_id?: number | string
} & {
  action?: 'mute1d' | 'push_settings',
  accountNumber?: ActiveAccountNumber,
  p?: string,
  keyIdBase64?: string
};

class SomethingGetter<T extends Database<any>, Storage extends Record<string, any>> {
  private cache: Partial<Storage> = {};
  private storage: IDBStorage<T>;
  private latestWrite = new Map<keyof Storage, number>();
  private unstored = new Set<keyof Storage>();
  private writes = 0;

  constructor(
    db: T,
    storeName: T['stores'][number]['name'],
    private defaults: {
      [Property in keyof Storage]: (() => Storage[Property]) | Storage[Property]
    }
  ) {
    this.storage = new IDBStorage<T>(db, storeName);
  }

  private getDefault<K extends keyof Storage>(key: K): Storage[K] {
    const callback = this.defaults[key];
    return typeof(callback) === 'function' ? (callback as () => Storage[K])() : callback as Storage[K];
  }

  public get<K extends keyof Storage>(key: K): MaybePromise<Storage[K]> {
    if(this.cache.hasOwnProperty(key)) {
      return this.cache[key] as Storage[K];
    }

    const promise = this.storage.get(key as string) as Promise<Storage[K] | undefined>;
    let failed = false;
    return promise.then((value) => value, () => {
      failed = true;
      return undefined;
    }).then((value) => {
      if(this.cache.hasOwnProperty(key)) {
        return this.cache[key] as Storage[K];
      }

      // A failed read can leave a default in memory. The next set must persist it even if the cached value matches.
      failed && this.unstored.add(key);

      const resolved = value ?? this.getDefault(key);

      return this.cache[key] = resolved;
    });
  }

  public async set<T extends keyof Storage>(key: T, value: Storage[T]) {
    // what is stored is unknown until the first read answers, so the default says nothing about it
    if(this.cache.hasOwnProperty(key) && !this.unstored.has(key) && deepEqual(this.cache[key], value)) {
      return;
    }

    this.cache[key] = value;
    this.unstored.delete(key);
    const write = ++this.writes;
    this.latestWrite.set(key, write);

    try {
      await this.storage.save(key as string, value);
    } catch(err) {
      this.latestWrite.get(key) === write && this.unstored.add(key);
    }
  }
}

type PushStorage = {
  push_mute_until: number,
  push_lang: Partial<ServicePushPingTaskPayload['lang']>
  push_settings: Partial<ServicePushPingTaskPayload['settings']>
  push_accounts: ServicePushPingTaskPayload['accounts'],
  push_keys_ids_base64: string[]
};

const defaults: PushStorage = {
  push_mute_until: 0,
  push_lang: {
    push_message_nopreview: 'You have a new message',
    push_message_error: 'Telegram is syncing in the background...',
    push_action_mute1d: 'Mute for 24H',
    push_action_settings: 'Settings'
  },
  push_settings: {},
  push_accounts: {},
  push_keys_ids_base64: []
};

const getter = new SomethingGetter<CommonDatabase, PushStorage>(getCommonDatabaseState(), 'session', defaults);

for(const i in defaults) {
  getter.get(i as keyof PushStorage);
}

// A locked, deactivated or frozen tab is open but shows nothing.
async function someWindowShowsNotifications(windowClients: readonly WindowClient[]) {
  const answers = await Promise.all(windowClients.map((client) => {
    return serviceMessagePort.invoke('showsNotifications', undefined, undefined, client, undefined, 1000).catch(() => false);
  }));
  return answers.some(Boolean);
}

async function handlePushNotificationObject(obj: PushNotificationObject) {
  const copy = JSON.parse(JSON.stringify(obj));
  log('push', copy);

  let fix = false,
    _lang: PushStorage['push_lang'] | undefined;
  try {
    if(obj.mute === '1') {
      throw `supress push notification because obj.mute is 1`;
    }

    const [muteUntil, settings, lang, windowClients, accountNumber] = await Promise.all([
      getter.get('push_mute_until'),
      getter.get('push_settings'),
      getter.get('push_lang'),
      getWindowClients(),
      getPushAccount(obj)
    ]);
    _lang = lang;

    if(settings.onlyAccount && accountNumber !== settings.onlyAccount) return;

    const nowTime = Date.now();
    if(
      userInvisibleIsSupported() &&
      muteUntil &&
      nowTime < muteUntil
    ) {
      throw `supress push notification because mute for ${Math.ceil((muteUntil - nowTime) / 60000)} min`;
    }

    if(localNotificationsAvailable && await someWindowShowsNotifications(windowClients)) {
      fix = false;
      throw 'supress push notification because some instance is alive';
    }

    // Not `isPasscodeLocked`: with no window to tell of a passcode it takes the app for locked. A push of an app with one is encrypted, and comes with no text when it cannot be read.
    const isLocked = DeferredIsUsingPasscode.isUsingPasscodeUndeferred() && !EncryptionKeyStore.getUndeferred();
    const nopreview = settings.nopreview || isLocked;
    const notificationPromise = fireNotification(obj, {...settings, nopreview}, lang, accountNumber);
    await notificationPromise.catch((err) => {
      log.error('push notification error', err, copy);
      throw err;
    });
  } catch(err) {
    log(err);

    if(!fix) {
      return;
    }

    const tag = 'fix';
    const notificationPromise = ctx.registration.showNotification('Telegram Web', {
      body: _lang?.push_message_error,
      icon: NOTIFICATION_ICON_PATH,
      tag,
      badge: NOTIFICATION_BADGE_PATH,
      silent: true
    });

    notificationPromise.then(() => {
      setTimeout(() => {
        closeAllNotifications(tag);
      }, 2000);
    });

    return notificationPromise;
  }
}

(ctx as any).handlePushNotificationObject = handlePushNotificationObject;

function onPushEvent(event: PushEvent) {
  if(!event.data) {
    return;
  }

  const obj: EncryptedPushNotificationObject | PushNotificationObject = event.data.json();
  if(!('p' in obj)) {
    event.waitUntil(handlePushNotificationObject(obj));
    return;
  }

  const emptyNotification: PushNotificationObject = {
    loc_key: '',
    loc_args: [],
    custom: {
      msg_id: ''
    },
    random_id: 0,
    description: '',
    title: '',
    mute: '0',
    user_id: 0,
    accountNumber: undefined
  };

  log('encrypted push', obj);

  const {p} = obj;
  if(!p) {
    log('no p');
    event.waitUntil(handlePushNotificationObject(emptyNotification));
    return;
  }

  // * with no tab open it is the push that starts the worker, and the keys are still being read from the disk then
  event.waitUntil(Promise.resolve(getter.get('push_keys_ids_base64')).then((keysIdsBase64) => {
    const keyIndex = keysIdsBase64?.findIndex((key) => !!key && p.startsWith(key)) ?? -1;
    if(keyIndex === -1) {
      log('no key');
      return handlePushNotificationObject(emptyNotification);
    }

    const keyIdBase64 = keysIdsBase64[keyIndex];
    emptyNotification.accountNumber = keyIndex + 1 as ActiveAccountNumber;
    emptyNotification.p = p;
    emptyNotification.keyIdBase64 = keyIdBase64;
    return serviceMessagePort.invoke('decryptPush', {p, keyIdBase64}, undefined, undefined, undefined, 1000)
    .catch((err) => {
      log.error('decryptPush error', err);
      return emptyNotification;
    })
    .then(handlePushNotificationObject);
  }));
}

async function isPasscodeLocked() {
  // The initial handshake sends no key while locked (or without a passcode).
  // Waiting for a key would time out and lose the click on the lock screen.
  const enabled = await withTimeout(DeferredIsUsingPasscode.isUsingPasscode(), 1000, true);
  return enabled && !EncryptionKeyStore.getUndeferred();
}

function onNotificationClick(event: NotificationEvent) {
  const notification = event.notification;
  log('on notification click', notification);
  notification.close();

  const action = event.action as PushNotificationObject['action'];
  if(action === 'mute1d' && userInvisibleIsSupported()) {
    log('[SW] mute for 1d');
    // * the worker is stopped when the event is done: it waits for the write
    event.waitUntil(getter.set('push_mute_until', Date.now() + 86400e3));
    return;
  }

  const data: PushNotificationObject = notification.data;
  if(!data) {
    return;
  }

  // * clicks can overlap while the tabs' accounts are looked up: the order tells which one is newer
  const clickId = ++lastClickId;
  pendingNotification = undefined;
  forgetStoredClick();

  const promise = Promise.all([
    getWindowClients(),
    getter.get('push_settings'),
    getPushAccount(data)
  ]).then(async([clientList, settings, accountNumber]) => {
    data.action = action;
    data.accountNumber = accountNumber;

    // all at once: the click stays here meanwhile, as a tab pinging in that time would take it as pending
    const [clientAccounts, isLocked] = await Promise.all([
      Promise.all(clientList.map((client) => getClientAccount(client))),
      clientList.length && isPasscodeLocked()
    ]);
    if(clickId !== lastClickId) return;
    for(let i = 0; i < clientList.length; ++i) {
      const client = clientList[i];
      if(!('focus' in client)) {
        continue;
      }

      // * a push no key told the account of goes to any tab
      if(data.accountNumber && clientAccounts[i] !== data.accountNumber) {
        continue;
      }

      if(isLocked) {
        pendingNotification = data;
      } else {
        // The tab holds reads as soon as it receives the click, before focus wakes its previous chat.
        // A loading tab tells its account before it listens for clicks: its first ping takes the click then.
        // * the timeout: Firefox lets a click focus a window for a second, and a tab that is asleep would take all of it
        await serviceMessagePort.invoke('pushClick', data, undefined, client, undefined, 500).catch((err: ApiError) => {
          if(err?.type !== 'TIMEOUT' && clickId === lastClickId) pendingNotification = data;
        });
        if(clickId !== lastClickId) return;
      }

      return Promise.resolve(client.focus()).catch((err) => log.error('Could not focus notification window', err));
    }

    pendingNotification = data;
    if(ctx.clients.openWindow) {
      const url = new URL(settings.baseUrl || ctx.registration?.scope || defaultBaseUrl);
      // The cached base URL may be from a tab showing another account. Use the notification's account when known.
      if(data.accountNumber) {
        setURLAccount(url, data.accountNumber);
      }

      return Promise.all([storeClick(data), ctx.clients.openWindow(url)]);
    }
  }).catch((error) => {
    log.error('Clients.matchAll error', error);
  })

  event.waitUntil(promise);
}

const notifications: Set<Notification> = new Set();
let pendingNotification: PushNotificationObject | undefined, lastClickId = 0;

// * The window a click opens can bring a newer version of this worker, which takes the window over before its first ping
// * and has no click in its memory. Not one of `defaults`: those are read as a worker starts, while the older one can
// * still hand the click over itself, and the window would get it twice
type StoredClick = {data: PushNotificationObject, time: number};
const STORED_CLICK_KEY = 'push_click';
const STORED_CLICK_TTL = 120e3;
const clickStorage = new IDBStorage<CommonDatabase>(getCommonDatabaseState(), 'session');
let storedClickRead: Promise<void> | undefined;

async function storeClick(data: PushNotificationObject) {
  // * with a passcode no accounts are kept here, and nothing readable of a push is either
  const accounts = await getter.get('push_accounts');
  if(!data.p && !Object.keys(accounts).length) return;
  // * what opens the chat, without what the message says
  const click: StoredClick = {data: {...data, title: '', description: '', message: undefined, loc_args: []}, time: Date.now()};
  await clickStorage.save(STORED_CLICK_KEY, click).catch(noop);
}

function forgetStoredClick() {
  clickStorage.delete(STORED_CLICK_KEY).catch(noop);
}

async function readStoredClick() {
  const click = await clickStorage.get<StoredClick | undefined>(STORED_CLICK_KEY).catch((): undefined => undefined);
  if(!click || pendingNotification) return;
  if(Date.now() - click.time < STORED_CLICK_TTL) pendingNotification = click.data;
  else forgetStoredClick();
}

function pushToNotifications(notification: Notification) {
  if(!notifications.has(notification)) {
    notifications.add(notification);
    // @ts-ignore
    notification.onclose = onCloseNotification;
  }
}

function onCloseNotification(event: NotificationEvent) {
  removeFromNotifications(event.notification)
}

function removeFromNotifications(notification: Notification) {
  notifications.delete(notification);
}

export function closeAllNotifications(tag?: string, accountNumber?: ActiveAccountNumber) {
  // * one of no account in particular goes with any account
  const isOfAnother = (notification: Notification) => {
    const tagAccountNumber = accountNumber && getNotificationTagAccount(notification.tag);
    return tagAccountNumber && tagAccountNumber !== accountNumber;
  };

  for(const notification of notifications) {
    try {
      if(tag && notification.tag !== tag || isOfAnother(notification)) {
        continue;
      }

      notification.close();
      notifications.delete(notification);
    } catch(e) {}
  }

  let promise: Promise<void>;
  if('getNotifications' in ctx.registration) {
    promise = ctx.registration.getNotifications({tag}).then((notifications) => {
      for(let i = 0, len = notifications.length; i < len; ++i) {
        try {
          isOfAnother(notifications[i]) || notifications[i].close();
        } catch(e) {}
      }
    }).catch((error) => {
      log.error('Offline register SW error', error);
    });
  } else {
    promise = Promise.resolve();
  }

  return promise;
}

function userInvisibleIsSupported() {
  return IS_FIREFOX;
}

async function getPushAccount(data: PushNotificationObject) {
  // The key used to decrypt a push identifies its account even when the list is unavailable.
  const userId = data.user_id;
  if(data.accountNumber || !userId) return data.accountNumber;
  const accounts = await getter.get('push_accounts');
  return ACCOUNT_NUMBERS.find((number) => accounts[number] === +userId);
}

export function fillPushObject(obj: PushNotificationObject) {
  let peerId = '';

  if(obj.custom) {
    if(obj.custom.channel_id) {
      peerId = '' + -obj.custom.channel_id;
    } else if(obj.custom.chat_id) {
      peerId = '' + -obj.custom.chat_id;
    } else {
      peerId = obj.custom.from_id || '';
    }
  }

  obj.custom.peerId = '' + peerId;
  return obj;
}

function fireNotification(
  obj: PushNotificationObject,
  settings: PushStorage['push_settings'],
  lang: PushStorage['push_lang'],
  accountNumber?: ActiveAccountNumber
) {
  obj = fillPushObject(obj);
  const peerId = obj.custom.peerId || '';
  let title = obj.title || 'Telegram';
  let body = obj.description || '';
  let tag = 'peer' + peerId;

  const loginCodeEntity = getLoginCodeEntity(+peerId, body);
  if(loginCodeEntity) {
    body = encodeSpoiler(body, loginCodeEntity).text;
  }

  const messageKey = accountNumber ? getPushMessageKey(accountNumber, peerId, obj.custom.msg_id) : undefined;
  if(messageKey && ignoreMessages.has(messageKey)) {
    const error = 'ignoring push';
    log.warn(error, obj);
    ignoreMessages.delete(messageKey);
    throw error;
  }

  if(settings?.nopreview || !obj.loc_key) {
    title = 'Telegram';
    body = lang.push_message_nopreview || '';
    tag = 'unknown_peer';
  }

  const actions: (Omit<NotificationAction, 'action'> & {action: NonNullable<PushNotificationObject['action']>})[] = [];
  if(userInvisibleIsSupported()) {
    actions.push({
      action: 'mute1d',
      title: lang.push_action_mute1d || ''
    });
  }

  const silent = obj.custom.silent === '1';
  const notificationOptions: NotificationOptions & {renotify: boolean} = {
    body,
    icon: NOTIFICATION_ICON_PATH,
    tag: accountNumber ? getNotificationTag(accountNumber, tag) : tag,
    data: obj,
    actions,
    badge: NOTIFICATION_BADGE_PATH,
    silent,
    renotify: !silent // the next message of a chat takes the place of the one before by its tag, unheard otherwise
  };

  log('show notify', title, body, obj, notificationOptions);

  const notificationPromise = ctx.registration.showNotification(title, notificationOptions);
  return notificationPromise.catch((error) => {
    log.error('show notification promise error', error);
    throw error;
  });
}

export async function canSaveAccounts() {
  const [isUsingPasscode] = await Promise.all([
    DeferredIsUsingPasscode.isUsingPasscode()
  ]);
  return !isUsingPasscode;
}

async function deliverPendingClick(source: MessageEventSource) {
  await (storedClickRead ??= readStoredClick());
  const pending = pendingNotification;
  if(!pending) return;
  // Another account's tab can ping before the window opened by the click has even loaded.
  if(pending.accountNumber && await getClientAccount(source as unknown as WindowClient) !== pending.accountNumber) return;
  if(await isPasscodeLocked() || pending !== pendingNotification) return;
  pendingNotification = undefined;
  forgetStoredClick();
  serviceMessagePort.invokeVoid('pushClick', pending, source);
}

export async function onPing(payload: ServicePushPingTaskPayload, source?: MessageEventSource) {
  localNotificationsAvailable = payload.localNotifications;
  const delivery = source && deliverPendingClick(source);

  if(payload.lang) {
    getter.set('push_lang', payload.lang);
  }

  if(payload.settings) {
    getter.set('push_settings', payload.settings);
  }

  const canSave = await canSaveAccounts();
  getter.set('push_accounts', (canSave && payload.accounts) || defaults.push_accounts);
  getter.set('push_keys_ids_base64', payload.keysIdsBase64 || defaults.push_keys_ids_base64);

  return delivery;
}

export function resetPushAccounts() {
  getter.set('push_accounts', defaults.push_accounts);
}

const ignoreMessages: Map<string, number> = new Map();
export function onShownNotification(payload: string) {
  ignoreMessages.set(payload, Date.now());
}

setInterval(() => {
  const time = Date.now();
  ignoreMessages.forEach((_time, key) => {
    if((time - _time) > 30e3) {
      ignoreMessages.delete(key);
    }
  });
}, 30 * 60e3);

ctx.addEventListener('notificationclick', onNotificationClick);
ctx.addEventListener('notificationclose', onCloseNotification);
ctx.addEventListener('push', onPushEvent);
