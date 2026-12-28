import {createSignal, JSX, onCleanup, onMount} from 'solid-js';

import Button from '@components/buttonTsx';
import CountryInputField from '@components/countryInputField';
import LanguageChangeButton from '@components/languageChangeButton';
import PasskeyLoginButton from '@components/passkeyLoginButton';
import MediaHeader from '@components/mediaHeader';
import TelInputField from '@components/telInputField';
import {getAppVersionText} from '@config/app';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import cancelEvent from '@helpers/dom/cancelEvent';
import focusWhenSettled from '@helpers/dom/focusWhenSettled';
import placeCaretAtEnd from '@helpers/dom/placeCaretAtEnd';
import replaceContent from '@helpers/dom/replaceContent';
import {HelpCountry, HelpCountryCode} from '@layer';
import I18n, {i18n} from '@lib/langPack';
import AccountController from '@lib/accounts/accountController';
import commonStateStorage from '@lib/commonStateStorage';
import setBlankToAnchor from '@lib/richTextProcessor/setBlankToAnchor';
import {TrueDcId} from '@types';

import AuthCard from '@/pages/AuthCard';
import AuthCardError from '@/pages/AuthCardError';
import {CardSpec, useAuthFlow} from '@/pages/authFlow';
import {continueLogin} from '@/pages/continueLogin';
import styles from '@/pages/authFlow.module.scss';
import loginError from '@/pages/loginError';
import {preloadTrackingMonkey} from '@components/monkeys/tracking';

if(import.meta.hot) import.meta.hot.accept();

type Spec = Extract<CardSpec, {name: 'signIn'}>;

/** The letter to the support every official client offers over a banned number, in its words */
function createBannedNumberHelp(phone: string) {
  const subject = 'Banned phone number: ' + phone;
  const body = `I'm trying to use my mobile phone number: ${phone}
But Telegram says it's banned. Please help.

App version: ${getAppVersionText()}
OS version: ${navigator.userAgent}
Locale: ${navigator.language}`;

  const anchor = setBlankToAnchor(document.createElement('a'));
  anchor.href = `mailto:recover@telegram.org?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  anchor.append(i18n('SettingsHelp'));
  return anchor;
}

export default function SignInCard(props: {spec: Spec}) {
  const {accountNumber, managers, navigate, toIm} = useAuthFlow();

  let cancelled = false;

  const [submitting, setSubmitting] = createSignal(false);
  const [hasValidInput, setHasValidInput] = createSignal(false);
  const [nextContent, setNextContent] = createSignal<JSX.Element>(i18n('Login.Next'));
  const [errorContent, setErrorContent] = createSignal<JSX.Element>();

  let lastCountrySelected: HelpCountry | undefined;
  let lastCountryCodeSelected: HelpCountryCode | undefined;
  // True while we're mirroring a phone-driven country detection into the country
  // selector. In that case the phone field is the source of truth and must NOT be
  // reset to the bare '+code' (that would wipe a just-typed/pasted national number).
  let overriding = false;

  const countryInputField = new CountryInputField({
    onCountryChange: (country, code) => {
      lastCountrySelected = country;
      lastCountryCodeSelected = code;

      if(!code || overriding) return;

      telInputField.value = telInputField.lastValue = '+' + code.country_code;
      setTimeout(() => {
        telEl.focus();
        placeCaretAtEnd(telEl, true);
      }, 0);
    }
  });

  const telInputField = new TelInputField({
    onInput: (formatted) => {
      preloadTrackingMonkey();

      const {country, code} = formatted || {};
      const countryName = country ? country.name || country.default_name : '';
      if(countryName !== countryInputField.value && (
        !lastCountrySelected ||
          !country ||
          !code || (
          lastCountrySelected !== country &&
            lastCountryCodeSelected?.country_code !== code.country_code
        )
      )) {
        overriding = true;
        countryInputField.override(country, code, countryName);
        overriding = false;
      }

      setHasValidInput(!!(country || (telInputField.value.length - 1) > 1));
      setErrorContent();
    }
  });

  const telEl = telInputField.input;
  telEl.setAttribute('role', 'textbox');
  telEl.setAttribute('aria-multiline', 'false');
  telEl.addEventListener('keypress', (e) => {
    if(hasValidInput() && !submitting() && e.key === 'Enter') {
      return onSubmit();
    }
  });

  function onSubmit(e?: Event) {
    if(e) cancelEvent(e);

    setSubmitting(true);
    setErrorContent();
    setNextContent(
      <>
        {i18n('PleaseWait')}
        <svg xmlns="http://www.w3.org/2000/svg" class="preloader-circular" viewBox="25 25 50 50">
          <circle class="preloader-path" cx="50" cy="50" r="20" fill="none" stroke-miterlimit="10"/>
        </svg>
      </>
    );

    const phone_number = telInputField.value;
    // * the code card's sticker is fetched alongside the code itself, and the card opens once it is there: loaded
    // * when the card mounts, the monkey turned up in it a moment after the card had opened
    const stickerLoaded = preloadTrackingMonkey();
    managers.appAccountManager.sendCode(phone_number).then(async(code) => {
      await stickerLoaded;
      return continueLogin(code, {managers, navigate, toIm, phone_number});
    }).catch((err: ApiError) => {
      setSubmitting(false);
      setNextContent(i18n('Login.Next'));
      telInputField.setError();

      if(err.type === 'PHONE_NUMBER_INVALID') {
        replaceContent(telInputField.label, i18n('Login.PhoneLabelInvalid'));
        telEl.classList.add('error');
      } else {
        console.error('auth.sendCode error:', err);
        const error = loginError(err);
        setErrorContent(err.type === 'PHONE_NUMBER_BANNED' ? [error, ' ', createBannedNumberHelp(phone_number)] : error);
      }
    });
  }

  function tryAgain() {
    managers.apiManager.getNearestDc().then((nearestDcResult) => {
      if(cancelled) return nearestDcResult;

      const langPack = commonStateStorage.getFromCache('langPack');
      if(langPack && !langPack.countries?.hash) {
        I18n.getLangPackAndApply(langPack.lang_code).then(() => {
          if(!cancelled) telInputField.simulateInputEvent();
        });
      }

      const dcs = new Set([1, 2, 3, 4, 5]);
      const done: number[] = [nearestDcResult.this_dc];

      let promise: Promise<any> | undefined;
      if(nearestDcResult.nearest_dc !== nearestDcResult.this_dc) {
        promise = managers.apiManager.getNetworkerVoid(nearestDcResult.nearest_dc).then(() => {
          done.push(nearestDcResult.nearest_dc);
        });
      }

      (promise || Promise.resolve()).then(() => {
        if(cancelled) return;

        done.forEach((dcId) => dcs.delete(dcId));

        const _dcs = [...dcs];
        const g = async(): Promise<void> => {
          if(cancelled) return;
          const dcId = _dcs.shift();
          if(!dcId) return;

          const accountData = await AccountController.get(accountNumber);
          const key = accountData[`dc${dcId as TrueDcId}_auth_key`];

          if(key) return g();

          // ! если одновременно запросить все нетворкеры, не будет проходить запрос на код
          setTimeout(() => {
            if(cancelled) return;
            managers.apiManager.getNetworkerVoid(dcId).finally(g);
          }, 3000);
        };

        g();
      });

      return nearestDcResult;
    }).then((nearestDcResult) => {
      if(cancelled) return;
      if(!countryInputField.value.length && !telInputField.value.length) {
        countryInputField.selectCountryByIso2(nearestDcResult.country);
      }
    });
  }

  let cancelFocus: (() => void) | undefined;
  onMount(() => {
    managers.appStateManager.pushToState('authState', {_: 'authStateSignIn'});

    const phoneNumber = props.spec.payload?.phone_number;
    if(phoneNumber) {
      telInputField.value = telInputField.lastValue = phoneNumber;
    }

    if(!IS_TOUCH_SUPPORTED) {
      // the country's code may be in the field before the card has settled (the
      // connection is warm when it comes from the QR card): the caret goes after it
      // — `focus()` would put it before
      cancelFocus = focusWhenSettled(telEl, () => !cancelled, () => placeCaretAtEnd(telEl));
    }

    tryAgain();
  });

  onCleanup(() => {
    cancelled = true;
    cancelFocus?.();
  });

  return (
    <AuthCard
      header={
        <MediaHeader>
          <MediaHeader.Sticker
            class={styles.logoContainer}
            size={120}
            element={
              <svg class={styles.logo} xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
                <use href="#logo"/>
              </svg>
            }
          />
          <MediaHeader.Title tag="h1">{i18n('Login.Title')}</MediaHeader.Title>
          <MediaHeader.Subtitle class="secondary">{i18n('Login.StartText')}</MediaHeader.Subtitle>
        </MediaHeader>
      }
      inputWrapper={false}
    >
      <div class="input-wrapper">
        {countryInputField.container}
        {/* one grid cell with its error line, so that the line takes no gap of the wrapper while empty */}
        <div class={styles.fieldWithError}>
          {telInputField.container}
          <AuthCardError content={errorContent()} describes={telEl} />
        </div>
        <Button
          class="btn-primary btn-color-primary"
          disabled={!hasValidInput() || submitting()}
          onClick={onSubmit}
        >
          {nextContent()}
        </Button>
        {accountNumber === 1 && <LanguageChangeButton />}
      </div>
      <Button
        class="btn-primary btn-secondary btn-primary-transparent primary"
        disabled={submitting()}
        onClick={() => navigate({name: 'signQR'})}
        text="Login.QR.Login"
      />
      <PasskeyLoginButton disabled={submitting()} />
    </AuthCard>
  );
}
