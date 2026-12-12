import getPeerThreadKey from '@appManagers/utils/messages/getPeerThreadKey';

/** Thread-scoped in a forum topic or saved sub-dialog; shared by the manager's pin cache and the UI's `hiddenPinnedMessages` state so both key the same way */
export default function getPinnedMessagesKey(peerId: PeerId, threadId?: number) {
  return getPeerThreadKey(peerId, threadId);
}
