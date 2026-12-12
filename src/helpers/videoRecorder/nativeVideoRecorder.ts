// Round notes are square (iOS/Desktop 400×400, Android 384×384; we use 400). Cameras output rectangles and MediaRecorder
// would encode that, so the file would be neither square nor match documentAttributeVideo w/h: a centre-cropped square
// on a fixed-size canvas fixes the encoded size. `stream` stays the RAW camera+mic stream (the preview circle shows it,
// the waveform taps its audio); the MediaRecorder records the canvas stream.
//
// Round notes are sent as mp4 (the only container every recipient, iOS/macOS included, can play), but Chrome's mp4
// MediaRecorder emits data only at stop(), so a mid-recording snapshot for the paused preview would be empty: a SECOND,
// webm recorder on the same stream serves getSnapshot() alone (webm timeslice chunks play independently). The sent
// file is always the mp4 one.

import {IS_APPLE_MOBILE, IS_SAFARI} from '@environment/userAgent';
import acquireStream, {StreamAcquisition} from '@lib/calls/helpers/acquireStream';
import drawMediaCrop from '@helpers/canvas/drawMediaCrop';
import getCoverCrop from '@helpers/canvas/getCoverCrop';

export interface NativeVideoRecorderConfig {
  width?: number;
  height?: number;
  videoBitsPerSecond?: number;
  audioBitsPerSecond?: number;
  frameRate?: number;
  facingMode?: 'user' | 'environment';
  videoDeviceId?: string;
  audioDeviceId?: string;
}

type State = 'inactive' | 'recording' | 'paused';

// most → least preferred: mp4/h264 matches what official clients send; webm is the fallback in browsers without MP4 in MediaRecorder
const MIME_CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm'
];

function pickMimeType(): string | undefined {
  if(typeof MediaRecorder === 'undefined') return undefined;
  for(const mime of MIME_CANDIDATES) {
    try {
      if(MediaRecorder.isTypeSupported(mime)) return mime;
    } catch(e) {}
  }
  // undefined, not '', so isNativeVideoRecorderSupported reports unsupported on a UA with MediaRecorder but no usable codec
  return undefined;
}

const PREVIEW_MIME_CANDIDATES = [
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm'
];

function pickPreviewMimeType(): string | undefined {
  if(typeof MediaRecorder === 'undefined') return undefined;
  for(const mime of PREVIEW_MIME_CANDIDATES) {
    try {
      if(MediaRecorder.isTypeSupported(mime)) return mime;
    } catch(e) {}
  }
  return undefined;
}

export function isNativeVideoRecorderSupported(): boolean {
  if(typeof MediaRecorder === 'undefined') return false;
  if(!navigator?.mediaDevices?.getUserMedia) return false;
  if(typeof HTMLCanvasElement === 'undefined' || !HTMLCanvasElement.prototype.captureStream) return false;
  // WebKit (Safari + all iOS browsers) has canvas.captureStream and an mp4 MediaRecorder, but the canvas-captured video
  // track is broken: invalid frames and a possible hang on stop() (WebKit bug #181663). getActiveRecordingMediaType()
  // falls back to voice.
  if(IS_SAFARI || IS_APPLE_MOBILE) return false;
  return pickMimeType() !== undefined;
}

export default class NativeVideoRecorder {
  public stream: MediaStream;
  public state: State = 'inactive';
  public mimeType: string;

  public onstart: () => void = () => {};
  public onstop: () => void = () => {};
  public onpause: () => void = () => {};
  public onresume: () => void = () => {};
  public ondataavailable: (blob: Blob) => void = () => {};

  private config: Required<Omit<NativeVideoRecorderConfig, 'videoDeviceId' | 'audioDeviceId' | 'facingMode'>> & {
    videoDeviceId?: string;
    audioDeviceId?: string;
    facingMode: 'user' | 'environment';
  };

  private mediaRecorder: MediaRecorder;
  private chunks: Blob[] = [];
  // so the blob is sent once: onstop and the stop()-error fallback can both fire
  private finished = false;

  // only created when the sent container (mp4) can't produce mid-stream playable data; a streamable webm main recorder is timesliced instead
  private previewRecorder: MediaRecorder;
  private previewChunks: Blob[] = [];
  private previewMimeType: string;
  private snapshotContainer: string;

  private drawVideo: HTMLVideoElement;
  private canvas: HTMLCanvasElement;
  private canvasCtx: CanvasRenderingContext2D;
  private canvasStream: MediaStream;
  private drawing = false;
  // The in-flight / active camera+mic acquire. dispose() (from releaseStream()) stops its tracks even if getUserMedia
  // resolves DURING the up-to-1.5s warm-up, after a cancel / ChatRecording.destroy(): getUserMedia can't be cancelled,
  // so without this the camera LED would stay on forever.
  private acquisition: StreamAcquisition | undefined;

  static isSupported = isNativeVideoRecorderSupported;

  constructor(config: NativeVideoRecorderConfig = {}) {
    this.config = {
      width: config.width ?? 400,
      height: config.height ?? 400,
      videoBitsPerSecond: config.videoBitsPerSecond ?? 1_200_000,
      audioBitsPerSecond: config.audioBitsPerSecond ?? 64_000,
      frameRate: config.frameRate ?? 30,
      facingMode: config.facingMode ?? 'user',
      videoDeviceId: config.videoDeviceId,
      audioDeviceId: config.audioDeviceId
    };
  }

  public setDeviceIds(videoDeviceId?: string, audioDeviceId?: string) {
    this.config.videoDeviceId = videoDeviceId || undefined;
    this.config.audioDeviceId = audioDeviceId || undefined;
  }

  public async start(): Promise<void> {
    if(this.state !== 'inactive') return;

    this.chunks = [];
    this.previewChunks = [];
    this.finished = false;
    this.releaseStream();

    // `ideal`, never `min`: a hard min paired with `deviceId:{exact}` becomes OverconstrainedError. A bit larger than the
    // square output so the centre-crop stays sharp.
    const video: MediaTrackConstraints = {
      width: {ideal: 720},
      height: {ideal: 720},
      frameRate: {ideal: this.config.frameRate}
    };
    if(this.config.videoDeviceId) {
      video.deviceId = {exact: this.config.videoDeviceId};
    } else {
      video.facingMode = this.config.facingMode;
    }

    const audio: MediaTrackConstraints = {};
    if(this.config.audioDeviceId) {
      audio.deviceId = {exact: this.config.audioDeviceId};
    }

    const acquisition = this.acquisition = acquireStream({video, audio: Object.keys(audio).length ? audio : true});
    const stream = await acquisition.promise;
    // released while getUserMedia was resolving: dispose() already stopped the orphaned stream, so the camera must not go live with no owner
    if(!stream) return;
    this.stream = stream;

    this.drawVideo = document.createElement('video');
    this.drawVideo.muted = true;
    this.drawVideo.playsInline = true;
    this.drawVideo.srcObject = this.stream;

    this.canvas = document.createElement('canvas');
    this.canvas.width = this.config.width;
    this.canvas.height = this.config.height;
    this.canvasCtx = this.canvas.getContext('2d', {willReadFrequently: true}) as CanvasRenderingContext2D;

    await this.drawVideo.play().catch(() => {});

    // Wait out the camera's black warm-up frames so the sent round note starts with a visible frame.
    await this.waitForVisibleFrame();
    if(!this.stream) return;

    this.drawCroppedFrame();
    this.startDrawLoop();

    this.mimeType = pickMimeType();
    try {
      this.canvasStream = this.canvas.captureStream(this.config.frameRate);
      const videoTrack = this.canvasStream.getVideoTracks()[0];
      if(!videoTrack || videoTrack.readyState !== 'live') {
        // e.g. a broken canvas.captureStream — bail rather than record a black/empty clip.
        throw new Error('canvas.captureStream produced no live video track');
      }
      const recordStream = new MediaStream([
        videoTrack,
        ...this.stream.getAudioTracks()
      ]);

      const options: MediaRecorderOptions = {
        videoBitsPerSecond: this.config.videoBitsPerSecond,
        audioBitsPerSecond: this.config.audioBitsPerSecond
      };
      if(this.mimeType) options.mimeType = this.mimeType;

      this.mediaRecorder = new MediaRecorder(recordStream, options);
      // Prefer the container WE requested (and verified) over the recorder's possibly-empty reported mimeType; drop
      // `;codecs=…` so appMessagesManager's exact-string VIDEO_MIME_TYPES_SUPPORTED lookup matches.
      const fullMime = this.mimeType || this.mediaRecorder.mimeType || 'video/webm';
      this.mimeType = fullMime.split(';')[0].trim();

      this.mediaRecorder.ondataavailable = (e) => {
        if(e.data && e.data.size > 0) this.chunks.push(e.data);
      };
      // The stream is intentionally NOT released in emitResult — the caller keeps
      // the preview alive through the fade-out and calls releaseStream() after.
      this.mediaRecorder.onstop = () => this.emitResult();

      const mainIsStreamable = this.mimeType.startsWith('video/webm');
      if(mainIsStreamable) {
        this.snapshotContainer = this.mimeType;
      } else {
        this.previewMimeType = pickPreviewMimeType();
        if(this.previewMimeType) {
          this.previewRecorder = new MediaRecorder(recordStream, {
            mimeType: this.previewMimeType,
            videoBitsPerSecond: this.config.videoBitsPerSecond,
            audioBitsPerSecond: this.config.audioBitsPerSecond
          });
          this.snapshotContainer = (this.previewRecorder.mimeType || this.previewMimeType).split(';')[0].trim();
          this.previewRecorder.ondataavailable = (e) => {
            if(e.data && e.data.size > 0) this.previewChunks.push(e.data);
          };
        }
      }

      this.mediaRecorder.start(mainIsStreamable ? 250 : undefined);
      this.previewRecorder?.start(250);
    } catch(err) {
      this.releaseStream();
      throw err;
    }

    this.state = 'recording';
    this.onstart();
  }

  private drawCroppedFrame() {
    const v = this.drawVideo;
    const ctx = this.canvasCtx;
    if(!v || !ctx) return;
    const vw = v.videoWidth, vh = v.videoHeight;
    if(!vw || !vh) return;
    // a square box the size of the shorter side: the crop is that square, to the pixel
    const side = Math.min(vw, vh);
    drawMediaCrop(ctx, v, getCoverCrop(vw, vh, side, side));
  }

  private startDrawLoop() {
    if(this.drawing) return;
    this.drawing = true;
    // requestAnimationFrame, NOT requestVideoFrameCallback: rVFC fires only while the source <video> is rendered, and
    // ours is off-DOM and the tab may be unfocused, so it can stay silent forever and freeze the canvas (a ~1-frame
    // clip). Throttled to the capture frame rate: canvas.captureStream samples at config.frameRate only, so drawing every
    // tick burns CPU and steals main-thread time from the encoder, preview and waveform.
    const minIntervalMs = 1000 / this.config.frameRate;
    let lastDraw = 0;
    const tick = (now: number) => {
      if(!this.drawing) return;
      if(now - lastDraw >= minIntervalMs - 1) {
        lastDraw = now;
        this.drawCroppedFrame();
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  private waitForVisibleFrame(): Promise<void> {
    return new Promise((resolve) => {
      const v = this.drawVideo;
      if(!v || !this.canvasCtx) {
        resolve();
        return;
      }

      let done = false;
      let frames = 0;
      const finish = () => {
        if(done) return;
        done = true;
        clearTimeout(safety);
        resolve();
      };
      const safety = setTimeout(finish, 1500);

      const schedule = () => requestAnimationFrame(check);

      const check = () => {
        if(done || !this.stream) {
          finish();
          return;
        }
        frames++;
        let bright = false;
        try {
          this.drawCroppedFrame();
          const sw = Math.min(16, this.canvas.width);
          const data = this.canvasCtx.getImageData(0, 0, sw, sw).data;
          let sum = 0;
          for(let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
          bright = sum / (sw * sw * 3) > 10;
        } catch(e) {
          bright = true; // can't sample — don't block recording
        }
        // Give up after ~25 frames so a genuinely dark scene still records.
        if(bright || frames >= 25) finish();
        else schedule();
      };

      schedule();
    });
  }

  public async pause(): Promise<void> {
    if(this.state !== 'recording' || !this.mediaRecorder) return;
    const snapshotRecorder = this.previewRecorder || this.mediaRecorder;
    try {
      snapshotRecorder.requestData?.();
    } catch(e) {}
    try {
      this.previewRecorder?.pause();
    } catch(e) {}
    this.mediaRecorder.pause();
    // Stop feeding the canvas while paused — no recorder is consuming it, so the
    // rAF crop loop would just burn CPU/GPU for the whole (possibly long) pause.
    this.drawing = false;
    this.state = 'paused';
    this.onpause();
  }

  public resume(): void {
    if(this.state !== 'paused' || !this.mediaRecorder) return;
    // Refresh the canvas and restart the crop loop before the recorders resume,
    // so they don't capture a stale frozen frame.
    this.drawCroppedFrame();
    this.startDrawLoop();
    try {
      this.previewRecorder?.resume();
    } catch(e) {}
    this.mediaRecorder.resume();
    this.state = 'recording';
    this.onresume();
  }

  // Sourced from the streamable (webm) chunks: mp4's own aren't mid-stream playable. Undefined when no streamable
  // source exists (mp4-only browsers): the caller shows the frozen last frame.
  public getSnapshot(): Blob | undefined {
    const chunks = this.previewRecorder ? this.previewChunks : this.chunks;
    if(!chunks.length || !this.snapshotContainer) return undefined;
    return new Blob(chunks, {type: this.snapshotContainer});
  }

  public stop(): void {
    if(this.state === 'inactive' || !this.mediaRecorder) return;
    this.state = 'inactive';
    try {
      this.previewRecorder?.stop();
    } catch(e) {}
    try {
      this.mediaRecorder.stop();
    } catch(e) {
      this.emitResult(); // stop() threw and onstop won't fire — emit directly
    }
  }

  // exactly once, whether triggered by the recorder's onstop or the stop()-error fallback. The camera stream is not
  // released here: the caller fades the preview out and calls releaseStream().
  private emitResult() {
    if(this.finished) return;
    this.finished = true;
    const blob = new Blob(this.chunks, {type: this.mimeType});
    this.ondataavailable(blob);
    this.onstop();
  }

  public releaseStream() {
    this.drawing = false;
    this.acquisition?.dispose();
    this.acquisition = undefined;

    if(this.previewRecorder) {
      try {
        if(this.previewRecorder.state !== 'inactive') this.previewRecorder.stop();
      } catch(e) {}
      this.previewRecorder.ondataavailable = null;
      this.previewRecorder = undefined;
    }
    this.previewChunks = [];

    if(this.mediaRecorder) {
      try {
        if(this.mediaRecorder.state !== 'inactive') this.mediaRecorder.stop();
      } catch(e) {}
      this.mediaRecorder.ondataavailable = null;
      this.mediaRecorder.onstop = null;
      this.mediaRecorder = undefined;
    }
    this.chunks = [];

    if(this.canvasStream) {
      this.canvasStream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch(e) {}
      });
      this.canvasStream = undefined;
    }

    if(this.drawVideo) {
      try {
        this.drawVideo.pause();
      } catch(e) {}
      this.drawVideo.srcObject = null;
      this.drawVideo = undefined;
    }
    this.canvas = undefined;
    this.canvasCtx = undefined;

    this.stream = undefined;
  }
}
