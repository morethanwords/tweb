import {bindActiveWindowListener, getAppWindow} from '@helpers/appWindow';
import safePlay from '@helpers/dom/safePlay';
import EventListenerBase, {EventListenerListeners} from '@helpers/eventListenerBase';
import createSerializedQueue, {SerializedQueue} from '@helpers/createSerializedQueue';
import WeakRefSet from '@helpers/weakRefSet';
import {logger} from '@lib/logger';
import getAudioConstraints from '@lib/calls/helpers/getAudioConstraints';
import getScreenConstraints from '@lib/calls/helpers/getScreenConstraints';
import getCallStream from '@lib/calls/helpers/getCallStream';
import getStreamCached from '@lib/calls/helpers/getStreamCached';
import getVideoConstraints from '@lib/calls/helpers/getVideoConstraints';
import stopTrack from '@lib/calls/helpers/stopTrack';
import LocalConferenceDescription from '@lib/calls/localConferenceDescription';
import StreamManager, {StreamItem} from '@lib/calls/streamManager';
import shouldMirrorVideoTrack from '@lib/calls/helpers/shouldMirrorVideoTrack';
import {CallHold, holdCall} from '@lib/calls/callAccount';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {AppManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';
import {appSettings} from '@stores/appSettings';

export type TryAddTrackOptions = {
  stream: MediaStream,
  track: MediaStreamTrack,
  type: StreamItem['type'],
  source?: string
};

type MediaDeviceChangeKind = 'audio' | 'video' | 'output';

export type OutputAudioState = {volume: number, muted: boolean};

export const DEFAULT_OUTPUT_AUDIO_STATE: Readonly<OutputAudioState> = {volume: 1, muted: false};

// Remote audio is played by one element per remote track, keyed by its source: a new participant never touches the element anyone else is heard through.
export function getOutputAudioElementKey(source: string | number) {
  return 'audio:' + source;
}

export default abstract class CallInstanceBase<E extends EventListenerListeners> extends EventListenerBase<E> {
  public accountNumber: ActiveAccountNumber;
  public managers: AppManagers;
  public myId: PeerId;
  protected heldCall: CallHold;

  protected log: ReturnType<typeof logger>;
  protected outputDeviceId: string;

  private mediaDeviceChangeGenerations: Record<MediaDeviceChangeKind, number> = {
    audio: 0,
    video: 0,
    output: 0
  };
  private mediaDeviceChangeQueues: Record<MediaDeviceChangeKind, SerializedQueue> = {
    audio: createSerializedQueue(),
    video: createSerializedQueue(),
    output: createSerializedQueue()
  };
  protected pendingInputAudioTracks = new Set<MediaStreamTrack>();

  protected player: HTMLElement;
  protected elements: Map<string, HTMLMediaElement>;

  // Played inside the gesture that starts the call (fixSafariAudio). WebKit lifts its autoplay restriction per element, so a group call hands this element to its first remote audio track.
  protected audio: HTMLAudioElement;
  private playbackBlockedElements = new Set<HTMLMediaElement>();
  private unbindPlaybackRetry: (() => void)[] | undefined;
  private observedOutputAudioTracks = new WeakSet<MediaStreamTrack>();
  private remoteAudioTargets = new WeakMap<MediaStreamTrack, {element: HTMLMediaElement, stream: MediaStream}>();
  // The on-screen tiles are clones of the per-source video elements; tracked so a new stream for the source reaches them wherever they are rendered, Document PiP included.
  private videoClones = new Map<string, WeakRefSet<HTMLVideoElement>>();

  protected getStream: ReturnType<typeof getStreamCached>;

  constructor() {
    super(false);

    // `outputDeviceId` is the last sink every owned element actually accepted: a persisted id is only a requested value until setSinkId succeeds.
    const persistedOutputDeviceId = appSettings.callDevices?.speakerId || '';
    this.outputDeviceId = '';

    const player = this.player = document.createElement('div');
    player.classList.add('call-player');
    player.style.display = 'none';
    document.body.append(player);

    this.elements = new Map();

    const audio = this.audio = new Audio();
    audio.autoplay = true;
    audio.volume = 1.0;
    this.player.append(audio);
    this.elements.set('audio', audio);

    this.fixSafariAudio();

    this.getStream = getStreamCached();

    if(persistedOutputDeviceId) {
      // Same generation/serialization path as a live picker change, so an immediate user selection supersedes a still-pending saved sink.
      void this.setOutputDeviceId(persistedOutputDeviceId).catch((err) => {
        this.log?.warn?.('applying persisted call speaker failed', err);
      });
    }
  }

  public get isSharingAudio() {
    return !!this.streamManager?.hasInputTrackKind('audio');
  }

  public get isSharingVideo() {
    return !!this.streamManager?.hasInputTrackKind('video');
  }

  public abstract get isMuted(): boolean;
  public abstract get isClosing(): boolean;

  public fixSafariAudio() {
    safePlay(this.audio);
  }

  protected isInputTrackAvailable(track: MediaStreamTrack | undefined): boolean {
    return !!track && track.readyState === 'live' && !track.muted;
  }

  public async requestAudioSource(muted: boolean): Promise<void> {
    const currentTrack = this.streamManager?.inputStream?.getAudioTracks()[0];
    if(currentTrack && !this.isInputTrackAvailable(currentTrack)) {
      // A live-but-muted source is not producing samples, and reusing it on every later unmute reused the same dead capture. Fail closed through the transactional device-swap path so sender, StreamManager and cleanup change together.
      this.setMuted(true);
      await this.setInputAudioDeviceId(appSettings.callDevices?.microphoneId || '');
    }

    await this.requestInputSource(true, false, muted);

    const activeTrack = this.streamManager?.inputStream?.getAudioTracks()[0];
    if(!this.isInputTrackAvailable(activeTrack)) {
      this.setMuted(true);
      throw new DOMException('Microphone capture is unavailable', 'NotReadableError');
    }
  }

  public requestInputSource(audio: boolean, video: boolean, muted: boolean) {
    const {streamManager} = this;
    if(streamManager) {
      const isAudioGood = !audio || this.isSharingAudio;
      const isVideoGood = !video || this.isSharingVideo;
      if(isAudioGood && isVideoGood) {
        return Promise.resolve();
      }
    }

    const constraints: MediaStreamConstraints = {
      audio: audio && getAudioConstraints(),
      video: video && getVideoConstraints()
    };

    return this.getStream({
      constraints,
      muted
    }).then((stream) => {
      return this.onInputStream(stream);
    });
  }

  public requestScreen() {
    return this.getStream({
      isScreen: true,
      constraints: getScreenConstraints(true)
    }).then((stream) => {
      return this.onInputStream(stream);
    });
  }

  public getElement(endpoint: number | string) {
    return this.elements.get('' + endpoint);
  }

  public abstract get streamManager(): StreamManager | undefined;

  public getInputAudioTrack(): MediaStreamTrack | undefined {
    return this.streamManager?.inputStream?.getAudioTracks()[0];
  }

  public abstract get description(): LocalConferenceDescription | undefined;
  public abstract toggleMuted(): Promise<void>;

  protected bindAccount() {
    this.accountNumber ??= getCurrentAccount();
    this.myId ??= rootScope.myId;
    this.heldCall = holdCall(this.accountNumber);
  }

  public cleanup() {
    this.heldCall?.release();
    this.cancelPendingMediaWork();

    this.stopRetryingBlockedPlayback();
    this.videoClones?.clear();
    this.player.textContent = '';
    this.player.remove();
    this.elements.clear();

    // can have no connectionInstance but streamManager with input stream - or neither, never joined
    this.streamManager?.stop();

    super.cleanup();
  }

  // Invalidate getUserMedia / setSinkId work that can still resolve after
  // the call has already released its registered streams and elements.
  protected cancelPendingMediaWork() {
    for(const kind of ['audio', 'video', 'output'] as const) {
      ++this.mediaDeviceChangeGenerations[kind];
    }
    this.pendingInputAudioTracks.forEach((track) => stopTrack(track));
    this.pendingInputAudioTracks.clear();
  }

  public onTrack(event: RTCTrackEvent) {
    this.tryAddTrack({
      stream: event.streams[0],
      track: event.track,
      type: 'output'
    });
  }

  public saveInputVideoStream(stream: MediaStream, type?: string) {
    const track = stream.getVideoTracks()[0];
    this.tryAddTrack({
      stream,
      track,
      type: 'input',
      source: type || 'main'
    });
  }

  public tryAddTrack({stream, track, type, source}: TryAddTrackOptions) {
    if(!source) {
      source = StreamManager.getSource(stream, type);
    }

    this.log('tryAddTrack', stream, track, type, source);

    const isOutput = type === 'output';

    const {elements, streamManager} = this;

    const isVideo = track.kind === 'video';

    if(isOutput) {
      streamManager?.addTrack(stream, track, type);
    }

    if(!isVideo) {
      if(isOutput) {
        this.attachOutputAudioTrack(stream, track, source);
      }

      return source;
    }

    const elementEndpoint = source;
    let element = elements.get(elementEndpoint);

    track.addEventListener('ended', () => {
      this.log('[track] onended');
      // A late `ended` of a replaced track must not drop the element that
      // already shows its successor.
      const current = elements.get(elementEndpoint);
      if(current && current.srcObject !== stream) {
        return;
      }

      elements.delete(elementEndpoint);
    }, {once: true});

    const useStream = stream;
    if(!element) {
      element = document.createElement('video');
      element.autoplay = true;
      element.srcObject = useStream;
      element.volume = 1.0;

      this.applyCurrentOutputDeviceToElement(element);

      element.setAttribute('playsinline', 'true');
      element.muted = true;
      // Mirror ONLY our own self-view (`type === 'input'`), never the remote video: the flip is a local mirror convenience, the wire carries un-mirrored frames, and mirroring their feed would invert any text they hold up (tgcalls flips only local camera frames). Our rear-facing camera (`facingMode === 'environment'`) stays un-mirrored (shouldMirrorVideoTrack).
      if(type === 'input' && shouldMirrorVideoTrack(track)) {
        element.classList.add('call-video-mirror');
      }

      elements.set(elementEndpoint, element);
    } else {
      element.srcObject = useStream;
    }

    // A rebuilt connection delivers the same source on a new stream (into the
    // old element or, if that one was released, a new one); the tiles on
    // screen would keep showing the dead stream's last frame.
    this.retargetVideoClones(elementEndpoint, useStream);

    safePlay(element);
    if(track.muted) {
      track.addEventListener('unmute', () => {
        if(element.srcObject === useStream) {
          safePlay(element);
        }
      }, {once: true});
    }

    return source;
  }

  /** One element per source, only ever assigned its own track: someone joining never interrupts anyone else (resetting the srcObject of one shared element restarted playback for the whole call), and per-element volume gives per-participant volume */
  private attachOutputAudioTrack(stream: MediaStream | undefined, track: MediaStreamTrack, source: string) {
    const key = getOutputAudioElementKey(source);
    let element = this.elements.get(key);
    if(!element) {
      element = this.takePrimedAudioElement() ?? document.createElement('audio');
      element.autoplay = true;
      this.applyCurrentOutputDeviceToElement(element);
      this.player.append(element);
      this.elements.set(key, element);
    }

    this.applyOutputAudioState(element, source);
    this.playRemoteAudio(element, stream ?? new MediaStream([track]), track);

    if(!this.observedOutputAudioTracks.has(track)) {
      this.observedOutputAudioTracks.add(track);
      track.addEventListener('ended', () => {
        this.releaseOutputAudio(source, track);
      }, {once: true});
    }
  }

  /** Moves the element primed by fixSafariAudio out of the plain `audio` slot so it is owned (and released) like any per-source element */
  private takePrimedAudioElement(): HTMLAudioElement | undefined {
    const {audio} = this;
    if(!audio || this.elements.get('audio') !== audio) {
      return;
    }

    this.elements.delete('audio');
    return audio;
  }

  /** Called when the source's track ends and when its participant leaves. With `track`, only if the element still plays it: a late signal about a replaced track must not silence its successor */
  protected releaseOutputAudio(source: string | number, track?: MediaStreamTrack): boolean {
    const key = getOutputAudioElementKey(source);
    const element = this.elements.get(key);
    if(!element) {
      return false;
    }

    if(track && !(element.srcObject as MediaStream)?.getTracks?.().includes(track)) {
      return false;
    }

    this.playbackBlockedElements.delete(element);
    element.srcObject = null;
    element.remove();
    this.elements.delete(key);
    return true;
  }

  /** Plays now, again whenever the track resumes producing frames (it can start muted until negotiation or decryption completes), and on the next user gesture if autoplay was refused */
  protected playRemoteAudio(element: HTMLMediaElement, stream: MediaStream, track: MediaStreamTrack) {
    if(element.srcObject !== stream) {
      element.srcObject = stream;
    }

    this.playOutputMedia(element);

    const observed = this.remoteAudioTargets.has(track);
    this.remoteAudioTargets.set(track, {element, stream});
    if(!observed) {
      track.addEventListener('unmute', () => {
        const target = this.remoteAudioTargets?.get(track);
        if(target && target.element.srcObject === target.stream) {
          this.playOutputMedia(target.element);
        }
      });
    }
  }

  protected getOutputAudioState(source: string): OutputAudioState {
    return DEFAULT_OUTPUT_AUDIO_STATE;
  }

  protected applyOutputAudioState(element: HTMLMediaElement, source: string) {
    const {volume, muted} = this.getOutputAudioState(source);
    // An element cannot amplify: anything above 100% plays at 100%.
    element.volume = Math.max(0, Math.min(1, volume));
    element.muted = muted;
  }

  protected refreshOutputAudioState(sources: Iterable<number | string>) {
    for(const source of sources) {
      const element = this.elements.get(getOutputAudioElementKey(source));
      if(element) {
        this.applyOutputAudioState(element, '' + source);
      }
    }
  }

  private playOutputMedia(element: HTMLMediaElement) {
    let promise: Promise<void> | undefined;
    try {
      promise = element.play();
    } catch(err) {
      this.log?.warn?.('playing remote audio failed', err);
      return;
    }

    promise?.catch?.((err: unknown) => {
      const name = (err as DOMException)?.name;
      if(name === 'NotAllowedError') {
        this.log?.warn?.('remote audio playback waits for a user gesture');
        this.retryPlaybackOnGesture(element);
      } else if(name !== 'AbortError') { // AbortError: superseded by a newer source
        this.log?.warn?.('playing remote audio failed', err);
      }
    });
  }

  private retryPlaybackOnGesture(element: HTMLMediaElement) {
    this.playbackBlockedElements.add(element);
    // bound once: the gesture lands in the window the app is in (the Document PiP's while popped out) or in the tab that opened it, whose Return to Tab is pressed there
    this.unbindPlaybackRetry ||= (['pointerdown', 'keydown'] as const).flatMap((type) => {
      document.addEventListener(type, this.retryBlockedPlaybackFromTab, true);
      return [
        () => document.removeEventListener(type, this.retryBlockedPlaybackFromTab, true),
        bindActiveWindowListener((win) => win.document, type, this.retryBlockedPlayback, true)
      ];
    });
  }

  // Released elements leave the set (releaseOutputAudio); the 1-on-1 call's
  // element is never attached to the document, so attachment is no criterion.
  private retryBlockedPlaybackFromTab = () => this.retryBlockedPlayback();

  private retryBlockedPlayback = () => {
    const elements = [...this.playbackBlockedElements];
    this.stopRetryingBlockedPlayback();
    elements.forEach((element) => this.playOutputMedia(element));
  };

  private stopRetryingBlockedPlayback() {
    this.playbackBlockedElements?.clear();
    this.unbindPlaybackRetry?.forEach((unbind) => unbind());
    this.unbindPlaybackRetry = undefined;
  }

  protected cloneVideoElement(source: string, element: HTMLVideoElement): HTMLVideoElement {
    const clone = element.cloneNode() as HTMLVideoElement;
    clone.srcObject = element.srcObject;
    let clones = this.videoClones.get(source);
    if(!clones) {
      this.videoClones.set(source, clones = new WeakRefSet());
    }

    clones.track(clone);
    return clone;
  }

  private retargetVideoClones(source: string, stream: MediaStream) {
    this.videoClones.get(source)?.forEachLive((clone) => {
      if(clone.srcObject !== stream) {
        clone.srcObject = stream;
        safePlay(clone);
      }
    });
  }

  /** A replaced connection keeps the tile registry (`keepTiles`) so its next stream reaches the tiles still on screen; the element holds a media player and would keep receiving the speaker selection until hang-up */
  protected releaseOutputVideo(source: string | number, track?: MediaStreamTrack, keepTiles?: boolean): boolean {
    const key = '' + source;
    const element = this.elements.get(key);
    if(!element || (track && !(element.srcObject as MediaStream)?.getTracks?.().includes(track))) {
      return false;
    }

    element.srcObject = null;
    this.elements.delete(key);
    if(!keepTiles) {
      this.videoClones.delete(key);
    }

    return true;
  }

  public setMuted(muted?: boolean) {
    const tracks = new Set<MediaStreamTrack>(this.streamManager?.inputStream?.getAudioTracks());
    this.pendingInputAudioTracks.forEach((track) => tracks.add(track));
    tracks.forEach((track) => {
      if(track?.kind === 'audio') {
        track.enabled = muted === undefined ? !track.enabled : !muted;
      }
    });
  }

  /** P2P owns one additional audio element in its engine state, so subclasses extend this iterable while the base class keeps generation, serialization and rollback in one place */
  protected getOutputDeviceElements(): Iterable<HTMLMediaElement> {
    return this.elements.values();
  }

  protected applyCurrentOutputDeviceToElement(element: HTMLMediaElement): void {
    if(typeof((element as any).setSinkId) !== 'function') return;

    // The element can appear while a picker transaction is in flight. Queue
    // behind it and read the committed id only when this operation runs; an
    // eager read could apply the old sink after the newer selection committed.
    void this.serializeMediaDeviceChange('output', async() => {
      const deviceId = this.outputDeviceId;
      if(!deviceId) return;
      try {
        await (element as any).setSinkId(deviceId);
      } catch(err) {
        // A single newly-created media element failing its saved sink must not
        // reject an unrelated track attachment or become unhandled.
        this.log?.warn?.('applying call speaker to a new media element failed', err);
      }
    });
  }

  public async setOutputDeviceId(deviceId: string): Promise<boolean> {
    const generation = this.beginMediaDeviceChange('output');
    const nextDeviceId = deviceId || '';

    return this.serializeMediaDeviceChange('output', async() => {
      if(!this.isMediaDeviceChangeCurrent('output', generation)) return false;

      const previousDeviceId = this.outputDeviceId;
      const elements = [...new Set(this.getOutputDeviceElements())].filter((element) => {
        return typeof (element as any).setSinkId === 'function';
      });
      const results = await Promise.allSettled(elements.map((element) => {
        return Promise.resolve().then(() => (element as any).setSinkId(nextDeviceId) as Promise<void>);
      }));
      const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');

      if(rejected || !this.isMediaDeviceChangeCurrent('output', generation)) {
        // setSinkId is per-element, so a later element may reject after an
        // earlier one already switched. Restore the last committed sink before
        // allowing the next queued selection to run.
        await Promise.allSettled(elements.map((element) => {
          return Promise.resolve().then(() => (element as any).setSinkId(previousDeviceId) as Promise<void>);
        }));
        if(rejected) throw rejected.reason;
        return false;
      }

      this.outputDeviceId = nextDeviceId;
      return true;
    });
  }

  protected beginMediaDeviceChange(kind: MediaDeviceChangeKind): number {
    return ++this.mediaDeviceChangeGenerations[kind];
  }

  protected isMediaDeviceChangeCurrent(kind: MediaDeviceChangeKind, generation: number): boolean {
    return this.mediaDeviceChangeGenerations[kind] === generation;
  }

  protected serializeMediaDeviceChange<T>(kind: MediaDeviceChangeKind, callback: () => Promise<T>): Promise<T> {
    return this.mediaDeviceChangeQueues[kind].enqueue(callback);
  }

  /** The ONE mid-call input-device swap transaction, shared by streamManager-backed calls and P2P (which keeps its local streams outside StreamManager): they differ only in the hooks below */
  protected async runInputDeviceSwap(opts: {
    kind: 'audio' | 'video',
    constraints: MediaStreamConstraints,
    /** undefined → proceed; boolean → abandon the swap (the fresh stream is released) with that result. Sites: 'acquired', 'queued', 'swapped' (`false` additionally triggers `rollback`) and 'failed' (undefined rethrows). Each caller encodes its own staleness predicates and their per-site precedence */
    shouldAbandon: (site: 'acquired' | 'queued' | 'swapped' | 'failed', generation: number) => boolean | undefined,
    /** Resolve the live swap targets once inside the queue; undefined → no usable sender/track pair. `rollback` carries its own applicability guards */
    resolveSwap: (newTrack: MediaStreamTrack) => {
      oldTrack: MediaStreamTrack,
      swap: () => MaybePromise<void>,
      rollback: () => MaybePromise<void>
    } | undefined,
    /** A multi-sender swap can fail half-applied and must be compensated; a single-sender replaceTrack that rejects leaves the old track in place per spec */
    rollbackOnSwapFailure: boolean,
    getPendingAudioEnabled: (oldTrack: MediaStreamTrack) => boolean,
    release?: (stream: MediaStream) => void,
    commit: (newStream: MediaStream, newTrack: MediaStreamTrack, oldTrack: MediaStreamTrack) => void,
    acquisitionFailureLogLevel?: 'error' | 'warn'
  }): Promise<boolean> {
    const {kind} = opts;
    const label = `setInput${kind === 'audio' ? 'Audio' : 'Video'}DeviceId`;
    const release = opts.release ?? ((stream: MediaStream) => stream.getTracks().forEach((t) => stopTrack(t)));
    const generation = this.beginMediaDeviceChange(kind);
    let newStream: MediaStream;
    try {
      newStream = await getCallStream(opts.constraints);
    } catch(err) {
      if(!this.isMediaDeviceChangeCurrent(kind, generation)) return false;
      this.log?.[opts.acquisitionFailureLogLevel ?? 'error']?.(`${label} getUserMedia failed`, err);
      throw err;
    }

    {
      const abandon = opts.shouldAbandon('acquired', generation);
      if(abandon !== undefined) {
        release(newStream);
        return abandon;
      }
    }

    return this.serializeMediaDeviceChange(kind, async() => {
      const abandon = opts.shouldAbandon('queued', generation);
      if(abandon !== undefined) {
        release(newStream);
        return abandon;
      }

      const newTrack = newStream.getTracks().find((track) => track.kind === kind);
      const resolved = newTrack && opts.resolveSwap(newTrack);
      if(!resolved) {
        release(newStream);
        throw new Error(`Could not replace input ${kind} track`);
      }
      const {oldTrack, swap, rollback} = resolved;

      const pendingAudioTrack = kind === 'audio' ? newTrack : undefined;
      if(pendingAudioTrack) {
        // getUserMedia returns enabled tracks. Preserve the logical microphone
        // state before exposing the replacement to a sender. Keep tracking it
        // until commit/rollback as setMuted can run while replaceTrack waits.
        pendingAudioTrack.enabled = opts.getPendingAudioEnabled(oldTrack);
        this.pendingInputAudioTracks.add(pendingAudioTrack);
      }

      try {
        try {
          await swap();
        } catch(err) {
          if(opts.rollbackOnSwapFailure && !this.isClosing) {
            try {
              await rollback();
            } catch(rollbackErr) {
              this.log?.error?.(`${label} rollback failed`, rollbackErr);
            }
          }
          release(newStream);
          const abandonFailed = opts.shouldAbandon('failed', generation);
          if(abandonFailed !== undefined) return abandonFailed;
          throw err;
        }

        // The swap may finish after hangup or after a newer A→B selection
        // started. Do not publish that orphan stream after cleanup. A stale but
        // live call (`false`) is restored to its last committed track before B
        // proceeds.
        const abandonSwapped = opts.shouldAbandon('swapped', generation);
        if(abandonSwapped !== undefined) {
          if(abandonSwapped === false) {
            try {
              await rollback();
            } catch(rollbackErr) {
              this.log?.error?.(`${label} stale rollback failed`, rollbackErr);
            }
          }
          release(newStream);
          return abandonSwapped;
        }

        opts.commit(newStream, newTrack, oldTrack);
        return true;
      } finally {
        if(pendingAudioTrack) this.pendingInputAudioTracks.delete(pendingAudioTrack);
      }
    });
  }

  private async replaceInputDevice(opts: {
    kind: 'audio' | 'video',
    constraints: MediaStreamConstraints,
    getOldTrack: () => MediaStreamTrack | undefined,
    commit: (newStream: MediaStream, newTrack: MediaStreamTrack, oldTrack: MediaStreamTrack) => void
  }): Promise<boolean> {
    const {kind} = opts;
    return this.runInputDeviceSwap({
      kind,
      constraints: opts.constraints,
      shouldAbandon: (site, generation) => {
        if(site === 'acquired') {
          return this.isClosing ? true : undefined;
        }
        if(site === 'swapped') {
          // Closing wins over staleness here: a closed call must not roll the
          // sender back (there is nothing to restore into).
          if(this.isClosing) return true;
          if(!this.isMediaDeviceChangeCurrent(kind, generation)) return false;
          return undefined;
        }
        if(!this.isMediaDeviceChangeCurrent(kind, generation)) return false;
        if(this.isClosing) return true;
        return undefined;
      },
      resolveSwap: (newTrack) => {
        const oldTrack = opts.getOldTrack();
        if(!oldTrack) return undefined;
        return {
          oldTrack,
          swap: () => this.replaceSenderTrack?.(kind, oldTrack, newTrack) ?? Promise.resolve(),
          rollback: () => this.replaceSenderTrack?.(kind, newTrack, oldTrack) ?? Promise.resolve()
        };
      },
      rollbackOnSwapFailure: true,
      getPendingAudioEnabled: (oldTrack) => oldTrack.enabled,
      commit: opts.commit
    });
  }

  public setInputAudioDeviceId(deviceId: string): Promise<boolean> {
    if(!this.isSharingAudio) return Promise.resolve(true);
    return this.replaceInputDevice({
      kind: 'audio',
      constraints: {audio: getAudioConstraints(deviceId)},
      getOldTrack: () => this.streamManager?.inputStream?.getAudioTracks()[0],
      commit: (newStream, _newTrack, oldTrack) => {
        this.streamManager?.replaceInputAudio(newStream, oldTrack);
        stopTrack(oldTrack);
      }
    });
  }

  // Walks the app window's videos (tiles live in the Document PiP's document while popped out) because participant tiles are clones outside `elements` that share the same MediaStream.
  // Two-pass: identify matching streams first, THEN mutate; the first mutation removes oldTrack from the shared stream and `includes(oldTrack)` would fail for the other clones.
  // Re-assigning `srcObject` makes Chrome pick up the new track (it keeps the frozen frame after a bare `addTrack`).
  private swapLocalVideoTrack(oldTrack: MediaStreamTrack, newTrack: MediaStreamTrack): void {
    const allVideos = Array.from(getAppWindow().document.querySelectorAll('video'));
    const targetStreams = new Set<MediaStream>();
    const targetVideos: HTMLVideoElement[] = [];
    for(const video of allVideos) {
      const stream = video.srcObject;
      if(!(stream instanceof MediaStream)) continue;
      if(!(stream.getVideoTracks() as MediaStreamTrack[]).includes(oldTrack)) continue;
      targetStreams.add(stream);
      targetVideos.push(video);
    }
    for(const stream of targetStreams) {
      stream.removeTrack(oldTrack);
      stream.addTrack(newTrack);
    }
    for(const video of targetVideos) {
      const stream = video.srcObject;
      // Detach first to force Chrome to repaint even if it is still presenting a frame from the old track.
      video.srcObject = null;
      video.srcObject = stream;
    }
  }

  public setInputVideoDeviceId(deviceId: string): Promise<boolean> {
    if(!this.isSharingVideo) return Promise.resolve(true);
    return this.replaceInputDevice({
      kind: 'video',
      constraints: {video: getVideoConstraints(deviceId)},
      getOldTrack: () => this.streamManager?.inputStream?.getVideoTracks()[0],
      commit: (newStream, newTrack, oldTrack) => {
        this.streamManager?.removeTrack(oldTrack);
        this.streamManager?.addTrack(newStream, newTrack, 'input');
        this.swapLocalVideoTrack(oldTrack, newTrack);
        stopTrack(oldTrack);
        // * the old track's end drops our picture's element: a call window opened later would find none
        this.saveInputVideoStream(newStream, 'main');
      }
    });
  }

  protected replaceSenderTrack?(
    kind: 'audio' | 'video',
    oldTrack: MediaStreamTrack,
    newTrack: MediaStreamTrack
  ): MaybePromise<void>;

  protected async onInputStream(stream: MediaStream): Promise<void> {
    const {streamManager, description} = this;
    if(!this.isClosing && streamManager) {
      const videoTracks = stream.getVideoTracks();
      if(videoTracks.length) {
        this.saveInputVideoStream(stream, 'main');
      }

      streamManager.addStream(stream, 'input');

      try {
        if(description) {
          await streamManager.appendToConference(description, undefined, true);
        }
      } catch(err) {
        stream.getTracks().forEach((track) => {
          streamManager.removeTrack(track);
          stopTrack(track);
        });
        throw err;
      }

      // cleanup() may have run while sender.replaceTrack was pending. Its
      // first stop pass cannot cover a stream registered after that pass, so
      // release explicitly before this async continuation returns.
      if(this.isClosing) {
        stream.getTracks().forEach((track) => stopTrack(track));
      }
    } else {
      stream.getTracks().forEach((track) => {
        stopTrack(track);
      });
    }
  }
}
