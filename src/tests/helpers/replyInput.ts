import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppPeersManager} from '@appManagers/appPeersManager';
import type {InputPeer} from '@layer';

// An AppMessagesManager that only builds what a reply asks the server for (getInputReplyTo), in channel 777: no message
// is known to it, none is ephemeral, and it manages no monoforum. A thread is of Saved Messages when its peer is `myId`,
// the account's own (none unless given).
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
