import {createSignal, onCleanup, onMount} from 'solid-js';

import Button from '@components/buttonTsx';
import LanguageChangeButton from '@components/languageChangeButton';
import PasskeyLoginButton from '@components/passkeyLoginButton';
import {putPreloader} from '@components/putPreloader';
import MediaHeader from '@components/mediaHeader';
import mediaHeaderStyles from '@components/mediaHeader.module.scss';
import bytesCmp from '@helpers/bytes/bytesCmp';
import bytesToBase64 from '@helpers/bytes/bytesToBase64';
import fixBase64String from '@helpers/fixBase64String';
import pause from '@helpers/schedulers/pause';
import noop from '@helpers/noop';
import {loadQRCodeStyling, paintQrCode} from '@helpers/qrCode/paintQrCode';
import type {DcId} from '@types';
import {AuthAuthorization, AuthLoginToken} from '@layer';
import {LangPackKey, i18n} from '@lib/langPack';
import AccountController from '@lib/accounts/accountController';
import rootScope from '@lib/rootScope';

import AuthCard from '@/pages/AuthCard';
import AuthCardError from '@/pages/AuthCardError';
import {CardSpec, useAuthFlow} from '@/pages/authFlow';
import styles from '@/pages/authFlow.module.scss';
import tooManyAttempts from '@/pages/tooManyAttempts';

if(import.meta.hot) import.meta.hot.accept();

type Spec = Extract<CardSpec, {name: 'signQR'}>;

const FETCH_INTERVAL = 3;
const QR_SIZE = 240;
// * seconds a token has to have left to be drawn: one with less is scanned too late
const EXPIRY_MARGIN = 2;

export default function SignQRCard(_props: {spec: Spec}) {
  const {accountNumber, managers, navigate, toIm} = useAuthFlow();

  let stickerHost!: HTMLDivElement;
  let preloader: HTMLElement | undefined;
  let stopped = false;
  const [error, setError] = createSignal<HTMLElement>();

  let lastDrawnToken: Uint8Array | number[] | undefined;
  // * the order of the codes painted: by token (`gen`, a new token's code is newer than any repaint of an older one),
  // * then by painting (`seq`, a repaint of the same token is newer) - never by where the canvases stand in the host
  type PaintOrder = {gen: number, seq: number};
  let lastDrawnGen = 0, tokenGen = 0, paintSeq = 0;
  const paintOrders = new WeakMap<Element, PaintOrder>();
  const isNewer = (a: PaintOrder, b: PaintOrder) => a.gen > b.gen || (a.gen === b.gen && a.seq > b.seq);

  const helpKeys: LangPackKey[] = ['Login.QR.Help1', 'Login.QR.Help2', 'Login.QR.Help3'];
  const helpList = (
    <ol class={styles.qrDescription}>
      {helpKeys.map((key, idx) => (
        <li class={styles.qrDescriptionItem}>
          <span class={styles.qrDescriptionMarker}>{idx + 1}</span>
          {i18n(key)}
        </li>
      ))}
    </ol>
  );

  const onUserAuth = () => {
    stopped = true;
  };
  rootScope.addEventListener('user_auth', onUserAuth, {once: true});

  // * called once the library is loaded (`loadQRCodeStyling`, which the painter takes it from). Drawn hidden and shown
  // * once drawn, only if `canShow` still says so then (the logo's fetch and the drawing take a while): whether it was
  async function paintQR(token: Uint8Array | number[], gen: number, canShow?: () => Promise<boolean>) {
    const order: PaintOrder = {gen, seq: ++paintSeq};
    const encoded = bytesToBase64(token);
    const url = 'tg://login?token=' + fixBase64String(encoded, true);

    const style = window.getComputedStyle(document.documentElement);
    const surfaceColor = style.getPropertyValue('--light-filled-primary-color').trim();
    const textColor = style.getPropertyValue('--primary-text-color').trim();
    const primaryColor = style.getPropertyValue('--primary-color').trim();

    const {canvas} = await paintQrCode({
      data: url,
      size: QR_SIZE,
      host: stickerHost,
      background: surfaceColor,
      foreground: textColor,
      logoColor: primaryColor,
      canvasClass: styles.qrCanvas,
      hidden: true
    });
    paintOrders.set(canvas, order);

    const canvases = () => Array.from(stickerHost.children).filter((element) => paintOrders.has(element));
    if(
      stopped ||
      (canShow && !(await canShow())) ||
      !canvas.isConnected ||
      canvases().some((element) => {
        const elementOrder = paintOrders.get(element);
        return (element as HTMLElement).style.visibility !== 'hidden' && !!elementOrder && isNewer(elementOrder, order);
      })
    ) {
      canvas.remove();
      return false;
    }

    canvas.style.visibility = '';
    // ! costyl, but the library doesn't expose any events
    if(preloader) {
      preloader.classList.add(styles.qrPreloaderOut);
      canvas.classList.add(styles.qrCanvasIn);
      preloader = undefined;
    }

    canvases().forEach((element) => {
      const elementOrder = paintOrders.get(element);
      if(elementOrder && isNewer(order, elementOrder)) element.remove();
    });

    lastDrawnToken = token;
    lastDrawnGen = gen;
    return true;
  }

  const onThemeChanged = () => {
    if(stopped || !lastDrawnToken) return;
    paintQR(lastDrawnToken, lastDrawnGen);
  };
  rootScope.addEventListener('theme_changed', onThemeChanged);

  let migratedDcId: DcId | undefined;
  let prevToken: Uint8Array | number[] | undefined;

  // * seconds the token has left by the server's clock - read once the offset is in: the worker may answer late (busy,
  // * the tab suspended), and the token runs out meanwhile
  async function getSecondsLeft(loginToken: AuthLoginToken.authLoginToken) {
    const offset = await managers.timeManager.getServerTimeOffset();
    return loginToken.expires - Date.now() / 1000 - offset;
  }

  async function iterate(QRCodeStyling: Promise<any>, isLoop: boolean): Promise<boolean> {
    try {
      const userIds = await AccountController.getUserIds();
      let loginToken = await managers.appAccountManager.exportLoginToken(
        userIds.filter((userId): userId is PeerId => userId !== undefined).map((userId) => userId.toUserId())
      );

      if(loginToken._ === 'auth.loginTokenMigrateTo') {
        if(!migratedDcId) {
          migratedDcId = loginToken.dc_id as DcId;
          managers.apiManager.setBaseDcId(loginToken.dc_id);
        }

        loginToken = await managers.appAccountManager.importLoginToken(loginToken.token, migratedDcId) as AuthLoginToken.authLoginToken;
      }

      if(loginToken._ === 'auth.loginTokenSuccess') {
        const authorization = loginToken.authorization as any as AuthAuthorization.authAuthorization;
        await managers.apiManager.setUser(authorization.user);
        toIm();
        return true;
      }

      if(!prevToken || !bytesCmp(prevToken, loginToken.token)) {
        prevToken = loginToken.token;
        await QRCodeStyling;
        if(stopped) {
          return true;
        }

        // * a token expired or about to is not shown, checked as its code is drawn - the token was asked for while the
        // * library loaded, which may have taken longer than the token lives - and again once drawn, before it takes the
        // * place of the spinner or of the code before it: a fresh one is asked for (once this one has run out, as the
        // * server may give the same one till then)
        const isGood = async() => await getSecondsLeft(loginToken) > EXPIRY_MARGIN;
        let shown = await isGood();
        if(shown && !stopped) {
          shown = await paintQR(loginToken.token, ++tokenGen, isGood);
        }

        if(stopped) {
          return true;
        }

        if(!shown) {
          prevToken = undefined;
          const secondsLeft = await getSecondsLeft(loginToken);
          if(secondsLeft > 0) await pause(1e3 * secondsLeft | 0);
          return false;
        }
      }

      if(isLoop) {
        const diff = await getSecondsLeft(loginToken);
        await pause(diff > FETCH_INTERVAL ? 1e3 * FETCH_INTERVAL : 1e3 * diff | 0);
      }
    } catch(err) {
      if(stopped) {
        return true;
      }

      switch((err as ApiError).type) {
        case 'SESSION_PASSWORD_NEEDED':
          navigate({name: 'password'});
          stopped = true;
          break;
        case 'AUTH_TOKEN_EXPIRED':
          console.warn('SignQRCard: AUTH_TOKEN_EXPIRED');
          return false;
        default:
          console.error('SignQRCard: default error:', err);
          stopped = true;
          stickerHost.replaceChildren(); // the spinner, or a code that has run out
          setError(tooManyAttempts(err as ApiError) ?? i18n('Error.AnError'));
          break;
      }

      return true;
    }

    return false;
  }

  onMount(async() => {
    managers.appStateManager.pushToState('authState', {_: 'authStateSignQr'});

    preloader = putPreloader(stickerHost, true);

    const QRCodeStyling = loadQRCodeStyling();
    QRCodeStyling.catch(noop);

    while(!stopped) {
      const needBreak = await iterate(QRCodeStyling, true);
      if(needBreak || stopped) break;
    }
  });

  onCleanup(() => {
    stopped = true;
    rootScope.removeEventListener('user_auth', onUserAuth);
    rootScope.removeEventListener('theme_changed', onThemeChanged);
  });

  return (
    <AuthCard
      class={styles.pageSignQR}
      inputWrapper={false}
      header={
        <MediaHeader>
          <MediaHeader.Sticker ref={stickerHost} class={styles.qrContainer} size={QR_SIZE}/>
          <h1
            class={`${mediaHeaderStyles.title} text-center text-overflow-wrap`}
            style={{'margin-top': 0}}
          >
            {i18n('Login.QR.Title')}
          </h1>
          <MediaHeader.Subtitle class="secondary">{i18n('Login.QR.Subtitle')}</MediaHeader.Subtitle>
        </MediaHeader>
      }
    >
      <AuthCardError content={error()} />
      {helpList}
      <Button
        class="btn-primary btn-secondary btn-primary-transparent primary"
        onClick={() => {
          stopped = true;
          navigate({name: 'signIn'});
        }}
        text="Login.QR.Cancel"
      />
      {accountNumber === 1 && <LanguageChangeButton />}
      <PasskeyLoginButton />
    </AuthCard>
  );
}
