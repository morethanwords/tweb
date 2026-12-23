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

export function encryptedCommentCoverLength(payload: string) {
  let size = 0;
  try {
    size = base64ToBytes(payload).length;
  } catch(err) {}
  return Math.min(COVER_MAX, Math.max(COVER_MIN, size - COVER_PAYLOAD_OVERHEAD));
}

export function wrapCommentCover(text: string, textColor?: string) {
  const entities: MessageEntity[] = [{_: 'messageEntitySpoiler', offset: 0, length: text.length}];
  return wrapRichText(text, {entities, noTextFormat: true, textColor});
}

export class WalletCommentKeyError {
  constructor(public error: any) {}
}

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

async function loadCommentSession(ahead = false) {
  const accountSession = getAccountSession();
  const managers = bindManagersToSession(rootScope.managers);
  const userId = rootScope.myId.toUserId();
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
    if(isSessionLeaving(accountSession)) return;
    throw err;
  }

  // The lookup crosses an async boundary. Stop here if the account was left before creating or accessing its wallet session.
  if(isSessionLeaving(accountSession)) return;
  const [{default: WalletSession, warmWalletEngine}, {default: createWalletSessionUi}, status] = loaded;
  const session = WalletSession.get(userId);
  const holdsKey = ahead ?
    await session.holdsSettledKey(status) :
    status.presence === 'ready' && (await session.getDeviceMode(status)) === 'full';
  if(isSessionLeaving(accountSession)) return;
  return {session, status, holdsKey, accountSession, managers, createWalletSessionUi, warmWalletEngine};
}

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

export function prepareTransferComment() {
  prepareCommentClient(false);
}

let commentSightedIn: ReturnType<typeof getAccountSession>;

export function isTransferCommentSighted() {
  return commentSightedIn === getAccountSession();
}

export function prepareTransferCommentInSight() {
  if(isTransferCommentSighted()) return;
  commentSightedIn = getAccountSession();
  prepareCommentClient(true);
}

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
