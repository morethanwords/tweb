import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppPeersManager} from '@appManagers/appPeersManager';
import type {InputPeer} from '@layer';

export const replyInputPeer: InputPeer.inputPeerChannel = {_: 'inputPeerChannel', channel_id: 777, access_hash: '1'};

export function makeReplyInputManager(myId?: PeerId) {
  const manager = new AppMessagesManager();
  Object.assign(manager as any, {
    appPeersManager: {
      peerId: myId,
      canManageDirectMessages: () => false,
      isSavedDialog: AppPeersManager.prototype.isSavedDialog,
      getInputPeerById: () => replyInputPeer
    },
    getMessageByPeer: (): undefined => undefined,
    isEphemeralMessage: () => false,
    isEphemeralMessageId: () => false
  });
  return manager;
}
