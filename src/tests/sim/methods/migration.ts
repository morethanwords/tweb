import {copyIn, raise, type PeerKey} from '../world.ts';
import {answerUpdates, defineMethods} from '../server.ts';
import {FIRST_NEW_CHANNEL_ID, keyOf, readGroup, tellChannel} from './chats.ts';
import {newId} from './users.ts';

defineMethods({
  'messages.migrateChat': (context, params) => {
    const {world, userId} = context;
    const group = readGroup(context, params.chat_id), groupPeer: PeerKey = `g${group.id}`;
    if(group.creatorId !== userId) raise(400, 'CHAT_ADMIN_REQUIRED');

    const channel = world.addChannel({
      id: newId(world.channels, FIRST_NEW_CHANNEL_ID), title: group.title, creatorId: userId, memberIds: [...group.members.keys()], defaultBanned: group.defaultBanned
    });
    const peer = keyOf(channel);
    for(const [id, {inviterId, admin, rank}] of group.members) {
      Object.assign(channel.members.get(id)!, {inviterId, admin, rank});
      world.dialog(id, peer).notify = world.dialog(id, groupPeer).notify;
    }

    // before anything is said of it: a client joins the two histories by the group that comes with the message
    group.migratedTo = channel.id;
    ++group.version;
    tellChannel(world, channel);
    const {content} = world.send({fromId: userId, peer: groupPeer, action: {_: 'messageActionChatMigrateTo', channel_id: channel.id}});
    channel.migratedFrom = {chatId: group.id, maxIds: new Map([...group.members.keys()].map((id) => [id, copyIn(world.account(id), content)!.id]))};
    world.send({fromId: userId, peer, action: {_: 'messageActionChannelMigrateFrom', title: group.title, chat_id: group.id}});
    return answerUpdates(context);
  }
});
