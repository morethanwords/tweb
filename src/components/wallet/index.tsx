/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {createEffect, createSignal, lazy, Match, on, onCleanup, Suspense, Switch} from 'solid-js';
import {warmWalletEngine, type WalletSessionUi} from '@lib/wallet/walletSession';
import PopupElement, {createPopup, usePopupContext} from '@components/popups/indexTsx';
import classNames from '@helpers/string/classNames';
import {createWalletStore} from '@components/wallet/store';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {createWalletRouter} from '@components/wallet/router';
import {WalletContext, WalletContextValue, WalletScreenName} from '@components/wallet/context';
import WalletMainScreen from '@components/wallet/screens/main';
import createWalletSessionUi from '@components/wallet/vaultPrompts';
import {resolveSendRequest, WalletSendRequest} from '@components/wallet/recipient';
import {prepareWalletSendKey, toastWalletError} from '@components/wallet/send';
import {openWalletTransaction} from '@components/wallet/parts';
import rootScope from '@lib/rootScope';
import apiManagerProxy from '@lib/apiManagerProxy';
import {toastNew} from '@components/toast';
import styles from '@components/wallet/wallet.module.scss';
import {isWalletAvailable} from '@lib/wallet/release';
import withTimeout from '@helpers/schedulers/withTimeout';
import {loadQRCodeStyling} from '@helpers/qrCode/paintQrCode';
import noop from '@helpers/noop';

const WalletReceiveScreen = lazy(() => import('@components/wallet/screens/receive'));
const WalletAmountScreen = lazy(() => import('@components/wallet/screens/amount'));
const WalletConfirmScreen = lazy(() => import('@components/wallet/screens/confirm'));
const WalletKeysScreen = lazy(() => import('@components/wallet/screens/keys'));
const WalletPhraseScreen = lazy(() => import('@components/wallet/screens/phrase'));
const WalletRestoreScreen = lazy(() => import('@components/wallet/screens/restore'));
const WalletCurrencyScreen = lazy(() => import('@components/wallet/screens/currency'));
const WalletQuizScreen = lazy(() => import('@components/wallet/screens/quiz'));
const WalletCollectibleScreen = lazy(() => import('@components/wallet/screens/collectible'));
const WalletReplaceScreen = lazy(() => import('@components/wallet/screens/replace'));
const WalletCollectibleSendScreen = lazy(() => import('@components/wallet/screens/collectibleSend'));
const WalletConflictScreen = lazy(() => import('@components/wallet/screens/conflict'));
const WalletRecipientScreen = lazy(() => import('@components/wallet/screens/recipient'));
const WalletAppsScreen = lazy(() => import('@components/wallet/tonConnect/appsScreen'));

const LAZY_SCREENS: {[name in Exclude<WalletScreenName, 'main'>]: {preload: () => Promise<unknown>}} = {
  receive: WalletReceiveScreen,
  amount: WalletAmountScreen,
  confirm: WalletConfirmScreen,
  keys: WalletKeysScreen,
  phrase: WalletPhraseScreen,
  restore: WalletRestoreScreen,
  currency: WalletCurrencyScreen,
  quiz: WalletQuizScreen,
  collectible: WalletCollectibleScreen,
  collectibleSend: WalletCollectibleSendScreen,
  conflict: WalletConflictScreen,
  replace: WalletReplaceScreen,
  recipient: WalletRecipientScreen,
  apps: WalletAppsScreen
};

export type ShowWalletPopupOptions = {
  screen?: WalletScreenName,
  params?: any,
  send?: WalletSendRequest,
  fromChat?: boolean,
  openChat?: boolean,
  transactionId?: string
};

const PRELOAD_DELAY = 600;
const STATUS_WAIT = 1000;

const TALL_SCREENS: Set<WalletScreenName> = new Set(['amount', 'currency', 'recipient', 'restore']);
const WHITE_SCREENS: Set<WalletScreenName> = new Set(['amount']);

type WalletWindowHandle = {
  close: () => Promise<boolean>,
  confirmClose?: () => Promise<void> | void
};

let opened: WalletWindowHandle | undefined;

function WalletWindow(props: {options: ShowWalletPopupOptions, handle: WalletWindowHandle, onReady: () => void}) {
  const popup = usePopupContext();
  const store = createWalletStore();
  const options = props.options;
  const router = createWalletRouter<WalletScreenName>(
    'main',
    !options.send && options.screen && options.screen !== 'main' ? {name: options.screen, params: options.params} : undefined,
    (name) => name !== 'main' && Promise.all([LAZY_SCREENS[name].preload(), store.confirmFor()]).then(([, confirmed]) => confirmed),
    popup.shown
  );
  const close = () => popup.hide();
  let leaving = false;
  props.handle.close = async() => {
    const answer = router.askClose();
    if(answer && !await answer) return false;
    leaving = true;
    close();
    return true;
  };
  props.handle.confirmClose = () => {
    if(leaving) return;
    const answer = router.askClose();
    return answer && new Promise<void>((resolve) => answer.then((leave) => leave && resolve()));
  };

  const ui: WalletSessionUi = store.session.ui = {
    ...createWalletSessionUi(),
    resolveConflict: () => new Promise<void>((resolve, reject) => {
      router.push('conflict', {onSwitched: resolve, onLeft: () => reject('canceled')});
    })
  };
  onCleanup(() => delete ui.resolveConflict);

  const context: WalletContextValue = {store, router, shown: popup.shown, close};
  // Restart the press guard on each screen. Continue and Send can occupy the same spot on successive screens.
  createEffect(on(() => router.current().id, () => popup.pressHold?.start(), {defer: true}));

  // the key is asked once the window shows: asked before, the question would take the not-yet-shown window for a closed one and ask nothing
  const [keyWanted, setKeyWanted] = createSignal(false);
  createEffect(() => {
    if(!keyWanted() || !popup.shown()) return;
    setKeyWanted(false);
    prepareWalletSendKey(context);
  });

  if(options.send) {
    const send = options.send;
    openSend(send).catch(() => false).then((opened) => {
      props.onReady();
      if(opened && send.userId) setKeyWanted(true);
    });
  } else {
    withTimeout(store.known, STATUS_WAIT).then(props.onReady);
  }

  const preloadTimeout = window.setTimeout(() => {
    LAZY_SCREENS.receive.preload();
    LAZY_SCREENS.recipient.preload();
    LAZY_SCREENS.amount.preload();
    loadQRCodeStyling().catch(() => {});
  }, PRELOAD_DELAY);
  onCleanup(() => clearTimeout(preloadTimeout));
  createEffect(() => popup.shown() && onCleanup(warmWalletEngine()));

  if(options.transactionId) {
    openTransaction(options.transactionId);
  }

  async function openTransaction(id: string) {
    try {
      const result = await rootScope.managers.appWalletManager.getTransactionsByIds([id]);
      const transaction = result.transactions[0];
      if(transaction) openWalletTransaction(context, {transaction}, {decryptCommentOnOpen: true});
    } catch(err) {}
  }

  async function openSend(request: WalletSendRequest) {
    if(!request.userId && !request.tonLink && !request.to?.trim()) {
      return false;
    }

    LAZY_SCREENS.amount.preload().catch(noop);
    const userLink = request.userId ? resolveSendRequest(store, request) : undefined;
    userLink?.catch(noop);
    try {
      const status = await store.refreshStatus();
      if(status.presence !== 'ready') return false;
      const link = await (userLink || resolveSendRequest(store, request));
      const openChat = !options.fromChat && (options.openChat ?? !!(request.to || request.tonLink));
      await router.push('amount', {...link, fromChat: options.fromChat, openChat}, {instant: true});
      return true;
    } catch(err) {
      toastWalletError(err);
      if((err as any)?.type !== 'WALLET_LINK_INVALID') {
        await router.push('recipient', undefined, {instant: true});
      }

      return false;
    }
  }

  return (
    <WalletContext.Provider value={context}>
      <router.Screens
        class={styles.screens}
        screenClass={(entry) => classNames(
          styles.screen,
          entry.name === 'main' && styles.screenWallet,
          TALL_SCREENS.has(entry.name) && styles.screenTall,
          WHITE_SCREENS.has(entry.name) && styles.screenWhite
        )}
      >
        {(entry, isActive) => (
          <Suspense>
            <Switch>
              <Match when={entry.name === 'main'}><WalletMainScreen active={isActive} /></Match>
              <Match when={entry.name === 'collectible'}><WalletCollectibleScreen params={entry.params} /></Match>
              <Match when={entry.name === 'collectibleSend'}><WalletCollectibleSendScreen params={entry.params} /></Match>
              <Match when={entry.name === 'conflict'}><WalletConflictScreen params={entry.params} /></Match>
              <Match when={entry.name === 'receive'}><WalletReceiveScreen params={entry.params} /></Match>
              <Match when={entry.name === 'amount'}><WalletAmountScreen params={entry.params} active={isActive} /></Match>
              <Match when={entry.name === 'confirm'}><WalletConfirmScreen params={entry.params} /></Match>
              <Match when={entry.name === 'keys'}><WalletKeysScreen /></Match>
              <Match when={entry.name === 'phrase'}><WalletPhraseScreen params={entry.params} /></Match>
              <Match when={entry.name === 'quiz'}><WalletQuizScreen params={entry.params} /></Match>
              <Match when={entry.name === 'restore'}><WalletRestoreScreen params={entry.params} /></Match>
              <Match when={entry.name === 'replace'}><WalletReplaceScreen /></Match>
              <Match when={entry.name === 'currency'}><WalletCurrencyScreen /></Match>
              <Match when={entry.name === 'recipient'}><WalletRecipientScreen params={entry.params} /></Match>
              <Match when={entry.name === 'apps'}><WalletAppsScreen /></Match>
            </Switch>
          </Suspense>
        )}
      </router.Screens>
    </WalletContext.Provider>
  );
}

export default async function showWalletPopup(options: ShowWalletPopupOptions = {}): Promise<void> {
  // * the account it is asked for on: the window does not open over another one the tab switched to meanwhile
  const managers = bindManagersToSession(rootScope.managers);
  if(!isWalletAvailable(await apiManagerProxy.getAppConfig())) {
    toastNew({langPackKey: 'Wallet.Unavailable'});
    return;
  }

  if(options.screen && options.screen !== 'main') {
    await LAZY_SCREENS[options.screen].preload();
  }

  const previous = opened;
  if(previous && !await previous.close()) return;
  if(opened && opened !== previous) return;
  const handle: WalletWindowHandle = opened = {close: async() => true};

  const [show, setShow] = createSignal(false);
  let shown: () => void;
  const showing = new Promise<void>((resolve) => shown = resolve);
  const release = () => {
    if(opened === handle) opened = undefined;
  };
  createPopup(() => {
    // a hot update opens the popup again with no close before it
    if(import.meta.hot) onCleanup(release);
    return (<PopupElement
      managers={managers}
      class={styles.popup}
      containerClass={styles.container}
      show={show()}
      // * a send a link or an address named opens the window by itself: whatever opened the link — a page, a Mini
      // * App — may have done it under the person's next key or tap, which the window's Send must not take
      holdPresses={!!(options.send?.to || options.send?.tonLink)}
      closable
      isConfirmationNeededOnClose={() => handle.confirmClose?.()}
      onClose={release}
    >
      <WalletWindow options={options} handle={handle} onReady={() => {
        setShow(true);
        shown();
      }} />
    </PopupElement>);
  });

  return showing;
}
