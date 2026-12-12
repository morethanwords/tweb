import type {PeerSettings} from '@layer';

export default function isSuspiciousPeer(peerId: PeerId, peerSettings?: PeerSettings) {
  return peerId.isUser() && !!(
    peerSettings?.pFlags.report_spam ||
    peerSettings?.pFlags.block_contact
  );
}

// * a message the account sent ends that state, as on iOS: the report and block offers go, an Add Contact one stays
export function endSuspiciousPeerSettings(peerSettings: PeerSettings) {
  delete peerSettings.pFlags.report_spam;
  delete peerSettings.pFlags.block_contact;
}
