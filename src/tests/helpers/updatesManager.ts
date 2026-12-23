import '@helpers/peerIdPolyfill';
import {ApiUpdatesManager} from '@appManagers/apiUpdatesManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {logger, LogTypes} from '@lib/logger';
import {Message, Peer, Update, Updates} from '@layer';

export default function createUpdatesManager() {
  const manager = new ApiUpdatesManager() as any;
  const saved: Update[] = [];
  Object.assign(manager, {
    log: logger('UPDATES', LogTypes.None),
    appUsersManager: {saveApiUsers: vi.fn(), hasUser: () => true},
    appChatsManager: {saveApiChatsOfUpdates: vi.fn(), hasChat: () => true, getChat: (): undefined => undefined},
    appPeersManager: {getPeerId},
    saveUpdate: (update: Update) => saved.push(update)
  });
  Object.assign(manager.updatesState, {pts: 1, seq: 1, date: 1});

  return {manager, saved};
}

export function push(manager: any, update: Update) {
  manager.processUpdateMessage({_: 'updateShort', date: 2, update} as Updates.updateShort);
}

function textMessageUpdate<T extends 'updateNewMessage' | 'updateNewChannelMessage'>(
  type: T,
  peer: Peer,
  fromId: Peer,
  id: number,
  pts: number,
  extra?: Partial<Message.message>
) {
  return {
    _: type,
    message: {_: 'message', id, peer_id: peer, from_id: fromId, pFlags: {}, date: 2, message: 'hi', ...extra},
    pts,
    pts_count: 1
  } as Extract<Update, {_: T}>;
}

export function newChannelMessageUpdate(channelId: ChatId, id: number, pts: number, extra?: Partial<Message.message>) {
  return textMessageUpdate('updateNewChannelMessage', {_: 'peerChannel', channel_id: channelId}, {_: 'peerUser', user_id: 7}, id, pts, extra);
}

export function newMessageUpdate(userId: UserId, id: number, pts: number, extra?: Partial<Message.message>) {
  const peer: Peer = {_: 'peerUser', user_id: userId};
  return textMessageUpdate('updateNewMessage', peer, peer, id, pts, extra);
}
