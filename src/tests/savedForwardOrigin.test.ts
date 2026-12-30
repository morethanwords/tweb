import {describe, expect, test} from 'vitest';
import '@helpers/peerIdPolyfill';
import isForwardOfForward from '@appManagers/utils/messages/isForwardOfForward';
import type {Message, MessageFwdHeader, Peer} from '@layer';

const author: Peer = {_: 'peerUser', user_id: 11};
const forwarder: Peer = {_: 'peerUser', user_id: 22};
const group: Peer = {_: 'peerChannel', channel_id: 33};
const channel: Peer = {_: 'peerChannel', channel_id: 44};
const fromGroup = {saved_from_peer: group, saved_from_msg_id: 7};
const viaMember = {...fromGroup, saved_from_id: forwarder, saved_date: 20};
const viaHidden = {saved_from_name: 'Boris', saved_date: 20};

describe('Saved Messages “Forwarded from” line', () => {
  // Telegram Desktop, history/history_item.cpp:4162–4171, HistoryItem::displayForwardedFrom for a self chat.
  test.each<[string, Partial<MessageFwdHeader>, boolean]>([
    ['direct save from a group with a different ID than the author', {...fromGroup, from_id: author}, false],
    ['direct save from a hidden author', {from_name: 'Anna'}, false],
    ['direct save of a signed channel post', {
      from_id: channel, channel_post: 8, post_author: 'Anna', saved_from_peer: channel, saved_from_msg_id: 8
    }, false],
    ['another member forwarded the author’s message', {...viaMember, from_id: author}, true],
    ['a member forwarded a hidden author’s message', {...viaMember, from_name: 'Anna'}, true],
    ['a hidden sender forwarded a visible author’s message', {...viaHidden, from_id: author}, true],
    ['the two hidden names differ', {...viaHidden, from_name: 'Anna'}, true]
  ])('%s', (_, header, expected) => {
    const message: Message.message = {
      _: 'message',
      id: 9,
      peer_id: {_: 'peerUser', user_id: 55},
      pFlags: {},
      date: 30,
      message: 'Hello',
      fwd_from: {_: 'messageFwdHeader', pFlags: {}, date: 10, ...header}
    };

    expect(isForwardOfForward(message)).toBe(expected);
  });
});
