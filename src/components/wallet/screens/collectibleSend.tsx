/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import PopupElement from '@components/popups/indexTsx';
import Section from '@components/section';
import {batch, createEffect, createMemo, createSignal, on, onCleanup, Show} from 'solid-js';
import bigInt from 'big-integer';
import type {WalletNftItem} from '@layer';
import {i18n, LangPackKey} from '@lib/langPack';
import classNames from '@helpers/string/classNames';
import {NFT_TRANSFER_ATTACHED_NANOS} from '@lib/wallet/walletSession';
import {useWallet} from '@components/wallet/context';
import {WalletHeader} from '@components/wallet/parts';
import WalletCollectibleHeader from '@components/wallet/collectibleHeader';
import {WalletFeeRow, WalletRecipientRow} from '@components/wallet/screens/confirm';
import {
  commentBytesLeft,
  getWalletErrorLangKey,
  isUserCancel,
  quoteNftFee,
  submitNftTransfer,
  toastWalletError,
  WalletNftDraft,
  WalletRecipient
} from '@components/wallet/send';
import {compareNanos, formatGrams, walletNftName} from '@components/wallet/format';
import {playWalletPendingRow} from '@components/wallet/sendAnimation';
import WalletCommentField, {WalletCommentFieldHandle} from '@components/wallet/commentField';
import styles from '@components/wallet/wallet.module.scss';

const FEE_DEBOUNCE = 400;

type NftQuote = {
  operationId: string,
  fee?: string,
  error?: any
};

export default function WalletCollectibleSendScreen(props: {params: {recipient: WalletRecipient, nft: WalletNftItem}}) {
  const wallet = useWallet();
  const store = wallet.store;
  const {recipient, nft} = props.params;
  const name = walletNftName(nft);
  const [comment, setComment] = createSignal('');
  const [quote, setQuote] = createSignal<NftQuote>();
  const [knownFee, setKnownFee] = createSignal<string>();
  const [busy, setBusy] = createSignal(false);
  let commentField: WalletCommentFieldHandle;
  let revision = 0, timer: number, disposed = false;

  const draft = (): WalletNftDraft => ({recipient, nft, comment: comment().trim() || undefined});

  // * every quote is a fresh emulation with its own operation: the send goes with the last one's
  const requote = () => {
    const current = ++revision;
    const operationId = crypto.randomUUID();
    setQuote(undefined);
    return quoteNftFee(store, draft(), operationId).then(
      (fee) => current === revision && !disposed && batch(() => {
        setQuote({operationId, fee});
        setKnownFee(fee);
      }),
      (error) => current === revision && !disposed && setQuote({operationId, error})
    );
  };

  createEffect(on(() => comment().trim(), () => {
    clearTimeout(timer);
    ++revision;
    setQuote(undefined);
    timer = window.setTimeout(requote, FEE_DEBOUNCE);
  }, {defer: true}));

  requote();
  onCleanup(() => {
    disposed = true;
    clearTimeout(timer);
  });

  const needed = createMemo(() => bigInt(NFT_TRANSFER_ATTACHED_NANOS).add(bigInt(knownFee() ?? '0')).toString());
  const insufficient = createMemo(() => {
    const balance = store.status().state?.balance;
    if(balance !== undefined && compareNanos(needed(), String(balance)) > 0) return true;
    const error = quote()?.error;
    return !!error && getWalletErrorLangKey(error) === 'Wallet.Error.Insufficient';
  });

  const refusal = createMemo((): LangPackKey => {
    const error = quote()?.error;
    return error && !insufficient() ? getWalletErrorLangKey(error) : undefined;
  });

  const blocked = () => insufficient() || refusal() === 'Wallet.Collectible.NotOwned';

  const tooLong = () => commentBytesLeft(comment()) < 0;

  const send = async() => {
    if(busy() || blocked()) return;
    if(tooLong()) {
      commentField?.refuse();
      return;
    }

    setBusy(true);
    try {
      // * nothing goes out without a fresh emulation that passed; one still waiting for the typing to stop is
      // * asked now, and the timer is dropped so it cannot supersede this one mid-send
      if(quote()?.fee === undefined) {
        clearTimeout(timer);
        await requote();
      }
      const quoted = quote();
      if(quoted?.fee === undefined || insufficient()) return;
      const pending = await submitNftTransfer(store, draft(), quoted.operationId);
      playWalletPendingRow(wallet, pending);
    } catch(err) {
      if(isUserCancel(err)) return;
      if((err as any)?.type === 'WALLET_KEY_MISSING') {
        wallet.router.push('restore', {});
        return;
      }

      toastWalletError(err);
      // A refused send consumes its operation ID. Quote again to give the next attempt a fresh one.
      if(!disposed) requote();
    } finally {
      if(!disposed) setBusy(false);
    }
  };

  return (
    <>
      <WalletHeader title="Wallet.Confirm.Title" back />
      <div class={styles.body}>
        <WalletCollectibleHeader item={nft} />

        <Section>
          <WalletRecipientRow recipient={recipient} />
          <WalletFeeRow fee={quote() ? quote().fee ?? '' : undefined} />
        </Section>

        <WalletCommentField
          value={comment()}
          onInput={setComment}
          onEnter={send}
          disabled={busy()}
          handleRef={(handle) => commentField = handle}
        />
        <Show when={comment().trim()}>
          <div class={styles.caption}>{i18n('WalletPublicCommentInfo')}</div>
        </Show>
        <Show when={insufficient()}>
          <div class={classNames(styles.caption, styles.captionError)} role="alert">
            {i18n('Wallet.Collectible.TopUpText', [formatGrams(needed(), 4)])}
          </div>
        </Show>
        <Show when={refusal()}>
          <div class={classNames(styles.caption, styles.captionError)} role="alert">{i18n(refusal())}</div>
        </Show>
      </div>
      <PopupElement.Footer>
        <Show
          when={insufficient()}
          fallback={
            <PopupElement.FooterButton
              langKey="WalletSendAmount"
              langArgs={[name]}
              disabled={busy() || !quote() || blocked() || tooLong()}
              callback={() => {
                send();
                return false;
              }}
            />
          }
        >
          <PopupElement.FooterButton
            langKey="WalletTopUp"
            callback={() => {
              wallet.router.push('receive');
              return false;
            }}
          />
        </Show>
      </PopupElement.Footer>
    </>
  );
}
