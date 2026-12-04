import DEBUG, {MOUNT_CLASS_TO} from '@config/debug';
import getScreenStream from '@lib/calls/helpers/getScreenStream';
import getCallStream from '@lib/calls/helpers/getCallStream';
import noop from '@helpers/noop';

/**
 * ! Use multiple constraints together only with first invoke
 */
export default function getStreamCached() {
  const _cache: {
    main: Partial<{
      audio: Promise<MediaStream>,
      video: Promise<MediaStream>
    }>,
    screen: Partial<{
      audio: Promise<MediaStream>,
      video: Promise<MediaStream>
    }>
  } = {
    main: {},
    screen: {}
  };

  return async(options: {
    isScreen: true,
    constraints: DisplayMediaStreamOptions,
  } | {
    isScreen?: false,
    constraints: MediaStreamConstraints,
    muted: boolean
  }) => {
    const {isScreen, constraints} = options;
    const cache = _cache[isScreen ? 'screen' : 'main'];
    let promise: Promise<MediaStream> = cache[constraints.audio ? 'audio' : 'video'];

    if(!promise) {
      promise = (isScreen ? getScreenStream : getCallStream)(constraints, (options as any).muted);
      // * what is kept for a second ask fails as the ask does (no access to the device): the one who asked hears of it,
      // * so nobody waiting on the kept copy is no unhandled rejection
      const keep = (onSettled: () => void) => {
        const kept = promise.finally(onSettled);
        kept.catch(noop);
        return kept;
      };
      if(constraints.audio && !cache.audio) cache.audio = keep(() => cache.audio = undefined);
      if(constraints.video && !cache.video) cache.video = keep(() => cache.video = undefined);
    }

    try {
      return await promise;
      /* let out: Partial<{
        audio: MediaStream,
        video: MediaStream
      }> = {};

      await Promise.all([
        constraints.audio && cache.audio.then((stream) => out.audio = stream),
        constraints.video && cache.video.then((stream) => out.video = stream)
      ].filter(Boolean));

      return out; */
    } catch(err) {
      throw err;
    }
  };
}

DEBUG && (MOUNT_CLASS_TO.getStreamCached = getStreamCached);
