import '@helpers/peerIdPolyfill';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import type {Message, MessageReactions} from '@layer';

const heart = {_: 'reactionEmoji' as const, emoticon: '❤'};
const peerId = (77 as ChatId).toPeerId(true);

test('a reaction seen after an update sent the same to everyone stays read', () => {
  const manager = new AppReactionsManager();
  const message = {
    _: 'message', mid: 5, peerId, pFlags: {out: true},
    reactions: {
      _: 'messageReactions', pFlags: {}, results: [{_: 'reactionCount', count: 1, reaction: heart}],
      recent_reactions: [{_: 'messagePeerReaction', pFlags: {unread: true}, date: 1, reaction: heart, peer_id: {_: 'peerUser', user_id: 42}}]
    }
  } as any as Message.message;
  const take = (reactions: MessageReactions) => message.reactions = manager.takeServerReactions(message, reactions).reactions;
  const isUnread = () => !!message.reactions!.recent_reactions?.some(({pFlags}) => pFlags.unread);

  take({_: 'messageReactions', pFlags: {min: true}, results: [{_: 'reactionCount', count: 2, reaction: heart}]});
  expect(isUnread()).toBe(true);

  take(manager.readReactions(message).reactions!);
  expect(isUnread()).toBe(false);
});
