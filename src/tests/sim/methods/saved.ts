import {type Copy, type PeerKey, toPeer} from '../world.ts';
import {defineMethods, peerKeyOf, renderMessages, withPeers, type MethodContext} from '../server.ts';
import {answerHistory} from './messages.ts';

// Saved Messages cut by where each one was forwarded from

const savedFrom = (userId: number, copy: Copy): PeerKey => {
  const from = copy.content.fwdFrom?.saved_from_peer;
  return from ? peerKeyOf(from) : `u${userId}`;
};

const savedHistory = ({world, userId}: MethodContext) => world.history(userId, `u${userId}`);

defineMethods({
  'messages.getSavedDialogs': (context, params) => {
    const {userId} = context;
    const tops = new Map<PeerKey, Copy>();
    for(const copy of savedHistory(context)) tops.set(savedFrom(userId, copy), copy);
    const all = [...tops].sort(([, a], [, b]) => b.id - a.id);
    const given = all.filter(([, {id}]) => !params.offset_id || id < params.offset_id).slice(0, params.limit);
    const answer = {
      dialogs: given.map(([peer, {id}]) => ({_: 'savedDialog', pFlags: {}, peer: toPeer(peer), top_message: id})),
      messages: renderMessages(context, given.map(([, copy]) => copy))
    };
    return withPeers(context, given.length === all.length ?
      {_: 'messages.savedDialogs', ...answer} :
      {_: 'messages.savedDialogsSlice', count: all.length, ...answer});
  },

  'messages.getPinnedSavedDialogs': (context) => withPeers(context, {_: 'messages.savedDialogs', dialogs: [], messages: []}),

  'messages.getSavedHistory': (context, params) => {
    const {world, userId} = context;
    const peer = world.resolve(userId, params.peer);
    const all = savedHistory(context).filter((copy) => savedFrom(userId, copy) === peer);
    return answerHistory(context, `u${userId}`, all, params);
  }
});
