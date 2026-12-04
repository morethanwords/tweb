import overlayChosenReactions, {ChosenReactions} from '@appManagers/utils/reactions/overlayChosenReactions';
import {chosenCount, count, fire, heart, like, paid, reactionsOf} from '@/tests/helpers/reactions';
import type {MessagePeerReaction, MessageReactions, Peer, Reaction, ReactionCount} from '@layer';

// The server's reactions of a message with the user's own as last sent put over them (tdesktop's MessageReactions::add
// and ::remove over its list): counted in where the server does not count them yet, counted out where it counts ones no
// longer chosen, the user among the recent ones of each they put on - and nothing put over twice, as the server's every
// update may come with them put over it.

const me: Peer = {_: 'peerUser', user_id: 1};
const someone: Peer = {_: 'peerUser', user_id: 2};

const recent = (reaction: Reaction, peer_id: Peer, pFlags: MessagePeerReaction['pFlags'] = {}): MessagePeerReaction => ({
  _: 'messagePeerReaction',
  reaction,
  peer_id,
  pFlags,
  date: 1
});

const reactions = (results: ReactionCount[], recent_reactions?: MessagePeerReaction[]): MessageReactions => {
  return reactionsOf({pFlags: {can_see_list: true}, results, recent_reactions});
};

function own(chosen: Reaction[], options: Partial<ChosenReactions> = {}): ChosenReactions {
  return {
    chosen,
    peer: me,
    isMine: (peerReaction) => (peerReaction.peer_id as Peer.peerUser).user_id === 1,
    canSeeList: true,
    asTags: false,
    date: 2,
    ...options
  };
}

test('a reaction chosen is counted in, the user first among its recent ones', () => {
  const server = reactions([count(like, 2)], [recent(like, someone)]);

  expect(overlayChosenReactions(server, own([like]))).toEqual(reactions(
    [chosenCount(like, 3, 0)],
    [{...recent(like, me), date: 2}, recent(like, someone)]
  ));
});

test('one no longer chosen is counted out, with the user out of its recent ones, and gone with no one else on it', () => {
  const server = reactions(
    [chosenCount(like, 2, 0), chosenCount(heart, 1, 1)],
    [recent(heart, me), recent(like, me), recent(like, someone)]
  );

  expect(overlayChosenReactions(server, own([]))).toEqual(reactions([count(like, 1)], [recent(like, someone)]));
});

test('the user\'s own the server marks as theirs are counted out whoever they were put on as', () => {
  const server = reactions([chosenCount(like, 1, 0)], [recent(like, {_: 'peerChannel', channel_id: 5}, {my: true})]);

  expect(overlayChosenReactions(server, own([]))).toBeUndefined();
});

test('what the server has as it was sent is left as it is', () => {
  const server = reactions([chosenCount(heart, 1, 5), chosenCount(like, 2, 7)], [recent(like, me), recent(heart, me)]);

  expect(overlayChosenReactions(server, own([like, heart]))).toEqual(server);
});

test('the newest chosen is the newest in the order and among the recent ones', () => {
  const result = overlayChosenReactions(reactions([], []), own([fire, heart, like]));

  expect(result.results).toEqual([chosenCount(like, 1, 0), chosenCount(heart, 1, 1), chosenCount(fire, 1, 2)]);
  expect(result.recent_reactions.map((peerReaction) => peerReaction.reaction)).toEqual([fire, heart, like]);
});

test('ones chosen in another order than the server has them are ordered as chosen', () => {
  const server = reactions([chosenCount(like, 1, 1), chosenCount(heart, 1, 0)]);

  expect(overlayChosenReactions(server, own([heart, like])).results).toEqual([chosenCount(like, 1, 0), chosenCount(heart, 1, 1)]);
});

test('stars sent are the server\'s, whatever is chosen', () => {
  const stars = {...count(paid, 10), chosen_order: -1};
  const server = reactions([stars, chosenCount(like, 1, 0)]);

  expect(overlayChosenReactions(server, own([])).results).toEqual([stars]);
});

test('a message with no reactions gets them, its list seen as the chat lets it be', () => {
  expect(overlayChosenReactions(undefined, own([like], {canSeeList: false}))).toEqual({
    _: 'messageReactions',
    pFlags: {},
    results: [chosenCount(like, 1, 0)]
  });
});

test('the first put on a message of Saved Messages makes its reactions tags', () => {
  expect(overlayChosenReactions(undefined, own([like], {asTags: true})).pFlags).toEqual({
    can_see_list: true,
    reactions_as_tags: true
  });
});

test('the server\'s reactions are not changed', () => {
  const server = reactions([chosenCount(like, 2, 0)], [recent(like, me)]);
  const before = structuredClone(server);

  overlayChosenReactions(server, own([heart]));

  expect(server).toEqual(before);
});

test('ones sent the same to everyone get no recent ones made up: they say nothing of them, the unread ones among them', () => {
  const server = reactionsOf({pFlags: {min: true, can_see_list: true}, results: [count(like, 2)]});

  expect(overlayChosenReactions(server, own([heart])).recent_reactions).toBeUndefined();
});

test('counts that may have the user\'s own on their way in them are left as the server tells them', () => {
  const server = reactionsOf({pFlags: {min: true}, results: [chosenCount(like, 2, 0), count(heart, 3)]});

  expect(overlayChosenReactions(server, own([fire, heart], {countsHold: true})).results).toEqual([
    count(like, 2),
    chosenCount(heart, 3, 0),
    chosenCount(fire, 1, 1)
  ]);
});
