import '@helpers/peerIdPolyfill';
import {ApiUpdatesManager} from '@appManagers/apiUpdatesManager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {logger, LogTypes} from '@lib/logger';
import {TimeManager} from '@lib/mtproto/timeManager';
import {Message, Peer, Update, Updates} from '@layer';

const knownPeers = () => ({
  appUsersManager: {saveApiUsers: vi.fn(), hasUser: () => true},
  appChatsManager: {saveApiChatsOfUpdates: vi.fn(), hasChat: () => true, getChat: (): undefined => undefined},
  appPeersManager: {getPeerId}
});

export default function createUpdatesManager() {
  const manager = new ApiUpdatesManager() as any;
  const saved: Update[] = [];
  Object.assign(manager, {
    log: logger('UPDATES', LogTypes.None),
    ...knownPeers(),
    saveUpdate: (update: Update) => saved.push(update)
  });
  Object.assign(manager.updatesState, {pts: 1, seq: 1, date: 1});

  return {manager, saved};
}

/** An updates manager whose differences the server answers through `invokeApi` and whose updates go to `dispatchEvent`; channel 50 is the one asked about */
export function createDifferenceManager(invokeApi: (...args: any[]) => any, appMessagesManager: object, dispatchEvent: (...args: any[]) => any = vi.fn()) {
  const peers = knownPeers();
  const manager = new ApiUpdatesManager() as any;
  Object.assign(manager, {
    log: logger('UPDATES', LogTypes.None),
    apiManager: {invokeApi},
    ...peers,
    appChatsManager: {...peers.appChatsManager, getChannelInput: () => ({_: 'inputChannel', channel_id: 50, access_hash: '1'})},
    dialogsStorage: {applyResponseTopics: vi.fn()},
    appMessagesManager,
    rootScope: {dispatchEvent: vi.fn()},
    timeManager: new TimeManager(),
    dispatchEvent
  });
  Object.assign(manager.updatesState, {pts: 1, seq: 1, date: 1});

  return manager;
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
