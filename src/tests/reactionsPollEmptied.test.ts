import type {Message, MessageReactions, Update, Updates} from '@layer';
import {AppReactionsManager} from '@appManagers/appReactionsManager';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {chosenCount, count, emoji, paid} from '@/tests/helpers/reactions';
import '@helpers/peerIdPolyfill';

/**
 * A channel's posts on screen have their reactions asked for every 10 seconds (messages.getMessagesReactions). The
 * server answers only for the posts that have reactions: one whose reactions were all taken off is left out, and
 * tdlib (GetMessagesReactionsQuery) and tdesktop (Reactions::pollCollected) take it as having none. It also answers
 * for no more than 100 posts at once (tdlib's MAX_MESSAGE_IDS).
 */

const CHANNEL_ID = 100;
const peerId = (CHANNEL_ID as ChatId).toPeerId(true);
const peer = {_: 'peerChannel' as const, channel_id: CHANNEL_ID};

const reactionsOf = (fields: Partial<MessageReactions.messageReactions>): MessageReactions => ({
  _: 'messageReactions',
  pFlags: {},
  results: [],
  ...fields
});

const someoneElses = reactionsOf({results: [count(emoji('🔥'), 2)]});

function pollChannel(posts: {[mid: number]: MessageReactions}, answeredMids: number[], {
  isForum = false,
  topicOf = {} as {[mid: number]: number},
  // * what happens between the question and the answer
  meanwhile = () => {}
} = {}) {
  const processed: Updates.updates[] = [];
  const invokeApiSingleProcess = vi.fn(async({params, processResult}: {
    params: {id: number[]},
    processResult: (updates: Updates.updates) => void
  }) => {
    meanwhile();
    const updates: Updates.updates = {
      _: 'updates',
      updates: answeredMids.filter((mid) => params.id.includes(getServerMessageId(mid))).map((mid) => ({
        _: 'updateMessageReactions',
        peer,
        msg_id: getServerMessageId(mid),
        reactions: posts[mid]
      } as Update.updateMessageReactions)),
      users: [],
      chats: [],
      date: 1,
      seq: 0
    };

    processResult(updates);
  });

  const manager = Object.assign(Object.create(AppReactionsManager.prototype), {
    appMessagesManager: {
      isEphemeralMessageId: () => false,
      isEphemeralMessage: () => false,
      getMessageByPeer: (_peerId: PeerId, mid: number) => posts[mid] && ({
        _: 'message',
        mid,
        reactions: posts[mid],
        reply_to: topicOf[mid] ? {_: 'messageReplyHeader', pFlags: {forum_topic: true}, reply_to_msg_id: topicOf[mid]} : undefined
      } as Message.message)
    },
    appPeersManager: {
      isForum: () => isForum,
      isBotforum: () => false,
      getInputPeerById: (id: PeerId) => ({id}),
      getOutputPeer: () => peer,
      getPeerId: (somePeer: typeof peer) => (somePeer.channel_id as ChatId).toPeerId(true)
    },
    apiManager: {invokeApiSingleProcess},
    apiUpdatesManager: {processUpdateMessage: (updates: Updates.updates) => processed.push(updates)}
  }) as AppReactionsManager;

  const updates = () => processed.flatMap((updates) => updates.updates as Update.updateMessageReactions[]);
  return {
    manager,
    invokeApiSingleProcess,
    updates,
    // * the reactions the chat is told each post has now
    told: () => new Map(updates().map((update) => [update.msg_id, update.reactions]))
  };
}

test('a post the answer leaves out has no reactions left, unless a reaction of ours may be on its way', async() => {
  const posts: {[mid: number]: MessageReactions} = {
    1: someoneElses,
    2: someoneElses,
    3: reactionsOf({}),
    4: reactionsOf({results: [chosenCount(emoji('👍'), 1, 0)]}),
    5: reactionsOf({results: [count(paid, 10)], top_reactors: [{_: 'messageReactor', pFlags: {my: true}, count: 10}]})
  };
  const {manager, told} = pollChannel(posts, [1]);
  await manager.getMessagesReactions(peerId, [1, 2, 3, 4, 5]);

  expect(told()).toEqual(new Map([
    [getServerMessageId(1), someoneElses],
    [getServerMessageId(2), reactionsOf({})]
  ]));
});

test('more posts than the server answers for at once are asked for in parts', async() => {
  const mids = Array.from({length: 250}, (_, idx) => idx + 1);
  const {manager, invokeApiSingleProcess} = pollChannel({}, []);
  await manager.getMessagesReactions(peerId, mids);

  expect(invokeApiSingleProcess.mock.calls.map(([{params}]) => params.id.length)).toEqual([100, 100, 50]);
  expect(invokeApiSingleProcess.mock.calls.flatMap(([{params}]) => params.id)).toEqual(mids.map(getServerMessageId));
});

test('a post in a forum topic is cleared in its topic', async() => {
  const {manager, updates} = pollChannel({7: someoneElses}, [], {isForum: true, topicOf: {7: 3}});
  await manager.getMessagesReactions(peerId, [7]);

  expect(updates()).toEqual([expect.objectContaining({msg_id: getServerMessageId(7), top_msg_id: getServerMessageId(3)})]);
});

test('a post whose reactions an update changed while they were asked for keeps the newer ones', async() => {
  const posts: {[mid: number]: MessageReactions} = {2: someoneElses};
  const {manager, told} = pollChannel(posts, [], {
    // * someone else's reaction came in an update, newer than what the answer knows of
    meanwhile: () => posts[2] = reactionsOf({results: [count(emoji('🔥'), 3)]})
  });
  await manager.getMessagesReactions(peerId, [2]);

  expect(told()).toEqual(new Map());
});
