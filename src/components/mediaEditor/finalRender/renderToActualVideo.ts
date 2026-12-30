import {createSignal, getOwner, runWithOwner} from 'solid-js';
import {animate} from '@helpers/animation';
import {canvasToOptionalBlob} from '@helpers/canvas/canvasToBlob';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';
import ListenerSetter from '@helpers/listenerSetter';
import {MediaSize} from '@helpers/mediaSize';
import noop from '@helpers/noop';
import clamp from '@helpers/number/clamp';
import {logger} from '@lib/logger';
import {useMediaEditorContext} from '@components/mediaEditor/context';
import {supportsAudioEncoding} from '@components/mediaEditor/support';
import {delay, snapToViewport} from '@components/mediaEditor/utils';
import {RenderingPayload} from '@components/mediaEditor/webgl/initWebGL';
import calcCodecAndBitrate, {BITRATE_TARGET_FPS} from '@components/mediaEditor/finalRender/calcCodecAndBitrate';
import {FRAMES_PER_SECOND} from '@components/mediaEditor/finalRender/constants';
import {MediaEditorFinalResultPayload} from '@components/mediaEditor/finalRender/createFinalResult';
import drawStickerLayer from '@components/mediaEditor/finalRender/drawStickerLayer';
import drawTextLayer from '@components/mediaEditor/finalRender/drawTextLayer';
import extractAudioFragment from '@components/mediaEditor/finalRender/extractAudioFragment';
import {generateVideoPreview} from '@components/mediaEditor/finalRender/generateVideoPreview';
import {ScaledLayersAndLines} from '@components/mediaEditor/finalRender/getScaledLayersAndLines';
import createRenderResources from '@components/mediaEditor/finalRender/renderResources';


type Args = {
  renderingPayload: NonNullable<RenderingPayload>;
  hasAnimatedStickers: boolean;
  scaledLayers: ScaledLayersAndLines['scaledLayers'];
  scaledWidth: number;
  scaledHeight: number;
  ctx: CanvasRenderingContext2D;
  imageCanvasGL: WebGLRenderingContext;
  imageCanvas: HTMLCanvasElement;
  drawToImageCanvas: () => void;
  brushCanvas: HTMLCanvasElement;
  resultCanvas: HTMLCanvasElement;
};

const EXPECTED_FPS = 30;
const VIDEO_COMPARISON_ERROR = 0.0001;

const THUMBNAIL_MAX_SIZE = 720;

const log = logger('MediaEditor.createFinalResult.renderToActualVideo');

export default async function renderToActualVideo({
  renderingPayload,
  hasAnimatedStickers,
  scaledWidth,
  scaledHeight,
  scaledLayers,
  ctx,
  imageCanvasGL: gl,
  imageCanvas,
  drawToImageCanvas,
  brushCanvas,
  resultCanvas
}: Args) {
  const _context = useMediaEditorContext();
  if(!_context) throw new Error('MediaEditorContext is not available');
  const context = _context;

  const {
    editorState: {pixelRatio},
    mediaState: {videoCropStart, videoCropLength, videoMuted, videoThumbnailPosition},
    getMediaBlob,
    dontCreatePreview
  } = context;

  const {media: {video: _video}} = renderingPayload;
  if(!_video) throw new Error('Video element is missing');
  const video = _video;

  const owner = getOwner();

  // the server rejects a profile video over 30fps or 10s; backs up the trim UI's clamp
  const AVATAR_MAX_FPS = 30;
  const AVATAR_MAX_DURATION = 10;
  const minEncodeInterval = context.isVideoAvatarMode ? 1 / AVATAR_MAX_FPS : 0;

  video.muted = true;
  const startTime = video.duration * videoCropStart;
  const rawEndTime = video.duration * (videoCropStart + videoCropLength);
  const endTime = context.isVideoAvatarMode ? Math.min(rawEndTime, startTime + AVATAR_MAX_DURATION) : rawEndTime;

  const creationProgress = createSignal(0);
  const [progress, setProgress] = creationProgress;

  const resources = createRenderResources();
  const {renderers} = resources;

  const thumbnailCanvas = document.createElement('canvas');
  [thumbnailCanvas.width, thumbnailCanvas.height] = snapToViewport(scaledWidth / scaledHeight, Math.min(scaledWidth, THUMBNAIL_MAX_SIZE), Math.min(scaledHeight, THUMBNAIL_MAX_SIZE));
  const thumbnailCtx = thumbnailCanvas.getContext('2d');

  // The right handle marks the first excluded instant. Keep the fallback seek inside the clip too.
  const thumbnailTime = clamp(videoThumbnailPosition * video.duration, startTime, Math.max(startTime, endTime - 1 / EXPECTED_FPS));
  // The encode loop uses clip-relative time. The fallback seeks in source time.
  const thumbnailTimeInClip = thumbnailTime - startTime;

  let
    currentVideoFrameDeferred: CancellablePromise<number> | undefined,
    encodingPausedDeferred: CancellablePromise<void> | undefined,
    lastTime = 0,
    lastEncodedTime = -Infinity,
    frameCallbackId = 0,
    drewThumbnail = false,
    canceled = false,
    progressRAF = 0
  ;

  const canceledDeferred = deferredPromise<never>();
  // Cancellation can reject before anything races this promise, so attach a handler immediately.
  canceledDeferred.catch(noop);

  function throwIfCanceled() {
    if(canceled) throw ThrowReason.Canceled;
  }

  function raceCancel<T>(p: Promise<T>): Promise<T> {
    return Promise.race([p, canceledDeferred]) as Promise<T>;
  }

  const listenerSetter = new ListenerSetter;

  listenerSetter.add(window)('focus', () => {
    log('window focus changed', 'focused');
    encodingPausedDeferred?.resolve?.();
    encodingPausedDeferred = undefined;
  });

  listenerSetter.add(window)('blur', () => {
    log('window focus changed', 'blurred');
    encodingPausedDeferred = deferredPromise();
    currentVideoFrameDeferred?.reject(ThrowReason.EncodingPaused);
  });

  async function initMuxerAndEncoder() {
    const {BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output} = await import('mediabunny');

    let audioBuffer: AudioBuffer | undefined;

    const mediaBlob = await getMediaBlob();
    if(mediaBlob && !videoMuted && await supportsAudioEncoding()) {
      try {
        audioBuffer = await extractAudioFragment(mediaBlob, startTime, endTime);
      } catch{}
    }

    const output = new Output({
      format: new Mp4OutputFormat({fastStart: 'in-memory'}),
      target: new BufferTarget()
    });

    const videoSource = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(videoSource);

    const audioSource = audioBuffer ? new EncodedAudioPacketSource('opus') : undefined;
    if(audioSource) output.addAudioTrack(audioSource);

    await output.start();

    // packets must be added sequentially (decode order + backpressure), but the encoder callback is sync
    let videoAddChain: Promise<unknown> = Promise.resolve();

    const encoder = new VideoEncoder({
      output: (chunk, meta) => {
        videoAddChain = videoAddChain.then(() => videoSource.add(EncodedPacket.fromEncodedChunk(chunk), meta));
        videoAddChain.catch(noop); // the rejection still surfaces when the chain is awaited before finalize
      },
      error: (e) => console.error(e)
    });

    const codecAndBitrate = calcCodecAndBitrate(scaledWidth, scaledHeight, BITRATE_TARGET_FPS);
    // * more than the source has adds nothing but weight
    if(mediaBlob) codecAndBitrate.bitrate = Math.min(codecAndBitrate.bitrate, mediaBlob.size * 8 / video.duration);
    // the server's profile-video limit is ~2MB; the generic bitrate would exceed it
    if(context.isVideoAvatarMode) {
      const AVATAR_MAX_BITRATE = 1.5e6;
      codecAndBitrate.bitrate = Math.min(codecAndBitrate.bitrate, AVATAR_MAX_BITRATE);
    }

    encoder.configure({
      width: scaledWidth,
      height: scaledHeight,
      ...codecAndBitrate
    });

    return {
      output,
      encoder,
      audioBuffer,
      addAudioChunk: audioSource ? (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) =>
        audioSource.add(EncodedPacket.fromEncodedChunk(chunk), meta) : undefined,
      waitForVideoPackets: () => videoAddChain
    };
  }

  function drawToTexture() {
    gl.bindTexture(gl.TEXTURE_2D, renderingPayload.texture);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, video);
  }

  enum ThrowReason {
    EncodingPaused,
    TimeLoopback,
    Canceled
  };

  async function prepareAndRenderFrame(encoder: VideoEncoder, frameNo: number) {
    const frameDeferred = currentVideoFrameDeferred = deferredPromise<number>();

    const callback = (mediaTime: number) => {
      drawToTexture();
      video.pause();

      frameDeferred.resolve(mediaTime);
    };

    if(frameNo === 0) callback(0);
    else {
      frameCallbackId = video.requestVideoFrameCallback((_, {mediaTime}) => void callback(mediaTime));
      if(video.paused) await video.play();
    }

    let mediaTime: number;
    try {
      mediaTime = await frameDeferred;
    } catch(e: unknown) {
      video.pause();
      if(e === ThrowReason.Canceled || canceled) throw ThrowReason.Canceled;
      if(e === ThrowReason.EncodingPaused && encodingPausedDeferred) {
        await encodingPausedDeferred;
        log('paused case was playing', lastTime + startTime);
        const deferred = deferredPromise<void>();

        listenerSetter.add(video)('seeked', () => {
          deferred.resolve();
        }, {once: true});

        video.currentTime = lastTime + startTime;

        await deferred;
      }
      throw e;
    }

    const currentTime = frameNo === 0 ? 0 : mediaTime - startTime;
    if(currentTime < lastTime) throw ThrowReason.TimeLoopback;

    if(hasAnimatedStickers) {
      const untilFrame = Math.round(currentTime * EXPECTED_FPS);
      for(let frame = Math.round(lastTime * EXPECTED_FPS) + 1; frame < untilFrame; frame++) {
        await renderFrame({
          frameNo: frame / EXPECTED_FPS * FRAMES_PER_SECOND | 0,
          timestamp: frame / EXPECTED_FPS * 1e6 | 0,
          appendToMuxer: true,
          encoder
        });
      }
    }

    lastTime = currentTime;

    if(frameNo !== 0 && currentTime - lastEncodedTime < minEncodeInterval - VIDEO_COMPARISON_ERROR) {
      return;
    }
    lastEncodedTime = currentTime;

    await renderFrame({
      frameNo: currentTime * FRAMES_PER_SECOND | 0,
      timestamp: currentTime * 1e6 | 0,
      appendToMuxer: true,
      encoder
    });

    if(!drewThumbnail && thumbnailTimeInClip - 0.5 / EXPECTED_FPS <= currentTime && currentTime <= thumbnailTimeInClip + 0.5 / EXPECTED_FPS) {
      if(thumbnailCtx) {
        drewThumbnail = true;
        thumbnailCtx.drawImage(resultCanvas, 0, 0, thumbnailCanvas.width, thumbnailCanvas.height);
      }
    }
  }

  type RenderFrameArgs = {
    frameNo: number;
    timestamp: number;
    appendToMuxer: boolean;
    encoder: VideoEncoder;
  };

  async function renderFrame({frameNo, timestamp, appendToMuxer, encoder}: RenderFrameArgs) {
    const promises = Array.from(renderers.values()).map((renderer) =>
      renderer.renderFrame(frameNo % (renderer.getTotalFrames()))
    );

    await Promise.all(promises);

    drawToImageCanvas();

    ctx.clearRect(0, 0, scaledWidth, scaledHeight);
    ctx.drawImage(imageCanvas, 0, 0);
    ctx.drawImage(brushCanvas, 0, 0);

    scaledLayers.forEach((layer) => {
      if(layer.type === 'text') drawTextLayer(context, ctx, layer);
      if(layer.type === 'sticker') {
        const renderer = renderers.get(layer.id);
        if(renderer) drawStickerLayer(context, ctx, layer, renderer.getRenderedFrame(), renderer.getRatio());
      }
    });

    if(!appendToMuxer) return;

    const videoFrame = new VideoFrame(resultCanvas, {timestamp});

    encoder.encode(videoFrame);
    videoFrame.close();
  }

  function updateProgress(targetProgress: number) {
    const speed = 0.05;
    const currentProgress = progress();

    const delta = targetProgress - currentProgress;

    if(delta < 0.0025) {
      setProgress(targetProgress);
      return;
    }

    setProgress(currentProgress + delta * speed);

    progressRAF = requestAnimationFrame(() => updateProgress(targetProgress));
  }

  setProgress(0);

  const preview = dontCreatePreview ? undefined : await runWithOwner(owner, () => generateVideoPreview({scaledWidth, scaledHeight}));

  function release() {
    try {
      video.cancelVideoFrameCallback?.(frameCallbackId);
    } catch{}
    resources.release();
    listenerSetter.removeAll();
    cancelAnimationFrame(progressRAF);
    clearMediaElementSource(video);
  }

  const resultPromise = new Promise<MediaEditorFinalResultPayload>(async(resolve, reject) => {
    try {
      const firstFrameSeekDeferred = deferredPromise<void>();
      video.currentTime = video.duration * videoCropStart;
      video.addEventListener('seeked', () => void firstFrameSeekDeferred.resolve(), {once: true});

      const initResults = await raceCancel(Promise.all([
        initMuxerAndEncoder().then(resources.setEncoder),
        delay(200),
        firstFrameSeekDeferred,
        Promise.all(scaledLayers.map((layer) => resources.startSticker(layer, pixelRatio)))
      ]));
      const {output, encoder, audioBuffer, addAudioChunk, waitForVideoPackets} = initResults[0];
      throwIfCanceled();

      let frameNo = 0;

      let done = false;

      animate(() => {
        // * let go of: no focus comes any more to end a pause (its listener went too)
        if(resources.isReleased()) return false;
        if(encodingPausedDeferred) return true;
        if(canceled) {
          done = true;
          return false;
        }

        if(video.currentTime >= endTime - VIDEO_COMPARISON_ERROR) {
          done = true;
          currentVideoFrameDeferred?.resolve(endTime);
        }
        return !done;
      });

      while(video.currentTime < endTime - VIDEO_COMPARISON_ERROR) {
        throwIfCanceled();

        try {
          log('prepareAndRenderFrame', frameNo);
          if(encodingPausedDeferred) {
            log('paused case was paused', lastTime + startTime);
            await raceCancel(encodingPausedDeferred);
          }
          await prepareAndRenderFrame(encoder, frameNo);
        } catch(e: unknown) {
          if(e === ThrowReason.Canceled || canceled) throw ThrowReason.Canceled;
          if(typeof e !== 'number') break;

          if(e === ThrowReason.EncodingPaused) {
            if(encodingPausedDeferred) await raceCancel(encodingPausedDeferred);
          } else if(e === ThrowReason.TimeLoopback) break;
        }

        updateProgress(clamp((video.currentTime - startTime) / (endTime - startTime), 0, 1));
        frameNo++;
      }

      done = true;
      video.cancelVideoFrameCallback(frameCallbackId);
      video.pause();
      throwIfCanceled();

      if(!drewThumbnail && thumbnailCtx) {
        const deferred = deferredPromise<void>();

        video.addEventListener('seeked', () => {
          deferred.resolve();
        }, {once: true});
        video.currentTime = thumbnailTime;

        await raceCancel(Promise.race([deferred, delay(2_000)]));
        throwIfCanceled();

        drawToTexture();
        await renderFrame({frameNo: 0, timestamp: 0, appendToMuxer: false, encoder});

        drewThumbnail = true;
        thumbnailCtx.drawImage(resultCanvas, 0, 0, thumbnailCanvas.width, thumbnailCanvas.height);
      }

      if(audioBuffer && addAudioChunk) await raceCancel(encodeAndMuxAudio(audioBuffer, addAudioChunk));
      throwIfCanceled();

      await raceCancel(encoder.flush());
      throwIfCanceled();

      await raceCancel(waitForVideoPackets());
      throwIfCanceled();

      await raceCancel(output.finalize());
      throwIfCanceled();

      release();

      const {buffer} = output.target;
      if(!buffer) throw new Error('Failed to finalize video buffer');

      setProgress(1);

      const thumbBlob = drewThumbnail ? await canvasToOptionalBlob(thumbnailCanvas) : undefined;

      resolve({
        blob: new Blob([buffer], {type: 'video/mp4'}),
        hasSound: !!audioBuffer,
        thumb: thumbBlob ? {
          blob: thumbBlob,
          size: new MediaSize(thumbnailCanvas.width, thumbnailCanvas.height)
        } : undefined
      });
    } catch(e: unknown) {
      release();
      reject(e === ThrowReason.Canceled || canceled ? ThrowReason.Canceled : e);
    }
  });

  let result: MediaEditorFinalResultPayload | undefined;

  resultPromise.then((value) => (result = value)).catch(noop);

  return {
    preview,
    isVideo: true,
    videoDuration: video.duration,
    getResult: () => {
      return result ?? resultPromise;
    },
    cancel: () => {
      if(canceled) return;
      canceled = true;
      canceledDeferred.reject(ThrowReason.Canceled);
      currentVideoFrameDeferred?.reject(ThrowReason.Canceled);
      encodingPausedDeferred?.resolve?.();
    },
    creationProgress
  };
}

async function encodeAndMuxAudio(audioBuffer: AudioBuffer, onChunk: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => Promise<void>) {
  const sampleRate = audioBuffer.sampleRate;
  const numChannels = audioBuffer.numberOfChannels;
  const totalFrames = audioBuffer.length;


  const interleaved = new Float32Array(totalFrames * numChannels);
  for(let ch = 0; ch < numChannels; ch++) {
    const channelData = audioBuffer.getChannelData(ch);
    for(let i = 0; i < totalFrames; i++) {
      interleaved[i * numChannels + ch] = channelData[i];
    }
  }

  // The encoder's output callback is synchronous, so chain packet writes to preserve decode order and backpressure.
  let addChain: Promise<unknown> = Promise.resolve();

  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      addChain = addChain.then(() => onChunk(chunk, meta));
      addChain.catch(noop);
    },
    error: (e) => console.error('AudioEncoder error:', e)
  });

  encoder.configure({
    codec: 'opus',
    sampleRate,
    numberOfChannels: audioBuffer.numberOfChannels,
    bitrate: 128000
  });

  const audioData = new AudioData({
    format: 'f32',
    sampleRate,
    numberOfFrames: audioBuffer.duration * audioBuffer.sampleRate,
    numberOfChannels: audioBuffer.numberOfChannels,
    timestamp: 0,
    data: interleaved
  });

  encoder.encode(audioData);
  audioData.close();

  await encoder.flush();
  encoder.close();
  await addChain;
}
