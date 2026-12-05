/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import MTPNetworker from '@lib/mtproto/networker';
import App from '@config/app';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import {AppManager} from '@appManagers/manager';
import AccountController from '@lib/accounts/accountController';
import {getPermAuthKeyFields} from '@lib/accounts/constants';
import bytesToHex from '@helpers/bytes/bytesToHex';
import {getEnvironment} from '@environment/utils';

export class NetworkerFactory extends AppManager {
  private networkers: MTPNetworker[] = [];
  public language = navigator.language || App.langPackCode;
  private customDeviceModel = '';
  public updatesProcessor: (obj: any) => void = null;
  // public onConnectionStatusChange: (status: ConnectionStatusChange) => void = null;
  public akStopped = false;

  constructor() {
    super();
    this.name = 'NET-FACTORY';
  }

  protected after() {
    this.rootScope.addEventListener('settings_updated', ({key, settings}) => {
      if(key === 'settings.customDeviceModel') {
        this.setDeviceModel(settings.customDeviceModel);
      }
    });

    return this.appStateManager.getState().then((state) => {
      this.setDeviceModel(state.settings?.customDeviceModel);
    });
  }

  public removeNetworker(networker: MTPNetworker) {
    indexOfAndSplice(this.networkers, networker);
  }

  public setUpdatesProcessor(callback: (obj: any) => void) {
    this.updatesProcessor = callback;
  }

  // * what every networker is made with
  private getCommonOptions() {
    return {
      timeManager: this.timeManager,
      getInitConnectionParams: () => ({
        id: App.id,
        deviceModel: this.customDeviceModel || getEnvironment().USER_AGENT || 'Unknown UserAgent',
        systemVersion: navigator.platform || 'Unknown Platform',
        version: App.version + (App.isMainDomain ? ' ' + App.suffix : ''),
        systemLangCode: navigator.language || 'en',
        langPack: App.langPack,
        langCode: this.language
      }),
      getBaseDcId: () => this.apiManager.getBaseDcId(),
      createLogger: this.createLogger.bind(this)
    };
  }

  public getNetworker(options: Omit<
    ConstructorParameters<typeof MTPNetworker>[0],
    'networkerFactory' | 'timeManager' | 'getBaseDcId' | 'updatesProcessor' | 'getInitConnectionParams'
  >) {
    const networker = new MTPNetworker({
      ...options,
      ...this.getCommonOptions(),
      isForcedStopped: () => this.akStopped,
      updatesProcessor: (obj) => this.updatesProcessor?.(obj),
      onConnectionStatus: (status) => {
        this.rootScope.dispatchEvent('connection_status_change', status);
      },
      onServerSalt: (serverSalt) => {
        // * the salt of the key it talks over, into a slot that keeps that key still: the slots may have moved since
        // * (another worker's sign-out), and another account's would be in this one's
        const {ak, ss} = getPermAuthKeyFields(options.dcId);
        const permAuthKeyHex = bytesToHex(options.permAuthKey.key);
        AccountController.update(this.getAccountNumber(), (data) => {
          return data[ak] === permAuthKeyHex ? {[ss]: bytesToHex(serverSalt)} : undefined;
        });
      }
    });
    this.networkers.push(networker);
    return networker;
  }

  /**
   * A networker for a single job over a connection of its own — binding a
   * temporary key, or asking the server whether it knows a permanent one. It
   * stays out of the pool: no connection status, no updates, no salt to keep.
   */
  public getHelperNetworker(options: Pick<
    ConstructorParameters<typeof MTPNetworker>[0],
    'dcId' | 'permAuthKey' | 'authKey' | 'serverSalt' | 'onAuthKeyNotFound'
  >) {
    return new MTPNetworker({
      ...options,
      ...this.getCommonOptions(),
      isFileDownload: false,
      isFileUpload: false
    });
  }

  public startAll() {
    if(this.akStopped) {
      const stoppedNetworkers = this.networkers.filter((networker) => networker.isStopped());

      this.akStopped = false;
      this.updatesProcessor && this.updatesProcessor({_: 'new_session_created'});

      for(const networker of stoppedNetworkers) {
        networker.sendPingDelayDisconnect();
        networker.scheduleRequest();
      }
    }
  }

  public stopAll() {
    this.akStopped = true;
  }

  public setLanguage(langCode: string) {
    if(this.language === langCode) {
      return;
    }

    this.language = langCode;
    this.resetConnectionInited();
  }

  /**
   * The name this device shows up under in everyone's Active Sessions. Only
   * initConnection carries it, so re-init the client networkers to push it.
   */
  public setDeviceModel(deviceModel: string) {
    deviceModel ||= '';
    if(this.customDeviceModel === deviceModel) {
      return;
    }

    this.customDeviceModel = deviceModel;
    this.resetConnectionInited();
  }

  private resetConnectionInited() {
    for(const networker of this.networkers) {
      if(!networker.isFileNetworker) {
        networker.connectionInited = false;
      }
    }
  }

  public unsetConnectionInited() {
    for(const networker of this.networkers) {
      networker.connectionInited = false;
    }
  }

  public forceReconnectTimeout() {
    for(const networker of this.networkers) {
      networker.forceReconnectTimeout();
    }
  }

  public forceReconnect() {
    for(const networker of this.networkers) {
      if(!networker.isFileNetworker) {
        networker.forceReconnect();
        break;
      }
    }
  }
}
