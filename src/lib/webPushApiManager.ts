/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import type {PushNotificationObject} from '@lib/serviceWorker/push';
import type {ServicePushPingTaskPayload} from '@lib/serviceWorker/serviceMessagePort';
import type {NotificationSettings} from '@lib/uiNotificationsManager';
import type ServiceMessagePort from '@lib/serviceWorker/serviceMessagePort';
import {MOUNT_CLASS_TO} from '@config/debug';
import {logger} from '@lib/logger';
import I18n, {LangPackKey} from '@lib/langPack';
import {IS_MOBILE} from '@environment/userAgent';
import copy from '@helpers/object/copy';
import makeError from '@helpers/makeError';
import singleInstance from '@lib/singleInstance';
import EventListenerBase from '@helpers/eventListenerBase';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import AccountController from '@lib/accounts/accountController';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import App from '@config/app';
import {getPushMessageKey} from '@config/notifications';
import apiManagerProxy from '@lib/apiManagerProxy';
import appNavigationController from '@components/appNavigationController';
import Modes from '@config/modes';
import {getMiddleware} from '@helpers/middleware';
import idleController from '@helpers/idleController';
import sessionStorage from '@lib/sessionStorage';

export type PushSubscriptionNotifyType = 'init' | 'subscribe' | 'unsubscribe';
export type PushSubscriptionNotifyEvent = `push_${PushSubscriptionNotifyType}`;

export type PushSubscriptionNotify = {
  tokenType: number,
  tokenValue: string
};

const PING_PUSH_INTERVAL = 10000;

export class WebPushApiManager extends EventListenerBase<{
  push_notification_click: (n: PushNotificationObject) => void
}> {
  public isAvailable = true;
  private localNotificationsAvailable = true;
  private settings: NotificationSettings & {baseUrl?: string, onlyAccount?: ActiveAccountNumber} = {} as any;
  private isAliveTO: any;
  private isAliveMiddlewareHelper = getMiddleware();
  private isFirefox = navigator.userAgent.toLowerCase().indexOf('firefox') > -1;
  private userVisibleOnly = this.isFirefox ? false : true;
  private log = logger('PUSH-API');

  public serviceMessagePort: ServiceMessagePort<true>;

  constructor() {
    super(false);

    if(
      !('PushManager' in window) ||
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      Modes.noServiceWorker
    ) {
      this.log.warn('push messaging is not supported.');
      this.isAvailable = false;
      this.localNotificationsAvailable = false;
    }

    if(this.isAvailable && Notification.permission === 'denied') {
      this.log.warn('the user has blocked notifications.');
    }
  }

  public setLocalNotificationsDisabled() {
    this.localNotificationsAvailable = false;
  }

  public getSubscription() {
    if(!this.isAvailable) {
      return;
    }

    return navigator.serviceWorker.ready.then((reg) => {
      return reg.pushManager.getSubscription().then((subscription) => {
        return this.makeTokenData(subscription);
      }).catch((err) => {
        this.log.error('error during getSubscription()', err);
      });
    });
  }

  public subscribe = (): Promise<PushSubscriptionNotify | void> | undefined => {
    if(!this.isAvailable) {
      return;
    }

    this.log('subscribing');
    return navigator.serviceWorker.ready.then((reg) => {
      return reg.pushManager.subscribe({
        userVisibleOnly: this.userVisibleOnly,
        applicationServerKey: App.pushServerKey
      }).then((subscription) => {
        this.log('subscribed');
        return this.makeTokenData(subscription);
      }).catch((e) => {
        if(Notification.permission === 'denied') {
          this.log('permission for Notifications was denied');
        } else {
          this.log('unable to subscribe to push.', e);
          if(!this.userVisibleOnly) {
            this.userVisibleOnly = true;
            return new Promise((resolve) => setTimeout(resolve, 0)).then(this.subscribe);
          }
        }
      });
    });
  }

  /**
   * `shouldRemove` is asked once the subscription is in hand, right before it goes: waiting for the service worker
   * takes a while, and a sign-in that finished meanwhile has registered this very subscription
   */
  public unsubscribe(shouldRemove?: () => MaybePromise<boolean>) {
    if(!this.isAvailable) {
      return;
    }

    this.log('unsubscribing');
    return navigator.serviceWorker.ready.then((reg) => {
      return reg.pushManager.getSubscription().then(async(subscription) => {
        if(!subscription) {
          this.log('no subscription to unsubscribe from');
          return;
        }

        if(shouldRemove && !(await shouldRemove())) {
          this.log('unsubscription skipped: signed in again');
          return;
        }

        subscription.unsubscribe().then(() => {
          this.log('unsubscribed');
        }).catch((e) => {
          this.log.error('unsubscription error: ', e);
        });
      }).catch((e) => {
        this.log.error('error thrown while unsubscribing from ' +
          'push messaging.', e);
      });
    });
  }

  public isAliveNotify = async() => {
    // * the service worker keeps what a ping hands it (the strings, the address) for the notifications after this tab:
    // * a page of ?langMarks=1 has marked strings and a pack of its own
    if(!this.isAvailable || singleInstance.deactivatedReason || Modes.langMarks) {
      return;
    }

    // * one ping at a time: a newer one (a settings change, the start's two) takes the place of one still on its way,
    // * which would otherwise go on as a loop of its own
    clearTimeout(this.isAliveTO);
    this.isAliveMiddlewareHelper.clean();
    const middleware = this.isAliveMiddlewareHelper.get();

    this.settings.baseUrl = (location.href || '').replace(/#.*$/, '');

    const lang: ServicePushPingTaskPayload['lang'] = {} as any;
    const ACTIONS_LANG_MAP: Record<keyof ServicePushPingTaskPayload['lang'], LangPackKey> = {
      push_action_mute1d: IS_MOBILE ? 'PushNotification.Action.Mute1d.Mobile' : 'PushNotification.Action.Mute1d',
      push_action_settings: IS_MOBILE ? 'PushNotification.Action.Settings.Mobile' : 'PushNotification.Action.Settings',
      push_message_nopreview: 'PushNotification.Message.NoPreview',
      push_message_error: 'PushNotification.Message.Refreshing'
    };

    for(const action in ACTIONS_LANG_MAP) {
      lang[action as keyof typeof ACTIONS_LANG_MAP] = I18n.format(
        ACTIONS_LANG_MAP[action as keyof typeof ACTIONS_LANG_MAP],
        true
      );
    }

    // Wait for every read so a slow one is not asked again while it is out.
    const [signedInAccounts, keysIdsBase64, active] = await Promise.allSettled([
      AccountController.getAccounts(),
      apiManagerProxy.pushSingleManager.getKeysIdsBase64(),
      // Background tabs ping too. Keep the account of the last active tab, as for t.me links.
      this.settings.onlyAccount && idleController.isIdle ? sessionStorage.get('xt_instance', false) : undefined
    ]);
    if(!middleware()) {
      return;
    }

    if(signedInAccounts.status === 'fulfilled' && keysIdsBase64.status === 'fulfilled' && active.status === 'fulfilled') {
      const accounts: ServicePushPingTaskPayload['accounts'] = {};
      signedInAccounts.value.forEach(([accountNumber, accountData]) => {
        accounts[accountNumber] = accountData.userId;
      });

      const lastAccount = active.value?.accountNumber;
      const payload: ServicePushPingTaskPayload = {
        localNotifications: this.localNotificationsAvailable,
        lang: lang,
        settings: lastAccount && accounts[lastAccount] ? {...this.settings, onlyAccount: lastAccount} : this.settings,
        accounts,
        keysIdsBase64: keysIdsBase64.value
      };

      this.serviceMessagePort.invokeVoid('pushPing', payload);
    }

    if(middleware()) {
      this.isAliveTO = setTimeout(this.isAliveNotify, PING_PUSH_INTERVAL);
    }
  }

  public setSettings(newSettings: WebPushApiManager['settings']) {
    this.settings = copy(newSettings);
    clearTimeout(this.isAliveTO);
    this.isAliveNotify();
  }

  public hidePushNotifications(accountNumber?: ActiveAccountNumber) {
    if(!this.isAvailable) {
      return;
    }

    this.serviceMessagePort.invokeVoid('notificationsClear', accountNumber);
  }

  public start() {
    // A local notification can also be shown through the worker, without a Web Push subscription.
    this.serviceMessagePort?.addEventListener('pushClick', (payload) => {
      if(singleInstance.deactivatedReason) {
        appNavigationController.reload();
        // * a click refused is kept by the service worker for the first ping of the reloaded tab
        throw makeError(undefined, 'the tab is deactivated');
      }

      this.dispatchEvent('push_notification_click', payload);
    });

    // Until here (a tab opened on the lock screen), while locked and once deactivated, the tab shows none: the push is the only one to tell.
    this.serviceMessagePort?.addEventListener('showsNotifications', () => !singleInstance.deactivatedReason && !apiManagerProxy.isLocked());

    if(this.isAvailable) navigator.serviceWorker.ready.then(this.isAliveNotify);
  }

  private makeTokenData(subscription: PushSubscription | null): PushSubscriptionNotify | undefined {
    if(!subscription) {
      return;
    }

    const subscriptionObj: PushSubscriptionJSON & {vapid?: boolean} = subscription.toJSON();
    if(!subscriptionObj ||
      !subscriptionObj.endpoint ||
      !subscriptionObj.keys ||
      !subscriptionObj.keys.p256dh ||
      !subscriptionObj.keys.auth) {
      this.log.warn('invalid push subscription', subscriptionObj);
      this.isAvailable = false;
      throw new Error('invalid push subscription');
    }

    subscriptionObj.vapid = true;
    return {
      tokenType: 10,
      tokenValue: JSON.stringify(subscriptionObj)
    };
  }

  public ignorePushByMid(accountNumber: ActiveAccountNumber, peerId: PeerId, mid: number) {
    if(!this.isAvailable) {
      return;
    }

    this.serviceMessagePort.invokeVoid('shownNotification', getPushMessageKey(accountNumber, peerId, getServerMessageId(mid)!));
  }
}

const webPushApiManager = new WebPushApiManager();
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.webPushApiManager = webPushApiManager);
export default webPushApiManager;
