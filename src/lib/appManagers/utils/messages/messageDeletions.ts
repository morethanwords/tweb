/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {Message, MessageReplyHeader} from '@layer';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {FullMid, makeFullMid} from '@appManagers/utils/messages/fullMid';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import getPeerId from '@appManagers/utils/peers/getPeerId';

export type MessageScope = Pick<Message.message, '_' | 'mid' | 'date' | 'fromId' | 'saved_peer_id' | 'reply_to'>;

type ScopeReplyHeader = Pick<MessageReplyHeader.messageReplyHeader, '_' | 'pFlags' | 'reply_to_msg_id' | 'reply_to_top_id'>;
// Persist only the reply identifiers needed to match a thread so the scope record never stores quoted text or media.

function getScopeReplyTo(replyTo: MessageReplyHeader): ScopeReplyHeader {
  if(replyTo?._ !== 'messageReplyHeader') return;
  const scoped: ScopeReplyHeader = {_: 'messageReplyHeader', pFlags: replyTo.pFlags.forum_topic ? {forum_topic: true} : {}};
  if(replyTo.reply_to_msg_id !== undefined) scoped.reply_to_msg_id = replyTo.reply_to_msg_id;
  if(replyTo.reply_to_top_id !== undefined) scoped.reply_to_top_id = replyTo.reply_to_top_id;
  return scoped;
}

export function getMessageScope(message: Message.message): MessageScope {
  const scope: MessageScope = {_: 'message', mid: message.mid, date: message.date, fromId: message.fromId};
  if(message.saved_peer_id) scope.saved_peer_id = message.saved_peer_id;
  const replyTo = getScopeReplyTo(message.reply_to);
  if(replyTo) scope.reply_to = replyTo;
  return scope;
}

/** A part of a chat's history that goes, as data, so it can be kept on disk for the other workers. Every part given must take the message. */
export type MessageScopeFilter = {
  savedPeerId?: PeerId,
  orFromId?: PeerId,
  fromId?: PeerId,
  topics?: number[],
  isBotforum?: boolean,
  minDate?: number,
  maxDate?: number
};

export function isInMessageScope(message: Message.message | Message.messageService | MessageScope, filter: MessageScopeFilter) {
  if(filter.savedPeerId !== undefined) {
    const savedPeer = (message as Message.message).saved_peer_id;
    if(savedPeer ? getPeerId(savedPeer) !== filter.savedPeerId : (filter.orFromId === undefined || message.fromId !== filter.orFromId)) {
      return false;
    }
  }

  if(filter.fromId !== undefined && message.fromId !== filter.fromId) return false;
  if(filter.topics && !filter.topics.includes(getMessageThreadId(message as Message.message, filter.isBotforum ? {isBotforum: true} : {isForum: true}))) {
    return false;
  }

  return (filter.minDate === undefined || message.date >= filter.minDate) &&
    (filter.maxDate === undefined || message.date <= filter.maxDate);
}

export type ScopedDeletion = {at: number, filter: (message: Message.message) => boolean, taken?: Set<FullMid>};

const MAX_SCOPED_DELETIONS = 20;

export default class MessageDeletions {
  private clearedAt = 0;
  private clearedPeers = new Map<PeerId, number>();
  private clearedUpTo = new Map<PeerId, number>();
  private scopedDeletions = new Map<PeerId, ScopedDeletion[]>();
  private deletedLegacyMids = new Set<number>();

  constructor(private isChannel: (peerId: PeerId) => boolean) {}

  public clearAll() {
    this.clearedAt = Date.now();
  }

  public clearPeer(peerId: PeerId, maxId?: number) {
    if(maxId === undefined) this.clearedPeers.set(peerId, Date.now());
    else this.clearedUpTo.set(peerId, Math.max(maxId, this.clearedUpTo.get(peerId) ?? 0));
  }

  public deleteLegacyMids(mids: Iterable<number>) {
    for(const mid of mids) this.deletedLegacyMids.add(mid);
  }

  public deleteScoped(peerId: PeerId, filter: ScopedDeletion['filter']) {
    const deletions = this.scopedDeletions.get(peerId) ?? [];
    const scoped: ScopedDeletion = {at: Date.now(), filter};
    deletions.push(scoped);
    if(deletions.length > MAX_SCOPED_DELETIONS) deletions.shift();
    this.scopedDeletions.set(peerId, deletions);
    return scoped;
  }

  public isPeerCleared(peerId: PeerId) {
    return this.clearedPeers.has(peerId);
  }

  public isMessageCutOff(peerId: PeerId, mid: number) {
    return (this.deletedLegacyMids.has(mid) && !this.isChannel(peerId)) ||
      getServerMessageId(mid) <= (this.clearedUpTo.get(peerId) ?? 0);
  }

  public isClearedSince(peerId: PeerId, mid: number, since: number, scope?: MessageScope) {
    const key = makeFullMid(peerId, mid);
    return since <= Math.max(this.clearedAt, this.clearedPeers.get(peerId) ?? 0) ||
      !!this.scopedDeletions.get(peerId)?.some(({at, filter, taken}) => since <= at && (
        taken?.has(key) || (!!scope && filter(scope as Message.message))
      ));
  }
}
