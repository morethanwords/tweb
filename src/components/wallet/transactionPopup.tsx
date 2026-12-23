/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {ComponentProps, createEffect, createMemo, createSignal, JSX, Match, on, onCleanup, onMount, Show, splitProps, Switch} from 'solid-js';
import type {Message, MessageAction, WalletTransaction} from '@layer';
import PopupElement, {createPopup, usePopupContext} from '@components/popups/indexTsx';
import MediaHeader from '@components/mediaHeader';
import Table, {TableButton, TablePeer, TableRow} from '@components/table';
import {IconTsx} from '@components/iconTsx';
import {ButtonMenuToggleTsx} from '@components/buttonMenuToggleTsx';
import Scrollable, {ScrollableContextValue} from '@components/scrollable2';
import {Skeleton} from '@components/skeleton';
import {walletNftKindText} from '@components/wallet/collectibles';
import {
  WALLET_COLLECTIBLE_MEDIA_SIZE,
  WalletCollectibleCollection,
  WalletCollectibleMedia,
  WalletCollectibleTitle
} from '@components/wallet/collectibleHeader';
import {copyWalletAddress, isSelfTransfer, WalletTonAmount} from '@components/wallet/parts';
import watchSendingTransfer from '@components/wallet/watchSendingTransfer';
import WalletAddressGroups from '@components/wallet/addressGroups';
import WalletGem from '@components/wallet/gem';
import {GEM_TURN} from '@components/wallet/chatCard/motion';
import {encryptedCommentCoverLength, showCommentDecryptError, wrapCommentCover} from '@components/wallet/transferComment';
import WalletCommentText, {
  commentPressPoint,
  CommentRevealFrom,
  createCommentReveal,
  WALLET_COMMENT_CELL_CLASS,
  WalletCommentCover
} from '@components/wallet/commentReveal';
import {easeWalletHeight} from '@components/wallet/router';
import {loadWalletFiatRate, readWalletCurrency} from '@components/wallet/fiat';
import type {WalletPendingTransfer} from '@components/wallet/store';
import {appFrame} from '@helpers/schedulers';
import {showWalletGramInfoPopup, WALLET_GASLESS_DAILY_DEFAULT} from '@components/wallet/howItWorks';
import {absNanos, formatFiat, formatGramsCut, walletProviderName} from '@components/wallet/format';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import apiManagerProxy from '@lib/apiManagerProxy';
import {formatTonAddress, parseTonAddress} from '@lib/wallet/tonAddress';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import {formatFullSentTime} from '@helpers/date';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import base64ToBytes from '@helpers/string/base64ToBytes';
import bytesToHex from '@helpers/bytes/bytesToHex';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import useAnimationPlaying from '@hooks/useAnimationPlaying';
import classNames from '@helpers/string/classNames';
import pause from '@helpers/schedulers/pause';
import noop from '@helpers/noop';
import Animated from '@helpers/solid/animations';
import updateScrollRegionFocusable from '@helpers/dom/scrollRegion';
import Modes from '@config/modes';
import liteMode from '@helpers/liteMode';
import styles from '@components/wallet/transactionPopup.module.scss';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {onAppWindowChange} from '@helpers/appWindow';

// A transfer message can arrive before the transaction is listed in the wallet's history.
const LOOKUP_ATTEMPTS = 10;
const LOOKUP_INTERVAL = 1000;
const GEM_SIZE = 100;
const GEM_WIDTH = GEM_SIZE * 78 / 118;
const KEY_CIRCLE_SIZE = 90;
const AMOUNT_DECIMALS = 3;
const FEE_DECIMALS = 5;
const FEE_FIAT_DECIMALS = 4;
const MINUS = '−';

type Status = 'pending' | 'failed';

export type WalletSendTarget = {userId?: UserId, address?: string, domain?: string};

export type WalletTransactionLive = {transaction?: WalletTransaction, pending?: WalletPendingTransfer};

export type WalletTransactionPopupOptions = {
  transaction?: WalletTransaction,
  pending?: WalletPendingTransfer,
  message?: Message.messageService,
  live?: () => WalletTransactionLive | undefined,
  decryptComment?: (transaction: WalletTransaction) => Promise<string | undefined>,
  prepareComment?: () => void,
  decryptCommentOnOpen?: boolean,
  suggestFirstGrams?: boolean,
  openWallet?: () => void,
  sendTo?: (target: WalletSendTarget) => void,
  onLeave?: () => void
};

type TransferRecord = {
  transaction: WalletTransaction,
  status?: Status
};

function recordFromTransaction(transaction: WalletTransaction): TransferRecord {
  return {transaction, status: transaction.pFlags.failed ? 'failed' : undefined};
}

function recordFromPending(pending: WalletPendingTransfer): TransferRecord {
  return {
    transaction: {
      _: 'walletTransaction',
      pFlags: {gasless: pending.gasless || undefined},
      id: '',
      amount: '-' + pending.nanograms,
      fee: 0,
      date: Math.floor(pending.date / 1000),
      peer: pending.userId ?
        {_: 'walletTransactionPeerUser', user_id: pending.userId, address: pending.address} :
        {_: 'walletTransactionPeerAddress', address: pending.address},
      comment: pending.comment,
      nft: pending.nft
    },
    status: pending.failed ? 'failed' : 'pending'
  };
}

function recordFromMessage(message: Message.messageService): TransferRecord {
  const transfer = message.action as MessageAction.messageActionGramTransfer;
  const out = !!message.pFlags.out;
  const userId = message.peerId === SERVICE_PEER_ID ? undefined : (out ? message.peerId : message.fromId).toUserId();
  const nanos = absNanos(transfer.amount);
  return {
    transaction: {
      _: 'walletTransaction',
      // A local outgoing draft still holds plaintext even when its comment is destined to be encrypted.
      pFlags: {incoming: out ? undefined : true, comment_encrypted: transfer.pFlags.comment_encrypted && !message.pFlags.is_outgoing || undefined},
      id: transfer.transaction_id,
      amount: out ? '-' + nanos : nanos,
      fee: 0,
      date: message.date,
      peer: userId ?
        {_: 'walletTransactionPeerUser', user_id: userId, address: transfer.peer_address} :
        {_: 'walletTransactionPeerAddress', address: transfer.peer_address},
      comment: transfer.comment
    },
    status: (message as any).error ? 'failed' : (message.pFlags.is_outgoing ? 'pending' : undefined)
  };
}

const SERVICE_USER_IDS = new Set<number>([+SERVICE_PEER_ID, 333000, 42777]);

function displayedPeer(peer: WalletTransaction['peer']): WalletTransaction['peer'] {
  if(peer._ !== 'walletTransactionPeerUser' || !SERVICE_USER_IDS.has(+peer.user_id)) return peer;
  return {_: 'walletTransactionPeerAddress', address: peer.address, domain: peer.domain};
}

function transactionHashHex(txHash: string) {
  if(/^[0-9a-f]{64}$/i.test(txHash)) return txHash.toLowerCase();
  try {
    const bytes = base64ToBytes(txHash);
    if(bytes.length === 32) return bytesToHex(bytes);
  } catch(err) {}
}

function displayAddress(address: string) {
  const parts = parseTonAddress(address);
  if(!parts) return address;
  const raw = /^-?\d+:/.test(address.trim());
  return formatTonAddress({...parts, bounceable: !raw && parts.bounceable, testnet: false});
}

function splitAmount(nanos: string) {
  const [whole, fraction] = formatGramsCut(nanos, AMOUNT_DECIMALS).split('.');
  return {whole, fraction: fraction ? '.' + fraction : ''};
}

type SendingHandlers = Parameters<typeof watchSendingTransfer>[1];

/**
 * A transfer this device still sends, watched from the moment its popup is asked for: what comes before the popup is
 * up is kept and handed to it (`attach`), or the popup would say "Processing" for good
 */
function watchSendingEarly(message: Message.messageService) {
  let handlers: SendingHandlers, early: (handlers: SendingHandlers) => void;
  const stop = watchSendingTransfer(message, {
    onSent: (sent) => handlers ? handlers.onSent(sent) : early = (h) => h.onSent(sent),
    onError: (error) => handlers ? handlers.onError(error) : early = (h) => h.onError(error)
  });

  return {
    stop,
    attach: (value: SendingHandlers) => {
      handlers = value;
      early?.(value);
      early = undefined;
    }
  };
}

function showGaslessInfo(feeFiat: string, daily: number) {
  import('@components/confirmationPopup').then(({default: confirmationPopup}) => confirmationPopup({
    titleLangKey: 'WalletNetworkFee',
    descriptionLangKey: 'Wallet.Details.FeesText',
    descriptionLangArgs: [feeFiat ? ` (${feeFiat})` : '', i18n('Wallet.Details.Transfers', [daily])],
    button: {langKey: 'WalletGotIt', isCancel: true}
  })).catch(() => {});
}

export default async function showWalletTransactionPopup(options: WalletTransactionPopupOptions) {
  const initial: TransferRecord = options.message ? recordFromMessage(options.message) :
    options.pending ? recordFromPending(options.pending) :
    recordFromTransaction(options.transaction);
  const nft = initial.transaction.nft;
  // * before anything is awaited: the transfer may settle while the popup gets ready
  const sending = options.message?.pFlags.is_outgoing ? watchSendingEarly(options.message) : undefined;
  // * the account it is opened on: it does not open over another one the tab switched to meanwhile
  const managers = bindManagersToSession(rootScope.managers);

  const [appConfig, walletStatus] = await Promise.all([
    apiManagerProxy.getAppConfig(),
    managers.appWalletManager.getCachedStatus().catch((): undefined => undefined)
  ]).catch((err) => {
    sending?.stop();
    throw err;
  });

  createPopup(() => {
    const [show, setShow] = createSignal(true);
    const [served, setServed] = createSignal<TransferRecord>();
    const [fee, setFee] = createSignal<'known' | 'loading' | 'failed'>('known');
    const [fiatPerGram, setFiatPerGram] = createSignal(0);
    const currency = readWalletCurrency();
    const close = () => setShow(false);
    let left = false, letEngineGo: () => void;
    const leave = () => {
      left = true;
      letEngineGo?.();
    };
    onCleanup(leave);

    const live = createMemo(() => options.live?.(), undefined, {
      equals: (a, b) => a?.pending === b?.pending && a?.transaction === b?.transaction
    });
    const record = createMemo<TransferRecord>((previous) => {
      const value = live();
      if(value?.pending) return recordFromPending(value.pending);
      if(value?.transaction) return recordFromTransaction(value.transaction);
      return served() || previous;
    }, initial);

    loadWalletFiatRate().then((rate) => rate?.currency === currency && setFiatPerGram(rate.perGram));

    const lookup = async(id: string) => {
      setFee('loading');
      try {
        for(let i = 0; i < LOOKUP_ATTEMPTS && !left; ++i) {
          const result = await managers.appWalletManager.getTransactionsByIds([id]);
          const transaction = result.transactions[0];
          if(transaction) {
            if(!left) {
              setServed(recordFromTransaction(transaction));
              setFee('known');
            }

            return;
          }

          await pause(LOOKUP_INTERVAL);
        }

        if(!left) setFee('failed');
      } catch(err) {
        if(!left) setFee('failed');
      }
    };

    const message = options.message;
    if(message) {
      if(initial.transaction.id) lookup(initial.transaction.id);

      if(sending) {
        onCleanup(sending.stop);
        sending.attach({
          onSent: (sent) => {
            const next = recordFromMessage(sent);
            setServed(next);
            if(next.transaction.id) lookup(next.transaction.id);
          },
          onError: () => setServed({...record(), status: 'failed'})
        });
      }
    }

    const transaction = () => record().transaction;
    const shownPeer = createMemo(() => displayedPeer(transaction().peer));
    const status = () => record().status;
    const pending = () => status() === 'pending';
    const keyChange = () => !!transaction().pFlags.key_change;
    const peerAddress = () => {
      const peer = shownPeer();
      return 'address' in peer ? peer.address : undefined;
    };
    const selfTransfer = createMemo(() => isSelfTransfer(transaction(), walletStatus?.state?.address));
    const incoming = () => !!transaction().pFlags.incoming || selfTransfer();
    const nanos = () => absNanos(transaction().amount);
    const amount = createMemo(() => splitAmount(nanos()));
    const sign = () => +nanos() ? (incoming() ? '+' : MINUS) : '';
    const fiat = (value: string, fractionDigits?: number) => {
      return fiatPerGram() ? formatFiat(value, fiatPerGram(), currency, fractionDigits) : '';
    };

    const explorerUrl = () => {
      const hex = transaction().tx_hash && transactionHashHex(transaction().tx_hash);
      const base = appConfig.ton_blockchain_explorer_url || 'https://tonviewer.com';
      return hex && `${base.replace(/\/$/, '')}/transaction/${hex}`;
    };

    const openChat = (peerId: PeerId) => {
      close();
      options.onLeave?.();
      hotReloadGuard.appImManager.setInnerPeer({peerId});
    };

    const sendTo = async(target: WalletSendTarget) => {
      if(options.sendTo) {
        close();
        options.sendTo(target);
        return;
      }

      const {default: showWalletPopup} = await import('@components/wallet');
      await showWalletPopup({send: target.userId ? {userId: target.userId} : {to: target.address}, openChat: false});
      close();
    };

    const sendTarget = (): WalletSendTarget => {
      const peer = shownPeer();
      if(keyChange()) return;
      if(peer._ === 'walletTransactionPeerUser') return {userId: peer.user_id.toUserId()};
      if(peer._ === 'walletTransactionPeerAddress') return {address: peer.address, domain: peer.domain};
    };

    const warmEngine = () => import('@lib/wallet/walletSession').then(({warmWalletEngine}) => {
      if(!left) letEngineGo = warmWalletEngine();
    }).catch(noop);

    // * the gem plays as the app's other animations do (animationIntersector): not under a popup over this one
    const [gemPlays, observeGemPlays] = useAnimationPlaying();

    const suggestFirstGrams = options.suggestFirstGrams && initial.transaction.pFlags.incoming && !nft &&
      !initial.transaction.pFlags.key_change ?
      () => import('@components/wallet/firstGrams').then(({showWalletFirstGramsIfPending}) => {
        return !left && showWalletFirstGramsIfPending(() => !left && show());
      }) :
      undefined;

    const AddressValue = (props: {address: string}) => {
      const address = displayAddress(props.address);
      return (
        <span
          class={styles.address}
          role="button"
          tabindex={Modes.a11y ? 0 : undefined}
          onClick={() => copyWalletAddress(address, 'WalletAddressCopiedBulletin')}
          onKeyDown={buttonKeyDown}
        >
          <WalletAddressGroups address={address} />
        </span>
      );
    };

    const counterparty = (): JSX.Element => {
      const peer = shownPeer();
      if(peer._ === 'walletTransactionPeerUser') {
        const peerId = peer.user_id.toPeerId(false);
        return <TablePeer peerId={peerId} onClick={() => openChat(peerId)} />;
      }

      if(!('address' in peer)) {
        return i18n('WalletUnknownAddress');
      }

      const name = peer._ === 'walletTransactionPeerOnramp' ? walletProviderName(peer.provider_name) : peer.domain;
      return name || <AddressValue address={peer.address} />;
    };

    const TransferStatus = (props: {alone?: boolean}) => (
      <span class={styles.status} role="status">
        <Animated type="cross-fade" mode="add-remove" noItemClass>
          <Show when={status()} keyed>{(value) => (
            <span class={classNames(
              styles.statusText,
              props.alone && styles.statusAlone,
              value === 'failed' ? styles.statusFailed : styles.statusPending
            )}>
              <Show when={!props.alone}>
                <span class={styles.statusDot} aria-hidden="true">•</span>
              </Show>
              {i18n(value === 'failed' ? 'WalletFailed' : 'WalletSending')}
            </span>
          )}</Show>
        </Animated>
      </span>
    );

    const FeeValue = (props: {nanos: string}) => (
      <span>
        <WalletTonAmount nanos={props.nanos} decimals={FEE_DECIMALS} />
        <Show when={fiat(props.nanos)}>
          {' '}<span class={styles.feeFiat}>~ {fiat(props.nanos, FEE_FIAT_DECIMALS)}</span>
        </Show>
      </span>
    );

    const feeContent = (): JSX.Element => {
      if(incoming() && !selfTransfer()) return;
      if(fee() === 'loading') {
        return (
          <>
            <Skeleton.Div secondary class={styles.feeSkeleton} aria-hidden="true" />
            <span class="sr-only">{i18n('Loading')}</span>
          </>
        );
      }

      if(fee() === 'failed') return i18n('Wallet.Details.FeeUnknown');

      const feeNanos = absNanos(transaction().fee);
      if(transaction().pFlags.gasless && !selfTransfer()) {
        const daily = appConfig.wallet_gasless_daily_transfers ?? WALLET_GASLESS_DAILY_DEFAULT;
        return (
          <>
            {i18n('WalletFeePaidByTelegram')}
            <TableButton
              aria-label={I18n.format('WalletNetworkFee', true)}
              onClick={() => showGaslessInfo(+feeNanos ? fiat(feeNanos, FEE_FIAT_DECIMALS) : '', daily)}
            >
              ?
            </TableButton>
          </>
        );
      }

      if(+feeNanos) return <FeeValue nanos={feeNanos} />;
    };

    const tableContent = (): TableRow[] => {
      const rows: TableRow[] = [];
      const peer = shownPeer();
      const counterpartyKey: LangPackKey = incoming() ? 'WalletSender' : 'WalletRecipient';
      const target = sendTarget();
      const value = counterparty();
      rows.push([counterpartyKey, target ? (
        <>
          {value}
          <span class={classNames(!target.userId && !target.domain && styles.sendTop)}>
            <TableButton text="WalletSend" onClick={() => sendTo(target)} />
          </span>
        </>
      ) : value]);

      if(peer._ === 'walletTransactionPeerUser' && peer.domain) {
        rows.push(['WalletDomain', <span dir="ltr">{peer.domain}</span>]);
      }

      const address = peerAddress();
      if(address && peer._ !== 'walletTransactionPeerUnsupported' && (peer._ !== 'walletTransactionPeerAddress' || peer.domain)) {
        rows.push(['WalletAddress', <AddressValue address={address} />]);
      }

      const feeValue = feeContent();
      if(feeValue) {
        rows.push(['WalletFee', feeValue]);
      }

      if(transaction().date) {
        rows.push(['WalletDate', formatFullSentTime(transaction().date, undefined, true)]);
      }

      return rows;
    };

    return (
      <PopupElement
        managers={managers}
        class={styles.popup}
        closable
        old
        show={show()}
        onShow={() => {
          warmEngine();
          suggestFirstGrams?.();
        }}
        onClose={leave}
      >
        <PopupElement.Header floating>
          <PopupElement.CloseButton />
          <ButtonMenuToggleTsx
            class={styles.menu}
            icon="more"
            buttonOptions={{ariaLabel: 'MultiAccount.More'}}
            direction="bottom-left"
            buttons={[{
              icon: 'search',
              text: 'WalletViewInExplorer',
              onClick: () => safeWindowOpen(explorerUrl()),
              verify: () => !!explorerUrl()
            }, {
              icon: 'help',
              text: 'WalletWhatIsGram',
              onClick: showWalletGramInfoPopup,
              verify: () => !nft
            }]}
          />
        </PopupElement.Header>
        <PopupElement.Scrollable>
          <PopupElement.Body class={styles.body}>
            <MediaHeader marginTop marginBottom>
              <Switch>
                <Match when={nft}>
                  <MediaHeader.Sticker
                    size={WALLET_COLLECTIBLE_MEDIA_SIZE}
                    element={() => <WalletCollectibleMedia item={nft} />}
                  />
                  <WalletCollectibleTitle item={nft} />
                  <WalletCollectibleCollection item={nft} fallback={walletNftKindText(nft)} />
                </Match>
                <Match when={keyChange()}>
                  <MediaHeader.Sticker
                    size={KEY_CIRCLE_SIZE}
                    element={<div class={styles.keyCircle} aria-hidden="true"><IconTsx icon="key_filled" /></div>}
                  />
                  <MediaHeader.Title>{i18n('WalletKeyUpdate')}</MediaHeader.Title>
                </Match>
                <Match when={true}>
                  <MediaHeader.Sticker
                    size={GEM_SIZE}
                    ref={(element) => observeGemPlays({observeElement: element, type: 'dots'})}
                    element={() => (
                      <WalletGem
                        size={GEM_SIZE}
                        widthPoints={GEM_WIDTH}
                        visible={() => show() && gemPlays()}
                        style={{rotationSpeed: GEM_TURN}}
                        pointerByHost
                      />
                    )}
                  />
                  <div
                    class={classNames(
                      styles.amount,
                      incoming() ? styles.incoming : styles.outgoing,
                      pending() && styles.pending,
                      pending() && liteMode.isAvailable('motion') && 'shimmer'
                    )}
                    data-popup-title
                    aria-label={`${sign()}${amount().whole}${amount().fraction} GRAM`}
                  >
                    <span dir="ltr"><span class={styles.whole}>{sign()}{amount().whole}</span>{amount().fraction}</span>
                    <span class={styles.suffix}>GRAM</span>
                  </div>
                  <MediaHeader.Subtitle color="secondary">
                    {fiat(nanos()) || '—'}
                    <TransferStatus />
                  </MediaHeader.Subtitle>
                </Match>
              </Switch>
              <Show when={(nft || keyChange()) && status()}>
                <MediaHeader.Subtitle color="secondary">
                  <TransferStatus alone />
                </MediaHeader.Subtitle>
              </Show>
              <Show when={transaction().comment?.trim()}>
                <MediaHeader.Subtitle>
                  <TransferComment
                    comment={transaction().comment}
                    encrypted={!!transaction().pFlags.comment_encrypted}
                    decrypt={options.decryptComment && (() => options.decryptComment(transaction()))}
                    prepare={options.prepareComment}
                    decryptOnOpen={options.decryptCommentOnOpen}
                    onElsewhere={close}
                  />
                </MediaHeader.Subtitle>
              </Show>
            </MediaHeader>
            <Table content={tableContent()} />
            <Show when={!nft && !keyChange()}>
              <div class={styles.gramInfo}>
                <span
                  class={styles.gramInfoLink}
                  data-text-link
                  role="button"
                  tabindex={Modes.a11y ? 0 : undefined}
                  onClick={showWalletGramInfoPopup}
                  onKeyDown={buttonKeyDown}
                >
                  {i18n('WalletWhatIsGram')}
                </span>
              </div>
            </Show>
          </PopupElement.Body>
        </PopupElement.Scrollable>
        <PopupElement.Footer>
          <PopupElement.FooterButton callback={() => options.openWallet?.()}>
            {i18n(options.openWallet ? 'WalletOpenMyWallet' : 'OK')}
          </PopupElement.FooterButton>
        </PopupElement.Footer>
      </PopupElement>
    );
  });
}

function TransferComment(props: {
  comment: string,
  encrypted: boolean,
  decrypt?: () => Promise<string | undefined>,
  prepare?: () => void,
  decryptOnOpen?: boolean,
  onElsewhere: () => void
}) {
  const [busy, setBusy] = createSignal(false);
  const [easing, setEasing] = createSignal(false);
  let container: HTMLDivElement, disposed = false;
  const reveal = createCommentReveal(() => container);
  const show = (text: string, point: CommentRevealFrom) => {
    reveal.cover()?.parentElement.getAnimations().forEach((animation) => animation.pause());
    const from = container.offsetHeight;
    reveal.open(text, point);
    if(!liteMode.isAvailable('animations')) return;
    const to = container.offsetHeight;
    if(Math.abs(to - from) < 1) return;
    setEasing(true);
    const ease = easeWalletHeight(container, from, to);
    // * the popup moved to another window (Document PiP) meanwhile: the timeline of the one it left may stop with it
    const offWindow = onAppWindowChange(() => ease.cancel());
    const done = () => {
      offWindow();
      if(!disposed) setEasing(false);
    };
    ease.finished.then(done, done);
  };
  onCleanup(() => disposed = true);
  // * the comment as it is, whatever else of the transfer changes (its served record came, its fee): read through this,
  // * nothing is drawn again nor closed for that (`on` runs for every change of what it reads)
  const comment = createMemo(() => props.comment);
  createEffect(on(comment, reveal.reset, {defer: true}));

  const open = async(event?: MouseEvent) => {
    if(busy() || reveal.text() !== undefined || !props.decrypt) return;
    const opened = comment();
    const point = commentPressPoint(event, container);
    setBusy(true);
    try {
      const text = await props.decrypt();
      if(disposed || opened !== comment()) return;
      if(text === undefined) {
        props.onElsewhere();
      } else {
        show(text, point);
      }
    } catch(err) {
      if(disposed) return;
      const {isUserCancel} = await import('@components/wallet/send');
      if(!isUserCancel(err)) showCommentDecryptError(err, () => open());
    } finally {
      if(!disposed) setBusy(false);
    }
  };

  if(props.decryptOnOpen && props.encrypted) {
    const popup = usePopupContext();
    createEffect(on(popup.shown, (shown) => shown && open()));
  }

  const text = () => props.encrypted ? reveal.text() : comment().trim();

  return (
    <div
      ref={container}
      class={classNames(
        WALLET_COMMENT_CELL_CLASS,
        (easing() || reveal.blowing()) && styles.commentCut
      )}
      tabindex={Modes.a11y ? -1 : undefined}
    >
      <Show when={text() !== undefined}>
        <CommentText
          text={text()}
          from={reveal.from()}
          cover={reveal.cover}
          onUncovered={reveal.uncover}
          settled={() => !easing()}
        />
      </Show>
      <Show when={props.encrypted && reveal.covered()}>
        <WalletCommentCover
          reveal={reveal}
          class={classNames(styles.cover, (busy() || reveal.text() !== undefined) && styles.coverBusy)}
          busy={busy()}
          onPrepare={props.prepare}
          onOpen={open}
        >
          {wrapCommentCover('x'.repeat(encryptedCommentCoverLength(comment())))}
        </WalletCommentCover>
      </Show>
    </div>
  );
}

function CommentText(props: Omit<ComponentProps<typeof WalletCommentText>, 'class'> & {
  settled: () => boolean
}) {
  const [own, rest] = splitProps(props, ['settled']);
  let scrollable: HTMLDivElement, context: ScrollableContextValue, checked = false;
  createEffect(on(own.settled, (settled) => settled && context.onSizeChange(), {defer: true}));
  let cancelCheck: () => void;
  const check = () => {
    cancelCheck = undefined;
    if(checked || !own.settled()) return;
    checked = true;
    if(scrollable.scrollHeight > scrollable.clientHeight) {
      updateScrollRegionFocusable(scrollable, I18n.format('Comment', true));
    }
  };
  // * in a frame of the window the app is in, asked again of the one it goes to: the frame of a window it has left
  // * (Document PiP closed) may never come
  const scheduleCheck = () => {
    cancelCheck?.();
    cancelCheck = appFrame(check);
  };
  createEffect(() => {
    if(Modes.a11y && own.settled()) scheduleCheck();
  });
  onCleanup(() => cancelCheck?.());

  return (
    <Scrollable
      ref={scrollable}
      contextRef={(value) => context = value}
      class={styles.commentScroll}
      withBorders="manual"
      hideThumb
    >
      <WalletCommentText {...rest} class={styles.commentText} />
    </Scrollable>
  );
}
