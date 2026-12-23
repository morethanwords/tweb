import DEBUG, {MOUNT_CLASS_TO} from '@config/debug';
import {appSettings, setAppSettings} from '@stores/appSettings';
import {logger} from '@lib/logger';

const log = logger('getStream');

// A stale exact device id gives `NotFoundError` in Firefox and `OverconstrainedError` in Chromium and Safari.
function isMissingDeviceError(err: unknown): boolean {
  if(!err || typeof err !== 'object') return false;
  const name = (err as {name?: unknown}).name;
  return name === 'OverconstrainedError' || name === 'NotFoundError';
}

type StrippedConstraint<T> = {value: T, stripped: boolean};
function stripDeviceId<T extends boolean | MediaTrackConstraints | undefined>(
  constraint: T
): StrippedConstraint<T> {
  if(!constraint || typeof constraint !== 'object') return {value: constraint, stripped: false};
  if(!('deviceId' in constraint)) return {value: constraint, stripped: false};
  const {deviceId: _, ...rest} = constraint as MediaTrackConstraints & {deviceId?: unknown};
  return {value: rest as T, stripped: true};
}

function applyMuted(stream: MediaStream, muted: boolean | undefined): MediaStream {
  if(muted !== undefined) {
    // A combined audio+video acquisition must not disable the camera when the user joins muted.
    stream.getAudioTracks().forEach((track) => track.enabled = !muted);
  }
  return stream;
}

function getRequestedDeviceId(constraint: boolean | MediaTrackConstraints | undefined): string | undefined {
  if(!constraint || typeof constraint !== 'object') return undefined;
  const {deviceId} = constraint;
  if(typeof deviceId === 'string') return deviceId;
  if(!deviceId || typeof deviceId !== 'object' || Array.isArray(deviceId)) return undefined;
  const {exact} = deviceId as ConstrainDOMStringParameters;
  return typeof exact === 'string' ? exact : undefined;
}

function clearStaleDeviceId(kind: 'microphoneId' | 'cameraId', requestedDeviceId: string | undefined): boolean {
  if(!requestedDeviceId || appSettings.callDevices?.[kind] !== requestedDeviceId) return false;
  setAppSettings('callDevices', kind, '');
  return true;
}

// Incremental retry so a working preference is not thrown out with a dead one: probe each exact deviceId separately
// before dropping all. `muted: undefined` leaves the tracks' enabled flags alone.
export default async function getStream(
  constraints: MediaStreamConstraints,
  muted?: boolean
): Promise<MediaStream> {
  try {
    return applyMuted(await navigator.mediaDevices.getUserMedia(constraints), muted);
  } catch(err) {
    if(!isMissingDeviceError(err)) throw err;

    const audio = stripDeviceId(constraints.audio);
    const video = stripDeviceId(constraints.video);
    const requestedMicrophoneId = getRequestedDeviceId(constraints.audio);
    const requestedCameraId = getRequestedDeviceId(constraints.video);

    if(!audio.stripped && !video.stripped) throw err;

    log.warn('saved device id is stale, attempting fallback', {audioHadDeviceId: audio.stripped, videoHadDeviceId: video.stripped, error: (err as {name?: string})?.name});

    if(audio.stripped && video.stripped) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: constraints.audio,
          video: video.value
        });
        clearStaleDeviceId('cameraId', requestedCameraId);
        log('camera device was stale; kept microphone, cleared cameraId');
        return applyMuted(stream, muted);
      } catch(err2) {
        if(!isMissingDeviceError(err2)) throw err2;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: audio.value,
          video: constraints.video
        });
        clearStaleDeviceId('microphoneId', requestedMicrophoneId);
        log('microphone device was stale; kept camera, cleared microphoneId');
        return applyMuted(stream, muted);
      } catch(err3) {
        if(!isMissingDeviceError(err3)) throw err3;
      }
    }

    const clearedMicrophone = audio.stripped && clearStaleDeviceId('microphoneId', requestedMicrophoneId);
    const clearedCamera = video.stripped && clearStaleDeviceId('cameraId', requestedCameraId);

    log.warn('clearing stale device id(s), retrying on OS defaults', {clearedMicrophone, clearedCamera});

    return applyMuted(await navigator.mediaDevices.getUserMedia({
      audio: audio.value,
      video: video.value
    }), muted);
  }
}

DEBUG && (MOUNT_CLASS_TO.getStream = getStream);
