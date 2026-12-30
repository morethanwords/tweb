import {JSX, createSignal, onCleanup, onMount} from 'solid-js';

import Button from '@components/buttonTsx';
import CodeInputFieldCompat from '@components/codeInputField';
import {wrapEmailPattern} from '@components/emailVerification';
import MediaHeader from '@components/mediaHeader';
import showPasswordRecovery from '@components/popups/passwordRecovery';
import {useIsCleaned} from '@hooks/useIsCleaned';
import anchorCallback from '@helpers/dom/anchorCallback';
import focusWhenSettled from '@helpers/dom/focusWhenSettled';
import mediaSizes from '@helpers/mediaSizes';
import noop from '@helpers/noop';
import {i18n, LangPackKey} from '@lib/langPack';

import AuthCard from '@/pages/AuthCard';
import AuthCardError from '@/pages/AuthCardError';
import {CardSpec, useAuthFlow} from '@/pages/authFlow';
import styles from '@/pages/authFlow.module.scss';
import loginError from '@/pages/loginError';
import resetForgottenAccount from '@/pages/resetForgottenAccount';

if(import.meta.hot) import.meta.hot.accept();

type Spec = Extract<CardSpec, {name: 'emailRecover'}>;

export default function EmailRecoverCard(props: {spec: Spec}) {
  const {managers, navigate, toIm, isLeaving} = useAuthFlow();
  const isCleaned = useIsCleaned();
  const stickerSize = mediaSizes.isMobile ? 100 : 130;

  const [errorContent, setErrorContent] = createSignal<JSX.Element>();

  function showCodeError(key: LangPackKey) {
    codeInputField.error = true;
    setErrorContent(i18n(key));
  }

  const codeInputField = new CodeInputFieldCompat({
    length: 6,
    label: 'AccDescr.EmailCode',
    onChange: () => {
      codeInputField.error = false;
      setErrorContent(undefined);
    },
    onFill: (code) => {
      codeInputField.input.readOnly = true;
      managers.passwordManager.checkRecoveryPassword(code).then(() => {
        if(isCleaned() || isLeaving()) return;
        codeInputField.value = '';
        showPasswordRecovery(managers, code, toIm, showCodeError);
      }).catch((err: ApiError) => {
        if(isCleaned() || isLeaving()) return;
        codeInputField.value = '';

        if(err.type === 'CODE_INVALID') {
          showCodeError('PHONE_CODE_INVALID');
        } else if(err.type === 'PASSWORD_RECOVERY_EXPIRED') {
          showCodeError('PHONE_CODE_EXPIRED');
        } else {
          codeInputField.error = true;
          console.error('auth.checkRecoveryPassword error:', err);
          setErrorContent(loginError(err));
        }
      }).finally(() => codeInputField.input.readOnly = false);
    }
  });

  const troubleLink = i18n('TroubleEmail', [
    anchorCallback(() => {
      resetForgottenAccount('Login.ResetPassword.TroubleEmailText', {managers, navigate}).catch(noop);
    })
  ]);
  troubleLink.classList.add(styles.forgotLink);

  let cancelFocus: (() => void) | undefined;
  onMount(() => {
    cancelFocus = focusWhenSettled(codeInputField.input);
  });

  onCleanup(() => {
    cancelFocus?.();
    codeInputField.cleanup();
  });

  return (
    <AuthCard
      header={
        <MediaHeader>
          <MediaHeader.Sticker name="Mailbox" size={stickerSize}/>
          <MediaHeader.Title tag="h1">{i18n('Login.ResetPassword.Title')}</MediaHeader.Title>
          <MediaHeader.Subtitle>
            {i18n('Login.ResetPassword.Subtitle', [wrapEmailPattern(props.spec.payload.email_pattern)])}
          </MediaHeader.Subtitle>
        </MediaHeader>
      }
    >
      <div class={styles.fieldWithError}>
        {codeInputField.container}
        <AuthCardError content={errorContent()} describes={codeInputField.input} />
      </div>
      {troubleLink}
      <Button
        class="btn-primary btn-secondary btn-primary-transparent primary"
        onClick={() => navigate({name: 'password'})}
        text="Login.ResetPassword.Cancel"
      />
    </AuthCard>
  );
}
