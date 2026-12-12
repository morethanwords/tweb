import StreamManager from '@lib/calls/streamManager';
import getAudioConstraints from '@lib/calls/helpers/getAudioConstraints';
import getCallStream from '@lib/calls/helpers/getCallStream';
import getStream from '@lib/calls/helpers/getStream';
import getVideoConstraints from '@lib/calls/helpers/getVideoConstraints';
import {logger} from '@lib/logger';

const log = logger('GROUP-CALL');

export type MainStreamManager = StreamManager & {
  // Compatibility alias for microphone failures; media-specific UI uses the two explicit fields.
  inputError?: unknown,
  audioInputError?: unknown,
  videoInputError?: unknown
};

export default async function createMainStreamManager(muted?: boolean, joinVideo?: boolean) {
  const constraints: MediaStreamConstraints = {
    audio: getAudioConstraints(),
    video: joinVideo && getVideoConstraints()
  };

  const streamManager = new StreamManager() as MainStreamManager;

  try {
    const stream = await getCallStream(constraints, muted);
    streamManager.addStream(stream, 'input');
    return streamManager;
  } catch(err) {
    log.error('joinGroupCall combined getStream error', err, constraints);
    if(!joinVideo) {
      streamManager.inputError = streamManager.audioInputError = err;
      streamManager.inputStream = new MediaStream();
      return streamManager;
    }
  }

  // getUserMedia is all-or-nothing: after a failure probe each kind separately to find the device that failed.
  const [audioResult, videoResult] = await Promise.allSettled([
    getCallStream({audio: constraints.audio}, muted),
    getStream({video: constraints.video})
  ]);

  if(audioResult.status === 'fulfilled') {
    streamManager.addStream(audioResult.value, 'input');
  } else {
    streamManager.inputError = streamManager.audioInputError = audioResult.reason;
    log.error('joinGroupCall audio-only fallback failed', audioResult.reason, constraints.audio);
  }

  if(videoResult.status === 'fulfilled') {
    streamManager.addStream(videoResult.value, 'input');
  } else {
    streamManager.videoInputError = videoResult.reason;
    log.error('joinGroupCall video-only fallback failed', videoResult.reason, constraints.video);
  }

  return streamManager;
}
