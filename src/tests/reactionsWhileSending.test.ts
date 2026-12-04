import {AppMessagesManager} from '@appManagers/appMessagesManager';
import makeChannelPostReactions, {chosenOf, heart, like, liked} from '@/tests/helpers/channelPostReactions';
import createDeferredCalls from '@/tests/helpers/deferredCalls';
import apiError from '@/tests/helpers/apiError';
import {stubModifyMessage} from '@/tests/helpers/modifyMessageStub';
import flushTimers from '@/tests/helpers/flushTimers';
import {makeUpdates} from '@/tests/helpers/messageSending';
import {chosenCount, count, fire, paid, reactionsOf} from '@/tests/helpers/reactions';
import type {MessageReactions, Reaction, ReactionCount, Update, Updates} from '@layer';

// While the user's own reactions to a post are on their way, the server's word on its reactions keeps coming: a poll
// of the posts on screen asked before the tap, the answer to an earlier tap, an edit. Each is what the server had then,
// without the user's last choice in it: taken as it came, the user's reaction went and came back, and with the
// answers of two taps crossing the older one had the last word. The server's are kept apart from the user's own as last
// sent and shown with those put over them (as tdesktop's MessageReactions keeps its own over the server's list):
// nothing the server tells meanwhile is lost, nothing of the user's goes away and back, and a refusal shows the post as
// the server has it.

/**
 * A channel's post with `results` among its reactions; the user may choose `limit` of them. Every update of its reactions
 * goes through the messages manager as one from the server does, every sending waits for the test to answer it
 */
function harness(limit: number, results: ReactionCount[]) {
  const {manager, message} = makeChannelPostReactions(limit, results);
  const {calls, invokeApi} = createDeferredCalls();
  manager.clear(true);
  manager.apiManager.invokeApi = invokeApi;

  /** the post's reactions as [emoticon, count, whether the user's own] */
  const shown = () => message.reactions?.results.map((reactionCount: ReactionCount) => [
    reactionCount.reaction._ === 'reactionEmoji' ? reactionCount.reaction.emoticon : reactionCount.reaction._,
    reactionCount.count,
    reactionCount.chosen_order !== undefined
  ]);

  const messages = new AppMessagesManager() as any;
  // * what the post is kept with on disk: what the server tells, not what is only shown
  const kept: ReturnType<typeof shown>[] = [];
  const keep = () => kept.push(shown());
  const modify = stubModifyMessage(messages);
  const modifyInPlace = modify.getMockImplementation();
  modify.mockImplementation((target: any, callback: any, storage: any, local?: boolean) => {
    const modified = modifyInPlace(target, callback, storage, local);
    if(!local) keep();
    return modified;
  });
  Object.assign(messages, {
    appReactionsManager: manager,
    appPeersManager: manager.appPeersManager,
    appMessagesIdsManager: {generateMessageId: (id: number) => id},
    getMonoforumThreadId: (): undefined => undefined,
    getMessageByPeer: () => message,
    pushBatchUpdate: vi.fn(),
    setDialogToStateIfMessageIsTop: keep
  });
  Object.assign(manager.appMessagesManager, {
    setDialogToStateIfMessageIsTop: keep,
    getHistoryMessagesStorage: () => new Map([[message.mid, message]])
  });
  Object.assign(manager.appPeersManager, {isForum: () => false, isBotforum: () => false});

  const take = (update: Update) => messages.onUpdateMessageReactions(update);
  manager.apiUpdatesManager = {
    processLocalUpdate: take,
    processUpdateMessage: (updates: Updates.updates) => updates.updates.forEach(take),
    processPaidMessageUpdate: vi.fn(),
    releaseReservedStars: vi.fn()
  };

  const update = (reactions: MessageReactions): Update.updateMessageReactions => ({
    _: 'updateMessageReactions',
    peer: message.peer_id,
    msg_id: message.id,
    reactions
  });
  const reactions = (results: ReactionCount[], min?: true) => reactionsOf({results, pFlags: min ? {min} : {}});

  return {
    message,
    calls,
    kept,
    take,
    update,
    /** the post's reactions read, as the messages manager reads them when they are seen */
    read: () => manager.readReactions(message),
    tap: (reaction: Reaction, count?: number) => manager.sendReaction({message, reaction, count}),
    /** the post's reactions as the server tells of them, not in answer to a sending */
    serverSays: (results: ReactionCount[], min?: true) => take(update(reactions(results, min))),
    answer: (index: number, results: ReactionCount[]) => calls[index].deferred.resolve({
      ...makeUpdates(),
      updates: [update(reactions(results))]
    }),
    refuse: (index: number) => calls[index].deferred.reject(apiError('REACTION_INVALID')),
    /** an admin takes someone's `reaction` off the post */
    removeParticipants: (reaction: Reaction) => manager.removeParticipantReactionsLocally({
      peerId: message.peerId,
      participantPeerId: (2 as UserId).toPeerId(false),
      mid: message.mid,
      knownReaction: reaction
    }),
    // * the answers given taken in
    settled: () => flushTimers(),
    shown
  };
}

describe('the user\'s reaction on its way', () => {
  test('stays through the server\'s word asked for before it, which is not lost either', async() => {
    const h = harness(1, []);
    await h.tap(like);

    // * a poll asked before the tap: someone's 🔥 has come, the 👍 is not there yet
    h.serverSays([count(fire, 1)]);
    expect(h.shown()).toEqual([['🔥', 1, false], ['👍', 1, true]]);

    h.answer(0, [count(fire, 1), chosenCount(like, 1, 0)]);
    await h.settled();
    expect(h.shown()).toEqual([['🔥', 1, false], ['👍', 1, true]]);
  });

  test('taken off again, does not come back with the answer to putting it on', async() => {
    const h = harness(1, []);
    await h.tap(like);
    await h.tap(like);
    expect(chosenOf(h.message.reactions)).toEqual([]);

    h.answer(0, [chosenCount(like, 1, 0)]);
    await h.settled();
    expect(h.message.reactions).toBeUndefined();

    h.answer(1, []);
    await h.settled();
    expect(chosenOf(h.message.reactions)).toEqual([]);
  });

  test('chosen last, keeps its place when the answer to an earlier tap comes after its own', async() => {
    const h = harness(1, []);
    await h.tap(like);
    await h.tap(heart);

    h.answer(1, [chosenCount(heart, 1, 0)]);
    await h.settled();
    expect(chosenOf(h.message.reactions)).toEqual([['❤', 1]]);
    // * the 👍 the earlier tap put on, which the later one took off
    h.answer(0, [chosenCount(like, 1, 0)]);
    await h.settled();

    expect(h.shown()).toEqual([['❤', 1, true]]);
  });

  test('chosen last and answered before an earlier one, is what the post is kept with', async() => {
    const h = harness(1, []);
    await h.tap(like);
    await h.tap(heart);

    h.answer(1, [chosenCount(heart, 1, 0)]);
    await h.settled();
    h.answer(0, [chosenCount(like, 1, 0)]);
    await h.settled();

    expect(h.kept[h.kept.length - 1]).toEqual([['❤', 1, true]]);
  });

  test('chosen last and answered first, keeps what its answer told when an earlier one\'s answer comes after it', async() => {
    const h = harness(1, []);
    await h.tap(like);
    await h.tap(heart);

    h.answer(1, [chosenCount(heart, 1, 0), count(fire, 1)]);
    await h.settled();
    h.answer(0, [chosenCount(like, 1, 0)]);
    await h.settled();

    expect(h.shown()).toEqual([['❤', 1, true], ['🔥', 1, false]]);
  });

  test('answered first, is not undone by an earlier one\'s answer that comes after it and a refusal of the next tap', async() => {
    const h = harness(1, []);
    await h.tap(like);
    await h.tap(heart);
    h.answer(1, [chosenCount(heart, 1, 0)]);
    await h.settled();

    await h.tap(fire);
    h.answer(0, [chosenCount(like, 1, 0)]);
    await h.settled();
    h.refuse(2);
    await h.settled();

    expect(h.shown()).toEqual([['❤', 1, true]]);
  });

  test('read, leaves the stars on their way as shown, and the server\'s word read too', async() => {
    const h = harness(1, [count(fire, 1)]);
    h.message.reactions.recent_reactions = [{
      _: 'messagePeerReaction',
      reaction: fire,
      peer_id: {_: 'peerUser', user_id: 2},
      pFlags: {unread: true},
      date: 1
    }];
    await h.tap(like);
    await h.tap(paid, 5);

    const {reactions, local} = h.read();
    h.take({...h.update(reactions), local});

    expect(h.shown()).toEqual([['reactionPaid', 5, true], ['🔥', 1, false], ['👍', 1, true]]);
    expect(h.message.reactions.recent_reactions.some((reaction) => reaction.pFlags.unread)).toBe(false);
    // * the server's word the refusal shows
    h.refuse(0);
    await h.settled();
    expect(h.message.reactions.recent_reactions.some((reaction) => reaction.pFlags.unread)).toBe(false);
  });

  test('answered first, is not kept with stars on their way when an earlier one settles', async() => {
    const h = harness(1, []);
    await h.tap(like);
    await h.tap(heart);
    h.answer(1, [chosenCount(heart, 1, 0)]);
    await h.settled();
    const keptBefore = h.kept.length;

    await h.tap(paid, 5);
    h.refuse(0);
    await h.settled();

    expect(h.shown()).toEqual([['reactionPaid', 5, true], ['❤', 1, true]]);
    expect(h.kept.length).toBe(keptBefore);
  });

  test('counted by the server or not yet, the server\'s word sent the same to everyone has it counted as the server says', async() => {
    const h = harness(1, [count(heart, 1)]);
    await h.tap(heart);
    expect(h.shown()).toEqual([['❤', 2, true]]);

    // * an edit of the post, whose ❤ the server may count the user's own in already
    h.serverSays([count(heart, 2)], true);

    expect(h.shown()).toEqual([['❤', 2, true]]);
  });

  test('refused, leaves the stars on their way as shown', async() => {
    const h = harness(1, []);
    await h.tap(like);
    await h.tap(paid, 5);

    h.refuse(0);
    await h.settled();

    expect(h.shown()).toEqual([['reactionPaid', 5, true]]);
  });

  test('a participant\'s reaction an admin took off does not come back with the next tap', async() => {
    const h = harness(3, [count(fire, 1)]);
    await h.tap(like);
    h.removeParticipants(fire);
    expect(h.shown()).toEqual([['👍', 1, true]]);

    await h.tap(heart);

    expect(h.shown()).toEqual([['👍', 1, true], ['❤', 1, true]]);
  });

  test('leaves the stars as shown, ones on their way among them', async() => {
    const h = harness(1, []);
    await h.tap(like);
    await h.tap(paid, 5);
    await h.tap(heart);

    expect(h.shown()).toEqual([['reactionPaid', 5, true], ['❤', 1, true]]);
  });

  test('refused, leaves the post as the server last told of it, with what came meanwhile', async() => {
    const h = harness(1, liked());
    await h.tap(heart);

    // * the user's own 👍 the ❤ took the place of is the server's still, and someone's 🔥 has come
    h.serverSays([...liked(), count(fire, 1)]);
    expect(h.shown()).toEqual([['👍', 2, false], ['🔥', 1, false], ['❤', 1, true]]);

    h.refuse(0);
    await h.settled();
    expect(h.shown()).toEqual([['👍', 3, true], ['🔥', 1, false]]);
  });

  test('refused, leaves the user\'s own chosen through the server\'s word sent the same to everyone', async() => {
    const h = harness(2, liked());
    await h.tap(heart);

    // * an edit of the post: its reactions as everyone gets them, with no word of which are the user's
    h.serverSays([count(like, 4)], true);
    expect(h.shown()).toEqual([['👍', 4, true], ['❤', 1, true]]);

    h.refuse(0);
    await h.settled();
    expect(h.shown()).toEqual([['👍', 4, true]]);
  });
});

test('with nothing on its way, the user\'s own reaction stays chosen through the server\'s word sent the same to everyone', () => {
  const h = harness(1, liked());

  h.serverSays([count(like, 4), count(fire, 1)], true);

  expect(h.shown()).toEqual([['👍', 4, true], ['🔥', 1, false]]);
});

test('a tap taking one off sends no more than the limit lets be chosen, of those chosen while it was higher', async() => {
  const h = harness(1, [chosenCount(like, 1, 2), chosenCount(heart, 1, 1), chosenCount(fire, 1, 0)]);

  await h.tap(fire);

  expect(h.calls[0].params.reaction).toEqual([like]);
});
