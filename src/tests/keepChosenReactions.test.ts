import keepChosenReactions from '@appManagers/utils/reactions/keepChosenReactions';
import {chosenCount, count, fire, heart, like, reactionsOf} from '@/tests/helpers/reactions';
import type {MessagePeerReaction, Reaction, ReactionCount} from '@layer';

const reactions = (results: ReactionCount[], min?: true) => reactionsOf({results, pFlags: min ? {min} : {}});

const previous = reactions([chosenCount(like, 3, 0), count(fire, 1)]);

test('the user\'s own reaction stays chosen through reactions sent the same to everyone', () => {
  expect(keepChosenReactions(previous, reactions([count(like, 4), count(fire, 2)], true)).results).toEqual([
    chosenCount(like, 4, 0),
    count(fire, 2)
  ]);
});

test('one no longer on the message is gone, and a new one is not the user\'s', () => {
  expect(keepChosenReactions(previous, reactions([count(fire, 1), count(heart, 1)], true)).results).toEqual([
    count(fire, 1),
    count(heart, 1)
  ]);
});

test('reactions sent for the user say which are theirs themselves', () => {
  const next = reactions([count(like, 2)]);
  expect(keepChosenReactions(previous, next)).toBe(next);
});

test('an unread reaction stays unread while it is on the message, and nobody is listed twice', () => {
  const recent = (user_id: number, reaction: Reaction, unread?: true): MessagePeerReaction => ({
    _: 'messagePeerReaction', pFlags: unread ? {unread} : {}, peer_id: {_: 'peerUser', user_id}, date: 1, reaction
  });
  const was = reactionsOf({results: [count(like, 1)], recent_reactions: [recent(1, like, true)]});
  const take = (results: ReactionCount[], recent_reactions?: MessagePeerReaction[]) =>
    keepChosenReactions(was, reactionsOf({pFlags: {min: true}, results, recent_reactions})).recent_reactions;
  expect(take([count(like, 2)])).toEqual([recent(1, like, true)]);
  expect(take([count(like, 2)], [recent(2, like), recent(1, like)])).toEqual([recent(1, like, true), recent(2, like)]);
  expect(take([count(heart, 1)])).toBeUndefined();
});
