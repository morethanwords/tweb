/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import App from '@config/app';
import {holdWebLock} from '@config/broadcastChannel';
import {MOUNT_CLASS_TO} from '@config/debug';
import Modes from '@config/modes';
import tabId from '@config/tabId';
import IS_SHARED_WORKER_SUPPORTED from '@environment/sharedWorkerSupport';
import EventListenerBase from '@helpers/eventListenerBase';
import idleController from '@helpers/idleController';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {logger} from '@lib/logger';
import rootScope from '@lib/rootScope';
import sessionStorage from '@lib/sessionStorage';
import apiManagerProxy from '@lib/apiManagerProxy';

export type AppInstance = {
  id: number,
  idle: boolean,
  time: number,
  accountNumber?: ActiveAccountNumber
};

export type InstanceDeactivateReason = 'version' | 'tabs' | 'otherClient';

const CHECK_INSTANCE_INTERVAL = 5000;
const DEACTIVATE_TIMEOUT = 30000;
const MULTIPLE_TABS_THRESHOLD = 20000;
const IS_MULTIPLE_TABS_SUPPORTED = IS_SHARED_WORKER_SUPPORTED;
// a running tab holds a Web Lock the browser lets go of once the tab is gone: that is how a tab with a worker of its own learns whether the tab of the instance it read is still there. Tabs side by side share a worker, so one lock between them; tabs on the test servers have instances and locks of their own
const INSTANCE_LOCK = (Modes.test ? 't_' : '') + 'xt_instance_';
const SHARED_INSTANCE_LOCK = INSTANCE_LOCK + 'shared';
const getInstanceLock = (id: number) => INSTANCE_LOCK + id;

export class SingleInstance extends EventListenerBase<{
  activated: () =>  void,
  deactivated: (reason: InstanceDeactivateReason) => void
}> {
  private instanceId: number;
  private started: boolean;
  private masterInstance: boolean;
  private deactivateTimeout: number;
  private deactivated: InstanceDeactivateReason | undefined;
  private log = logger('INSTANCE');
  private interclientBroadcastChannel: BroadcastChannel;
  private releaseLock: (() => void) | undefined;

  constructor() {
    super(false);

    this.log = logger('INSTANCE');
    this.instanceId = tabId;
  }

  public get deactivatedReason() {
    return this.deactivated;
  }

  public start() {
    if(this.started) {
      return;
    }

    this.started = true;
    this.listenOtherClients();
    this.reset();

    idleController.addEventListener('change', this.checkInstance);
    apiManagerProxy.setInterval(this.checkInstance, CHECK_INSTANCE_INTERVAL);

    try {
      document.documentElement.addEventListener('beforeunload', this.clearInstance);
    } catch(e) {}

    return this.checkInstance();
  }

  private listenOtherClients() {
    if(typeof(BroadcastChannel) === 'undefined') {
      this.log.warn('BroadcastChannel is not supported');
      return;
    }

    const channel = this.interclientBroadcastChannel = new BroadcastChannel(App.interclientBroadcastChannel);
    channel.addEventListener('message', (event) => {
      (event.data === App.suffix ? this.onMyClient : this.onOtherClient)();
    });
  }

  public onMyClient = () => {
    // every tab of ours says so as it starts, whatever its build
    if(this.deactivated === 'version') {
      return;
    }

    this.activateInstance();
    rootScope.managers.all.networkerFactory.startAll();
    this.log.warn('activated our client');
  };

  private onOtherClient = () => {
    if(apiManagerProxy.isLockedInPlace()) return;
    this.deactivateInstance('otherClient');
    rootScope.managers.all.networkerFactory.stopAll();
    this.log.warn('deactivated our client');
  };

  private sendClientInterclient() {
    if(this.interclientBroadcastChannel) {
      this.interclientBroadcastChannel.postMessage(App.suffix);
    }
  }

  private reset() {
    this.masterInstance = false;
    this.clearDeactivateTimeout();
    this.deactivated = undefined;
    this.holdLock();
    this.sendClientInterclient();
  }

  private holdLock() {
    this.releaseLock ??= holdWebLock(
      IS_MULTIPLE_TABS_SUPPORTED ? SHARED_INSTANCE_LOCK : getInstanceLock(this.instanceId),
      IS_MULTIPLE_TABS_SUPPORTED ? 'shared' : 'exclusive'
    );
  }

  private letLockGo() {
    this.releaseLock?.();
    this.releaseLock = undefined;
  }

  private clearInstance = () => {
    if(this.masterInstance && !this.deactivated) {
      this.log.warn('clear master instance');
      sessionStorage.delete('xt_instance');
    }
  };

  public activateInstance() {
    // one left by an update comes back with a reload only: its storages are off, so it would not learn of the newer build again
    if(this.deactivated && this.deactivated !== 'version') {
      this.reset();
      this.checkInstance(false);
      this.dispatchEvent('activated');
    }
  }

  public onAccountSwitch() {
    this.checkInstance();
  }

  /** Locked in its page the tab is out of this, as one that has started locked: no other tab gives way to it */
  public onLock() {
    this.clearDeactivateTimeout();
    this.letLockGo();
  }

  /** It comes forward now, as at a start */
  public onUnlock() {
    this.holdLock();
    this.sendClientInterclient();
  }

  private deactivateInstance(reason: InstanceDeactivateReason) {
    if(this.masterInstance || this.deactivated) {
      return;
    }

    this.log.warn('deactivate', reason);
    this.clearDeactivateTimeout();
    this.deactivated = reason;
    this.letLockGo();

    this.dispatchEvent('deactivated', reason);
  }

  private clearDeactivateTimeout() {
    if(this.deactivateTimeout) {
      clearTimeout(this.deactivateTimeout);
      this.deactivateTimeout = 0;
    }
  }

  private checkInstance = async(idle = idleController.isIdle) => {
    if(this.deactivated || apiManagerProxy.isLockedInPlace()) {
      return;
    }

    const time = Date.now();
    const newInstance: AppInstance = {
      id: this.instanceId,
      idle,
      time,
      accountNumber: getCurrentAccount()
    };

    const [curInstance, build = App.build] = await Promise.all([
      sessionStorage.get('xt_instance', false),
      sessionStorage.get('k_build', false)
    ]);

    if(build > App.build) {
      this.masterInstance = false;
      rootScope.managers.all.networkerFactory.stopAll();
      this.deactivateInstance('version');
      apiManagerProxy.toggleStorages(false, false);
      return;
    }

    // the lock says whether the tab of an instance is still there, so write only when it changes, not on every tick (a disk write every 5 s from every tab); without Web Locks the time in it says that and is written every tick
    const locks = navigator.locks;
    const isOwn = curInstance?.id === this.instanceId;
    const write = (claim: boolean) => {
      const changed = isOwn ?
        curInstance.idle !== idle || curInstance.accountNumber !== newInstance.accountNumber :
        !curInstance || claim;
      if(!locks || changed) {
        sessionStorage.set({xt_instance: newInstance});
      }
    };

    if(IS_MULTIPLE_TABS_SUPPORTED) {
      // the tab active last names its account (t.me sends the user back to it): one in the background never takes the place of another's
      write(!idle);
      return;
    }

    let isAnotherAlive: boolean;
    if(locks) {
      const held = new Set((await locks.query()).held?.map((lock) => lock.name));
      if(this.deactivated) {
        return;
      }

      isAnotherAlive = held.has(SHARED_INSTANCE_LOCK) || (!!curInstance && !isOwn && held.has(getInstanceLock(curInstance.id)));
    } else {
      isAnotherAlive = !!curInstance && !isOwn && curInstance.time >= (time - MULTIPLE_TABS_THRESHOLD);
    }

    if(!idle || !isAnotherAlive) {
      write(true);

      if(!this.masterInstance) {
        this.masterInstance = true;
        rootScope.managers.all.networkerFactory.startAll();
        this.log.warn('now master instance', newInstance);
      }

      this.clearDeactivateTimeout();
    } else if(this.masterInstance) {
      this.masterInstance = false;
      rootScope.managers.all.networkerFactory.stopAll();
      this.log.warn('now idle instance', newInstance);
      this.deactivateTimeout ||= window.setTimeout(() => this.deactivateInstance('tabs'), DEACTIVATE_TIMEOUT);
    }
  };
}

const singleInstance = new SingleInstance();
MOUNT_CLASS_TO && (MOUNT_CLASS_TO.singleInstance = singleInstance);
export default singleInstance;
