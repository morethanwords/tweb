import type {Message} from '@layer';
import type ListenerSetter from '@helpers/listenerSetter';
import rootScope from '@lib/rootScope';
import {hotListen} from '@helpers/hotModule';
import {getAccountSession, type AccountSession} from '@lib/accounts/getCurrentAccount';

// per account session: after an in-place switch another account's first send to the same peer may reuse the temporary id
const RECENT_SENDS_LIMIT = 100;
// Keep recent confirmations for rows whose bubbles were still being built when message_sent arrived.
const recentSends: Map<string, {message: Message.message, session: AccountSession}> = new Map();
const getSendKey = (peerId: PeerId, tempId: number) => `${peerId}_${tempId}`;
hotListen(import.meta.hot, rootScope, 'message_sent', ({tempId, tempMessage, message}) => {
  if(message?._ !== 'message' || !tempMessage) return;
  const key = getSendKey(tempMessage.peerId, tempId);
  recentSends.delete(key);
  recentSends.set(key, {message, session: getAccountSession()});
  if(recentSends.size > RECENT_SENDS_LIMIT) {
    const oldestKey = recentSends.keys().next().value;
    if(oldestKey !== undefined) recentSends.delete(oldestKey);
  }
});

hotListen(import.meta.hot, rootScope, 'account_switched', () => recentSends.clear());

/** `getMessage`: the sent message once it went, else the row's; `whenSent`: the message once it is the server's (none: it did not go). */
export default function trackSentMessage(
  listenerSetter: ListenerSetter,
  getRowMessage: () => Message.message
) {
  const session = getAccountSession();
  let sent: Message.message | undefined;
  let onSent: ((message?: Message.message) => void) | undefined;
  let failed = false;
  // Capture the temporary id before the chat's listener can replace the row's message with the confirmed one.
  let sending: {mid: number, peerId: PeerId} | undefined;
  const noteSending = () => {
    const row = getRowMessage();
    if(row?.pFlags.is_outgoing && row.mid !== undefined && row.peerId !== undefined) {
      sending = {mid: row.mid, peerId: row.peerId};
    }
    return row;
  };
  const isSending = (tempId: number, peerId: PeerId) => {
    if(getAccountSession() !== session) return false;
    noteSending();
    return !!sending && tempId === sending.mid && peerId === sending.peerId;
  };
  const findSentBefore = () => {
    if(!sending || sent) return;
    const recent = recentSends.get(getSendKey(sending.peerId, sending.mid));
    if(recent?.session === session && !recent.message.pFlags.is_outgoing) sent = recent.message;
  };
  const getMessage = () => {
    if(sent) return sent;
    const row = noteSending();
    findSentBefore();
    return sent || row;
  };
  noteSending();
  findSentBefore();

  listenerSetter.add(rootScope)('message_sent', ({tempId, tempMessage, message}) => {
    if(!isSending(tempId, tempMessage.peerId) || message._ !== 'message') return;
    sent = message;
    failed = false;
    onSent?.(message);
  });
  listenerSetter.add(rootScope)('message_error', ({tempId, peerId}) => {
    if(!isSending(tempId, peerId)) return;
    failed = true;
    onSent?.();
  });

  const whenSent = (_message?: Message.message): Promise<Message.message | undefined> => {
    const message = _message ?? getMessage();
    if(!message.pFlags.is_outgoing) return Promise.resolve(message);
    if(failed || message.error) return Promise.resolve(undefined);
    return new Promise<Message.message | undefined>((resolve) => onSent = (message) => {
      onSent = undefined;
      resolve(message);
    });
  };

  return {getMessage, whenSent};
}
