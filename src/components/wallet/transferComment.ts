/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {Message, MessageAction, MessageEntity, WalletTransaction} from '@layer';
import type {WalletStatus} from '@appManagers/appWalletManager';
import rootScope from '@lib/rootScope';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import base64ToBytes from '@helpers/string/base64ToBytes';
import noop from '@helpers/noop';

type GramTransfer = MessageAction.messageActionGramTransfer;

const COVER_PAYLOAD_OVERHEAD = 64;
const COVER_MIN = 8;
const COVER_MAX = 128;

/**
 * How many letters cover an encrypted comment: about as many as its payload may hold
 */
export function encryptedCommentCoverLength(payload: string) {
  let size = 0;
  try {
    size = base64ToBytes(payload).length;
  } catch(err) {}
  return Math.min(COVER_MAX, Math.max(COVER_MIN, size - COVER_PAYLOAD_OVERHEAD));
}

/**
 * A comment under its spoiler: the text itself, or as many hidden letters as an encrypted one may hold
 */
export function wrapCommentCover(text: string, textColor?: string) {
  const entities: MessageEntity[] = [{_: 'messageEntitySpoiler', offset: 0, length: text.length}];
  return wrapRichText(text, {entities, noTextFormat: true, textColor});
}

/**
 * The wallet's key could not be had for a comment (restoring it failed), as opposed to the comment not decrypting
 */
export class WalletCommentKeyError {
  constructor(public error: any) {}
}

/**
 * Why a comment did not open, in the app's alert (iOS): the key that could not be restored, with another try, or the
 * comment itself
 */
export async function showCommentDecryptError(error: any, retry: () => void) {
  const [{showWalletAlert}, {getWalletErrorLangKey}] = await Promise.all([
    import('@components/wallet/alerts'),
    import('@components/wallet/send')
  ]);

  if(error instanceof WalletCommentKeyError) {
    showWalletAlert({title: 'Wallet.Details.RestoreErrorTitle', text: getWalletErrorLangKey(error.error)}, {
      actions: [{langKey: 'Wallet.Retry', callback: retry}]
    });
  } else {
    showWalletAlert({title: 'Wallet.Details.DecryptErrorTitle', text: 'Wallet.Details.DecryptErrorText'});
  }
}

/**
 * What opening a chat's comment needs before the key: the wallet's state, its session, and whether this device holds
 * the key. All of one account, the one the tab shows as it starts; nothing once the tab has switched away from it (a
 * session made then would be bound to the next account), and `accountSession` says whether it is over later. Ahead of
 * a press (`ahead`) the key is only looked at: a key update to settle first leaves that to the press
 */
async function loadCommentSession(ahead = false) {
  const accountSession = getAccountSession();
  const managers = bindManagersToSession(rootScope.managers);
  const userId = rootScope.myId.toUserId();
  // * a press asks again what a failed lookup left for a while (one ahead of it, say): the key is not taken for missing
  // * on an answer that did not come
  const getStatus = async() => {
    const status = await managers.appWalletManager.getStatus();
    return !ahead && status.presence === 'error' ? managers.appWalletManager.getStatus(true) : status;
  };

  let loaded: [typeof import('@lib/wallet/walletSession'), typeof import('@components/wallet/vaultPrompts'), WalletStatus];
  try {
    loaded = await Promise.all([
      import('@lib/wallet/walletSession'),
      import('@components/wallet/vaultPrompts'),
      getStatus()
    ]);
  } catch(err) {
    // * an answer dropped by the switch to another account is no failure to tell of
    if(isSessionLeaving(accountSession)) return;
    throw err;
  }

  if(isSessionLeaving(accountSession)) return;
  const [{default: WalletSession, warmWalletEngine}, {default: createWalletSessionUi}, status] = loaded;
  const session = WalletSession.get(userId);
  const holdsKey = ahead ?
    await session.holdsSettledKey(status) :
    status.presence === 'ready' && (await session.getDeviceMode(status)) === 'full';
  if(isSessionLeaving(accountSession)) return;
  return {session, status, holdsKey, accountSession, managers, createWalletSessionUi, warmWalletEngine};
}

/**
 * The wallet's client made ahead on a device that holds the key, so that opening a comment waits for the key alone:
 * at once, or once the page is idle (`warmWalletEngine`), then of the wallet's state as it is by that time. Only of a
 * key with nothing to settle, never in place of a client in use (WalletSession.prepareClient), and not for an account
 * the tab has switched away from.
 */
function prepareCommentClient(later: boolean) {
  loadCommentSession(true).then((loaded) => {
    if(!loaded?.holdsKey) return;
    const {session, status, accountSession, managers, warmWalletEngine} = loaded;
    const wanted = () => !isSessionLeaving(accountSession);
    if(!later) return session.prepareClient(status, wanted);
    warmWalletEngine(async() => {
      if(!wanted()) return;
      await session.prepareClient(await managers.appWalletManager.getStatus(), wanted);
    });
  }).catch(noop);
}

/**
 * Gets a chat's comment ready to open as a pointer comes over its cover or presses it: the wallet's state is asked for
 * and the engine loaded (megabytes of WebAssembly), so that the click waits for the key alone. Nothing secret is read.
 */
export function prepareTransferComment() {
  prepareCommentClient(false);
}

/**
 * the account session a private comment stayed in sight in: what opening one needs is on its way there, or not wanted
 * (no key on this device) - another account the tab switches to has a sighting of its own
 */
let commentSightedIn: ReturnType<typeof getAccountSession>;

export function isTransferCommentSighted() {
  return commentSightedIn === getAccountSession();
}

/**
 * The first private comment that stays in sight in an account's session gets it ready, once the page is idle and
 * only on a device that holds the key — the one the comment is opened with: the engine is loaded ahead of the click
 * (warmWalletEngine), and the account's client made
 */
export function prepareTransferCommentInSight() {
  if(isTransferCommentSighted()) return;
  commentSightedIn = getAccountSession();
  prepareCommentClient(true);
}

/**
 * Decrypts the comment of a chat's transfer with the wallet's key. When this device has no key, the wallet window
 * opens on the transfer instead, restores the key there and shows the comment: nothing comes back then, nor when the
 * tab has switched to another account meanwhile.
 */
export async function decryptTransferComment(message: Message.messageService, out: boolean): Promise<string> {
  const transfer = message.action as GramTransfer;
  const loaded = await loadCommentSession();
  if(!loaded) return;
  const {session, status, holdsKey, createWalletSessionUi} = loaded;
  if(!holdsKey) {
    const {default: showWalletPopup} = await import('@components/wallet');
    showWalletPopup(transfer.transaction_id ? {transactionId: transfer.transaction_id} : {});
    return;
  }

  session.ui ??= createWalletSessionUi();
  const transaction = {
    _: 'walletTransaction',
    pFlags: {comment_encrypted: true, incoming: out ? undefined : true},
    comment: transfer.comment,
    peer: {_: 'walletTransactionPeerAddress', address: transfer.peer_address}
  } as any as WalletTransaction;
  return session.decryptComment(status, transaction, status.state.address);
}
