// A browser never settles an operation of a connection that its close() overtakes: Firefox none of them, Chrome
// none but getStats and a sender's replaceTrack. Whatever waits for one would wait for good - a screen share stopped
// while it starts holds the queue behind it, a microphone opened as the call ends is never let go of. A connection
// made through settleOnClose rejects them instead, as it does an operation asked of it once closed. Only what is
// still in flight is kept for that, so a long call keeps no finished negotiation.
const inFlight: WeakMap<RTCPeerConnection, Set<(reason: unknown) => void>> = new WeakMap();

const OPERATIONS = ['createOffer', 'createAnswer', 'setLocalDescription', 'setRemoteDescription', 'addIceCandidate'] as const;

function untilClosed<T>(connection: RTCPeerConnection | undefined, operation: Promise<T>): Promise<T> {
  const rejects = connection && inFlight.get(connection);
  if(!rejects) {
    return operation;
  }

  return new Promise<T>((resolve, reject) => {
    rejects.add(reject);
    operation.then(resolve, reject).finally(() => rejects.delete(reject));
  });
}

export default function settleOnClose<T extends RTCPeerConnection>(connection: T): T {
  const rejects = new Set<(reason: unknown) => void>();
  inFlight.set(connection, rejects);

  const close = connection.close;
  connection.close = function(this: RTCPeerConnection) {
    close.call(this);
    const error = new DOMException('The RTCPeerConnection\'s signalingState is \'closed\'.', 'InvalidStateError');
    rejects.forEach((reject) => reject(error));
    rejects.clear();
  };

  for(const name of OPERATIONS) {
    const operation = connection[name] as (...args: unknown[]) => Promise<unknown>;
    (connection as any)[name] = function(this: RTCPeerConnection, ...args: unknown[]) {
      return untilClosed(this, operation.apply(this, args));
    };
  }

  return connection;
}

// A sender's replaceTrack, ended with its connection made through settleOnClose.
export function replaceTrackUntilClosed(
  connection: RTCPeerConnection | undefined,
  sender: RTCRtpSender,
  track: MediaStreamTrack | null
): Promise<void> {
  return untilClosed(connection, sender.replaceTrack(track));
}
