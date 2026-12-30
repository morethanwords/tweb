import {Accessor, createRoot, createSignal, JSX} from 'solid-js';
import classNames from '@helpers/string/classNames';
import {hotRef} from '@helpers/hotModule';
import ProgressRing from '@components/progressRing';

const STAGE_SIZE = 360;

export type VideoRecordingMode = 'recording' | 'paused';

export default function VideoRecordingPanel(props: {
  mode: Accessor<VideoRecordingMode | undefined>,
  playing: Accessor<boolean>,
  progress: Accessor<number>,
  rootRef: (stage: HTMLDivElement) => void,
  ref: (video: HTMLVideoElement) => void,
  // * recorded as a reply to a story: the stage stands over the stories viewer
  overStories?: boolean
}): JSX.Element {
  return (
    <div
      ref={props.rootRef}
      class={classNames(
        'video-recording-stage',
        props.overStories && 'video-recording-stage--over-stories',
        props.mode() === 'recording' && 'video-recording-stage--recording',
        props.mode() === 'paused' && 'video-recording-stage--paused',
        props.playing() && 'video-recording-stage--playing'
      )}
    >
      <div
        class="video-recording-circle"
        style={{width: STAGE_SIZE + 'px', height: STAGE_SIZE + 'px'}}
      >
        <video
          class="video-recording-preview"
          ref={(el) => {
            el.muted = true;
            el.autoplay = true;
            el.playsInline = true;
            props.ref(el);
          }}
        />
        <ProgressRing
          size={STAGE_SIZE}
          ref={(svg) => svg.setAttribute('viewBox', `0 0 ${STAGE_SIZE} ${STAGE_SIZE}`)}
          strokeOpacity={0.9}
          class="video-recording-progress-ring"
          progress={props.progress()}
        />
      </div>
    </div>
  );
}

export interface VideoRecordingPanelHandle {
  element: HTMLDivElement;
  readonly previewVideo: HTMLVideoElement;
  setMode(mode: VideoRecordingMode): void;
  getMode(): VideoRecordingMode | undefined;
  startLivePreview(stream: MediaStream): void;
  reset(): void;
  setPlaying(isPlaying: boolean): void;
  getIsPlaying(): boolean;
  setProgress(progress: number): void;
  destroy(): void;
}

export function createVideoRecordingPanel(overStories?: boolean): VideoRecordingPanelHandle {
  return createRoot((dispose) => {
    const [mode, setModeSignal] = createSignal<VideoRecordingMode | undefined>(undefined);
    const [playing, setPlayingSignal] = createSignal(false);
    const [progress, setProgressSignal] = createSignal(0);

    let element!: HTMLDivElement;
    let previewVideo!: HTMLVideoElement;
    let liveToken = 0;
    let clearVideoTimer: number | undefined;

    VideoRecordingPanel({
      mode,
      playing,
      progress,
      rootRef: hotRef((stage: HTMLDivElement) => element = stage),
      ref: hotRef((video: HTMLVideoElement) => {
        // made anew by a hot update, it leaves its place to the one that has the camera or the recording
        if(import.meta.hot && (previewVideo?.srcObject || previewVideo?.src)) queueMicrotask(() => video.replaceWith(previewVideo));
        else previewVideo = video;
      }),
      overStories
    });

    const setMode = (m: VideoRecordingMode) => {
      if(clearVideoTimer) {
        clearTimeout(clearVideoTimer);
        clearVideoTimer = undefined;
      }
      setModeSignal(m);
      if(m === 'recording') setPlayingSignal(false);
    };

    const releasePreview = () => {
      previewVideo.srcObject = null;
      if(previewVideo.src) {
        previewVideo.removeAttribute('src');
        try {
          previewVideo.load();
        } catch(e) {}
      }
    };

    const startLivePreview = (stream: MediaStream) => {
      const token = ++liveToken;
      previewVideo.srcObject = stream;
      previewVideo.muted = true;
      previewVideo.play().catch(() => {});

      let safety: number | undefined;
      const reveal = () => {
        if(safety) {
          clearTimeout(safety);
          safety = undefined;
        }
        if(liveToken !== token) return;
        setMode('recording');
      };

      const rvfc = previewVideo as HTMLVideoElement & {requestVideoFrameCallback?: (cb: () => void) => number};
      if(typeof rvfc.requestVideoFrameCallback === 'function') {
        rvfc.requestVideoFrameCallback(() => reveal());
      } else {
        previewVideo.addEventListener('loadeddata', reveal, {once: true});
      }
      safety = window.setTimeout(reveal, 800);
    };

    // Hide the circle and release the preview. We DON'T clear the camera source
    // immediately: dropping the mode class fades the stage out over its opacity
    // transition while the last camera frame stays painted, so the brief
    // camera-off black frame never shows. The source is released after the fade.
    const reset = () => {
      ++liveToken;
      setModeSignal(undefined);
      setPlayingSignal(false);
      setProgressSignal(0);

      if(clearVideoTimer) clearTimeout(clearVideoTimer);
      clearVideoTimer = window.setTimeout(() => {
        clearVideoTimer = undefined;
        releasePreview();
      }, 250); // matches the .video-recording-stage opacity transition (.2s) + margin
    };

    return {
      get element() {
        return element;
      },
      get previewVideo() {
        return previewVideo;
      },
      setMode,
      getMode: () => mode(),
      startLivePreview,
      reset,
      setPlaying: (isPlaying: boolean) => setPlayingSignal(isPlaying),
      getIsPlaying: () => playing(),
      setProgress: (value: number) => setProgressSignal(value),
      destroy: () => {
        if(clearVideoTimer) clearTimeout(clearVideoTimer);
        releasePreview();
        element.remove();
        dispose();
      }
    };
  });
}
