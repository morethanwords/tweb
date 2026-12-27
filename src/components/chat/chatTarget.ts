import type {ChatType} from './chatType';
import getPeerThreadKey from '@appManagers/utils/messages/getPeerThreadKey';

/**
 * A chat as its drafts and its history keep it: the peer, and the topic or the thread of a channel's direct messages in
 * it. A `Chat` changes these in place as it goes to another (`Chat.setPeer`), so what waits holds a copy of them
 */
export type ChatTarget = {peerId: PeerId, threadId?: number, monoforumThreadId?: PeerId};
export type TypedChatTarget = ChatTarget & {type?: ChatType};

export function getChatTarget({peerId, threadId, monoforumThreadId}: ChatTarget): ChatTarget {
  return {peerId, threadId, monoforumThreadId};
}

export function getChatTargetKey({peerId, threadId, monoforumThreadId}: ChatTarget) {
  return getPeerThreadKey(peerId, threadId || monoforumThreadId);
}

export function isSameChatTarget(a: ChatTarget, b: ChatTarget) {
  return a.peerId === b.peerId && a.threadId === b.threadId && a.monoforumThreadId === b.monoforumThreadId;
}
