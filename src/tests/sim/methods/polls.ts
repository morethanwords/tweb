import type {MessageEntity, MessageMedia, MessagePeerVote, Poll, PollAnswerVoters, PollResults, Update} from '@layer';
import {isChannelKey, peerNumber, raise, toPeer, type Content, type Copy, type PeerKey, type World} from '../world.ts';
import {answerUpdates, defineMethods, onServer, packUpdates, pageByOrder, readablePeer, withPeers, type MethodContext, type SimServer} from '../server.ts';

const MAX_RECENT_VOTERS = 3;
const MAX_VOTES_LIMIT = 100;

type Vote = {
  /** grows with every vote of the server: the later, the bigger */
  order: number,
  userId: number,
  /** as `optionKey` gives them, in the order of the poll */
  options: string[],
  date: number
};

/** What makes a poll a quiz and is told only to who has answered */
export type Quiz = {
  /** indexes of the answers */
  correct: number[],
  solution?: string,
  solutionEntities?: MessageEntity[],
  solutionMedia?: MessageMedia
};

type PollsState = {
  /** by the poll's id: a forwarded poll is the same poll */
  votes: Map<string, Vote[]>,
  creators: Map<string, number>,
  /** closed before their time: the message it was done in may be deleted since */
  closed: Set<string>,
  nextOrder: number
};

/** By the poll's id */
export const quizzesOf = (server: SimServer) => server.feature('quizzes', () => new Map<string, Quiz>());

/** Polls of a server. Making them has every message the world renders carry its poll as the viewer sees it */
function pollsOf(server: SimServer): PollsState {
  return server.feature('polls', () => {
    const {world} = server;
    const state: PollsState = {votes: new Map(), creators: new Map(), closed: new Set(), nextOrder: 1};
    const {renderMessage, edit} = world;
    world.edit = (userId, copy, change) => {
      edit.call(world, userId, copy, change);
      const poll = pollOf(copy.content), pollId = String(poll?.id);
      if(!poll?.pFlags.closed || state.closed.has(pollId)) return;
      state.closed.add(pollId);
      tellPoll(server, state, userId, poll, {isWhole: true});
    };
    world.renderMessage = (viewerId, copy) => {
      const message = renderMessage.call(world, viewerId, copy);
      const media = message._ === 'message' ? message.media : undefined;
      if(message._ !== 'message' || media?._ !== 'messageMediaPoll') return message;
      const {poll} = media;
      return {...message, media: {...media, poll: renderPoll(server, state, viewerId, poll), results: renderResults(server, state, viewerId, poll)}};
    };
    return state;
  });
}

const optionKey = (option: Uint8Array | ArrayBuffer | number[]) => [...new Uint8Array(option as Uint8Array)].join();
const optionsOf = ({answers}: Poll) => answers.map((answer) => (answer as {option: Uint8Array}).option);
const pollOf = ({media}: Content) => media?._ === 'messageMediaPoll' ? media.poll : undefined;

/** Every message with this poll in it, the scheduled ones too, the oldest first */
function holdersOf(world: World, pollId: string): Content[] {
  const contents = new Set<Content>();
  const lists = [...world.channels.values(), ...world.accounts.values()].map(({messages}) => [...messages.values()]);
  for(const {scheduled} of world.accounts.values()) lists.push(...scheduled.values());
  for(const {content} of lists.flat()) if(String(pollOf(content)?.id) === pollId) contents.add(content);
  return [...contents].sort((a, b) => a.uid - b.uid);
}

function creatorOf(world: World, state: PollsState, pollId: string) {
  const known = state.creators.get(pollId);
  if(known !== undefined) return known;
  const creator = holdersOf(world, pollId).find(({fwdFrom}) => !fwdFrom)?.fromId;
  // kept: it is still theirs when the message it was made in is deleted
  if(creator !== undefined) state.creators.set(pollId, creator);
  return creator;
}

const isClosed = (world: World, state: PollsState, {id, pFlags, close_date: date}: Poll) =>
  !!pFlags.closed || !!date && date <= world.date || state.closed.has(String(id));

function renderPoll({world}: SimServer, state: PollsState, viewerId: number, poll: Poll): Poll {
  const pFlags = {...poll.pFlags};
  // the one who sends it calls themselves the creator, and that is all the stored poll knows
  delete pFlags.creator;
  if(isClosed(world, state, poll)) pFlags.closed = true;
  if(creatorOf(world, state, String(poll.id)) === viewerId) pFlags.creator = true;
  return {...poll, pFlags};
}

const newestFirst = (votes: Vote[]) => [...votes].sort((a, b) => b.order - a.order);
const recentVoters = (votes: Vote[]) => newestFirst(votes).slice(0, MAX_RECENT_VOTERS).map(({userId}) => toPeer(`u${userId}`));

/** `isRetracted`: who has just taken the vote back is given the options with none chosen, or a client would keep the old choice */
function renderResults(server: SimServer, state: PollsState, viewerId: number, poll: Poll, isRetracted?: boolean): PollResults {
  const {world} = server;
  const pollId = String(poll.id);
  const votes = state.votes.get(pollId) ?? [];
  const mine = votes.find(({userId}) => userId === viewerId);
  const closed = isClosed(world, state, poll), isPublic = !!poll.pFlags.public_voters;
  const isHidden = !!poll.pFlags.hide_results_until_close && !closed;
  const isCreator = creatorOf(world, state, pollId) === viewerId;
  const isCounted = closed || isCreator || !isHidden && (!!mine || !!isRetracted);
  const quiz = poll.pFlags.quiz && (closed || isCreator || mine && !isHidden) ? quizzesOf(server).get(pollId) : undefined;

  const results = optionsOf(poll).map((option, idx): PollAnswerVoters => {
    const key = optionKey(option);
    const voters = votes.filter(({options}) => options.includes(key));
    const pFlags: PollAnswerVoters['pFlags'] = {};
    if(mine?.options.includes(key)) pFlags.chosen = true;
    if(quiz?.correct.includes(idx)) pFlags.correct = true;
    return {
      _: 'pollAnswerVoters', pFlags, option, ...(isCounted && {voters: voters.length, recent_voters: isPublic ? recentVoters(voters) : []})
    };
  });

  return {
    _: 'pollResults', pFlags: {}, total_voters: votes.length, results: isCounted || mine ? results : undefined,
    recent_voters: isPublic ? recentVoters(votes) : undefined,
    ...(quiz?.solution !== undefined && {solution: quiz.solution, solution_entities: quiz.solutionEntities ?? []}),
    solution_media: quiz?.solutionMedia
  };
}

function tellPoll(server: SimServer, state: PollsState, actorId: number, poll: Poll, {isRetracted, isWhole}: {isRetracted?: boolean, isWhole?: boolean}) {
  const {world} = server;
  const contents = new Set(holdersOf(world, String(poll.id)));
  const viewers = new Set([actorId]);
  for(const content of contents) world.toldOf(content).forEach(({account}) => viewers.add(account.id));
  for(const {members, messages} of world.channels.values()) {
    if([...messages.values()].some(({content}) => contents.has(content))) for(const id of members.keys()) viewers.add(id);
  }
  for(const id of viewers) {
    world.tell(id, () => ({
      _: 'updateMessagePoll', poll_id: poll.id, poll: isWhole ? renderPoll(server, state, id, poll) : undefined,
      results: renderResults(server, state, id, poll, isRetracted && id === actorId)
    }));
  }
}

function readPoll(context: MethodContext, input: any, id: number, error = 'MESSAGE_ID_INVALID'): {peer: PeerKey, copy: Copy, poll: Poll} {
  const {world, userId} = context;
  const peer = readablePeer(context, input);
  const copy = world.find(userId, peer, id);
  const poll = copy && pollOf(copy.content);
  return copy && poll ? {peer, copy, poll} : raise(400, error);
}

onServer(pollsOf);

defineMethods({
  'messages.sendVote': (context, params) => {
    const {world, server, userId} = context;
    const state = pollsOf(server);
    const {peer, poll} = readPoll(context, params.peer, params.msg_id);
    world.assertMember(userId, peer);
    const pollId = String(poll.id);
    if(isClosed(world, state, poll)) raise(400, 'MESSAGE_POLL_CLOSED');

    const known = optionsOf(poll).map(optionKey);
    const wanted = new Set((params.options as Uint8Array[]).map(optionKey));
    if([...wanted].some((key) => !known.includes(key))) raise(400, 'OPTION_INVALID');
    if(wanted.size > 1 && !poll.pFlags.multiple_choice) raise(400, 'OPTIONS_TOO_MUCH');

    const votes = state.votes.get(pollId) ?? [];
    const isVoted = votes.some((vote) => vote.userId === userId);
    if(isVoted && poll.pFlags.revoting_disabled) raise(400, 'REVOTE_NOT_ALLOWED');
    const others = votes.filter((vote) => vote.userId !== userId);
    state.votes.set(pollId, wanted.size ?
      [...others, {order: state.nextOrder++, userId, options: known.filter((key) => wanted.has(key)), date: world.date}] :
      others);
    tellPoll(server, state, userId, poll, {isRetracted: isVoted && !wanted.size});
    return answerUpdates(context);
  },

  'messages.getPollResults': (context, params) => {
    const {world, server, userId} = context;
    const state = pollsOf(server);
    const {peer, copy, poll} = readPoll(context, params.peer, params.msg_id);
    // a poll closed since keeps its hash here, so a closed one is always given whole
    const isKnown = String(params.poll_hash) === String(poll.hash) && !isClosed(world, state, poll);
    const update: Update = {
      _: 'updateMessagePoll', peer: toPeer(peer), msg_id: copy.id, top_msg_id: copy.topicId, poll_id: poll.id,
      poll: isKnown ? undefined : renderPoll(server, state, userId, poll), results: renderResults(server, state, userId, poll)
    };
    return packUpdates(world, userId, [update]);
  },

  'messages.getPollVotes': (context, params) => {
    const {world, server, userId} = context;
    const state = pollsOf(server);
    const {peer, poll} = readPoll(context, params.peer, params.id, 'MSG_ID_INVALID');
    const pollId = String(poll.id);
    if(!poll.pFlags.public_voters || isChannelKey(peer) && world.channel(peerNumber(peer)).broadcast) raise(403, 'BROADCAST_FORBIDDEN');
    const {results} = renderResults(server, state, userId, poll);
    if(results?.[0].voters === undefined) raise(403, 'POLL_VOTE_REQUIRED');

    const option = params.option && optionKey(params.option);
    const options = new Map(optionsOf(poll).map((option) => [optionKey(option), option]));
    if(option !== undefined && !options.has(option)) raise(400, 'OPTION_INVALID');
    const all = newestFirst(state.votes.get(pollId) ?? []).filter((vote) => option === undefined || vote.options.includes(option));
    const {page, next_offset} = pageByOrder(all, params, MAX_VOTES_LIMIT);
    return withPeers(context, {
      _: 'messages.votesList', count: all.length,
      votes: page.map(({userId, date, options: chosen}): MessagePeerVote => {
        const common = {peer: toPeer(`u${userId}`), date};
        if(option !== undefined) return {_: 'messagePeerVoteInputOption', ...common};
        if(!poll.pFlags.multiple_choice) return {_: 'messagePeerVote', ...common, option: options.get(chosen[0])!};
        return {_: 'messagePeerVoteMultiple', ...common, options: chosen.map((key) => options.get(key)!)};
      }),
      next_offset
    });
  }
});
