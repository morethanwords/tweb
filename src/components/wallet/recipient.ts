/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import rootScope from '@lib/rootScope';
import {parseNanotonFromDecimal} from '@helpers/paymentsWrapCurrencyAmount';
import {walletError} from '@lib/wallet/walletSession';
import type {WalletStore} from '@components/wallet/store';
import {COMMENT_MAX_BYTES, truncateToBytes, type WalletRecipient} from '@components/wallet/send';

export type WalletRecipientInput =
  | {kind: 'link', value: string}
  | {kind: 'address', value: string}
  | {kind: 'domain', value: string}
  | {kind: 'search', value: string};

const DOMAIN_RE = /^(?:[a-z0-9_-]+\.)+(?:ton|t\.me)$/i;
const MAX_DOMAIN_LENGTH = 126;
const ADDRESS_RE = /^(?:-?\d+:[0-9a-f]{64}|[A-Za-z0-9_\-+/]{48})$/i;

export function classifyRecipientInput(text: string): WalletRecipientInput {
  const value = text.trim();
  if(/^ton:\/\//i.test(value)) return {kind: 'link', value};
  if(ADDRESS_RE.test(value)) return {kind: 'address', value};
  if(value.length <= MAX_DOMAIN_LENGTH && DOMAIN_RE.test(value)) return {kind: 'domain', value: value.toLowerCase()};
  return {kind: 'search', value};
}

export async function resolveUserRecipient(store: WalletStore, userId: UserId): Promise<WalletRecipient> {
  const managers = store.managers;
  if(!(await managers.appUsersManager.isRegularUser(userId)) || userId === rootScope.myId.toUserId()) {
    throw walletError('WALLET_USER_UNAVAILABLE');
  }

  // * a send asks the server afresh, never a cached answer: a user who replaced their wallet gets it at the new one
  // * (tdesktop forceResolve)
  const result = await managers.appWalletManager.getUserAddress(userId, true);
  return {
    address: await store.session.friendlyAddress(result.address, false),
    bounce: false,
    userId,
    publicKey: result.public_key
  };
}

export async function resolveAddressRecipient(store: WalletStore, address: string, domain?: string): Promise<WalletRecipient> {
  const engine = await store.session.getEngine();
  let info;
  try {
    info = await engine.parseTonAddress(address);
  } catch(err) {
    throw walletError('WALLET_ADDRESS_INVALID');
  }

  if(info.format.kind === 'userFriendly' && info.format.testnet) {
    throw walletError('WALLET_ADDRESS_INVALID');
  }

  // A raw address carries no bounce flag or contract type, so use the bounceable default for unknown contracts.
  let bounce = info.format.kind === 'userFriendly' ? info.format.bounceable : true;
  let userId: UserId | undefined, publicKey: Uint8Array | undefined;
  try {
    const owner = await store.managers.appWalletManager.getAddressOwner(info.raw);
    if(owner?.user_id && owner.user_id.toUserId() !== rootScope.myId.toUserId()) {
      userId = owner.user_id.toUserId();
      publicKey = owner.public_key;
      bounce = false;
    }
  } catch(err) {}

  return {
    address: await engine.convertTonAddress(info.raw, {kind: 'userFriendly', bounceable: bounce, testnet: false}),
    bounce,
    userId,
    publicKey,
    domain
  };
}

export async function resolveDomainRecipient(store: WalletStore, name: string): Promise<WalletRecipient> {
  const client = await store.session.getClient(store.status());
  const address = await client.resolveDns(name);
  if(!address) {
    throw walletError('WALLET_NAME_NOT_FOUND');
  }

  return resolveAddressRecipient(store, address, name);
}

export type WalletTransferLink = {
  recipient: WalletRecipient,
  nanograms?: string,
  comment?: string,
  /** a link's comment goes as it is written: an exchange reads its deposit memo, an encrypted one it cannot (iOS,
   * Android) — unless the link asks for it to be private */
  publicComment?: boolean,
  expiresAt?: number
};

export async function resolveRecipientInput(store: WalletStore, input: WalletRecipientInput): Promise<WalletTransferLink> {
  switch(input.kind) {
    case 'link': return resolveTransferLink(store, input.value);
    case 'domain': return {recipient: await resolveDomainRecipient(store, input.value)};
    case 'address': return {recipient: await resolveAddressRecipient(store, input.value)};
    default: throw walletError('WALLET_ADDRESS_INVALID');
  }
}

/** `ton://transfer/<address>?amount=&text=&exp=`: Gram transfers only. A link with a message body of its own (`bin=`) is refused: the body may do anything the destination contract does on the wallet's word. */
export async function resolveTransferLink(store: WalletStore, link: string): Promise<WalletTransferLink> {
  const engine = await store.session.getEngine();
  let parsed;
  try {
    parsed = await engine.parseTonTransferLink(link);
  } catch(err) {
    throw walletError('WALLET_ADDRESS_INVALID');
  }

  if(parsed.asset.kind !== 'gram' || parsed.payload.kind === 'boc') {
    throw walletError('WALLET_LINK_UNSUPPORTED');
  }

  const expiresAt = parsed.expiration.kind === 'exact' && parsed.expiration.unixTimestamp <= BigInt(Number.MAX_SAFE_INTEGER) ?
    Number(parsed.expiration.unixTimestamp) :
    undefined;
  if(expiresAt !== undefined && expiresAt * 1000 < Date.now()) {
    throw walletError('WALLET_LINK_EXPIRED');
  }

  return {
    recipient: await resolveAddressRecipient(store, parsed.recipient),
    nanograms: parsed.amount,
    ...linkComment(parsed.payload.kind === 'text' ? parsed.payload.text : undefined),
    expiresAt
  };
}

export async function getRecentRecipients(store: WalletStore): Promise<PeerId[]> {
  const managers = store.managers;
  const out: PeerId[] = [];
  const add = (peerId: PeerId) => {
    if(peerId && !out.includes(peerId) && peerId !== rootScope.myId) out.push(peerId);
  };

  // * as the history shows them: whoever only sent a transfer it hides would come with no row to say why
  const transactions = store.history.visible();
  transactions.filter((transaction) => !transaction.pFlags.incoming).forEach((transaction) => {
    if(transaction.peer._ === 'walletTransactionPeerUser') add(transaction.peer.user_id.toPeerId(false));
  });
  transactions.forEach((transaction) => {
    if(transaction.peer._ === 'walletTransactionPeerUser') add(transaction.peer.user_id.toPeerId(false));
  });

  try {
    const topPeers = await managers.appUsersManager.getTopPeers('correspondents');
    topPeers.forEach((topPeer) => topPeer.id.isUser() && add(topPeer.id));
  } catch(err) {}

  const regular = await Promise.all(out.map((peerId) => managers.appUsersManager.isRegularUser(peerId.toUserId())));
  return out.filter((_, index) => regular[index]).slice(0, 30);
}


export type WalletSendRequest = {
  userId?: UserId,
  to?: string,
  amount?: string,
  comment?: string,
  encrypted?: boolean,
  tonLink?: string
};

const LINK_AMOUNT_REGEXP = /^\d+(\.\d{1,9})?$/;

function linkComment(comment: string | undefined, encrypted?: boolean): Pick<WalletTransferLink, 'comment' | 'publicComment'> {
  return comment ? {comment: truncateToBytes(comment, COMMENT_MAX_BYTES), publicComment: !encrypted} : {};
}

export async function resolveSendRequest(store: WalletStore, request: WalletSendRequest): Promise<WalletTransferLink> {
  if(request.tonLink) {
    return resolveTransferLink(store, request.tonLink);
  }

  if(request.userId) {
    return {recipient: await resolveUserRecipient(store, request.userId)};
  }

  const to = request.to?.trim();
  if(!to) {
    throw walletError('WALLET_ADDRESS_INVALID');
  }

  let nanograms: string | undefined;
  if(request.amount !== undefined) {
    nanograms = LINK_AMOUNT_REGEXP.test(request.amount) ? parseNanotonFromDecimal(request.amount).toString() : '0';
    if(!(+nanograms > 0)) {
      throw walletError('WALLET_LINK_INVALID');
    }
  }

  const input = classifyRecipientInput(to);
  let recipient: WalletRecipient;
  if(input.kind === 'link') {
    return resolveTransferLink(store, input.value);
  } else if(input.kind !== 'search') {
    recipient = (await resolveRecipientInput(store, input)).recipient;
  } else {
    const user = await store.managers.appUsersManager.resolveUserByUsername(to.replace(/^@/, ''), true);
    if(!user) {
      throw walletError('WALLET_USER_UNAVAILABLE');
    }

    recipient = await resolveUserRecipient(store, user.id.toUserId());
  }

  return {
    recipient,
    nanograms,
    ...linkComment(request.comment, request.encrypted)
  };
}

