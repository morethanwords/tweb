import {Component, onMount} from 'solid-js';
import Button from '@components/buttonTsx';
import InputField from '@components/inputField';
import {InputFieldTsx} from '@components/inputFieldTsx';
import cancelEvent from '@helpers/dom/cancelEvent';
import wrapStickerEmoji from '@components/wrappers/stickerEmoji';
import Section from '@components/section';
import {putPreloader} from '@components/putPreloader';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import toggleDisability from '@helpers/dom/toggleDisability';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import type {AppTwoStepVerificationHintTab} from '@components/solidJsTabs/tabs';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import openPasswordSet, {passwordSetError} from '@components/sidebarLeft/tabs/2fa/openPasswordSet';

const TwoStepVerificationHint: Component = () => {
  const [tab] = useSuperTab<typeof AppTwoStepVerificationHintTab>();
  const {state, plainPassword, newPassword, recoveryCode} = tab.payload;

  let inputField!: InputField;
  let btnContinue!: HTMLButtonElement;
  let btnSkip!: HTMLButtonElement;

  const stickerContainer = document.createElement('div');
  wrapStickerEmoji({
    div: stickerContainer,
    width: 160,
    height: 160,
    emoji: '💡'
  });

  const goNext = (e?: Event, saveHint?: boolean) => {
    if(e) {
      cancelEvent(e);
    }

    // * Enter in the field comes here past the buttons
    if(btnContinue.hasAttribute('disabled')) {
      return;
    }

    const hint = saveHint ? inputField.value : undefined;
    if(hint && newPassword === hint) {
      toastNew({langPackKey: 'PasswordAsHintError'});
      return;
    }

    // * an email given along with the password holds the new password back until it is confirmed, so the one linked
    // * already is left alone, as on Android. No `email` at all: an empty one takes it away
    if(recoveryCode || state.pFlags.has_recovery) {
      const toggle = toggleDisability([btnContinue, btnSkip], true);
      const d = putPreloader(saveHint ? btnContinue : btnSkip);
      const {passwordManager} = tab.managers;
      const save = recoveryCode ?
        passwordManager.recoverPassword(recoveryCode, {newPassword, hint: hint ?? ''}) :
        passwordManager.updateSettings({hint, currentPassword: plainPassword, newPassword});
      save.then(() => openPasswordSet(tab, 'password'), (err) => {
        toggle();
        d.remove();
        if(recoveryCode) passwordSetError(tab, err);
        else toastError(err, 'password set error', tab.managers);
      });
      return;
    }

    tab.slider.createTab(hotReloadGuard.tabs.AppTwoStepVerificationEmailTab).open({
      state,
      plainPassword,
      newPassword,
      hint,
      justSetPasssword: true
    });
  };

  const onContinueClick = (e?: Event) => goNext(e, true);
  const onSkipClick = (e?: Event) => goNext(e, false);

  onMount(() => {
    tab.container.classList.add('two-step-verification', 'two-step-verification-hint');

    inputField.input.addEventListener('keypress', (e) => {
      if(e.key === 'Enter') {
        cancelEvent(e);
        return inputField.value ? onContinueClick() : onSkipClick();
      }
    });
  });

  (tab as any)._onOpenAfterTimeout = () => {
    inputField.input.focus();
  };

  return (
    <Section noDelimiter>
      {stickerContainer}
      <div class="input-wrapper">
        <InputFieldTsx
          name="hint"
          label="TwoStepAuth.SetupHintPlaceholder"
          instanceRef={(ref) => inputField = ref}
        />
        <Button ref={btnContinue} primaryFilled text="Continue" onClick={onContinueClick} />
        <Button
          ref={btnSkip}
          class="btn-primary btn-secondary btn-primary-transparent primary"
          text="YourEmailSkip"
          onClick={onSkipClick}
        />
      </div>
    </Section>
  );
};

export default TwoStepVerificationHint;
