/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import type {AccountPassword, AccountPasswordInputSettings, InputCheckPasswordSRP, PasswordKdfAlgo} from '@layer';
import randomize from '@helpers/array/randomize';
import makeError from '@helpers/makeError';
import {AppManager} from '@appManagers/manager';

type NewPasswordSettings = {newPassword?: string, hint?: string, email?: string};

export class PasswordManager extends AppManager {
  public getState(): Promise<AccountPassword> {
    return this.apiManager.invokeApi('account.getPassword');
  }

  public async updateSettings(settings: NewPasswordSettings & {currentPassword?: string} = {}) {
    const state = await this.getState();
    const [password, new_settings] = await Promise.all([
      settings.currentPassword ? this.getInputCheckPassword(settings.currentPassword, state) : {_: 'inputCheckPasswordEmpty'} as const,
      this.buildSettings(state, settings)
    ]);
    return this.apiManager.invokeApi('account.updatePasswordSettings', {password, new_settings});
  }

  private async buildSettings(state: AccountPassword, {newPassword, hint = '', email}: NewPasswordSettings): Promise<AccountPasswordInputSettings> {
    // Desktop sends the algorithm even when removing the password.
    const new_algo = state.new_algo as PasswordKdfAlgo.passwordKdfAlgoSHA256SHA256PBKDF2HMACSHA512iter100000SHA256ModPow;
    const salt1 = randomize(new Uint8Array(new_algo.salt1.length + 32));
    salt1.set(new_algo.salt1);
    new_algo.salt1 = salt1;
    const new_password_hash = newPassword ?
      await this.cryptoWorker.invokeCrypto('computeSRP', newPassword, state, true) as Uint8Array :
      new Uint8Array();
    return {_: 'account.passwordInputSettings', new_algo, new_password_hash, hint, email};
  }

  public getInputCheckPassword(password: string, state: AccountPassword) {
    return this.cryptoWorker.invokeCrypto('computeSRP', password, state, false) as Promise<InputCheckPasswordSRP.inputCheckPasswordSRP>;
  }

  public check(password: string, state: AccountPassword, options: any = {}) {
    return this.getInputCheckPassword(password, state).then((inputCheckPassword) => {
      return this.apiManager.invokeApi('auth.checkPassword', {
        password: inputCheckPassword as InputCheckPasswordSRP.inputCheckPasswordSRP
      }, options).then(async(auth) => {
        if(auth._ === 'auth.authorization') {
          await this.apiManager.setUser(auth.user);
        }

        return auth;
      });
    });
  }

  public confirmPasswordEmail(code: string) {
    return this.apiManager.invokeApi('account.confirmPasswordEmail', {code});
  }

  public requestRecovery(options: any = {}) {
    return this.apiManager.invokeApi('auth.requestPasswordRecovery', {}, options);
  }

  public async checkRecoveryPassword(code: string) {
    if(!await this.apiManager.invokeApi('auth.checkRecoveryPassword', {code})) throw makeError('CODE_INVALID');
  }

  public async recoverPassword(code: string, replacement: {newPassword: string, hint: string} | null) {
    const new_settings = replacement ? await this.buildSettings(await this.getState(), replacement) : undefined;
    const res = await this.apiManager.invokeApi('auth.recoverPassword', {code, new_settings});

    if(res._ === 'auth.authorization' && !this.rootScope.myId) {
      await this.apiManager.setUser(res.user);
    }

    return res;
  }

  public resendPasswordEmail() {
    return this.apiManager.invokeApi('account.resendPasswordEmail');
  }

  public cancelPasswordEmail() {
    return this.apiManager.invokeApi('account.cancelPasswordEmail');
  }

  public resetPassword() {
    return this.apiManager.invokeApi('account.resetPassword');
  }

  public declinePasswordReset() {
    return this.apiManager.invokeApi('account.declinePasswordReset');
  }

  public getTmpPassword(srp: InputCheckPasswordSRP, period: number) {
    return this.apiManager.invokeApi('account.getTmpPassword', {password: srp, period});
  }
}
