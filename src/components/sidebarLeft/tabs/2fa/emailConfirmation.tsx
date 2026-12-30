import {Component, onMount, Show} from 'solid-js';
import Button from '@components/buttonTsx';
import CodeInputFieldCompat from '@components/codeInputField';
import {putPreloader} from '@components/putPreloader';
import {i18n} from '@lib/langPack';
import {canFocus} from '@helpers/dom/canFocus';
import replaceContent from '@helpers/dom/replaceContent';
import toggleDisability from '@helpers/dom/toggleDisability';
import Section from '@components/section';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import {ForgotPasswordLink} from '@components/sidebarLeft/tabs/2fa/forgotPasswordLink';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import type {AppTwoStepVerificationEmailConfirmationTab} from '@components/solidJsTabs/tabs';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import openPasswordSet from '@components/sidebarLeft/tabs/2fa/openPasswordSet';

const TwoStepVerificationEmailConfirmation: Component = () => {
  const [tab] = useSuperTab<typeof AppTwoStepVerificationEmailConfirmationTab>();
  const {lottieLoader} = useHotReloadGuard();
  const {state, email, length} = tab.payload;
  const isFirst = tab.payload.isFirst ?? false;
  const forPasswordReset = tab.payload.forPasswordReset ?? false;
  const justSetPasssword = tab.payload.justSetPasssword ?? false;

  let errorLabel!: HTMLDivElement;
  let btnChange: HTMLElement | undefined;
  let btnResend!: HTMLElement;

  const stickerContainer = document.createElement('div');
  stickerContainer.classList.add('media-sticker-wrapper');

  lottieLoader.loadAnimationAsAsset({
    container: stickerContainer,
    width: 160,
    height: 160,
    loop: false,
    autoplay: true
  }, 'Mailbox');

  function goNext(code: string) {
    if(forPasswordReset) {
      if(!tab.slider.getHistory().includes(tab)) return;
      freeze(false);
      codeInputField.value = '';
      tab.slider.createTab(hotReloadGuard.tabs.AppTwoStepVerificationEnterPasswordTab).open({
        state, recoveryCode: code, isFirst: false
      });
    } else {
      openPasswordSet(tab, justSetPasssword ? 'password' : 'email');
    }
  }

  const freeze = (disable: boolean) => {
    toggleDisability([btnChange, btnResend].filter((el): el is HTMLElement => !!el), disable);
    codeInputField.disabled = disable;
  };

  const codeInputField = new CodeInputFieldCompat({
    length: length,
    label: 'AccDescr.EmailCode',
    onChange: (code) => {
      codeInputField.error = false;
      errorLabel.classList.add('hidden');
    },
    onFill: (code) => {
      freeze(true);

      const promise = forPasswordReset ?
        tab.managers.passwordManager.checkRecoveryPassword(code) :
        tab.managers.passwordManager.confirmPasswordEmail(code);

      promise.then(() => goNext(code))
      .catch((err) => {
        switch(err.type) {
          case 'CODE_INVALID':
            codeInputField.error = true;
            codeInputField.value = ''
            errorLabel.classList.remove('hidden');
            replaceContent(errorLabel, i18n('TwoStepAuth.RecoveryCodeInvalid'));
            break;

          case 'EMAIL_HASH_EXPIRED':
          case 'PASSWORD_RECOVERY_EXPIRED':
            codeInputField.error = true;
            codeInputField.value = ''
            errorLabel.classList.remove('hidden');
            replaceContent(errorLabel, i18n('TwoStepAuth.RecoveryCodeExpired'));
            break;

          default:
            toastError(err, 'confirm error', tab.managers);
            break;
        }

        freeze(false);
      });
    }
  });

  const resetLink = forPasswordReset ? new ForgotPasswordLink({
    state: state,
    managers: tab.managers,
    tab: tab,
    allowReset: true,
    forEmail: true
  }) : undefined;

  const onChangeClick = () => {
    freeze(true);
    tab.managers.passwordManager.cancelPasswordEmail().catch((err: ApiError) => {
      // * its time is up: nothing is left to cancel (tdlib)
      if(err?.type !== 'EMAIL_HASH_EXPIRED') throw err;
    }).then(() => {
      // opened straight from Privacy (an email left unconfirmed) there is no email step to slice to, and slicing would take Settings away too: the step just closes
      const {AppTwoStepVerificationEmailTab} = hotReloadGuard.tabs;
      if(tab.slider.isTabExists(AppTwoStepVerificationEmailTab)) {
        tab.slider.sliceTabsUntilTab(AppTwoStepVerificationEmailTab, tab);
      }

      tab.close();
    }, (err) => {
      freeze(false);
      toastError(err, 'cancel password email error', tab.managers);
    });
  };

  const onResendClick = () => {
    freeze(true);
    const d = putPreloader(btnResend);
    const promise = forPasswordReset ?
      tab.managers.passwordManager.requestRecovery() :
      tab.managers.passwordManager.resendPasswordEmail()

    promise.then(() => {
      toastNew({langPackKey: 'TwoStepAuth.CodeResent'});
    }, (err) => {
      toastError(err, 'resend email code error', tab.managers);
    }).then(() => {
      d.remove();
      freeze(false);
    });
  };

  onMount(() => {
    tab.container.classList.add('two-step-verification', 'two-step-verification-email-confirmation');
  });

  (tab as any)._onOpenAfterTimeout = () => {
    if(!canFocus(isFirst)) return;
    codeInputField.input.focus();
  };

  (tab as any)._onCloseAfterTimeout = () => {
    codeInputField.cleanup();
    resetLink?.cleanup();
  };

  return (
    <Section caption="TwoStepAuth.ConfirmEmailCodeDesc" captionArgs={[email]} captionOld noDelimiter>
      {stickerContainer}
      <div class="input-wrapper">
        {codeInputField.container}
        <div ref={errorLabel} class="error-label hidden" />
        <Show when={!forPasswordReset}>
          <Button ref={(el) => btnChange = el} class="btn-primary btn-primary-transparent primary" text="TwoStepAuth.EmailCodeChangeEmail" onClick={onChangeClick} />
        </Show>
        <Button ref={btnResend} class="btn-primary btn-secondary btn-primary-transparent primary" text="ResendCode" onClick={onResendClick} />
        {resetLink?.container}
      </div>
    </Section>
  );
};

export default TwoStepVerificationEmailConfirmation;
