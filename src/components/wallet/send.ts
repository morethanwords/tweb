/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import bigInt from 'big-integer';
import rootScope from '@lib/rootScope';
import type {FormatterArguments, LangPackKey} from '@lib/langPack';
import type {InputCheckPasswordSRP, WalletNftItem} from '@layer';
import {toastNew} from '@components/toast';
import {NFT_TRANSFER_ATTACHED_NANOS, walletError, WalletNftSendParams, WalletSendOutcome} from '@lib/wallet/walletSession';
import type {WalletDeviceMode} from '@lib/wallet/walletSession';
import type {WalletSubmissionAnswer} from '@lib/wallet/engineHost';
import type {WalletPendingTransfer, WalletStore} from '@components/wallet/store';
import type {WalletContextValue} from '@components/wallet/context';
import {compareNanos, shortAddress, walletNftName} from '@components/wallet/format';
import pause from '@helpers/schedulers/pause';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export type WalletRecipient = {
  address: string,
  bounce: boolean,
  userId?: UserId,
  publicKey?: Uint8Array,
  domain?: string
};

export type WalletSendDraft = {
  recipient: WalletRecipient,
  nanograms: string,
  comment?: string,
  encryptComment?: boolean,
  expiresAt?: number,
  gasless?: boolean,
  sendAll?: boolean,
  fee?: string
};

export const COMMENT_MAX_BYTES = 960;
export const COMMENT_WARN_BYTES = 50;

export function commentBytes(comment: string) {
  return new TextEncoder().encode(comment).length;
}

export function commentBytesLeft(comment: string) {
  return COMMENT_MAX_BYTES - commentBytes(comment.trim());
}

export function getDeliveredNanos(draft: Pick<WalletSendDraft, 'nanograms' | 'sendAll' | 'fee'>) {
  if(!draft.sendAll || !draft.fee) {
    return draft.nanograms;
  }

  const rest = bigInt(draft.nanograms).subtract(bigInt(draft.fee));
  return rest.isNegative() ? '0' : rest.toString();
}

/**
 * Whether `recipient` can read a private comment (tdesktop: private by default, public where no key can be found).
 * A check that could not be made (the chain did not answer) says yes: the engine looks the key up again when it
 * encrypts, and a comment it cannot encrypt is refused, never sent unreadable
 */
export function canEncryptCommentTo(store: WalletStore, recipient: WalletRecipient): Promise<boolean> {
  return store.session.canEncryptCommentFor(store.status(), recipient.address, recipient.publicKey).catch(() => true);
}

export const COMMENT_PRIVACY_TIMEOUT = 10e3;

/**
 * What a send with a comment meant to be private waits for while `check` (canEncryptCommentTo) is out: a check that
 * hangs is one that could not be made — private, the engine looks the key up itself
 */
export function waitForCommentPrivacy(check: Promise<boolean>): Promise<boolean> {
  return Promise.race([check, pause(COMMENT_PRIVACY_TIMEOUT).then(() => true)]);
}

export function truncateToBytes(text: string, bytes: number) {
  let out = '';
  for(const char of text) {
    if(commentBytes(out + char) > bytes) break;
    out += char;
  }

  return out;
}

const WALLET_PASSWORD_PROMPT = {shakeOnWrongPassword: true, rejectOtherErrors: true, retryWithoutPassword: true};

export async function ensureWalletKey(
  store: WalletStore,
  passwordDescription: LangPackKey = 'Wallet.Restore.BackupText',
  stillWanted: () => boolean = store.isOpen
): Promise<void> {
  const status = store.status();
  const session = store.session;
  const parked = await store.refreshParked();
  if(parked.wallets.length) {
    if(!session.ui?.resolveConflict) {
      throw walletError('WALLET_CONFLICT');
    }

    await session.ui.resolveConflict();
    return ensureWalletKey(store, passwordDescription, stillWanted);
  }

  let mode = await session.getDeviceMode(status);
  if(mode === 'full') {
    return;
  }

  if(mode === 'notRestorable') {
    throw walletError('WALLET_KEY_MISSING');
  }

  if(mode !== 'restorable') {
    throw walletError('WALLET_NOT_READY');
  }

  const {passwordPopup} = await import('@components/popups/password');
  const words = await session.fetchPhraseFromBackup((exportWith) => !stillWanted() ? Promise.reject('closed') : passwordPopup({
    titleLangKey: 'TwoStepVerification',
    descriptionLangKey: passwordDescription,
    button: {langKey: 'WalletContinue'},
    callback: exportWith,
    ...WALLET_PASSWORD_PROMPT
  }));

  try {
    await session.restoreFromWords(words, status).finally(() => words.fill(''));
  } catch(err) {
    if((err as any)?.type !== 'WALLET_PHRASE_OUTDATED') throw err;
    // * the backup keeps the phrase from before a key update: only the words themselves lead further
    const {showWalletError} = await import('@components/wallet/alerts');
    await showWalletError(err, 'Wallet.Restore.ErrorTitle');
    throw Object.assign(walletError('WALLET_KEY_MISSING'), {handled: true});
  }

  mode = await store.refreshDeviceMode();
  if(mode !== 'full') {
    throw walletError('WALLET_KEY_MISSING');
  }
}

/**
 * The key comes onto the device before a send is set up, not once it is typed (iOS WalletScreen.openSend, Android
 * makeSureSecretPhraseBackedUpLocally): a device that only views the wallet restores it from Telegram's backup, the
 * 2FA password asked for; one with no backup to restore from goes to typing the phrase. True when the send may go
 * on; a device whose state is not known yet goes on too, and the send finds out itself.
 */
export async function prepareWalletSendKey(wallet: WalletContextValue): Promise<boolean> {
  const store = wallet.store;
  if(await store.refreshDeviceMode().catch((): WalletDeviceMode => 'unknown') === 'full') {
    return true;
  }

  const stillWanted = () => wallet.shown() && store.isOpen();
  if(!stillWanted()) {
    return false;
  }

  try {
    await ensureWalletKey(store, undefined, stillWanted);
    return true;
  } catch(err) {
    const type = (err as any)?.type;
    if(type === 'WALLET_NOT_READY') return true;
    if(type === 'WALLET_KEY_MISSING') {
      wallet.router.push('restore');
    } else if(!isUserCancel(err)) {
      import('@components/wallet/alerts').then(({showWalletError}) => showWalletError(err, 'Wallet.Restore.ErrorTitle'));
    }

    return false;
  }
}

export async function openWalletRecipientChat(wallet: WalletContextValue, peerId: PeerId) {
  wallet.close();
  const appImManager = hotReloadGuard.appImManager;
  await appImManager.setInnerPeer({peerId});
  const chat = appImManager.chat;
  if(chat?.peerId !== peerId) return;
  await chat.setPeerPromise?.catch(() => {});
  if(appImManager.chat === chat) chat.bubbles.onGoDownClick();
}

export async function withWalletPassword<T>(description: LangPackKey, action: (password?: InputCheckPasswordSRP) => Promise<T>): Promise<T> {
  const state = await rootScope.managers.passwordManager.getState();
  if(!state.pFlags.has_password) {
    return action();
  }

  const {passwordPopup} = await import('@components/popups/password');
  return passwordPopup({
    titleLangKey: 'TwoStepVerification',
    descriptionLangKey: description,
    button: {langKey: 'WalletContinue'},
    callback: action,
    ...WALLET_PASSWORD_PROMPT
  });
}

export async function isGaslessEligible(store: WalletStore, draft: WalletSendDraft) {
  return (await loadGaslessRule(store, draft.recipient))(draft.nanograms);
}

export async function loadGaslessRule(store: WalletStore, recipient: WalletRecipient): Promise<(nanograms: string) => boolean> {
  const never = () => false;
  try {
    const info = await rootScope.managers.appWalletManager.getGaslessInfo();
    if(!info?.available || info.left <= 0 || !+info.min_amount || !info.relayer_address) {
      return never;
    }

    const config = store.config();
    let min = config.minNanos;
    for(const value of [config.gaslessMinNanos, String(info.min_amount)]) {
      if(compareNanos(value, min) > 0) min = value;
    }

    const own = store.status().state?.address;
    if(own && await store.session.isSameAddress(own, recipient.address)) {
      return never;
    }

    return (nanograms) => compareNanos(nanograms, min) >= 0;
  } catch(err) {
    return never;
  }
}

export async function quoteFee(store: WalletStore, draft: WalletSendDraft) {
  const status = store.status();
  // The engine allows one preview at a time, so discard the previous one before requesting another.
  await store.session.cancelPreview(status);
  const preview = await store.session.previewSend(status, {
    destination: draft.recipient.address,
    bounce: draft.recipient.bounce,
    nanograms: draft.nanograms,
    sendAll: draft.sendAll,
    comment: draft.comment,
    encryptComment: draft.encryptComment,
    expiresAt: draft.expiresAt
  });

  return preview.emulation.walletFeesNanograms;
}

/**
 * A refusal, or a send that never left, throws; a transfer the server took, or may have taken, gives its answer. One
 * whose outcome is unknown (`submissionUnknown`) is no error: it shows as sending until the engine's journal settles
 * it, and nothing invites a resend meanwhile.
 */
function settleSendOutcome(outcome: WalletSendOutcome) {
  const answer = outcome.answer;
  if(answer?.outcome === 'rejected') {
    throw walletError(answer.error);
  }

  const phase = outcome.result.phase;
  if(answer?.outcome !== 'accepted' && (phase === 'failed' || phase === 'cancelled' || phase === 'expired')) {
    throw walletError('WALLET_TRANSFER_SEND_FAILED');
  }

  return answer;
}

/**
 * The "Sending" row a transfer gets in the history. The server's answer may come after the engine stopped waiting:
 * `onAnswer` settles the row then, or, before the row exists, keeps the answer for `add`.
 */
function createPendingRow(store: WalletStore) {
  let pending: WalletPendingTransfer | undefined, lateAnswer: WalletSubmissionAnswer | undefined;
  return {
    onAnswer: (answer: WalletSubmissionAnswer) => {
      if(!pending) {
        lateAnswer = answer;
        return;
      }

      if(answer.outcome === 'accepted') store.pending.update(pending.id, {msgHash: answer.sent.msgHash});
      else if(answer.outcome === 'rejected') store.pending.update(pending.id, {failed: true});
    },
    add: (
      outcome: WalletSendOutcome,
      answer: WalletSubmissionAnswer | undefined,
      fields: Pick<WalletPendingTransfer, 'nanograms' | 'userId' | 'address' | 'comment' | 'gasless' | 'sendAll' | 'nft'>
    ) => {
      const settled = answer || lateAnswer;
      const transfer: WalletPendingTransfer = {
        ...fields,
        id: outcome.result.operationId,
        date: Date.now(),
        msgHash: settled?.outcome === 'accepted' ? settled.sent.msgHash : undefined,
        failed: settled?.outcome === 'rejected' || undefined,
        draftRandomId: outcome.draftRandomId
      };
      store.pending.add(pending = transfer);
      return {pending: transfer, accepted: settled?.outcome === 'accepted'};
    }
  };
}

export async function submitWalletTransfer(store: WalletStore, draft: WalletSendDraft): Promise<WalletPendingTransfer> {
  if(draft.comment && commentBytesLeft(draft.comment) < 0) {
    throw walletError(draft.encryptComment ? 'WALLET_COMMENT_TOO_LONG' : 'WALLET_PUBLIC_COMMENT_TOO_LONG');
  }

  await ensureWalletKey(store);
  const status = store.status();
  // A send-all operation takes the live balance. Refuse it if that differs from the amount the user approved.
  if(draft.sendAll && compareNanos(status.state?.balance ?? '0', draft.nanograms) !== 0) {
    throw walletError('WALLET_TRANSFER_SEND_FAILED');
  }

  const gasless = !draft.sendAll && (draft.gasless ?? await isGaslessEligible(store, draft));
  const nanograms = getDeliveredNanos(draft);
  const row = createPendingRow(store);
  const outcome = await store.session.send(status, {
    destination: draft.recipient.address,
    bounce: draft.recipient.bounce,
    nanograms,
    sendAll: draft.sendAll,
    comment: draft.comment,
    encryptComment: draft.encryptComment,
    expiresAt: draft.expiresAt,
    recipientPublicKey: draft.recipient.publicKey,
    userId: draft.recipient.userId,
    gasless,
    onAnswer: row.onAnswer
  });

  const answer = settleSendOutcome(outcome);
  const {pending} = row.add(outcome, answer, {
    nanograms,
    userId: draft.recipient.userId,
    address: draft.recipient.address,
    comment: draft.comment,
    gasless: gasless || undefined,
    sendAll: draft.sendAll || undefined
  });

  if(answer?.outcome === 'accepted') {
    toastNew({langPackKey: 'Wallet.Sent', langPackArguments: [shortAddress(draft.recipient.address)]});
  } else if(!answer && outcome.result.phase === 'submissionUnknown') {
    showTransferAlert('Wallet.Transfer.PendingTitle', 'Wallet.Transfer.PendingText');
  }

  return pending;
}

export type WalletNftDraft = {
  recipient: WalletRecipient,
  nft: WalletNftItem,
  comment?: string
};

function nftSendParams(draft: WalletNftDraft, operationId: string): WalletNftSendParams {
  return {
    operationId,
    nftAddress: draft.nft.address,
    destination: draft.recipient.address,
    bounce: draft.recipient.bounce,
    comment: draft.comment,
    userId: draft.recipient.userId
  };
}

export async function quoteNftFee(store: WalletStore, draft: WalletNftDraft, operationId: string) {
  const status = store.status();
  await store.session.cancelPreview(status);
  const preview = await store.session.previewNftTransfer(status, nftSendParams(draft, operationId));
  return preview.emulation.traceFeesNanograms;
}

export async function submitNftTransfer(store: WalletStore, draft: WalletNftDraft, operationId: string): Promise<WalletPendingTransfer> {
  await ensureWalletKey(store);
  const row = createPendingRow(store);
  let returned = false, accepted = false;
  const onAccepted = () => {
    if(accepted) return;
    accepted = true;
    store.nfts.remove(draft.nft.address);
    store.history.refreshHead();
    toastNew({
      langPackKey: 'Wallet.Collectible.Sent',
      langPackArguments: [walletNftName(draft.nft), draft.recipient.domain || shortAddress(draft.recipient.address)]
    });
  };

  const outcome = await store.session.sendNft(store.status(), {
    ...nftSendParams(draft, operationId),
    onAnswer: (answer) => {
      row.onAnswer(answer);
      if(returned && answer.outcome === 'accepted') onAccepted();
    }
  });

  returned = true;
  const {pending, accepted: settled} = row.add(outcome, settleSendOutcome(outcome), {
    nanograms: NFT_TRANSFER_ATTACHED_NANOS,
    userId: draft.recipient.userId,
    address: draft.recipient.address,
    comment: draft.comment,
    nft: draft.nft
  });

  if(settled) {
    onAccepted();
  }

  return pending;
}

export function getWalletErrorLangKey(error: any) {
  let type = getCommentErrorType(error) || error?.type || error?.message || '';
  if(/insufficient wallet balance/i.test(type)) type = 'WALLET_INSUFFICIENT';
  else if(/previous submission outcome is unresolved|submission outcome is unknown|already in progress/i.test(type)) type = 'WALLET_SEND_IN_PROGRESS';
  // The engine reports 'NFT transfer is unavailable' for both ownership failures and state lookup failures. The lookup failure can be retried.
  else if(/NFT transfer is unavailable/i.test(type) && !/failed to load fresh NFT state/i.test(type)) type = 'WALLET_NFT_UNAVAILABLE';
  else if(/NFT transfer emulation was rejected/i.test(type)) type = 'WALLET_TRANSFER_SEND_FAILED';
  switch(type) {
    case 'WALLET_NFT_UNAVAILABLE': return 'Wallet.Collectible.NotOwned';
    case 'WALLET_NFT_OWN_WALLET': return 'Wallet.Collectible.OwnWallet';
    case 'WALLET_CONFLICT': return 'Wallet.Conflict.Bar';
    case 'WALLET_SEND_IN_PROGRESS': return 'Wallet.Error.InProgress';
    case 'WALLET_INSUFFICIENT': return 'Wallet.Error.Insufficient';
    case 'WALLET_KEY_MISMATCH': return 'Wallet.Error.KeyChanged';
    case 'ROTATION_PENDING':
    case 'WALLET_ROTATION_NOT_FOUND': return 'Wallet.Backup.KeyChanging';
    case 'WALLET_PHRASE_OUTDATED': return 'Wallet.Restore.Outdated';
    case 'WALLET_PHRASE_OTHER_WALLET': return 'WalletWrongSecretPhraseInfo';
    case 'WALLET_PHRASE_FOREIGN': return 'Wallet.Restore.Foreign';
    case 'WALLET_PHRASE_INVALID': return 'Wallet.Restore.Invalid';
    case 'WALLET_USER_UNAVAILABLE': return 'WalletRecipientUnavailable';
    case 'WALLET_NAME_NOT_FOUND': return 'Wallet.Error.NameNotFound';
    case 'WALLET_LINK_EXPIRED': return 'Wallet.Error.LinkExpired';
    case 'WALLET_LINK_INVALID': return 'Link.Invalid';
    case 'WALLET_ADDRESS_INVALID':
    case 'WALLET_LINK_UNSUPPORTED': return 'Wallet.Error.InvalidAddress';
    case 'WALLET_TRANSFER_SEND_FAILED':
    case 'WALLET_TRANSFER_DATA_INVALID': return 'Wallet.Error.SendFailed';
    case 'WALLET_COMMENT_TOO_LONG': return 'Wallet.Transfer.CommentTooLongText';
    case 'WALLET_PUBLIC_COMMENT_TOO_LONG': return 'Wallet.Transfer.PublicCommentTooLongText';
    case 'WALLET_COMMENT_UNAVAILABLE': return 'Wallet.Transfer.CommentEncryptionUnavailable';
    case 'WALLET_COMMENT_ENCRYPTION_FAILED': return 'Wallet.Transfer.CommentEncryptionErrorText';
    default: return 'Wallet.Error.Generic';
  }
}

function getCommentErrorType(error: any) {
  const type: string = error?.type || error?.message || '';
  if(type === 'WALLET_COMMENT_TOO_LONG' || /encrypted comment exceeds/i.test(type)) return 'WALLET_COMMENT_TOO_LONG';
  if(type === 'WALLET_PUBLIC_COMMENT_TOO_LONG') return type;
  if(/^encrypted comment is unavailable/i.test(type)) return 'WALLET_COMMENT_UNAVAILABLE';
  if(/encrypted comment|recipient public key|peer Ed25519 public key/i.test(type)) return 'WALLET_COMMENT_ENCRYPTION_FAILED';
}

function showTransferAlert(title: LangPackKey, text: LangPackKey) {
  import('@components/wallet/alerts').then(({showWalletAlert}) => showWalletAlert({title, text}));
}

export function showWalletSendError(error: any) {
  switch(getCommentErrorType(error)) {
    case 'WALLET_COMMENT_TOO_LONG':
      showTransferAlert('Wallet.Transfer.CommentTooLongTitle', 'Wallet.Transfer.CommentTooLongText');
      return;
    case 'WALLET_PUBLIC_COMMENT_TOO_LONG':
      showTransferAlert('Wallet.Transfer.CommentTooLongTitle', 'Wallet.Transfer.PublicCommentTooLongText');
      return;
    case 'WALLET_COMMENT_UNAVAILABLE':
      showTransferAlert('Wallet.Transfer.CommentEncryptionErrorTitle', 'Wallet.Transfer.CommentEncryptionUnavailable');
      return;
    case 'WALLET_COMMENT_ENCRYPTION_FAILED':
      showTransferAlert('Wallet.Transfer.CommentEncryptionErrorTitle', 'Wallet.Transfer.CommentEncryptionErrorText');
      return;
  }

  toastWalletError(error);
}

const TOO_FRESH_REGEXP = /^(?:PASSWORD|SESSION)_TOO_FRESH_(\d+)$/;

async function loadTooFreshText() {
  const [{default: formatDuration}, {wrapFormattedDuration}] = await Promise.all([
    import('@helpers/formatDuration'),
    import('@components/wrappers/wrapDuration')
  ]);

  return (error: any): [LangPackKey, FormatterArguments] | undefined => {
    const match = String(error?.type || '').match(TOO_FRESH_REGEXP);
    return match ? ['Wallet.Error.TooFresh', [wrapFormattedDuration(formatDuration(+match[1]), true)]] : undefined;
  };
}

export async function toastWalletError(error: any) {
  if(TOO_FRESH_REGEXP.test(String(error?.type || ''))) {
    const text = (await loadTooFreshText())(error);
    if(text) {
      const [langPackKey, langPackArguments] = text;
      toastNew({langPackKey, langPackArguments});
      return;
    }
  }

  toastNew({langPackKey: getWalletErrorLangKey(error)});
}

export function isUserCancel(error: any) {
  return !error || error === 'canceled' || error === 'closed' || error?.message === 'WALLET_VAULT_LOCKED';
}

