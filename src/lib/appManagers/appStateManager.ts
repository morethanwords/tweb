import type {State, StateSettings} from '@config/state';
import rootScope from '@lib/rootScope';
import StateStorage from '@lib/stateStorage';
import setDeepProperty, {joinDeepPath, splitDeepPath} from '@helpers/object/setDeepProperty';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import {ActiveAccountNumber} from '@lib/accounts/types';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {StoragesResults} from '@appManagers/utils/storages/loadStorages';
import commonStateStorage, {ALL_SETTINGS, setSettingsChange, type SettingsChange} from '@lib/commonStateStorage';
import type {SettingsWritten} from '@config/broadcastChannel';
import callbackify from '@helpers/callbackify';
import isObject from '@helpers/object/isObject';
import deepEqual from '@helpers/object/deepEqual';
import getDeepProperty from '@helpers/object/getDeepProperty';

export type ResetStoragesPromise = CancellablePromise<{
  storages: Map<keyof StoragesResults, (PeerId | UserId | ChatId)[]>,
  callback: () => Promise<void>
}>;

export default class AppStateManager {
  private state: State = {} as any;
  public readonly storage: StateStorage;

  // ! for mtproto worker use only
  public newVersion: string;
  public oldVersion: string;
  public userId: UserId;

  public onSettingsUpdate: (value: StateSettings) => void;

  public readonly resetStoragesPromise: ResetStoragesPromise;

  // * the settings other threads of the site wrote before this one had any, each by its key as written last: taken once
  // * it has
  private settingsWrittenElsewhere = new Map<string, any>();

  constructor(private accountNumber: ActiveAccountNumber) {
    this.storage = new StateStorage(accountNumber);
    this.resetStoragesPromise = deferredPromise();
  }

  public getState() {
    return Promise.resolve(this.state);
  }

  /**
   * `isWrittenElsewhere`: a setting as another thread of the site has written it, which this one and its tabs take
   * without writing it again
   */
  public setByKey(key: string, value: any, isWrittenElsewhere?: boolean) {
    setDeepProperty(this.state, key, value);

    const [first, ...path] = splitDeepPath(key) as [keyof State, ...string[]];
    if(first === 'settings') {
      rootScope.dispatchEvent('settings_updated', {key, value, settings: this.state.settings, writtenElsewhere: isWrittenElsewhere});
    }

    return this.setKeyValueToStorage(first, this.state[first], isWrittenElsewhere, {keys: [joinDeepPath(...path)]});
  }

  // * `settingsChange`: what changed in the settings, which alone is written - all of them without
  public pushToState<T extends keyof State>(key: T, value: State[T], direct = true, onlyLocal?: boolean, settingsChange?: SettingsChange) {
    if(direct) {
      this.state[key] = value;
    }

    return this.setKeyValueToStorage(key, value, onlyLocal, settingsChange);
  }

  /** The settings as another thread of the site has written them: this one's copy and its tabs take them */
  public takeSettingsWrittenElsewhere(written: SettingsWritten = []) {
    const pending = this.settingsWrittenElsewhere;
    for(const [key, value] of written) {
      setSettingsChange(pending, key, value);
    }

    if(!this.state.settings || !pending.size) {
      return;
    }

    this.settingsWrittenElsewhere = new Map();
    pending.forEach((value, key) => {
      const stateKey = key === ALL_SETTINGS ? 'settings' : joinDeepPath('settings', key);
      if(!deepEqual(getDeepProperty(this.state, stateKey), value)) {
        this.setByKey(stateKey, value, true);
      }
    });
  }

  public updateLocalState<T extends keyof State>(key: T, value: State[T]) {
    this.state[key] = value;
    return this.storage.set({
      [key]: value
    }, true);
  }

  public setKeyValueToStorage<T extends keyof State>(key: T, value: State[T] = this.state[key], onlyLocal?: boolean, settingsChange?: SettingsChange) {
    MTProtoMessagePort.getInstance<false>().invokeVoid('mirror', {
      name: 'state',
      key,
      value,
      accountNumber: this.accountNumber
    });

    if(key === 'settings') {
      this.onSettingsUpdate?.(value as StateSettings);
      const promise = commonStateStorage.setSettings(value as StateSettings, settingsChange, onlyLocal);
      this.takeSettingsWrittenElsewhere();
      return promise;
    }

    return this.storage.set({
      [key]: value
    }, onlyLocal);
  }

  public getSomethingCached<T extends Extract<keyof State, 'accountContentSettings'>>({
    key,
    defaultValue,
    getValue,
    overwrite
  }: {
    key: T,
    defaultValue: State[T]['value'],
    // * resolves what to cache, or `undefined` when it has dealt with the cache itself
    getValue: () => Promise<State[T]['value'] | undefined>,
    overwrite?: boolean
  }) {
    return callbackify(this.state ?? this.getState(), (state) => {
      const cached = state[key];
      const hasValue = isObject(cached) && Object.keys(cached).length;
      const now = Date.now();
      const shouldRefresh = !hasValue || cached.timestamp < (now - 86400e3);
      if(shouldRefresh || overwrite) {
        getValue().then((value) => {
          if(value !== undefined) {
            this.pushToState(key, {value, timestamp: now});
          }
        });
      }

      if(!hasValue) {
        return defaultValue;
      }

      return cached.value;
    });
  }

  /* public resetState() {
    for(let i in this.state) {
      // @ts-ignore
      this.state[i] = false;
    }
    sessionStorage.set(this.state).then(() => {
      location.reload();
    });
  } */
}
