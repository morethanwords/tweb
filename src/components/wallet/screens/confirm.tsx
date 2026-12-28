/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import PopupElement, {usePopupContext} from '@components/popups/indexTsx';
import Section from '@components/section';
import {createEffect, createMemo, createSignal, For, on, onCleanup, Show} from 'solid-js';
import Row from '@components/rowTsx';
import {i18n} from '@lib/langPack';
import I18n from '@lib/langPack';
import {useWallet} from '@components/wallet/context';
import {showWalletFeesInfo, WalletHeader, WalletTonAmount} from '@components/wallet/parts';
import WalletGem from '@components/wallet/gem';
import WalletCommentField, {WalletCommentFieldHandle} from '@components/wallet/commentField';
import {runWalletSendFlight} from '@components/wallet/sendAnimation';
import {
  canEncryptCommentTo,
  commentBytesLeft,
  getDeliveredNanos,
  isGaslessEligible,
  isUserCancel,
  openWalletRecipientChat,
  quoteFee,
  showWalletSendError,
  submitWalletTransfer,
  waitForCommentPrivacy,
  WalletRecipient,
  WalletSendDraft
} from '@components/wallet/send';
import {formatFiat, formatGrams, gramsToNumber, groupAddress} from '@components/wallet/format';
import styles from '@components/wallet/wallet.module.scss';
import detailsStyles from '@components/wallet/screens/details.module.scss';

const FEE_DEBOUNCE = 400;

export function WalletRecipientRow(props: {recipient: WalletRecipient}) {
  const lines = () => [...(props.recipient.domain ? [props.recipient.domain] : []), ...groupAddress(props.recipient.address, 6)];
  return (
    <Row>
      <Row.Title>
        {/* * each line reads left to right in either direction, and stands where the text around it would */}
        <span class={detailsStyles.address}>
          <For each={lines()}>{(line, index) => <>{index() ? '\n' : ''}<span dir="ltr">{line}</span></>}</For>
        </span>
      </Row.Title>
      <Row.Subtitle>{i18n('WalletRecipient')}</Row.Subtitle>
    </Row>
  );
}

/** The quoted network fee: `undefined` while it is quoted, `''` when it could not be, `'free'` when Telegram pays. */
export function WalletFeeRow(props: {fee: string | undefined}) {
  return (
    <Row clickable={showWalletFeesInfo}>
      <Row.Title>
        <Show when={props.fee !== undefined} fallback={<span class="preloader" />}>
          <Show when={props.fee !== 'free'} fallback={i18n('WalletFeePaidByTelegram')}>
            <Show when={props.fee} fallback="—">
              {(fee) => <>≈ <WalletTonAmount nanos={fee()} /></>}
            </Show>
          </Show>
        </Show>
      </Row.Title>
      <Row.Subtitle>{i18n('WalletFee')}</Row.Subtitle>
    </Row>
  );
}

export type WalletConfirmParams = WalletSendDraft & {
  canEncrypt?: boolean,
  openChat?: boolean,
  /** The comment as it is edited here, always with its privacy: going back to the amount keeps both */
  onComment?: (text: string, isPublic: boolean) => void
};

export default function WalletConfirmScreen(props: {params: WalletConfirmParams}) {
  const wallet = useWallet();
  const popup = usePopupContext();
  const store = wallet.store;
  const draft = props.params;
  const recipient = draft.recipient;
  const [busy, setBusy] = createSignal(false);
  let button: HTMLElement | undefined, commentField: WalletCommentFieldHandle | undefined;
  let revision = 0, timer: number | undefined, disposed = false;
  onCleanup(() => {
    disposed = true;
    clearTimeout(timer);
  });

  const [comment, setComment] = createSignal(draft.comment || '');
  const [encrypt, setEncrypt] = createSignal(draft.comment ? !!draft.encryptComment : true);
  const toggleEncrypt = () => {
    const encrypted = setEncrypt((value) => !value);
    draft.onComment?.(comment(), !encrypted);
  };
  // * unknown until checked: meanwhile nothing goes private and nothing claims it does (Android)
  const [canEncrypt, setCanEncrypt] = createSignal<boolean | undefined>(draft.canEncrypt ?? (draft.encryptComment || undefined));
  const encryptionCheck = canEncrypt() === undefined ? canEncryptCommentTo(store, recipient) : undefined;
  encryptionCheck?.then((value) => {
    if(!disposed) setCanEncrypt(value);
  });

  const encrypting = () => !!comment().trim() && encrypt() && canEncrypt() === true;
  const tooLong = createMemo(() => commentBytesLeft(comment()) < 0);

  const current = (): WalletSendDraft => {
    const text = comment().trim();
    return {
      ...draft,
      comment: text || undefined,
      encryptComment: text ? encrypting() : undefined
    };
  };

  // * a signal, not a resource: the quote takes seconds and a resource would suspend the whole screen
  const [fee, setFee] = createSignal<string>();
  // Use one gasless decision for the quote and submission so a transfer shown as free cannot become paid on confirmation.
  const gasless = draft.sendAll ? Promise.resolve(false) : isGaslessEligible(store, draft);
  const requote = () => {
    const quote = ++revision;
    gasless
    .then((free) => free ? 'free' : quoteFee(store, current()))
    .then((value) => quote === revision && !disposed && setFee(value), () => quote === revision && !disposed && setFee(''));
  };

  requote();

  createEffect(on(() => `${comment().trim()}|${encrypting()}`, () => {
    clearTimeout(timer);
    if(fee() === 'free') return;
    ++revision;
    setFee(undefined);
    timer = window.setTimeout(requote, FEE_DEBOUNCE);
  }, {defer: true}));

  const quotedFee = () => fee() && fee() !== 'free' ? fee() : draft.fee;
  const delivered = () => getDeliveredNanos({...draft, fee: quotedFee()});
  const amountText = () => I18n.format('Wallet.GramsAmount', true, [
    formatGrams(delivered()),
    I18n.format('Wallet.Card.Ticker', true, [gramsToNumber(delivered())])
  ]);

  const waitsForFee = () => !!draft.sendAll && fee() === undefined;

  const send = async() => {
    if(busy() || waitsForFee()) return;
    if(tooLong()) {
      commentField?.refuse();
      return;
    }

    setBusy(true);
    try {
      if(comment().trim() && encrypt() && canEncrypt() === undefined && encryptionCheck) {
        const value = await waitForCommentPrivacy(encryptionCheck);
        if(disposed) return;
        if(canEncrypt() === undefined) setCanEncrypt(value);
        if(!value || waitsForFee()) return;
      }

      const pending = await submitWalletTransfer(store, {
        ...current(),
        gasless: await gasless,
        fee: quotedFee()
      });

      if(draft.openChat && recipient.userId) {
        openWalletRecipientChat(wallet, recipient.userId.toPeerId(false));
        return;
      }

      const rect = button?.getBoundingClientRect();
      runWalletSendFlight(wallet, {pending, from: rect ? [rect.left + rect.width / 2, rect.top + rect.height / 2] : undefined});
    } catch(err) {
      if((err as any)?.type === 'WALLET_KEY_MISSING') {
        wallet.router.push('restore', {});
      } else if(!isUserCancel(err)) {
        showWalletSendError(err);
      }
    } finally {
      if(!disposed) setBusy(false);
    }
  };

  return (
    <>
      <WalletHeader title="Wallet.Confirm.Title" back />
      <div class={styles.body}>
        <div class={detailsStyles.hero}>
          <WalletGem size={96} widthPoints={52} visible={wallet.shown} />
          {/* * an amount and its code read left to right in any layout */}
          <div class={detailsStyles.amount} dir="ltr">
            {formatGrams(delivered())}
            <span class={detailsStyles.code}>GRAM</span>
          </div>
          <Show when={store.fiatPerGram()}>
            <div class={detailsStyles.fiat} dir="ltr">{formatFiat(delivered(), store.fiatPerGram(), store.currency())}</div>
          </Show>
        </div>

        <Section>
          <WalletRecipientRow recipient={recipient} />
          <WalletFeeRow fee={fee()} />
        </Section>

        <WalletCommentField
          value={comment()}
          onInput={(value) => {
            setComment(value);
            draft.onComment?.(value, !encrypt());
          }}
          onEnter={() => popup.pressHold?.take() !== false && send()}
          disabled={busy()}
          lock={canEncrypt() === true ? {encrypted: encrypt(), onToggle: toggleEncrypt} : undefined}
          handleRef={(handle) => commentField = handle}
        />
        <Show when={comment().trim() && (canEncrypt() !== undefined || !encrypt())}>
          <div class={styles.caption}>{i18n(encrypting() ? 'WalletPrivateCommentInfo' : 'WalletPublicCommentInfo')}</div>
        </Show>
      </div>
      <PopupElement.Footer>
        <PopupElement.FooterButton
          ref={(element) => button = element}
          langKey="WalletSendAmount"
          langArgs={[amountText()]}
          disabled={busy() || waitsForFee() || tooLong()}
          callback={() => {
            send();
            return false;
          }}
        />
      </PopupElement.Footer>
    </>
  );
}
