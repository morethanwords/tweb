import {createSignal, JSX, onCleanup, onMount} from 'solid-js';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';

import AvatarEdit, {AvatarEditPayload} from '@components/avatarEdit';
import Button from '@components/buttonTsx';
import InputField from '@components/inputField';
import MediaHeader from '@components/mediaHeader';
import {toast} from '@components/toast';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import focusWhenSettled from '@helpers/dom/focusWhenSettled';
import cancelEvent from '@helpers/dom/cancelEvent';
import isImeKeyEvent from '@helpers/dom/isImeKeyEvent';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import {LangPackKey, i18n} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';

import AuthCard from '@/pages/AuthCard';
import AuthCardError from '@/pages/AuthCardError';
import {CardSpec, useAuthFlow} from '@/pages/authFlow';
import styles from '@/pages/authFlow.module.scss';
import loginError from '@/pages/loginError';
import {restartLoginIfExpired} from '@/pages/sentCode';
import {useIsCleaned} from '@hooks/useIsCleaned';

if(import.meta.hot) import.meta.hot.accept();

type Spec = Extract<CardSpec, {name: 'signUp'}>;

export default function SignUpCard(props: {spec: Spec}) {
  const {managers, navigate, toIm, isLeaving} = useAuthFlow();
  const isCleaned = useIsCleaned();

  const [submitting, setSubmitting] = createSignal(false);
  const [signUpKey, setSignUpKey] = createSignal<LangPackKey>('StartMessaging');
  const [errorContent, setErrorContent] = createSignal<JSX.Element>();

  let uploadAvatar: AvatarEditPayload | undefined;

  const avatarEdit = new AvatarEdit((payload) => {
    uploadAvatar = payload;
  }, {managers, isAlive: () => !isLeaving()});

  const nameInputField = new InputField({
    label: 'FirstName',
    maxLength: 70
  });

  const lastNameInputField = new InputField({
    label: 'LastName',
    maxLength: 64
  });

  const [titleContent, setTitleContent] = createSignal<JSX.Element>(i18n('YourName'));

  function handleNameInput() {
    setErrorContent();

    const name = nameInputField.value || '';
    const lastName = lastNameInputField.value || '';

    const fullName = (name || lastName) ? (name + ' ' + lastName).trim() : '';

    setTitleContent(fullName ? wrapEmojiText(fullName) : i18n('YourName'));
  }

  nameInputField.input.addEventListener('input', handleNameInput);
  lastNameInputField.input.addEventListener('input', handleNameInput);

  function attachEnter(input: HTMLElement, onEnter: () => void) {
    input.addEventListener('keydown', (e) => {
      if(e.key !== 'Enter' || isImeKeyEvent(e)) return;
      cancelEvent(e);
      // * held down in the first field, it goes on in the second
      if(!e.repeat) onEnter();
    });
  }

  attachEnter(nameInputField.input, () => placeCaretAtEnd(lastNameInputField.input, true));
  attachEnter(lastNameInputField.input, () => {
    if(!submitting()) onSubmit();
  });

  async function sendAvatar() {
    if(!uploadAvatar) return;

    const [file, video] = await Promise.all([uploadAvatar.file(), uploadAvatar.video?.()]);
    await managers.appProfileManager.uploadProfilePhoto({
      file,
      video,
      videoStartTs: uploadAvatar.videoStartTs
    });
  }

  function onSubmit() {
    if(nameInputField.input.classList.contains('error') || lastNameInputField.input.classList.contains('error')) {
      return;
    }

    if(!nameInputField.value.length) {
      nameInputField.input.classList.add('error');
      return;
    }

    setSubmitting(true);
    setErrorContent();

    const name = nameInputField.value.trim();
    const lastName = lastNameInputField.value.trim();

    const params = {
      phone_number: props.spec.payload.phone_number,
      phone_code_hash: props.spec.payload.phone_code_hash,
      first_name: name,
      last_name: lastName
    };

    setSignUpKey('PleaseWait');

    managers.appAccountManager.signUp(params).then(async(response) => {
      switch(response._) {
        case 'auth.authorization':
          await managers.apiManager.setUser(response.user);
          sendAvatar().finally(() => {
            toIm();
          });
          break;
        default:
          setSignUpKey(response._ as LangPackKey);
          setSubmitting(false);
          break;
      }
    }).catch((err: ApiError) => {
      // * an answer after the card has gone (the sign-in over the app closed) is no step of the login: nothing is said
      if(isCleaned() || isLeaving()) {
        return;
      }

      setSubmitting(false);

      // * the code the sign-up hangs on is dead, and this card has no way back - a reload brings it back too:
      // * the number is asked again, as on the email cards (and in tdesktop)
      if(restartLoginIfExpired(err, navigate, props.spec.payload.phone_number)) {
        return;
      }

      // * nothing here to correct: back to the number as well (as in tdesktop), with the reason said
      if(['PHONE_NUMBER_BANNED', 'PHONE_NUMBER_INVALID', 'PHONE_NUMBER_OCCUPIED'].includes(err.type)) {
        toast(loginError(err));
        navigate({name: 'signIn', payload: {phone_number: props.spec.payload.phone_number}});
        return;
      }

      console.error('auth.signUp error:', err);
      setSignUpKey('StartMessaging');
      setErrorContent(loginError(err));
    });
  }

  let cancelFocus: (() => void) | undefined;
  onMount(() => {
    managers.appStateManager.pushToState('authState', {
      _: 'authStateSignUp',
      authCode: props.spec.payload
    });

    if(IS_TOUCH_SUPPORTED) blurActiveElement();
    else cancelFocus = focusWhenSettled(nameInputField.input);
  });

  onCleanup(() => {
    cancelFocus?.();
    avatarEdit.clear();
  });

  return (
    <AuthCard
      class={styles.pageSignUp}
      header={
        <MediaHeader>
          <MediaHeader.Sticker element={avatarEdit.container} size={120}/>
          <MediaHeader.Title tag="h1">{titleContent()}</MediaHeader.Title>
          <MediaHeader.Subtitle>{i18n('Login.Register.Subtitle')}</MediaHeader.Subtitle>
        </MediaHeader>
      }
    >
      {nameInputField.container}
      <div class={styles.fieldWithError}>
        {lastNameInputField.container}
        <AuthCardError content={errorContent()} />
      </div>
      <Button
        class="btn-primary btn-color-primary"
        disabled={submitting()}
        onClick={onSubmit}
      >
        {i18n(signUpKey())}
        {submitting() && (
          <svg xmlns="http://www.w3.org/2000/svg" class="preloader-circular" viewBox="25 25 50 50">
            <circle class="preloader-path" cx="50" cy="50" r="20" fill="none" stroke-miterlimit="10"/>
          </svg>
        )}
      </Button>
    </AuthCard>
  );
}
