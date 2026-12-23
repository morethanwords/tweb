/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {createEffect, createRoot, createSignal, Match, on, Show, Switch} from 'solid-js';
import Row from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import confirmationPopup from '@components/confirmationPopup';
import type {PopupPeerButton, PopupPeerHandle} from '@components/popups/peer';
import {putPreloader} from '@components/putPreloader';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import {HeightTransition} from '@helpers/solid/heightTransition';
import bytesToHex from '@helpers/bytes/bytesToHex';
import bigInt from 'big-integer';
import type {WalletStatus} from '@appManagers/appWalletManager';
import {isRotationFeeCovered, type WalletRotationQuote} from '@lib/wallet/rotation';
import type {WalletContextValue} from '@components/wallet/context';
import type {WalletStore} from '@components/wallet/store';
import Currencies from '@config/currencies';
import paymentsWrapCurrencyAmount from '@helpers/paymentsWrapCurrencyAmount';
import {formatFiat, formatGrams, gramsToNumber} from '@components/wallet/format';
import {ensureWalletKey, isUserCancel, toastWalletError} from '@components/wallet/send';
import {isWalletNetworkError, showWalletAlert, showWalletError, toastWallet, walletAuthorizationMessage, WalletMessage} from '@components/wallet/alerts';
import styles from '@components/wallet/alerts.module.scss';

type WalletFiat = Pick<WalletStore, 'fiatPerGram' | 'currency'>;

const ROTATION_MIN_BALANCE = 500000;
const FEE_DECIMALS = 5;

function feeFiat(store: WalletFiat, nanos: string) {
  const rate = store.fiatPerGram();
  if(!rate) {
    return;
  }

  const currency = store.currency();
  const exp = Currencies[currency]?.exp ?? 2;
  if(!Math.round(gramsToNumber(nanos) * rate * 10 ** exp)) {
    return '<' + paymentsWrapCurrencyAmount(1, currency, false, false, true);
  }

  return '~' + formatFiat(nanos, rate, store.currency());
}

function rotationFeeLang(store: WalletFiat, fee: string, required?: boolean): [LangPackKey, string[]] {
  const amount = formatGrams(fee, FEE_DECIMALS);
  const fiat = feeFiat(store, fee);
  if(!fiat) {
    return [required ? 'Wallet.Backup.RequiredBalanceGrams' : 'Wallet.Backup.UpdateFeeGrams', [amount]];
  }

  return [required ? 'Wallet.Backup.RequiredBalance' : 'Wallet.Backup.UpdateFee', [amount, fiat]];
}

export function isLowWalletBalance(balance: string | number) {
  return bigInt(String(balance ?? 0)).lesser(ROTATION_MIN_BALANCE);
}

function walletIdentity(status: WalletStatus) {
  const state = status?.state;
  return state && state.address + ':' + bytesToHex(state.public_key);
}

export type WalletBackupFlow = {
  dismissing: boolean,
  committing: boolean,
  rotationSent: boolean,
  rotatedIdentity?: string,
  ended: boolean,
  popup?: PopupPeerHandle,
  end: () => void,
  check: () => boolean
};

export function createWalletBackupFlow(wallet: WalletContextValue): WalletBackupFlow {
  const store = wallet.store;
  let identity = walletIdentity(store.status());
  let dispose: () => void;
  const check = (status: WalletStatus) => {
    const presence = status.presence;
    if(presence === 'unknown' || presence === 'error' || presence === 'provisioning') return true;
    if(!identity) {
      identity = walletIdentity(status);
      return true;
    }

    const current = walletIdentity(status);
    if(current === identity || (flow.rotatedIdentity && current === flow.rotatedIdentity)) {
      if(!status.state.pFlags.backup_enabled) leaveWalletBackupFlow(wallet, flow);
      return !flow.ended;
    }

    leaveWalletBackupFlow(wallet, flow);
    showWalletAlert({title: 'Wallet.Backup.WalletChangedTitle', text: 'Wallet.Backup.DisableWalletChangedText'});
    return false;
  };

  const flow: WalletBackupFlow = {
    dismissing: false,
    committing: false,
    rotationSent: false,
    ended: false,
    end: () => {
      if(flow.ended) return;
      flow.ended = true;
      dispose?.();
    },
    check: () => !flow.ended && check(store.status())
  };

  createRoot((_dispose) => {
    dispose = _dispose;
    createEffect(on(store.status, (status) => {
      if(flow.committing || flow.ended) return;
      check(status);
    }, {defer: true}));
  });

  return flow;
}

export function leaveWalletBackupFlow(wallet: WalletContextValue, flow: WalletBackupFlow) {
  if(flow.ended) return;
  flow.dismissing = true;
  flow.popup?.hide();
  const name = wallet.router.current().name;
  if(name === 'phrase' || name === 'quiz') wallet.router.pop('keys');
  flow.end();
}

export function guardWalletBackupDisable(wallet: WalletContextValue, flow?: WalletBackupFlow, abandons: () => boolean = () => true) {
  wallet.router.guardLeave(() => {
    if(!abandons() || flow?.dismissing) return;
    return confirmationPopup({
      titleLangKey: 'Wallet.Backup.CancelTitle',
      descriptionLangKey: 'Wallet.Backup.CancelText',
      button: {langKey: 'Wallet.Backup.CancelDisabling'},
      cancelButton: {langKey: 'WalletContinue'}
    });
  });
}

async function disableBackupErrorMessage(store: WalletFiat, error: any): Promise<WalletMessage> {
  const type = String(error?.type || '');
  switch(type) {
    case 'WALLET_PROOF_INVALID': return {title: 'Wallet.Auth.VerifyWalletErrorTitle', text: 'Wallet.Backup.DisableVerificationErrorText'};
    case 'WALLET_PROOF_EXPIRED': return {title: 'Wallet.Auth.VerificationExpiredTitle', text: 'Wallet.Backup.DisableVerificationExpiredText'};
    case 'WALLET_ROTATION_NOT_FOUND':
    case 'ROTATION_PENDING': return {title: 'Wallet.Backup.PhraseUpdatePendingTitle', text: 'Wallet.Backup.DisablePhraseUpdatePendingText'};
    case 'ROTATION_FEES': {
      const [text, textArgs] = rotationFeeLang(store, error.fee, true);
      return {title: 'WalletNotEnoughGram', text, textArgs};
    }
  }

  if(isWalletNetworkError(error)) {
    return {title: 'Wallet.Backup.DisableErrorTitle', text: 'Wallet.NetworkError'};
  }

  if(isRotationError(error)) {
    return {title: 'Wallet.Backup.UpdatePhraseErrorTitle', text: 'Wallet.Backup.DisablePhraseUpdateErrorText'};
  }

  return await walletAuthorizationMessage(error) ?? {title: 'Wallet.Backup.DisableErrorTitle', text: 'Wallet.Backup.DisableErrorText'};
}

export type WalletBackupDisableOptions = {
  fiat: WalletFiat,
  balance: () => string | number,
  offered: boolean,
  quote: () => Promise<WalletRotationQuote>,
  prepare: (quote?: WalletRotationQuote) => Promise<string[]>,
  flow?: WalletBackupFlow
};

export type WalletBackupDisableChoice = {update: boolean, words: string[]} | {topUp: true};

export function confirmWalletBackupDisable(options: WalletBackupDisableOptions) {
  return createRoot(async(dispose) => {
    const {fiat, offered} = options;
    const [update, setUpdate] = createSignal(false);
    const [quoted, setQuoted] = createSignal<WalletRotationQuote>();
    const [quoteError, setQuoteError] = createSignal<any>();
    const [error, setError] = createSignal<any>();
    const [errorText, setErrorText] = createSignal<WalletMessage>();
    const lowBalance = () => isLowWalletBalance(options.balance());
    const topUp = () => update() && lowBalance();
    let quoting: Promise<WalletRotationQuote>;

    const quote = () => {
      setQuoteError(undefined);
      const promise = quoting = options.quote();
      promise.then((value) => {
        if(quoting === promise) setQuoted(value);
      }, (err) => {
        if(quoting === promise) setQuoteError(err);
      });
      return promise;
    };

    if(offered && !lowBalance()) {
      quote();
    }

    createEffect(() => {
      const shown = error() || (update() && !lowBalance() && quoteError());
      if(!shown) {
        setErrorText(undefined);
        return;
      }

      disableBackupErrorMessage(fiat, shown).then((message) => {
        if(error() === shown || quoteError() === shown) setErrorText(message);
      });
    });

    let choice: WalletBackupDisableChoice;
    const disable = async() => {
      if(topUp()) {
        choice = {topUp: true};
        return;
      }

      setError(undefined);
      try {
        let price: WalletRotationQuote;
        if(update()) {
          price = quoted();
          if(!price) {
            const fresh = !!quoteError() || !quoting;
            price = await (fresh ? quote() : quoting);
            // Show a newly requested fee first so the next press accepts the displayed price.
            if(fresh) return false;
          }

          if(!isRotationFeeCovered(price.fee, options.balance())) {
            setError({type: 'ROTATION_FEES', fee: price.fee});
            return false;
          }
        }

        choice = {update: !!price, words: await options.prepare(price)};
      } catch(err) {
        if(!isUserCancel(err) && err !== quoteError()) setError(err);
        return false;
      }
    };

    const button: PopupPeerButton = {
      get langKey() {
        return topUp() ? 'WalletTopUp' : 'WalletDisable';
      },
      get isDanger() {
        return !topUp();
      },
      preloader: true,
      callback: disable
    };

    try {
      await confirmationPopup({
        titleLangKey: 'WalletDisableBackupTitle',
        descriptionLangKey: 'WalletDisableBackupInfo',
        onPopup: (popup) => options.flow && (options.flow.popup = popup),
        content: (
          <div>
            <Show when={offered}>
              <Row class="popup-peer-checkbox-row">
                <Row.Title>{i18n('WalletUpdateSecretPhrase')}</Row.Title>
                <Row.CheckboxField>
                  <CheckboxFieldTsx
                    signal={[update, setUpdate]}
                    onChange={() => setError(undefined)}
                  />
                </Row.CheckboxField>
              </Row>
            </Show>
            <HeightTransition>
              <Show when={update()}>
                <div>
                  <Switch>
                    <Match when={lowBalance()}>
                      <p class={`${styles.plate} ${styles.plateCenter}`}>{i18n('Wallet.Backup.UpdateTopUpText')}</p>
                    </Match>
                    <Match when={quoted()}>
                      <p class={`${styles.plate} ${styles.plateCenter}`}>
                        {i18n('WalletUpdateSecretPhraseInfo')}
                        {'\n\n'}
                        {i18n(...rotationFeeLang(fiat, quoted().fee))}
                      </p>
                    </Match>
                    <Match when={!quoteError()}>
                      <div class={styles.loading} role="status" aria-label={I18n.format('Loading', true)}>
                        {putPreloader(undefined, true)}
                      </div>
                    </Match>
                  </Switch>
                </div>
              </Show>
            </HeightTransition>
            <HeightTransition>
              <Show when={errorText()}>
                <div>
                  <p class={styles.error} role="alert">
                    {i18n('Wallet.Backup.RetryText', [I18n.format(errorText().text, true, errorText().textArgs)])}
                  </p>
                </div>
              </Show>
            </HeightTransition>
          </div>
        ),
        button
      });

      return choice;
    } finally {
      if(options.flow) options.flow.popup = undefined;
      dispose();
    }
  });
}

export async function startWalletBackupDisable(wallet: WalletContextValue) {
  const store = wallet.store;
  const session = store.session;
  let quoting: Promise<WalletRotationQuote>;
  let flow: WalletBackupFlow;
  try {
    await ensureWalletKey(store, 'Wallet.Phrase.PasswordText');
    const offered = await session.isRotationOffered(store.status());
    if(offered && !isLowWalletBalance(store.status().state?.balance)) {
      await session.ensureUnlocked('prepareKeyRotation');
    }

    flow = createWalletBackupFlow(wallet);
    const choice = await confirmWalletBackupDisable({
      fiat: store,
      balance: () => store.status().state?.balance ?? 0,
      offered,
      quote: () => quoting = session.quoteRotationFee(store.status()),
      prepare: (quote) => quote ? session.prepareRotation(store.status(), quote) : session.revealPhrase(store.status()),
      flow
    });

    if(flow.ended) {
      return;
    }

    if('topUp' in choice) {
      flow.end();
      wallet.router.push('receive');
      return;
    }

    wallet.router.push('phrase', {mode: choice.update ? 'rotation' : 'disableBackup', words: choice.words, flow});
  } catch(err) {
    flow?.end();
    if((err as any)?.type === 'WALLET_KEY_MISSING') wallet.router.push('restore', {});
    else if(!isUserCancel(err)) showWalletError(err, 'Wallet.Backup.DisableErrorTitle');
  } finally {
    // * the keys screen stays busy until the price answers: a quote still out refuses every other custody action,
    // * a fresh quote first of all, so a question reopened over it would see only failures (tdesktop)
    await quoting?.catch(() => {});
  }
}

export function showWalletWriteDownTooQuick() {
  confirmationPopup({
    titleLangKey: 'Wallet.Backup.SureTitle',
    descriptionLangKey: 'Wallet.Backup.SureText',
    button: {langKey: 'Wallet.Backup.SureOk', isCancel: true}
  }).catch(() => {});
}

export function isRotationError(error: any) {
  return String(error?.type || '').startsWith('ROTATION_');
}

export function showWalletRotationFailed(error: any) {
  const type: string = error?.type;
  if(type === 'ROTATION_PENDING') {
    toastWalletError(error);
    return;
  }

  const reason: LangPackKey = type === 'ROTATION_FEES' ?
    'Wallet.Error.Insufficient' :
    type === 'ROTATION_ALREADY_SENDING' ? 'Wallet.Error.InProgress' : 'Wallet.Backup.RotateReasonFailed';
  confirmationPopup({
    titleLangKey: 'Wallet.Backup.RotateFailedTitle',
    descriptionLangKey: 'Wallet.Backup.RotateFailedText',
    descriptionLangArgs: [I18n.format(reason, true)],
    button: {langKey: 'OK', isCancel: true}
  }).catch(() => {});
}

export async function confirmWalletBackupDisableDone(wallet: WalletContextValue, flow: WalletBackupFlow, rotation: boolean) {
  const store = wallet.store;
  const disable = async() => {
    if(!flow.check()) return;
    flow.committing = true;
    if(rotation && !flow.rotationSent) {
      try {
        const address = store.status().state?.address;
        const newKey = await store.session.submitRotation(store.status());
        flow.rotationSent = true;
        flow.rotatedIdentity = address && address + ':' + newKey;
        // The status watch pauses during submission. Recheck the wallet after rotation before disabling the backup the quiz authorized.
        await store.refreshStatus(true).catch(() => {});
        if(!flow.check()) return;
      } catch(err) {
        if(isUserCancel(err)) {
          flow.committing = false;
          return false;
        }

        showWalletRotationFailed(err);
        return;
      }
    }

    try {
      await store.session.disableBackup(store.status());
      await store.refreshStatus(true);
      toastWallet('WalletBackupDisabled', 'WalletBackupDisabledInfo');
    } catch(err) {
      flow.committing = false;
      if(isUserCancel(err)) return false;
      const message = await disableBackupErrorMessage(store, err);
      if(!flow.check()) return;
      showWalletAlert(message);
      return false;
    }
  };

  try {
    await confirmationPopup({
      titleLangKey: 'WalletDisableBackupTitle',
      descriptionLangKey: rotation ? 'WalletDisableBackupConfirmInfo' : 'WalletDisableBackupExistingPhraseInfo',
      onPopup: (popup) => flow.popup = popup,
      button: {langKey: 'WalletDisable', isDanger: true, preloader: true, callback: disable}
    });
  } catch(err) {
  } finally {
    flow.popup = undefined;
  }

  leaveWalletBackupFlow(wallet, flow);
}

async function enableBackupErrorMessage(error: any): Promise<WalletMessage & {retry?: boolean, enterPhrase?: boolean}> {
  const type = String(error?.type || '');
  switch(type) {
    case 'WALLET_KEY_MISMATCH':
    case 'WALLET_PROOF_INVALID':
    case 'WALLET_PHRASE_OTHER_WALLET':
      return {title: 'Wallet.Backup.VerifyPhraseErrorTitle', text: 'Wallet.Backup.VerifyPhraseErrorText', enterPhrase: true};
    case 'WALLET_PHRASE_OUTDATED':
      return {title: 'Wallet.Backup.VerifyPhraseErrorTitle', text: 'Wallet.Backup.VerifyPhraseErrorText'};
    case 'WALLET_ROTATION_NOT_FOUND':
    case 'ROTATION_PENDING':
      return {title: 'Wallet.Backup.PhraseUpdatePendingTitle', text: 'Wallet.Backup.EnablePhraseUpdatePendingText', retry: true, enterPhrase: true};
    case 'WALLET_PROOF_EXPIRED':
      return {title: 'Wallet.Auth.VerificationExpiredTitle', text: 'Wallet.Backup.EnableVerificationExpiredText', retry: true};
    case 'WALLET_PHRASE_INVALID':
    case 'WALLET_PHRASE_FOREIGN':
      return {title: 'WalletInvalidRecoveryPhrase', text: 'Wallet.Backup.InvalidPhraseText', enterPhrase: true};
  }

  if(isWalletNetworkError(error)) {
    return {title: 'Wallet.Backup.EnableErrorTitle', text: 'Wallet.NetworkError', retry: true};
  }

  return await walletAuthorizationMessage(error) ?? {title: 'Wallet.Backup.EnableErrorTitle', text: 'Wallet.NetworkError'};
}

export async function enableWalletBackup(wallet: WalletContextValue, handlers: {
  retry: () => void,
  enterPhrase: () => void
}) {
  const store = wallet.store;
  try {
    await ensureWalletKey(store, 'Wallet.Phrase.PasswordText');
    await store.session.enableBackup(store.status());
    await store.refreshStatus(true);
    toastWallet('WalletBackupEnabled', 'WalletBackupEnabledInfo');
    return true;
  } catch(err) {
    if((err as any)?.type === 'WALLET_KEY_MISSING') {
      handlers.enterPhrase();
    } else if(!isUserCancel(err)) {
      showWalletEnableBackupError(err, handlers);
    }

    return false;
  }
}

export async function showWalletEnableBackupError(error: any, handlers: {retry: () => void, enterPhrase: () => void}) {
  const message = await enableBackupErrorMessage(error);
  const actions: PopupPeerButton[] = [];
  if(message.retry) actions.push({langKey: 'Wallet.Retry', callback: () => void handlers.retry()});
  if(message.enterPhrase) actions.push({langKey: 'Wallet.Backup.EnterCurrentPhrase', callback: () => void handlers.enterPhrase()});
  return showWalletAlert(message, {actions});
}
