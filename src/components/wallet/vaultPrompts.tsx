/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

// @refresh skip: an edit is not to ask for the password once more, when the first answer still acts
import {createSignal, For, Show} from 'solid-js';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import Section from '@components/section';
import {InputFieldTsx} from '@components/inputFieldTsx';
import PasswordInputField from '@components/passwordInputField';
import {InputState} from '@components/inputField';
import confirmationPopup from '@components/confirmationPopup';
import {toastNew} from '@components/toast';
import deferredPromise from '@helpers/cancellablePromise';
import shake from '@helpers/dom/shake';
import {LangPackKey} from '@lib/langPack';
import type WalletVault from '@lib/wallet/vault';
import {WalletVaultExistsError} from '@lib/wallet/vault';
import type {WalletSessionUi} from '@lib/wallet/walletSession';
import {showWalletAlert} from '@components/wallet/alerts';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import formatDuration from '@helpers/formatDuration';
import {readStoredJSON} from '@helpers/storedChoice';
import {wrapFormattedDuration} from '@components/wrappers/wrapDuration';
import styles from '@components/wallet/vaultPrompts.module.scss';

const MIN_PASSCODE_LENGTH = 4;

/**
 * A popup of passcode fields over one action. `submit` reads the fields and resolves with whether it is done: the
 * popup closes then, and stays otherwise (a field says why). Resolves when done, rejects when left.
 */
function showPasscodePopup(options: {
  title: LangPackKey,
  text: LangPackKey,
  fields: LangPackKey[],
  button: LangPackKey,
  danger?: boolean,
  submit: (fields: PasswordInputField[]) => Promise<boolean>,
  secondary?: {langKey: LangPackKey, shown?: () => boolean, onClick: (close: () => void) => void}
}): Promise<void> {
  const deferred = deferredPromise<void>();
  const {secondary} = options;
  const [show, setShow] = createSignal(false);
  const fields: PasswordInputField[] = [];
  let done = false;

  const close = () => setShow(false);
  let submitting = false;
  const submit = async() => {
    if(submitting || done) {
      return false;
    }

    submitting = true;
    try {
      if(!(await options.submit(fields))) {
        return false;
      }
    } finally {
      submitting = false;
    }

    done = true;
    deferred.resolve();
    close();
  };

  createPopup(() => (
    <PopupElement
      class={styles.popup}
      show={show()}
      closable
      onClose={() => {
        if(!done) deferred.reject('canceled');
      }}
    >
      <PopupElement.Header>
        <PopupElement.CloseButton />
        <PopupElement.Title title={options.title} />
      </PopupElement.Header>
      <PopupElement.Body>
        <Section caption={options.text}>
          <form
            class={styles.fields}
            onSubmit={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if(e.key !== 'Enter' || e.isComposing) return;
              e.preventDefault();
              submit();
            }}
          >
            <For each={options.fields}>{(label, index) => (
              <InputFieldTsx
                InputFieldClass={PasswordInputField}
                instanceRef={(value) => fields[index()] = value}
                label={label}
                onRawInput={() => fields[index()].setState(InputState.Neutral)}
              />
            )}</For>
          </form>
        </Section>
      </PopupElement.Body>
      <PopupElement.Footer>
        <PopupElement.FooterButton langKey={options.button} color={options.danger ? 'danger' : undefined} callback={submit} />
        {secondary && (
          <Show when={secondary.shown?.() ?? true}>
            <PopupElement.FooterButton
              color="secondary"
              langKey={secondary.langKey}
              callback={() => {
                secondary.onClick(close);
                return false;
              }}
            />
          </Show>
        )}
      </PopupElement.Footer>
    </PopupElement>
  ));

  queueMicrotask(() => setShow(true));
  return deferred;
}

function refuse(field: PasswordInputField, label: LangPackKey, args?: any[]) {
  field.setState(InputState.Error, label, args);
  shake(field.container);
  return false;
}

function checkNewPasscode(passcode: PasswordInputField, repeat: PasswordInputField) {
  if(passcode.value.length < MIN_PASSCODE_LENGTH) {
    return refuse(passcode, 'Wallet.Vault.PasscodeShort');
  }

  if(passcode.value !== repeat.value) {
    return refuse(repeat, 'Wallet.Vault.PasscodeMismatch');
  }

  return true;
}

export function showWalletVaultCreatePopup(vault: WalletVault): Promise<void> {
  const skip = async(close: () => void) => {
    try {
      await confirmationPopup({
        titleLangKey: 'Wallet.Vault.SkipPasscode',
        descriptionLangKey: 'Wallet.Vault.SkipWarning',
        button: {langKey: 'WalletContinue', isDanger: true}
      });
    } catch(err) {
      return;
    }

    await vault.create({kind: 'device'}).catch((err) => {
      if(!(err instanceof WalletVaultExistsError)) throw err;
    });
    created.resolve();
    close();
  };

  const created = deferredPromise<void>();
  const popup = showPasscodePopup({
    title: 'Wallet.Vault.CreateTitle',
    text: 'Wallet.Vault.CreateText',
    fields: ['Wallet.Vault.Passcode', 'Wallet.Vault.PasscodeRepeat'],
    button: 'WalletContinue',
    submit: async([passcode, repeat]) => {
      if(!checkNewPasscode(passcode, repeat)) return false;
      await vault.create({kind: 'passcode', passcode: passcode.value}).catch((err) => {
        if(!(err instanceof WalletVaultExistsError)) throw err;
      });
      return true;
    },
    secondary: {langKey: 'Wallet.Vault.SkipPasscode', onClick: skip}
  });

  popup.then(() => created.resolve(), (err) => {
    if(!created.isFulfilled) created.reject(err);
  });
  return created;
}

const UNLOCK_FREE_TRIES = 5;
const UNLOCK_FIRST_WAIT = 30;
const UNLOCK_MAX_WAIT = 3600;

type UnlockThrottle = {fails: number, until: number};

const unlockThrottleKey = (vault: WalletVault) => 'tweb-wallet-unlock:' + vault.ownerId;

function readUnlockThrottle(vault: WalletVault): UnlockThrottle {
  const value = readStoredJSON<UnlockThrottle>(unlockThrottleKey(vault));
  if(value && Number.isFinite(value.fails) && Number.isFinite(value.until)) return value;
  return {fails: 0, until: 0};
}

function writeUnlockThrottle(vault: WalletVault, value: UnlockThrottle) {
  try {
    if(value.fails) localStorage.setItem(unlockThrottleKey(vault), JSON.stringify(value));
    else localStorage.removeItem(unlockThrottleKey(vault));
  } catch(err) {}
}

async function tryPasscode(vault: WalletVault, field: PasswordInputField, attempt: () => Promise<boolean>) {
  const throttle = readUnlockThrottle(vault);
  const wait = Math.ceil((throttle.until - Date.now()) / 1000);
  if(wait > 0) {
    return refuse(field, 'Wallet.Vault.TryLater', [wrapFormattedDuration(formatDuration(wait, 1), true)]);
  }

  if(await attempt()) {
    writeUnlockThrottle(vault, {fails: 0, until: 0});
    return true;
  }

  const fails = throttle.fails + 1;
  const extra = fails - UNLOCK_FREE_TRIES;
  writeUnlockThrottle(vault, {
    fails,
    until: extra >= 0 ? Date.now() + Math.min(UNLOCK_MAX_WAIT, UNLOCK_FIRST_WAIT * 2 ** extra) * 1000 : 0
  });
  return refuse(field, 'Wallet.Vault.Wrong');
}

export function showWalletVaultUnlockPopup(vault: WalletVault): Promise<void> {
  const [forgot, setForgot] = createSignal(false);
  const onForgot = async(close: () => void) => {
    const wallet = bindManagersToSession(rootScope.managers).appWalletManager;
    let description: DocumentFragment | undefined;
    try {
      const {readWalletLoss, describeWalletLoss} = await import('@lib/wallet/logoutLoss');
      description = describeWalletLoss('Wallet.Vault.ForgotText', await readWalletLoss(vault.ownerId, () => wallet.getCachedStatus()));
    } catch(err) {}

    try {
      await confirmationPopup({
        titleLangKey: 'Wallet.Vault.Forgot',
        descriptionLangKey: description ? undefined : 'Wallet.Vault.ForgotText',
        description,
        button: {langKey: 'Wallet.Keys.Forget', isDanger: true}
      });
    } catch(err) {
      return;
    }

    await vault.wipe();
    writeUnlockThrottle(vault, {fails: 0, until: 0});
    close();
  };

  return showPasscodePopup({
    title: 'Wallet.Vault.UnlockTitle',
    text: 'Wallet.Vault.UnlockText',
    fields: ['Wallet.Vault.Passcode'],
    button: 'Unlock',
    submit: async([passcode]) => {
      if(await tryPasscode(vault, passcode, () => vault.unlock(passcode.value))) return true;
      setForgot(true);
      return false;
    },
    secondary: {langKey: 'Wallet.Vault.Forgot', shown: forgot, onClick: onForgot}
  });
}

export function showWalletPasscodeSettings(vault: WalletVault) {
  const change = () => showPasscodePopup({
    title: 'Wallet.Vault.Change',
    text: 'Wallet.Vault.ChangeText',
    fields: ['Wallet.Vault.Current', 'Wallet.Vault.New', 'Wallet.Vault.PasscodeRepeat'],
    button: 'WalletContinue',
    submit: async([current, passcode, repeat]) => {
      if(!checkNewPasscode(passcode, repeat)) return false;
      return tryPasscode(vault, current, () => vault.changePasscode(current.value, passcode.value));
    }
  }).then(() => toastNew({langPackKey: 'PasscodeLock.PasscodeHasBeenChanged'}), () => {});

  const turnOff = () => showPasscodePopup({
    title: 'PasscodeLock.TurnOff.Title',
    text: 'Wallet.Vault.TurnOffText',
    fields: ['Wallet.Vault.Current'],
    button: 'PasscodeLock.TurnOff',
    danger: true,
    submit: ([current]) => tryPasscode(vault, current, () => vault.changePasscode(current.value))
  }).then(() => toastNew({langPackKey: 'PasscodeLock.PasscodeHasBeenDisabled'}), () => {});

  const set = () => showPasscodePopup({
    title: 'Wallet.Vault.Set',
    text: 'Wallet.Vault.SetText',
    fields: ['Wallet.Vault.New', 'Wallet.Vault.PasscodeRepeat'],
    button: 'WalletContinue',
    submit: async([passcode, repeat]) => {
      if(!checkNewPasscode(passcode, repeat)) return false;
      return vault.addPasscode(passcode.value);
    }
  }).then(() => toastNew({langPackKey: 'PasscodeLock.PasscodeHasBeenSet'}), () => {});

  return vault.getKind().then((kind) => kind === 'device' ? showWalletAlert({title: 'Wallet.Menu.Passcode', text: 'Wallet.Vault.NoPasscodeText'}, {
    actions: [{langKey: 'Wallet.Vault.Set', callback: () => void set()}]
  }) : showWalletAlert({title: 'Wallet.Menu.Passcode', text: 'Wallet.Vault.SettingsText'}, {
    actions: [
      {langKey: 'Wallet.Vault.Change', callback: () => void change()},
      {langKey: 'PasscodeLock.TurnOff.Title', isDanger: true, callback: () => void turnOff()}
    ]
  }));
}

export default function createWalletSessionUi(): WalletSessionUi {
  return {
    createVault: showWalletVaultCreatePopup,
    unlockVault: (vault) => showWalletVaultUnlockPopup(vault)
  };
}
