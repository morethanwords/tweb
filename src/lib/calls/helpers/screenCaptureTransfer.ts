import {stopStreamTracks} from '@lib/calls/helpers/stopTrack';

/**
 * A screen capture going on from one call into another without asking the browser again (tdesktop
 * carries its screencast through a 1-on-1's switch to a conference, calls_group_call.cpp:717): clones of
 * the capture's live tracks, which the call they came from can stop its own tracks without ending.
 *
 * One owner at a time: this holds the tracks until a call adopts them (`take`), and stops them on every
 * other path (`dispose`) - the browser's own "Stop sharing" ends the clones too, and then there is
 * nothing to adopt.
 */
export default class ScreenCaptureTransfer {
  private stream: MediaStream;
  private onEnded: () => void;

  /** Takes over `stream`: its tracks are this one's to stop from here on. */
  constructor(stream: MediaStream) {
    this.stream = stream;
    this.onEnded = () => this.dispose();
    stream.getVideoTracks()[0]?.addEventListener('ended', this.onEnded, {once: true});
  }

  /** Clones of the capture's live, enabled tracks; none when nothing is being shared. */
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

  /** Hands the tracks to whoever adopts them, who stops them from then on; nothing once they have ended. */
  public take(): MediaStream | undefined {
    if(!this.isLive) {
      this.dispose();
      return;
    }

    const {stream} = this;
    this.release();
    return stream;
  }

  /** The tracks go on under a new owner, this one has none left. */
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
