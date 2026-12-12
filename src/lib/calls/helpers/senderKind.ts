export function findSenderTransceiver(connection: RTCPeerConnection, sender: RTCRtpSender) {
  return connection.getTransceivers().find((transceiver) => transceiver.sender === sender);
}

// `sender.track` is not bound yet in the createTransceiver→replaceTrack gap; a sendonly transceiver's receiver still exposes a track.
export default function senderKind(connection: RTCPeerConnection, sender: RTCRtpSender): 'audio' | 'video' {
  const transceiver = findSenderTransceiver(connection, sender);
  return transceiver?.receiver?.track?.kind === 'video' ? 'video' : 'audio';
}
