import lastItem from '../../../helpers/array/lastItem.ts';
import type {Message, Update} from '@layer';
import {isChannelKey, peerNumber, raise, toPeer, type Account, type Channel, type JournalEntry, type PeerKey, type World} from '../world.ts';
import {readableChannel, defineMethods, withPeers} from '../server.ts';

export function stateOf(world: World, account: Account) {
  const unread = world.listDialogs(account.id).reduce((sum, {dialog}) => sum + world.unread(account.id, dialog.peer).length, 0);
  return {_: 'updates.state', pts: account.pts, qts: account.qts, date: world.date, seq: 0, unread_count: unread};
}

/** New messages apart from the rest, as a difference gives them; what no longer exists has nothing to give */
function split(copies: Account['messages'], entries: JournalEntry[], viewerId: number) {
  const messages: Message[] = [], others: Update[] = [];
  for(const entry of entries) {
    const update = entry.render(viewerId);
    if(update?._ === 'updateNewMessage' || update?._ === 'updateNewChannelMessage') {
      const {message} = update;
      messages.push(message);
      // the client whose answer is lost or late learns from it which of its messages this is
      const {content} = copies.get(message.id)!;
      if(content.fromId === viewerId && content.randomId !== undefined) others.push({_: 'updateMessageID', id: message.id, random_id: content.randomId});
    } else if(update) others.push(update);
  }
  return {messages, others};
}

defineMethods({
  'updates.getState': ({world, userId}) => stateOf(world, world.account(userId)),

  'updates.getDifference': (context, {pts, date}) => {
    const {world, userId, server} = context;
    const account = world.account(userId);
    if(pts > account.pts || pts < 1) raise(400, 'PERSISTENT_TIMESTAMP_INVALID');

    const missed = account.journal.filter((entry) => entry.pts > pts);
    const given = missed.slice(0, server.differenceLimit);
    const isLast = given.length === missed.length;
    const {messages, others} = split(account.messages, given, userId);
    if(isLast) {
      others.push(...account.uncounted.filter((item) => item.date >= date).flatMap(({render}) => render() ?? []));
      for(const {peer} of account.dialogs.values()) {
        if(!isChannelKey(peer)) continue;
        const channel = world.channel(peerNumber(peer));
        if(channel.members.has(userId) && (lastItem(channel.journal)?.date ?? 0) >= date) {
          others.push({_: 'updateChannelTooLong', pFlags: {}, channel_id: channel.id, pts: channel.pts} as Update);
        }
      }
    }

    if(!messages.length && !others.length && isLast && !given.length) return {_: 'updates.differenceEmpty', date: world.date, seq: 0};
    const state = stateOf(world, account);
    const common = {new_messages: messages, new_encrypted_messages: [] as any[], other_updates: others};
    return withPeers(context, isLast ?
      {_: 'updates.difference', ...common, state} :
      {_: 'updates.differenceSlice', ...common, intermediate_state: {...state, pts: lastItem(given)!.pts, date}});
  },

  'updates.getChannelDifference': (context, {channel: input, pts, limit}) => {
    const {world, userId, server} = context;
    const channel = readableChannel(context, input);
    const peer: PeerKey = `c${channel.id}`;
    if(pts < 1 || pts > channel.pts) raise(400, 'PERSISTENT_TIMESTAMP_INVALID');

    const missed = channel.journal.filter((entry) => entry.pts > pts);
    const final = {final: true};
    if(!missed.length) return {_: 'updates.channelDifferenceEmpty', pFlags: final, pts: channel.pts, timeout: 30};
    if(missed.length > server.differenceLimit * 10) return withPeers(context, tooLong(world, userId, peer, channel));

    const given = missed.slice(0, Math.min(limit || server.differenceLimit, server.differenceLimit));
    const {messages, others} = split(channel.messages, given, userId);
    return withPeers(context, {
      _: 'updates.channelDifference', pFlags: given.length === missed.length ? final : {}, pts: lastItem(given)!.pts, timeout: 30,
      new_messages: messages, other_updates: others
    });
  }
});

function tooLong(world: World, userId: number, peer: PeerKey, channel: Channel) {
  const messages = world.history(userId, peer).slice(-10).reverse().map((copy) => world.renderMessage(userId, copy));
  return {
    _: 'updates.channelDifferenceTooLong', pFlags: {final: true}, timeout: 30, dialog: {...world.renderDialog(userId, peer), peer: toPeer(peer), pts: channel.pts}, messages
  };
}
