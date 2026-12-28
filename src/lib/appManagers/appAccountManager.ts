import App from '@config/app';
import ctx from '@environment/ctx';
import longFromBytes from '@helpers/long/longFromBytes';
import tsNow from '@helpers/tsNow';
import createSerializedQueue from '@helpers/createSerializedQueue';
import noop from '@helpers/noop';
import readBlobAsDataURL from '@helpers/blob/readBlobAsDataURL';
import {AccountAuthorizations, AuthSignIn, AuthSignUp, Authorization, EmailVerification, EmailVerifyPurpose, InputCheckPasswordSRP, InputPasskeyCredential, Update, User, UserProfilePhoto} from '@layer';
import {DcId, TrueDcId} from '@types';
import AccountController from '@lib/accounts/accountController';
import type {SessionUserFields} from '@lib/accounts/types';
import {AppManager} from '@appManagers/manager';
import {
  DEFAULT_AUTHORIZATION_AUTOCONFIRM_PERIOD,
  normalizeAuthorizationAutoconfirmPeriod
} from '@appManagers/utils/authorizationAutoconfirmPeriod';

export {DEFAULT_AUTHORIZATION_AUTOCONFIRM_PERIOD} from '@appManagers/utils/authorizationAutoconfirmPeriod';

export type UnconfirmedAuthorization = {
  hash: string | number,
  date: number,
  device: string,
  location: string
};

type UnconfirmedAuthorizationMutation = {
  version: number,
  authorization?: UnconfirmedAuthorization
};

const isSameAuthorization = (a: UnconfirmedAuthorization, b: UnconfirmedAuthorization) => {
  return '' + a.hash === '' + b.hash &&
    a.date === b.date &&
    a.device === b.device &&
    a.location === b.location;
};

const areSameAuthorizations = (a: UnconfirmedAuthorization[], b: UnconfirmedAuthorization[]) => {
  return a.length === b.length && a.every((authorization, index) => {
    return isSameAuthorization(authorization, b[index]);
  });
};

export function applyUnconfirmedAuthorizationUpdate(
  authorizations: UnconfirmedAuthorization[],
  update: Update.updateNewAuthorization
) {
  const updated = authorizations.filter((authorization) => {
    return '' + authorization.hash !== '' + update.hash;
  });

  if(update.pFlags.unconfirmed) {
    updated.unshift({
      hash: update.hash,
      date: update.date ?? 0,
      device: update.device ?? '',
      location: update.location ?? ''
    });
  }

  return updated;
}

export function filterExpiredUnconfirmedAuthorizations(
  authorizations: UnconfirmedAuthorization[],
  period: number,
  now = tsNow(true)
) {
  return authorizations.filter((authorization) => {
    return authorization.date + period > now;
  });
}

/** The server locks a session out of reviewing other ones for its first day (account.resetAuthorization and changeAuthorizationSettings answer FRESH_*_FORBIDDEN), so a prompt raised inside that window can only dead-end: it waits */
export const FRESH_AUTHORIZATION_PERIOD = 24 * 60 * 60;

export default class AppAccountManager extends AppManager {
  private unconfirmedAuthorizations: UnconfirmedAuthorization[] = [];
  private publishedUnconfirmedAuthorizations: UnconfirmedAuthorization[] = [];
  private currentAuthorizationDate = 0;
  private authorizationsPromise: Promise<AccountAuthorizations> | undefined;
  private unconfirmedAuthorizationMutationVersion = 0;
  private unconfirmedAuthorizationClearVersion = 0;
  private unconfirmedAuthorizationMutations = new Map<string, UnconfirmedAuthorizationMutation>();
  private unconfirmedAuthorizationsLoaded: Promise<void>;
  private authorizationAutoconfirmPeriod = DEFAULT_AUTHORIZATION_AUTOCONFIRM_PERIOD;
  private authorizationAutoconfirmPeriodVersion = 0;
  private authorizationExpirationTimeout: number | undefined;
  private sessionUserFields: SessionUserFields;
  private sessionAvatarPhotoId: string | undefined;
  private accountTTLSaves = createSerializedQueue();
  private authorizationTTLSaves = createSerializedQueue();

  protected after() {
    const pendingUpdates: Update.updateNewAuthorization[] = [];
    let loaded = false;

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateNewAuthorization: (update) => {
        if(!loaded) {
          pendingUpdates.push(update);
          return;
        }

        this.processNewAuthorizationUpdate(update);
      }
    });

    this.rootScope.addEventListener('app_config', (appConfig) => {
      ++this.authorizationAutoconfirmPeriodVersion;
      this.setAuthorizationAutoconfirmPeriod(appConfig.authorization_autoconfirm_period, loaded);
    });

    // Web A lists the accounts of the browser in its menu from their slots, K's among them: who the account is goes into
    // its slot, and again whenever that changes (the sign-in itself writes it, see ApiManager.setUserAuth)
    this.rootScope.addEventListener('managers_ready', () => this.saveSessionUser(), {once: true});
    this.rootScope.addEventListener('user_update', (userId) => {
      if(userId === this.appUsersManager.getSelf()?.id) {
        this.saveSessionUser();
      }
    });

    // `user_auth` also fires on every start of a signed-in account, with the current time rather than the login's: the
    // session's own age is only ever taken from the server, below.
    this.rootScope.addEventListener('user_auth', () => {
      this.unconfirmedAuthorizationsLoaded.then(() => {
        this.getAuthorizations().catch(() => {});
      });
    });

    const periodVersion = this.authorizationAutoconfirmPeriodVersion;
    const loadedPromise = this.appStateManager.getState().then((state) => {
      if(periodVersion === this.authorizationAutoconfirmPeriodVersion) {
        this.setAuthorizationAutoconfirmPeriod(state.appConfig?.authorization_autoconfirm_period, false);
      }

      this.currentAuthorizationDate = state.currentAuthorizationDate || 0;

      const saved = state.unconfirmedAuthorizations ?? [];
      const restored = filterExpiredUnconfirmedAuthorizations(
        saved,
        this.authorizationAutoconfirmPeriod
      );

      this.unconfirmedAuthorizations = restored;
      if(!areSameAuthorizations(saved, restored)) {
        this.appStateManager.pushToState('unconfirmedAuthorizations', restored);
      }

      loaded = true;
      this.publishUnconfirmedAuthorizations();
      pendingUpdates.forEach((update) => this.processNewAuthorizationUpdate(update));
      this.scheduleAuthorizationExpiration();
    });

    this.unconfirmedAuthorizationsLoaded = loadedPromise;
    return loadedPromise;
  }

  private setAuthorizationAutoconfirmPeriod(period?: number, updateAuthorizations = true) {
    const normalizedPeriod = normalizeAuthorizationAutoconfirmPeriod(period) ?? DEFAULT_AUTHORIZATION_AUTOCONFIRM_PERIOD;
    if(this.authorizationAutoconfirmPeriod === normalizedPeriod) return;

    this.authorizationAutoconfirmPeriod = normalizedPeriod;
    if(updateAuthorizations) {
      this.setUnconfirmedAuthorizations(this.unconfirmedAuthorizations);
    }
  }

  private scheduleAuthorizationExpiration() {
    if(this.authorizationExpirationTimeout !== undefined) {
      ctx.clearTimeout(this.authorizationExpirationTimeout);
      this.authorizationExpirationTimeout = undefined;
    }

    if(!this.unconfirmedAuthorizations.length) return;

    const wakeUpAt = this.unconfirmedAuthorizations.map((authorization) => {
      return authorization.date + this.authorizationAutoconfirmPeriod;
    });

    if(this.isCurrentAuthorizationFresh()) {
      wakeUpAt.push(this.currentAuthorizationDate + FRESH_AUTHORIZATION_PERIOD);
    }

    const delay = Math.max(0, Math.min(...wakeUpAt) - tsNow(true)) * 1000;

    this.authorizationExpirationTimeout = ctx.setTimeout(() => {
      this.authorizationExpirationTimeout = undefined;
      this.setUnconfirmedAuthorizations(this.unconfirmedAuthorizations);
    }, delay);
  }

  private setUnconfirmedAuthorizations(authorizations: UnconfirmedAuthorization[]) {
    const updated = filterExpiredUnconfirmedAuthorizations(
      authorizations,
      this.authorizationAutoconfirmPeriod
    );

    if(!areSameAuthorizations(this.unconfirmedAuthorizations, updated)) {
      this.unconfirmedAuthorizations = updated;
      this.appStateManager.pushToState('unconfirmedAuthorizations', updated);
    }

    this.publishUnconfirmedAuthorizations();
    this.scheduleAuthorizationExpiration();
  }

  private publishUnconfirmedAuthorizations() {
    const visible = this.getUnconfirmedAuthorizations();
    if(areSameAuthorizations(this.publishedUnconfirmedAuthorizations, visible)) return;

    this.publishedUnconfirmedAuthorizations = visible;
    this.rootScope.dispatchEvent('unconfirmed_authorizations_update', visible);
  }

  private setCurrentAuthorizationDate(date?: number) {
    if(date === undefined || !(date > 0) || this.currentAuthorizationDate === date) return;

    this.currentAuthorizationDate = date;
    this.appStateManager.pushToState('currentAuthorizationDate', date);
    this.publishUnconfirmedAuthorizations();
    this.scheduleAuthorizationExpiration();
  }

  private isCurrentAuthorizationFresh(now = tsNow(true)) {
    return this.currentAuthorizationDate > 0 &&
      this.currentAuthorizationDate + FRESH_AUTHORIZATION_PERIOD > now;
  }

  private processNewAuthorizationUpdate(update: Update.updateNewAuthorization) {
    const updated = applyUnconfirmedAuthorizationUpdate(
      this.unconfirmedAuthorizations,
      update
    );
    this.recordUnconfirmedAuthorizationMutation(
      update.hash,
      updated.find((authorization) => '' + authorization.hash === '' + update.hash)
    );
    this.setUnconfirmedAuthorizations(updated);
  }

  private removeUnconfirmedAuthorization(hash: string | number) {
    this.recordUnconfirmedAuthorizationMutation(hash);
    this.setUnconfirmedAuthorizations(this.unconfirmedAuthorizations.filter((authorization) => {
      return '' + authorization.hash !== '' + hash;
    }));
  }

  private recordUnconfirmedAuthorizationMutation(
    hash: string | number,
    authorization?: UnconfirmedAuthorization
  ) {
    this.unconfirmedAuthorizationMutations.set('' + hash, {
      version: ++this.unconfirmedAuthorizationMutationVersion,
      authorization
    });
  }

  private applyUnconfirmedAuthorizationMutations(
    authorizations: UnconfirmedAuthorization[],
    afterVersion: number
  ) {
    if(this.unconfirmedAuthorizationClearVersion > afterVersion) {
      authorizations = [];
      afterVersion = this.unconfirmedAuthorizationClearVersion;
    }

    const mutations = Array.from(this.unconfirmedAuthorizationMutations.entries())
    .filter(([, mutation]) => mutation.version > afterVersion)
    .sort((a, b) => a[1].version - b[1].version);

    return mutations.reduce((updated, [hash, mutation]) => {
      updated = updated.filter((authorization) => '' + authorization.hash !== hash);
      if(mutation.authorization) {
        updated.unshift(mutation.authorization);
      }

      return updated;
    }, authorizations);
  }

  // `unconfirmed` sits on the session row itself, so the session we run on can come back carrying it. Asking a device
  // about itself is unanswerable (the server refuses), so `current` never becomes a prompt; tdesktop and Android never
  // read the flag from the session list.
  private getUnconfirmedAuthorizationsFromSessions(authorizations: Authorization.authorization[]) {
    return authorizations
    .filter((authorization) => authorization.pFlags.unconfirmed && !authorization.pFlags.current)
    .map((authorization): UnconfirmedAuthorization => ({
      hash: authorization.hash,
      date: authorization.date_created,
      device: [authorization.device_model, authorization.platform].filter(Boolean).join(', ') ||
        [authorization.app_name, authorization.app_version].filter(Boolean).join(' '),
      location: [authorization.region, authorization.country].filter(Boolean).join(', ')
    }))
    .sort((a, b) => b.date - a.date);
  }

  public saveSessionUser() {
    const user = this.appUsersManager.getSelf() as User.user;
    if(!user) {
      return;
    }

    const accountNumber = this.getAccountNumber();
    const peerId = user.id.toPeerId(false);
    const fields = AccountController.getSessionUserFields(user);
    // at first what the slot says is taken for the current: what is known here at the start may be older
    // than what Web A has written there since
    const onlyMissing = !this.sessionUserFields;
    if(onlyMissing || !AccountController.isSameSessionUserFields(fields, this.sessionUserFields)) {
      this.sessionUserFields = fields;
      AccountController.update(accountNumber, (data) => {
        return data.userId === peerId ? AccountController.getSessionUserFieldsChanges(fields, data, onlyMissing) : undefined;
      });
    }

    const photo = user.photo as UserProfilePhoto.userProfilePhoto;
    const photoId = photo ? '' + photo.photo_id : '';
    if(photoId !== this.sessionAvatarPhotoId) {
      const onlyIfMissing = this.sessionAvatarPhotoId === undefined;
      this.sessionAvatarPhotoId = photoId;
      this.saveSessionAvatar(peerId, photo, onlyIfMissing);
    }
  }

  private async saveSessionAvatar(peerId: PeerId, photo: UserProfilePhoto.userProfilePhoto, onlyIfMissing: boolean) {
    const accountNumber = this.getAccountNumber();
    const photoId = this.sessionAvatarPhotoId;
    if(onlyIfMissing && (await AccountController.get(accountNumber)).avatarUri) {
      return;
    }

    let avatarUri: string | undefined;
    if(photo) {
      try {
        const blob = await this.appAvatarsManager.downloadAvatar(peerId, photo, 'photo_small');
        if(!blob) {
          throw new Error('Failed to download avatar');
        }
        avatarUri = await readBlobAsDataURL(blob);
      } catch(err) {
        if(this.sessionAvatarPhotoId === photoId) {
          this.sessionAvatarPhotoId = undefined;
        }

        return;
      }
    }

    if(this.sessionAvatarPhotoId !== photoId) {
      return;
    }

    AccountController.update(accountNumber, (data) => {
      return data.userId === peerId && data.avatarUri !== avatarUri ? {avatarUri} : undefined;
    });
  }

  public getUnconfirmedAuthorizations() {
    if(this.isCurrentAuthorizationFresh()) return [];

    return this.unconfirmedAuthorizations.slice();
  }

  public initPasskeyRegistration() {
    return this.apiManager.invokeApi('account.initPasskeyRegistration');
  }

  public registerPasskey(credential: InputPasskeyCredential) {
    return this.apiManager.invokeApi('account.registerPasskey', {credential});
  }

  public getPasskeys() {
    return this.apiManager.invokeApi('account.getPasskeys');
  }

  public deletePasskey(id: string) {
    return this.apiManager.invokeApiSingle('account.deletePasskey', {id});
  }

  public initPasskeyLogin() {
    return this.apiManager.invokeApi('auth.initPasskeyLogin', {
      api_hash: App.hash,
      api_id: App.id
    });
  }

  public async finishPasskeyLogin(credential: InputPasskeyCredential, fromDcId?: TrueDcId) {
    const fromAuthKeyHex = fromDcId ? (await AccountController.get(this.getAccountNumber()))[`dc${fromDcId}_auth_key`] : undefined;
    const fromAuthKey = fromAuthKeyHex ? await this.apiManager.getAuthKeyFromHex(fromAuthKeyHex) : undefined;
    return this.apiManager.invokeApi('auth.finishPasskeyLogin', {
      credential,
      ...(fromDcId && fromAuthKey ? {
        from_dc_id: fromDcId,
        from_auth_key_id: longFromBytes(fromAuthKey.id)
      } : {})
    }, {ignoreErrors: true}).then(async(authorization) => {
      if(authorization._ === 'auth.authorization') {
        await this.apiManager.setUser(authorization.user);
      }

      return authorization;
    });
  }

  /** The account lives on its own DC, so the base moves there before we ask, as a migrated login would */
  public async importWebTokenAuthorization(token: string, dcId: DcId) {
    this.apiManager.setBaseDcId(dcId);

    const authorization = await this.apiManager.invokeApi('auth.importWebTokenAuthorization', {
      api_id: App.id,
      api_hash: App.hash,
      web_auth_token: token
    }, {dcId, ignoreErrors: true});

    if(authorization._ === 'auth.authorization') {
      await this.apiManager.setUser(authorization.user);
    }

    return authorization;
  }

  /** A token we are not going to import stays a usable login on the server, and the URL outlives the tab, so drop it. Fire-and-forget: a token the server already forgot is not worth reporting */
  public cancelWebTokenAuthorization(token: string, dcId: DcId) {
    this.apiManager.invokeApi('auth.cancelWebTokenAuthorization', {
      web_auth_token: token
    }, {dcId, ignoreErrors: true}).catch((err) => {
      this.log.error('web token cancellation error:', err);
    });
  }

  public sendCode(phoneNumber: string) {
    return this.apiManager.invokeApi('auth.sendCode', {
      phone_number: phoneNumber,
      api_id: App.id,
      api_hash: App.hash,
      settings: {
        _: 'codeSettings',
        pFlags: {}
      }
    });
  }

  public resendCode(phoneNumber: string, phoneCodeHash: string) {
    return this.apiManager.invokeApi('auth.resendCode', {
      phone_number: phoneNumber,
      phone_code_hash: phoneCodeHash
    });
  }

  public sendConfirmPhoneCode(hash: string) {
    return this.apiManager.invokeApi('account.sendConfirmPhoneCode', {
      hash,
      settings: {
        _: 'codeSettings',
        pFlags: {}
      }
    });
  }

  public confirmPhone(phoneCodeHash: string, code: string) {
    return this.apiManager.invokeApi('account.confirmPhone', {
      phone_code_hash: phoneCodeHash,
      phone_code: code
    });
  }

  public resetLoginEmail(phoneNumber: string, phoneCodeHash: string) {
    return this.apiManager.invokeApi('auth.resetLoginEmail', {
      phone_number: phoneNumber,
      phone_code_hash: phoneCodeHash
    });
  }

  /** Fire-and-forget like the other clients: the way back never waits on it, and a code the server already forgot is not worth reporting */
  public cancelCode(phoneNumber: string, phoneCodeHash: string) {
    this.apiManager.invokeApi('auth.cancelCode', {
      phone_number: phoneNumber,
      phone_code_hash: phoneCodeHash
    }, {ignoreErrors: true}).catch(() => {});
  }

  public signIn(params: AuthSignIn) {
    return this.apiManager.invokeApi('auth.signIn', params, {ignoreErrors: true});
  }

  public signUp(params: AuthSignUp) {
    return this.apiManager.invokeApi('auth.signUp', params);
  }

  public exportLoginToken(exceptIds: UserId[]) {
    return this.apiManager.invokeApi('auth.exportLoginToken', {
      api_id: App.id,
      api_hash: App.hash,
      except_ids: exceptIds
    }, {ignoreErrors: true});
  }

  public importLoginToken(token: Uint8Array, dcId: DcId) {
    return this.apiManager.invokeApi('auth.importLoginToken', {token}, {dcId, ignoreErrors: true});
  }

  public sendVerifyEmailCode(purpose: EmailVerifyPurpose, email: string) {
    return this.apiManager.invokeApi('account.sendVerifyEmailCode', {purpose, email});
  }

  public verifyEmail(purpose: EmailVerifyPurpose, verification: EmailVerification) {
    return this.apiManager.invokeApi('account.verifyEmail', {purpose, verification});
  }

  public getAuthorizations() {
    if(this.authorizationsPromise) return this.authorizationsPromise;

    const mutationVersion = this.unconfirmedAuthorizationMutationVersion;
    const promise = this.authorizationsPromise = this.apiManager.invokeApi('account.getAuthorizations')
    .then((authorizations) => {
      this.setCurrentAuthorizationDate(authorizations.authorizations.find((authorization) => {
        return authorization.pFlags.current;
      })?.date_created);

      this.setUnconfirmedAuthorizations(
        this.applyUnconfirmedAuthorizationMutations(
          this.getUnconfirmedAuthorizationsFromSessions(authorizations.authorizations),
          mutationVersion
        )
      );

      return authorizations;
    })
    .finally(() => {
      if(this.authorizationsPromise === promise) {
        this.authorizationsPromise = undefined;
      }
    });

    return promise;
  }

  // tdesktop `callsDisabledHere()`. A failed fetch counts as enabled, so a network hiccup never silences a call.
  public isCallRequestsDisabled(): Promise<boolean> {
    return this.getAuthorizations().then((result) => {
      const current = result.authorizations.find((authorization) => authorization.pFlags.current);
      return !!current?.pFlags.call_requests_disabled;
    }, () => false);
  }

  public setAuthorizationTTL(days: number) {
    return this.authorizationTTLSaves.enqueue(() => {
      return this.apiManager.invokeApi('account.setAuthorizationTTL', {authorization_ttl_days: days});
    });
  }

  public getAuthorizationTTL() {
    return this.authorizationTTLSaves.enqueue(async() => {
      // An authorization list requested before the TTL save completed may still contain the old value.
      await this.authorizationsPromise?.catch(noop);
      return (await this.getAuthorizations()).authorization_ttl_days;
    });
  }

  public getAccountTTL() {
    return this.accountTTLSaves.enqueue(() => this.apiManager.invokeApiSingleProcess({
      method: 'account.getAccountTTL',
      processResult: (ttl) => ttl.days
    }));
  }

  public setAccountTTL(days: number) {
    return this.accountTTLSaves.enqueue(() => {
      return this.apiManager.invokeApi('account.setAccountTTL', {ttl: {_: 'accountDaysTTL', days}});
    });
  }

  public resetAuthorization(hash: string | number) {
    return this.apiManager.invokeApi('account.resetAuthorization', {hash}).then((result) => {
      if(result) {
        this.removeUnconfirmedAuthorization(hash);
      }

      return result;
    }, this.onAuthorizationError(hash));
  }

  /** `HASH_INVALID`: the session is gone already, ended from another device - nothing to ask about */
  private onAuthorizationError(hash: string | number) {
    return (err: ApiError): never => {
      if(err.type === 'HASH_INVALID') {
        this.removeUnconfirmedAuthorization(hash);
      }

      throw err;
    };
  }

  public resetAuthorizations() {
    return this.apiManager.invokeApi('auth.resetAuthorizations').then((result) => {
      if(result) {
        this.unconfirmedAuthorizationClearVersion = ++this.unconfirmedAuthorizationMutationVersion;
        this.unconfirmedAuthorizationMutations.clear();
        this.setUnconfirmedAuthorizations([]);
      }

      return result;
    });
  }

  // `hash` is the session id from getAuthorizations(). The server stores the "Accept calls" switch as the inverted `call_requests_disabled` flag.
  public changeAuthorizationSettings(hash: string | number, options: {
    callRequestsDisabled?: boolean,
    encryptedRequestsDisabled?: boolean,
    confirmed?: boolean
  }) {
    return this.apiManager.invokeApi('account.changeAuthorizationSettings', {
      hash,
      call_requests_disabled: options.callRequestsDisabled,
      encrypted_requests_disabled: options.encryptedRequestsDisabled,
      confirmed: options.confirmed
    }).then((result) => {
      if(result && options.confirmed) {
        this.removeUnconfirmedAuthorization(hash);
      }

      return result;
    }, this.onAuthorizationError(hash));
  }

  public confirmUnconfirmedAuthorization(hash: string | number) {
    return this.changeAuthorizationSettings(hash, {confirmed: true});
  }

  public deleteAccount(reason: string) {
    return this.apiManager.invokeApi('account.deleteAccount', {reason});
  }
}
