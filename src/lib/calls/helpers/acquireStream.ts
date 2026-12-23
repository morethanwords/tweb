import getStream from '@lib/calls/helpers/getStream';
import stopTrack from '@lib/calls/helpers/stopTrack';

export type StreamAcquisition = {
  // `undefined` if disposed before getUserMedia resolved; once disposed a rejection is swallowed.
  promise: Promise<MediaStream>,
  // Idempotent; stops the stream the moment it resolves if it has not yet.
  dispose: () => void
};

// getUserMedia cannot be cancelled: an owner torn down mid-acquire would leave the camera/mic live. Owners without
// their own lifecycle state (call instances guard with `isClosing`) acquire through here instead of raw `getStream`.
export default function acquireStream(
  constraints: MediaStreamConstraints,
  muted?: boolean
): StreamAcquisition {
  let disposed = false;
  let acquired: MediaStream | undefined;

  const promise = (async() => {
    let stream: MediaStream;
    try {
      stream = await getStream(constraints, muted);
    } catch(err) {
      if(disposed) return undefined;
      throw err;
    }

    if(disposed) {
      stream.getTracks().forEach((track) => stopTrack(track));
      return undefined;
    }

    acquired = stream;
    return stream;
  })();

  const dispose = () => {
    disposed = true;
    if(acquired) {
      acquired.getTracks().forEach((track) => stopTrack(track));
      acquired = undefined;
    }
  };

  return {promise, dispose};
}
