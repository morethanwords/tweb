import constraintSupported from '@environment/constraintSupport';
import pause from '@helpers/schedulers/pause';
import getStream from '@lib/calls/helpers/getStream';
import stopTrack from '@lib/calls/helpers/stopTrack';
import denoiseMicrophone, {RnnoiseLoadingError, shouldUseRnnoise} from '@lib/calls/noiseSuppression/noiseSuppression';
import {logger} from '@lib/logger';

const log = logger('getCallStream');
// The RNNoise model can finish loading before a group call has adopted the track, so retry recapture for a while.
const ADOPTION_POLL_MS = 1000;
const ADOPTION_TIMEOUT_MS = 30000;

async function upgradeWhenLoaded(track: MediaStreamTrack, loaded: Promise<unknown>) {
  try {
    await loaded;
    const {recaptureCallMicrophone} = await import('@lib/calls/applyDeviceToActiveCall');
    for(let waited = 0; waited <= ADOPTION_TIMEOUT_MS; waited += ADOPTION_POLL_MS) {
      if(track.readyState !== 'live' || !shouldUseRnnoise()) return;
      if(await recaptureCallMicrophone(track)) return;
      await pause(ADOPTION_POLL_MS);
    }
  } catch(err) {
    log.warn('moving the microphone onto RNNoise failed', err);
  }
}

// Previews, level meters and voice messages stay on plain getStream.
export default async function getCallStream(constraints: MediaStreamConstraints, muted?: boolean) {
  const stream = await getStream(constraints, muted);
  if(!constraints.audio || !shouldUseRnnoise() || !stream.getAudioTracks().length) {
    return stream;
  }

  let loading: Promise<unknown>;
  try {
    return await denoiseMicrophone(stream);
  } catch(err) {
    log.warn('RNNoise did not start', err);
    if(err instanceof RnnoiseLoadingError) loading = err.loaded;
  }

  // A live track does not get the browser's suppression switched on, so the microphone is captured again with it.
  if(!constraintSupported('noiseSuppression')) {
    return stream;
  }

  const audio = typeof(constraints.audio) === 'object' ? constraints.audio : {};
  let replacement: MediaStream;
  try {
    replacement = await getStream({audio: {...audio, noiseSuppression: true}}, muted);
  } catch(err) {
    log.warn('recapturing the microphone failed', err);
    return stream;
  }

  stream.getAudioTracks().forEach((track) => stopTrack(track));
  const [microphone] = replacement.getAudioTracks();
  if(loading && microphone) {
    void upgradeWhenLoaded(microphone, loading);
  }

  return new MediaStream([...replacement.getAudioTracks(), ...stream.getVideoTracks()]);
}
