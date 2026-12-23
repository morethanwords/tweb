import {stopStreamTracks} from '@lib/calls/helpers/stopTrack';

/**
 * Clones of the capture's live tracks, so the source call can stop its own without ending the capture. One owner at a time:
 * `take` hands them to an adopting call, `dispose` stops them on every other path.
 */
export default class ScreenCaptureTransfer {
  private stream: MediaStream;
  private onEnded: () => void;

  constructor(stream: MediaStream) {
    this.stream = stream;
    this.onEnded = () => this.dispose();
    stream.getVideoTracks()[0]?.addEventListener('ended', this.onEnded, {once: true});
  }

  public static cloneOf(stream: MediaStream | undefined): ScreenCaptureTransfer | undefined {
    const tracks = stream?.getTracks().filter((track) => track.enabled && track.readyState === 'live');
    if(!tracks?.some((track) => track.kind === 'video')) {
      return;
    }

    return new ScreenCaptureTransfer(new MediaStream(tracks.map((track) => track.clone())));
  }

  public get isLive() {
    return !!this.stream?.getVideoTracks().some((track) => track.readyState === 'live');
  }

  public take(): MediaStream | undefined {
    if(!this.isLive) {
      this.dispose();
      return;
    }

    const {stream} = this;
    this.release();
    return stream;
  }

  public pass(): ScreenCaptureTransfer | undefined {
    const stream = this.take();
    return stream && new ScreenCaptureTransfer(stream);
  }

  public dispose() {
    const {stream} = this;
    if(!stream) {
      return;
    }

    this.release();
    stopStreamTracks(stream);
  }

  private release() {
    this.stream?.getVideoTracks()[0]?.removeEventListener('ended', this.onEnded);
    this.stream = undefined;
  }
}
