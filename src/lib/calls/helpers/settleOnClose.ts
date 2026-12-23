// A browser never settles operations a close() overtakes (Firefox none, Chrome all but getStats and replaceTrack), so whatever
// waits would wait for good. A connection made here rejects them; only in-flight ones are kept.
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

export function replaceTrackUntilClosed(
  connection: RTCPeerConnection | undefined,
  sender: RTCRtpSender,
  track: MediaStreamTrack | null
): Promise<void> {
  return untilClosed(connection, sender.replaceTrack(track));
}
