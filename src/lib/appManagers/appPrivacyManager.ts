import {InputPrivacyKey, InputPrivacyRule, PrivacyRule, PrivacyKey, GlobalPrivacySettings, AccountSetContentSettings, AccountContentSettings} from '@layer';
import isSensitiveContentBlocked from '@helpers/isSensitiveContentBlocked';
import convertInputKeyToKey from '@helpers/string/convertInputKeyToKey';
import {AppManager} from '@appManagers/manager';
import getPrivacyRulesDetails from '@appManagers/utils/privacy/getPrivacyRulesDetails';
import App from '@config/app';
import Schema from '@lib/mtproto/schema';
import noop from '@helpers/noop';
import deepEqual from '@helpers/object/deepEqual';
import {IgnoredRestrictionReasons, makeIgnoredRestrictionReasons, SENSITIVE_RESTRICTION_REASON} from '@helpers/restrictions';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import createSerializedQueue, {SerializedQueue} from '@helpers/createSerializedQueue';

function keepAnswer<T>(request: Promise<T>, kept: T | Promise<T> | undefined, answer: T, keep: (answer: T) => void): T | Promise<T> {
  if(kept && kept !== request) {
    return kept;
  }

  keep(answer);
  return answer;
}

export class AppPrivacyManager extends AppManager {
  private privacy: Partial<{
    [key in PrivacyKey['_']]: PrivacyRule[] | Promise<PrivacyRule[]>
  }> = {};
  // * the saves of a key reach the server one after another, whichever screen made them, and are answered in that
  // * order: an earlier one answered after a later one cached its older rules for good (tdesktop calls the earlier
  // * save off as it sends the next one, `Api::UserPrivacy::save`)
  private privacySaves: Partial<{
    [key in PrivacyKey['_']]: SerializedQueue
  }> = {};

  private appConfigIgnoredReasons: string[] | undefined;
  private contentSettings: AccountContentSettings | undefined;
  private ignoredRestrictionReasons: IgnoredRestrictionReasons = new Set();
  private needAgeVerification: boolean;
  private contentSettingsVersion = 0;
  private contentSettingsRequest = 0;
  private contentSettingsAnswered = 0;

  // * after a difference too long: the updates of the rules changed meanwhile never come, and a screen saves the whole list it shows
  public clear = () => {
    this.privacy = {};
  };

  protected after() {
    this.apiUpdatesManager.addMultipleEventsListeners({
      updatePrivacy: (update) => {
        const key = update.key._;
        const known = this.privacy[key];
        this.privacy[key] = update.rules;
        this.rootScope.dispatchEvent('privacy_update', update);

        if(key === 'privacyKeyStatusTimestamp' && !deepEqual(known, update.rules)) {
          this.reloadStatuses(Array.isArray(known) ? known : [], update.rules);
        }
      }
    });

    // Preloaded so the chat-open gift-button check resolves synchronously (acknowledged pattern)
    this.rootScope.addEventListener('user_auth', () => {
      this.getContentSettings(true);
      this.getGlobalPrivacySettings();
    });

    this.rootScope.addEventListener('app_config', (appConfig) => {
      this.appConfigIgnoredReasons = appConfig.ignore_restriction_reasons;
      this.needAgeVerification = !!appConfig.need_age_video_verification;
      this.refreshIgnoredRestrictionReasons();

      const sensitiveIgnored = !!appConfig.ignore_restriction_reasons?.includes(SENSITIVE_RESTRICTION_REASON);
      if(this.contentSettings && !!this.contentSettings.pFlags.sensitive_enabled !== sensitiveIgnored) {
        this.getContentSettings(true);
      }
    });

    this.appStateManager.getState().then((state) => {
      this.contentSettings ??= state.accountContentSettings?.value;
      this.refreshIgnoredRestrictionReasons();
    });
  }

  private reloadStatuses(oldRules: PrivacyRule[], newRules: PrivacyRule[]) {
    this.appUsersManager.reloadContactsStatuses().catch(noop);

    // * the ones no longer hidden from may be no contacts, whom the statuses above leave out (tdlib asks for them apart)
    const disallowed = getPrivacyRulesDetails(newRules).disallowPeers.users;
    const allowedAgain = getPrivacyRulesDetails(oldRules).disallowPeers.users.filter((userId) => {
      return !disallowed.includes(userId) && this.appUsersManager.hasUser(userId);
    });
    if(allowedAgain.length) {
      this.appUsersManager.getApiUsers(allowedAgain).catch(noop);
    }
  }

  public setPrivacy(inputKey: InputPrivacyKey['_'], rules: InputPrivacyRule[]) {
    const privacyKey: PrivacyKey['_'] = convertInputKeyToKey(inputKey);
    const saves = this.privacySaves[privacyKey] ??= createSerializedQueue();
    return saves.enqueue(() => this.apiManager.invokeApi('account.setPrivacy', {
      key: {
        _: inputKey
      },
      rules
    }).then((privacyRules) => {
      this.appUsersManager.saveApiUsers(privacyRules.users);
      this.appChatsManager.saveApiChats(privacyRules.chats);

      // Publish the returned rules. The submitted rules contain input users that settings screens cannot read.
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updatePrivacy',
        key: {
          _: privacyKey
        },
        rules: privacyRules.rules
      });

      return privacyRules.rules;
    }));
  }

  /** `overwrite`: for a screen that shows the rules - an update of them can be missed */
  public getPrivacy(inputKey: InputPrivacyKey['_'], overwrite?: boolean): Promise<PrivacyRule[]> {
    const privacyKey: PrivacyKey['_'] = convertInputKeyToKey(inputKey) as any;
    // * an answer asked for before `clear` may be as old as what it dropped
    const cache = this.privacy;
    const known = cache[privacyKey];
    if(known instanceof Promise || (known && !overwrite)) {
      return Promise.resolve(known);
    }

    const request = this.apiManager.invokeApi('account.getPrivacy', {
      key: {
        _: inputKey
      }
    }).then((privacyRules) => {
      this.appUsersManager.saveApiUsers(privacyRules.users);
      this.appChatsManager.saveApiChats(privacyRules.chats);
      return privacyRules.rules;
    });

    if(known) {
      return request.then((rules) => {
        // as an update, for what depends on the rules (others' last seen) to follow
        if(this.privacy === cache) {
          this.apiUpdatesManager.processLocalUpdate({_: 'updatePrivacy', key: {_: privacyKey}, rules});
        }

        return rules;
      });
    }

    const promise: Promise<PrivacyRule[]> = cache[privacyKey] = forgetFailedRequest(request.then((rules) => {
      return keepAnswer(promise, cache[privacyKey], rules, (rules) => cache[privacyKey] = rules);
    }), () => cache[privacyKey], () => delete cache[privacyKey]);

    return promise;
  }

  private globalPrivacy: GlobalPrivacySettings | Promise<GlobalPrivacySettings> | undefined;
  private globalPrivacySaves = createSerializedQueue();

  /** `overwrite`: for a screen that shows the settings - no update tells of a change made on another device */
  public getGlobalPrivacySettings(overwrite?: boolean) {
    // Must return synchronously when cached: the chat input's acknowledged check relies on it
    if(this.globalPrivacy && !(this.globalPrivacy instanceof Promise)) {
      if(!overwrite) return this.globalPrivacy;
      return this.apiManager.invokeApi('account.getGlobalPrivacySettings').then((settings) => {
        this.globalPrivacy = settings;
        this.rootScope.dispatchEvent('global_privacy_update', settings);
        return settings;
      });
    }
    if(this.globalPrivacy) return this.globalPrivacy;
    const promise: Promise<GlobalPrivacySettings> = this.globalPrivacy = forgetFailedRequest(this.apiManager.invokeApi('account.getGlobalPrivacySettings').then((settings) => {
      return keepAnswer(promise, this.globalPrivacy, settings, (answer) => this.globalPrivacy = answer);
    }), () => this.globalPrivacy, () => this.globalPrivacy = undefined);

    return promise;
  }

  /**
   * `account.setGlobalPrivacySettings` replaces every field and no update tells of a change made on another device: the
   * fields that are not edited come fresh from the server, or a kept copy would undo that change (e.g. hidden read time).
   * `disallowed_gifts` takes the changed flags alone too
   */
  public editGlobalPrivacySettings({pFlags, disallowed_gifts, ...edit}: Partial<Omit<GlobalPrivacySettings, '_' | 'flags'>>) {
    return this.globalPrivacySaves.enqueue(async() => {
      const current = await this.apiManager.invokeApi('account.getGlobalPrivacySettings');
      const updated = await this.apiManager.invokeApi('account.setGlobalPrivacySettings', {
        settings: {
          ...current,
          ...edit,
          pFlags: {...current.pFlags, ...pFlags},
          disallowed_gifts: disallowed_gifts ?
            {...disallowed_gifts, pFlags: {...current.disallowed_gifts?.pFlags, ...disallowed_gifts.pFlags}} :
            current.disallowed_gifts
        }
      });
      this.globalPrivacy = updated;
      this.rootScope.dispatchEvent('global_privacy_update', updated);
      return updated;
    });
  }

  public getContentSettings(overwrite?: boolean) {
    return this.appStateManager.getSomethingCached({
      key: 'accountContentSettings',
      defaultValue: {
        _: 'account.contentSettings',
        pFlags: {}
      },
      getValue: () => {
        const version = this.contentSettingsVersion;
        const request = ++this.contentSettingsRequest;
        return this.apiManager.invokeApi('account.getContentSettings').then((settings): undefined => {
          if(version !== this.contentSettingsVersion || request < this.contentSettingsAnswered) {
            return;
          }

          // * cached here, in the same turn as the check: a write deferred to later could land over an accepted switch
          this.contentSettingsAnswered = request;
          this.setLocalContentSettings(settings);
          this.appStateManager.pushToState('accountContentSettings', {value: settings, timestamp: Date.now()});
        });
      },
      overwrite
    });
  }

  public async setContentSettings(settings: AccountSetContentSettings) {
    await this.apiManager.invokeApi('account.setContentSettings', settings);

    const pFlags = {...this.contentSettings?.pFlags};
    if(settings.sensitive_enabled) pFlags.sensitive_enabled = true;
    else delete pFlags.sensitive_enabled;

    ++this.contentSettingsVersion;
    const nextSettings: AccountContentSettings = {...this.contentSettings, _: 'account.contentSettings', pFlags};
    this.setLocalContentSettings(nextSettings);
    this.appStateManager.pushToState('accountContentSettings', {value: nextSettings, timestamp: Date.now()});
    Promise.all([this.apiManager.getAppConfig(true), this.getContentSettings(true)]).catch(noop);
  }

  private setLocalContentSettings(settings: AccountContentSettings) {
    this.contentSettings = settings;
    this.refreshIgnoredRestrictionReasons();
  }

  private refreshIgnoredRestrictionReasons() {
    this.ignoredRestrictionReasons = makeIgnoredRestrictionReasons(this.appConfigIgnoredReasons, this.contentSettings);
  }

  /** Only server settings can authorize sensitive content. Local preferences are editable. */
  public isSensitiveBlocked(settings: AccountContentSettings) {
    return isSensitiveContentBlocked(!!settings.pFlags.sensitive_can_change, this.needAgeVerification);
  }

  public getIgnoredRestrictionReasons() {
    return this.ignoredRestrictionReasons;
  }

  public async notifyAgeVerified() {
    await this.appStateManager.pushToState('ageVerification', {
      date: new Date().toISOString(),
      layer: Schema.layer,
      clientVersion: App.versionFull
    });
    await this.setContentSettings({sensitive_enabled: true});
  }

  public async getDefaultAutoDeletePeriod() {
    const result = await this.apiManager.invokeApi('messages.getDefaultHistoryTTL');
    return result.period;
  }

  public async setDefaultAutoDeletePeriod(period: number) {
    return this.apiManager.invokeApi('messages.setDefaultHistoryTTL', {period});
  }

  public async setAutoDeletePeriodFor(peerId: PeerId, period: number) {
    const updates = await this.apiManager.invokeApi('messages.setHistoryTTL', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      period
    });

    this.apiUpdatesManager.processUpdateMessage(updates);
  }
}
