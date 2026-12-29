import DEBUG from '@config/debug';
import {Middleware} from '@helpers/middleware';

import {log} from '@lib/hls/common';
import {hlsInstancesByVideo} from '@lib/hls/hlsInstancesByVideo';

type InitVideoHlsParameters = {
  video: HTMLVideoElement;
  src: string;
  middleware?: Middleware;
};

export async function initVideoHls({video, src, middleware}: InitVideoHlsParameters) {
  const {default: Hls} = await import('hls.js');

  log('initing video hls', src);

  const {fragLoadPolicy, playlistLoadPolicy} = Hls.DefaultConfig;
  // with no connection a request waits in the service worker: out of retries hls.js stops loading for good, with no error on the video
  const timeoutRetry = {maxNumRetry: Infinity, retryDelayMs: 0, maxRetryDelayMs: 0};

  const hls = new Hls({
    debug: DEBUG,
    startLevel: 0,
    testBandwidth: false,
    backBufferLength: 30,
    maxBufferLength: 60,
    maxMaxBufferLength: 60,
    maxFragLookUpTolerance: 0.001,
    maxBufferHole: 1,
    nudgeMaxRetry: 10000,
    fragLoadPolicy: {default: {...fragLoadPolicy.default, timeoutRetry}},
    playlistLoadPolicy: {default: {...playlistLoadPolicy.default, timeoutRetry}}
  });

  hlsInstancesByVideo.set(video, hls);

  hls.loadSource(src);
  hls.attachMedia(video as HTMLMediaElement);

  middleware?.onDestroy(() => {
    log('destroying Hls instance for video', src);
    hls.destroy();
  });
}
