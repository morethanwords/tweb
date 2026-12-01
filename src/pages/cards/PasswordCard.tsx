import {createSignal, JSX, onCleanup, onMount} from 'solid-js';

import Button from '@components/buttonTsx';
import PasswordInputField from '@components/passwordInputField';
import PasswordMonkey from '@components/monkeys/password';
import simpleConfirmation from '@components/popups/simpleConfirmation';
import MediaHeader from '@components/mediaHeader';
import {toastNew} from '@components/toast';
import {wrapFormattedDuration} from '@components/wrappers/wrapDuration';
import anchorCallback from '@helpers/dom/anchorCallback';
import cancelEvent from '@helpers/dom/cancelEvent';
import focusWhenSettled from '@helpers/dom/focusWhenSettled';
import htmlToSpan from '@helpers/dom/htmlToSpan';
import replaceContent from '@helpers/dom/replaceContent';
import {setDirection} from '@helpers/dom/setInnerHTML';
import formatDuration from '@helpers/formatDuration';
import mediaSizes from '@helpers/mediaSizes';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import makeError from '@helpers/makeError';
import noop from '@helpers/noop';
import {AccountPassword, AuthAuthorization} from '@layer';
import retryWithFreshSrp, {isPasswordRejected} from '@appManagers/utils/account/retryWithFreshSrp';
import {LangPackKey, i18n} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';

import AuthCard from '@/pages/AuthCard';
import AuthCardError from '@/pages/AuthCardError';
import {CardSpec, useAuthFlow} from '@/pages/authFlow';
import styles from '@/pages/authFlow.module.scss';
import tooManyAttempts from '@/pages/tooManyAttempts';
import whenDetached from '@helpers/dom/whenDetached';

if(import.meta.hot) import.meta.hot.accept();

type Spec = Extract<CardSpec, {name: 'password'}>;

const TEST = false;

/**
 * Card variant of `pagePassword`. Single password input over a `PasswordMonkey`
 * animation, with a "forgot password" link that leads to `emailRecover` (or to
 * full account reset if recovery isn't available).
 */
export default function PasswordCard(_props: {spec: Spec}) {
  const {managers, navigate, toIm, isLeaving} = useAuthFlow();

  let monkey: PasswordMonkey | undefined;
  const monkeyContainer = document.createElement('div');
  const monkeySize = mediaSizes.isMobile ? 100 : 130;

  let getStateInterval: number | undefined;
  let state: AccountPassword;
  // * the state on its way: the one a check waits for when it comes before it
  let statePromise: Promise<AccountPassword> | undefined;
  let resetLoading = false;
  // * an answer that comes after the card has gone - dropped, once the sign-in over the app was closed -
  // * is not taken for a failure: no toast over what is there now, no polling started again
  let gone = false;
  const isGone = () => gone || isLeaving();

  /* ---------- state ---------- */

  const [submitting, setSubmitting] = createSignal(false);
  const [nextKey, setNextKey] = createSignal<LangPackKey>('Login.Next');
  // * what is not the password being wrong: too many tries, or a failure - a sentence, so a line under the field
  const [errorContent, setErrorContent] = createSignal<JSX.Element>();

  /* ---------- input ---------- */

  const passwordInputField = new PasswordInputField({
    label: 'LoginPassword',
    name: 'password'
  });
  const passwordInput = passwordInputField.input as HTMLInputElement;

  /* ---------- forgot link ---------- */

  const resetLink = i18n('ForgotPassword', [
    anchorCallback(() => {
      if(resetLoading) return;
      resetLoading = true;

      managers.passwordManager.requestRecovery().then((res) => {
        // * the card left meanwhile (Cancel): the way it went stays
        if(isGone()) {
          return;
        }

        navigate({name: 'emailRecover', payload: {email_pattern: res.email_pattern}});
      }).catch(async(err: ApiError) => {
        if(isGone()) {
          return;
        }

        if(err.type === 'PASSWORD_RECOVERY_NA') {
          await simpleConfirmation({
            titleLangKey: 'Login.ResetPassword.Title',
            descriptionLangKey: 'Login.ResetPassword.NoEmailText',
            button: {
              langKey: 'Login.ResetPassword.ResetAccount',
              isDanger: true
            }
          });

          await simpleConfirmation({
            titleLangKey: 'Login.ResetAccount.Title',
            descriptionLangKey: 'Login.ResetAccount.Text',
            button: {
              langKey: 'Login.ResetPassword.ResetAccount',
              isDanger: true
            }
          });

          await managers.appAccountManager.deleteAccount('Forgot password').then(() => {
            navigate({name: 'signIn'});
          }).catch((err: ApiError) => {
            if(err.type === '2FA_RECENT_CONFIRM') {
              simpleConfirmation({
                titleLangKey: 'Login.ResetAccountFail.Title',
                descriptionLangKey: 'Login.ResetAccountFail.TextCancelled',
                button: {langKey: 'OK'}
              });
            } else if(err.type.startsWith('2FA_CONFIRM_WAIT_')) {
              const waitTime = +err.type.replace('2FA_CONFIRM_WAIT_', '');
              simpleConfirmation({
                titleLangKey: 'Login.ResetAccountFail.Title',
                descriptionLangKey: 'Login.ResetAccountFail.TextWait',
                descriptionArgs: [wrapFormattedDuration(formatDuration(waitTime))],
                button: {langKey: 'OK'}
              });
            } else {
              console.error(err);
              toastNew({langPackKey: 'Error.AnError'});
            }
          });
          return;
        }

        toastNew({langPackKey: 'Error.AnError'});
      }).finally(() => {
        resetLoading = false;
      });
    })
  ]);
  resetLink.classList.add(styles.forgotLink);

  /* ---------- state polling (session relevance) ---------- */

  function getState() {
    if(isGone()) {
      return;
    }

    if(!getStateInterval) {
      getStateInterval = window.setInterval(getState, 10e3);
    }

    if(TEST) {
      return;
    }

    // * a failed one is asked again by the next poll, or by the check that needs it
    const promise = statePromise = forgetFailedRequest(
      managers.passwordManager.getState(),
      () => statePromise,
      () => statePromise = undefined
    );
    promise.then((_state) => {
      state = _state;

      if(state.hint) {
        // the user's own words: they order by their own direction
        const hint = htmlToSpan(wrapEmojiText(state.hint));
        setDirection(hint);
        replaceContent(passwordInputField.label, hint);
      } else {
        passwordInputField.setLabel();
      }
    }, noop);

    return promise;
  }

  // * the card has gone while a state the check needs was on its way: the check is not sent
  function whenStillHere(passwordState: AccountPassword) {
    if(isGone()) {
      throw makeError('MIDDLEWARE');
    }

    return passwordState;
  }

  /**
   * The password is checked with the SRP parameters of the state: the first one is waited for when the check comes
   * before it, and new ones are asked for once more when the server has spent them. Checked without them, any
   * password came back "incorrect"
   */
  async function checkPassword(value: string): Promise<AuthAuthorization> {
    const passwordState = whenStillHere(state ?? await (statePromise ?? getState()));
    return retryWithFreshSrp(
      passwordState,
      (passwordState) => managers.passwordManager.check(value, passwordState),
      async() => {
        state = statePromise = undefined;
        return whenStillHere(await getState());
      }
    );
  }

  /* ---------- submit ---------- */

  function onSubmit(e?: Event) {
    if(e) cancelEvent(e);

    if(!passwordInput.value.length) {
      passwordInput.classList.add('error');
      return;
    }

    setSubmitting(true);
    passwordInput.disabled = true;
    setNextKey('PleaseWait');
    setErrorContent(undefined);

    const value = passwordInput.value;
    passwordInputField.setValueSilently('' + Math.random()); // prevent saving suggestion
    passwordInputField.setValueSilently(value);

    checkPassword(value).then((response) => {
      switch(response._) {
        case 'auth.authorization':
          if(getStateInterval) {
            clearInterval(getStateInterval);
            getStateInterval = undefined;
          }
          // * the monkey stays until the card is gone (`onCleanup`): the client fades in over it
          toIm();
          break;
        default:
          setSubmitting(false);
          passwordInput.disabled = false;
          setNextKey(response._ as LangPackKey);
          break;
      }
    }).catch((err: any) => {
      if(isGone()) {
        return;
      }

      setSubmitting(false);
      passwordInput.disabled = false;
      passwordInputField.input.classList.add('error');
      setNextKey('Login.Next');

      // * only a password the server turned down is called incorrect
      const floodError = tooManyAttempts(err);
      if(floodError) {
        setErrorContent(floodError);
      } else if(isPasswordRejected(err)) {
        setNextKey('PASSWORD_HASH_INVALID');
        passwordInput.select();
      } else {
        console.error('auth.checkPassword error:', err);
        setErrorContent(i18n('Error.AnError'));
      }

      getState();
    });
  }

  passwordInput.addEventListener('keypress', function(this, e) {
    this.classList.remove('error');
    setNextKey('Login.Next');
    setErrorContent(undefined);

    if(e.key === 'Enter') {
      return onSubmit();
    }
  });

  /* ---------- lifecycle ---------- */

  let cancelFocus: (() => void) | undefined;
  onMount(() => {
    managers.appStateManager.pushToState('authState', {_: 'authStatePassword'});

    monkey = new PasswordMonkey(passwordInputField, monkeySize);
    monkeyContainer.append(monkey.container);
    monkey.load();

    getState();

    cancelFocus = focusWhenSettled(passwordInput);
  });

  onCleanup(() => {
    gone = true;
    cancelFocus?.();
    if(getStateInterval) {
      clearInterval(getStateInterval);
      getStateInterval = undefined;
    }

    // * as in the code card: the card is kept for its exit animation after this scope is gone, and a
    // * destroyed offscreen lottie canvas blanks at once
    const leaving = monkey;
    monkey = undefined;
    whenDetached(monkeyContainer.closest<HTMLElement>('.' + styles.card), () => leaving?.remove());
  });

  return (
    <AuthCard
      class={styles.pagePassword}
      header={
        <MediaHeader>
          <MediaHeader.Sticker element={monkeyContainer} size={monkeySize}/>
          <MediaHeader.Title tag="h1">{i18n('Login.Password.Title')}</MediaHeader.Title>
          <MediaHeader.Subtitle>{i18n('Login.Password.Subtitle')}</MediaHeader.Subtitle>
        </MediaHeader>
      }
    >
      {/* one grid cell with its error line, so that the line takes no gap of the wrapper while empty */}
      <div class={styles.fieldWithError}>
        {passwordInputField.container}
        <AuthCardError content={errorContent()} describes={passwordInput} />
      </div>
      {resetLink}
      <Button
        class="btn-primary btn-color-primary"
        disabled={submitting()}
        onClick={onSubmit}
      >
        {i18n(nextKey())}
        {submitting() && (
          <svg xmlns="http://www.w3.org/2000/svg" class="preloader-circular" viewBox="25 25 50 50">
            <circle class="preloader-path" cx="50" cy="50" r="20" fill="none" stroke-miterlimit="10"/>
          </svg>
        )}
      </Button>
      {/* * a way back to the number, as tdesktop's Back of its password step: the account asking for a password
        * may not be the user's (a sign-in a web page handed over), and the card comes back on every start */}
      <Button
        class="btn-primary btn-secondary btn-primary-transparent primary"
        disabled={submitting()}
        onClick={() => navigate({name: 'signIn'})}
        text="Login.ResetPassword.Cancel"
      />
    </AuthCard>
  );
}
