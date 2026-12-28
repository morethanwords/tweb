import {Component, onMount, Show} from 'solid-js';
import Button from '@components/buttonTsx';
import InputField, {InputState} from '@components/inputField';
import {InputFieldTsx} from '@components/inputFieldTsx';
import {putPreloader} from '@components/putPreloader';
import showPeerPopup from '@components/popups/peer';
import cancelEvent from '@helpers/dom/cancelEvent';
import {canFocus} from '@helpers/dom/canFocus';
import matchEmail from '@lib/richTextProcessor/matchEmail';
import Section from '@components/section';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import type {AppTwoStepVerificationEmailTab} from '@components/solidJsTabs/tabs';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import openPasswordSet from '@components/sidebarLeft/tabs/2fa/openPasswordSet';

const TwoStepVerificationEmail: Component = () => {
  const [tab] = useSuperTab<typeof AppTwoStepVerificationEmailTab>();
  const {lottieLoader} = useHotReloadGuard();
  const {state, plainPassword, newPassword, hint} = tab.payload;
  const isFirst = tab.payload.isFirst ?? false;
  const justSetPasssword = tab.payload.justSetPasssword ?? false;

  let inputField!: InputField;
  let btnContinue!: HTMLButtonElement;
  let btnSkip: HTMLButtonElement | undefined;

  const stickerContainer = document.createElement('div');
  stickerContainer.classList.add('media-sticker-wrapper');

  lottieLoader.loadAnimationAsAsset({
    container: stickerContainer,
    width: 160,
    height: 160,
    loop: false,
    autoplay: true
  }, 'LoveLetter');

  const toggleButtons = (freeze: boolean) => {
    if(freeze) {
      btnContinue.setAttribute('disabled', 'true');
      btnSkip?.setAttribute('disabled', 'true');
    } else {
      btnContinue.removeAttribute('disabled');
      btnSkip?.removeAttribute('disabled');
    }
  };

  const goNext = () => openPasswordSet(tab, justSetPasssword ? 'password' : 'email');

  const onContinueClick = () => {
    // * Enter in the field does not go through the button
    if(btnContinue.hasAttribute('disabled')) return;

    const email = inputField.value.trim();
    const match = matchEmail(email);
    if(!match || match[0].length !== email.length) {
      inputField.setError();
      return;
    }

    toggleButtons(true);
    const d = putPreloader(btnContinue);

    tab.managers.passwordManager.updateSettings({
      hint: hint,
      currentPassword: plainPassword,
      newPassword: newPassword,
      email
    }).then((value) => {
      goNext();
    }, (err) => {
      if(err.type?.includes('EMAIL_UNCONFIRMED')) {
        if(!tab.slider.getHistory().includes(tab)) return; // * left before the answer
        const symbols = +err.type.match(/^EMAIL_UNCONFIRMED_(\d+)/)[1];

        tab.slider.createTab(hotReloadGuard.tabs.AppTwoStepVerificationEmailConfirmationTab).open({
          state,
          email,
          length: symbols,
          justSetPasssword
        });
      } else if(err.type === 'EMAIL_INVALID' || err.type === 'EMAIL_NOT_ALLOWED') {
        inputField.setError();
        toastNew({langPackKey: err.type === 'EMAIL_INVALID' ? 'EmailSetup.InvalidEmail' : 'EmailSetup.BadEmail'});
      } else {
        toastError(err, 'password set error', tab.managers);
      }

      toggleButtons(false);
      d.remove();
    });
  };

  const skipEmail = () => {
    toggleButtons(true);
    const d = putPreloader(btnSkip!);
    tab.managers.passwordManager.updateSettings({
      hint: hint,
      currentPassword: plainPassword,
      newPassword: newPassword
    }).then(() => {
      goNext();
    }, (err) => {
      toggleButtons(false);
      d.remove();
      toastError(err, 'skip email error', tab.managers);
    });
  };

  const onSkipClick = () => {
    showPeerPopup('popup-skip-email', {
      buttons: [{
        langKey: 'Cancel',
        isCancel: true
      }, {
        langKey: 'YourEmailSkip',
        callback: skipEmail,
        isDanger: true
      }],
      titleLangKey: 'YourEmailSkipWarning',
      descriptionLangKey: 'YourEmailSkipWarningText'
    });
  };

  onMount(() => {
    tab.container.classList.add('two-step-verification', 'two-step-verification-email');

    inputField.input.addEventListener('keypress', (e) => {
      if(e.key === 'Enter') {
        cancelEvent(e);
        return onContinueClick();
      }
    });
  });

  (tab as any)._onOpenAfterTimeout = () => {
    if(!canFocus(isFirst)) return;
    inputField.input.focus();
  };

  return (
    <Section captionOld noDelimiter>
      {stickerContainer}
      <div class="input-wrapper">
        <InputFieldTsx
          name="recovery-email"
          label="RecoveryEmail"
          plainText
          instanceRef={(ref) => inputField = ref}
          onRawInput={() => inputField.setState(InputState.Neutral)}
        />
        <Button ref={btnContinue} primaryFilled text="Continue" onClick={onContinueClick} />
        <Show when={justSetPasssword}>
          <Button ref={(el) => btnSkip = el as HTMLButtonElement} class="btn-primary btn-secondary btn-primary-transparent primary" text="YourEmailSkip" onClick={onSkipClick} />
        </Show>
      </div>
    </Section>
  );
};

export default TwoStepVerificationEmail;
