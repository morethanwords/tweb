/*
 * Originally from:
 * https://github.com/evgeny-nadymov/telegram-react
 * Copyright (C) 2018 Evgeny Nadymov
 * https://github.com/evgeny-nadymov/telegram-react/blob/master/LICENSE
 */

import {logger} from '@lib/logger';
import stopTrack from '@lib/calls/helpers/stopTrack';
import LocalConferenceDescription from '@lib/calls/localConferenceDescription';
import {fixMediaLineType, WebRTCLineType, WebRTCLineTypeTrue} from '@lib/calls/sdpBuilder';
import ANSWER_SERVER_OFFERS from '@lib/calls/answerServerOffers';
import {black} from '@lib/calls/p2P/fallbackMedia';
import {replaceTrackUntilClosed} from '@lib/calls/helpers/settleOnClose';
import {toTelegramSource} from '@lib/calls/utils';
import getRms from '@helpers/audio/getRms';

export async function waitForMediaTrackReplacements(replacements: Promise<void>[]): Promise<void> {
  const results = await Promise.allSettled(replacements);
  const rejected = results.find((result): result is PromiseRejectedResult => result.status === 'rejected');
  if(rejected) throw rejected.reason;
}

export type StreamItemBase = {
  type: 'input' | 'output',
  track: MediaStreamTrack,
  source: string,
  stream: MediaStream
};

export type StreamItem = StreamAudioItem | StreamVideoItem;

// Only our own microphone is analysed (speaking indicator for "you"); remote
// levels come from the RTP audio-level extension instead, which costs nothing.
export type StreamAudioItem = StreamItemBase & {kind: 'audio', streamAnalyser?: AudioStreamAnalyser};
export type StreamVideoItem = StreamItemBase & {kind: 'video'};

class AudioStreamAnalyser {
  public analyser: AnalyserNode;
  public streamSource: MediaStreamAudioSourceNode;
  private samples: Float32Array<ArrayBuffer>;

  constructor(context: AudioContext, stream: MediaStream) {
    const streamSource = this.streamSource = context.createMediaStreamSource(stream);
    const analyser = this.analyser = context.createAnalyser();

    analyser.fftSize = 2048;

    streamSource.connect(analyser);
  }

  /** Linear 0..1, the scale of the RFC 6464 audioLevel of remote participants, so one threshold serves both. */
  public getLevel() {
    const {analyser} = this;
    if(typeof analyser.getFloatTimeDomainData !== 'function') {
      return 0;
    }

    const samples = this.samples ??= new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return getRms(samples);
  }

  public disconnect() {
    this.streamSource.disconnect();
    this.analyser.disconnect();
  }
}

export default class StreamManager {
  // Created on the first microphone track: a camera/screen-only manager (the
  // presentation connection, a P2P call) needs no audio thread at all.
  private context: AudioContext;
  private stopped = false;
  public inputStream: MediaStream;

  private items: StreamItem[];

  private log: ReturnType<typeof logger>;

  public direction: RTCRtpTransceiver['direction'];
  public canCreateConferenceEntry: boolean;
  public locked: boolean;
  public types: WebRTCLineType[];

  constructor() {
    this.items = [];
    this.inputStream = new MediaStream();
    this.log = logger('SM');
    this.direction = 'sendonly';
    this.canCreateConferenceEntry = true;
    this.types = ['audio', 'video'];
  }

  public addStream(stream: MediaStream, type: StreamItem['type']) {
    stream.getTracks().forEach((track) => {
      this.addTrack(stream, track, type);
    });
  }

  public addTrack(stream: MediaStream, track: MediaStreamTrack, type: StreamItem['type']) {
    this.log('addTrack', type, track, stream);

    const {items, inputStream} = this;
    const kind: StreamItem['kind'] = track.kind as any;
    const source = StreamManager.getSource(stream, type);

    switch(type) {
      case 'input': {
        if(!inputStream) {
          this.inputStream = stream;
        } else {
          inputStream.addTrack(track);
        }

        break;
      }

      case 'output': {
        for(let i = 0; i < items.length; ++i) {
          const {type, source: itemSource} = items[i];
          if(itemSource === source && type === 'input') {
            this.discardItem(i);
            break;
          }
        }

        break;
      }
    }

    this.finalizeAddingTrack({
      type,
      source,
      stream,
      track,
      kind,
      streamAnalyser: kind === 'audio' && type === 'input' ? this.createAnalyser(stream) : undefined
    });
  }

  private getContext(): AudioContext | undefined {
    // A source node cannot be created on a closed context, and a new context would leak an audio thread.
    if(this.stopped) return;
    if(!this.context) {
      const AudioContextConstructor = window.AudioContext || (window as any).webkitAudioContext;
      if(!AudioContextConstructor) return;
      this.context = new AudioContextConstructor();
    }

    return this.context.state === 'closed' ? undefined : this.context;
  }

  private createStandInTrack(kind: WebRTCLineTypeTrue) {
    if(kind === 'video') {
      const track = black({width: 2, height: 2}).getVideoTracks()[0];
      return {track, release: () => track.stop()};
    }

    const context = new AudioContext();
    const track = context.createMediaStreamDestination().stream.getAudioTracks()[0];
    return {
      track,
      release: () => {
        track.stop();
        void context.close().catch(() => {});
      }
    };
  }

  private createAnalyser(stream: MediaStream): AudioStreamAnalyser | undefined {
    const context = this.getContext();
    if(!context) return;

    try {
      return new AudioStreamAnalyser(context, stream);
    } catch(err) {
      this.log.warn('creating the microphone analyser failed', err);
    }
  }

  public getInputAudioLevel(): number | undefined {
    for(let i = this.items.length - 1; i >= 0; --i) {
      const item = this.items[i];
      if(item.type !== 'input' || item.kind !== 'audio' || !item.streamAnalyser) {
        continue;
      }

      if(!item.track.enabled || item.track.readyState !== 'live') {
        return 0;
      }

      // A context created outside a user gesture can start suspended. Retry once the page is allowed to play audio.
      if(this.context?.state === 'suspended') {
        this.context.resume().catch(() => {});
      }

      return item.streamAnalyser.getLevel();
    }
  }

  private finalizeAddingTrack(item: StreamItem) {
    const {track} = item;
    track.addEventListener('ended', () => {
      this.removeTrack(track);
    }, {once: true});

    this.items.push(item);
  }

  // A source node keeps the context graph (and its track) referenced until it is disconnected.
  private discardItem(index: number) {
    const [item] = this.items.splice(index, 1);
    if(item.kind === 'audio') {
      item.streamAnalyser?.disconnect();
    }
  }

  public hasInputTrackKind(kind: StreamItem['kind']) {
    return this.items.find((item) => item.type === 'input' && item.kind === kind);
  }

  public static getSource(stream: MediaStream, type: StreamItem['type']) {
    return type === 'input' ? (stream.source || stream.id) : '' + toTelegramSource(+stream.id.substring(6));
  }

  public removeTrack(track: MediaStreamTrack) {
    this.log('removeTrack', track);

    const {items} = this;

    let handled = false;
    for(let i = 0, length = items.length; !handled && i < length; ++i) {
      const {track: t, type} = items[i];
      switch(type) {
        case 'output': {
          if(t === track) {
            this.discardItem(i);
            handled = true;
          }

          break;
        }

        case 'input': {
          if(t === track) {
            this.discardItem(i);
            this.inputStream.removeTrack(track);
            handled = true;
          }

          break;
        }
      }
    }
  }

  public replaceInputAudio(stream: MediaStream, oldTrack: MediaStreamTrack) {
    this.removeTrack(oldTrack);
    this.addStream(stream, 'input');
  }

  // `onSenderCreated` fires the moment a new transceiver is born, BEFORE
  // `replaceTrack` wires its first frame into the encoder. The conference
  // path uses this to attach `RTCRtpScriptTransform` early enough that
  // Chrome doesn't reject it as "Too late to create encoded streams".
  public async appendToConference(
    conference: LocalConferenceDescription,
    onSenderCreated?: (sender: RTCRtpSender) => void,
    throwOnReplaceError = false
  ): Promise<void> {
    if(this.locked) {
      return Promise.resolve();
    }

    const {inputStream, direction, canCreateConferenceEntry} = this;
    const transceiverInit: RTCRtpTransceiverInit = {direction, streams: [inputStream]};
    const types = this.types.map((type) => {
      return [
        type,
        transceiverInit
      ] as const;
    });

    const tracks = inputStream.getTracks();
    const replacements: {
      sender: RTCRtpSender,
      previousTrack: MediaStreamTrack | null,
      promise: Promise<void>
    }[] = [];
    for(const [type, transceiverInit] of types) {
      let entry = conference.findEntry((entry) => entry.direction === direction && entry.type === type);
      if(!entry) {
        if(!canCreateConferenceEntry) {
          continue;
        }

        entry = conference.createEntry(type);
      }

      const mediaTrackType = fixMediaLineType(type);
      const trackIdx = tracks.findIndex((track) => track.kind === mediaTrackType);
      const track = trackIdx !== -1 ? tracks.splice(trackIdx, 1)[0] : undefined;

      let {transceiver} = entry;
      let newlyCreated = false;
      let standIn: ReturnType<StreamManager['createStandInTrack']>;
      let sender: RTCRtpSender;
      try {
        if(!transceiver) {
          if(ANSWER_SERVER_OFFERS && !track) {
            standIn = this.createStandInTrack(mediaTrackType);
          }

          transceiver = entry.createTransceiver(conference.connection, transceiverInit, ANSWER_SERVER_OFFERS ? track || standIn.track : undefined);
          newlyCreated = true;
        }

        if(entry.direction !== transceiver.direction) {
          transceiver.direction = entry.direction;
        }

        sender = transceiver.sender;

        // Attach the e2e script transform between createTransceiver and replaceTrack: once replaceTrack wires a real track the encoder
        // produces its first frame and Chrome rejects later transforms ("Too late to create encoded streams"); Firefox's sender encodes
        // nothing before the next negotiation. Fire the hook BEFORE the `sender.track === track` skip, which would hide it when both are
        // undefined.
        if(newlyCreated && onSenderCreated) {
          onSenderCreated(sender);
        }
      } catch(err) {
        standIn?.release();
        throw err;
      }

      if(sender.track === track) {
        continue;
      }

      // Start the replacement synchronously so a following createOffer sees the sender.
      const previousTrack = sender.track;
      let replacement: Promise<void>;
      try {
        replacement = replaceTrackUntilClosed(conference.connection, sender, track);
      } catch(err) {
        replacement = Promise.reject(err);
      }
      if(standIn) {
        void replacement.finally(standIn.release).catch(() => {});
      }
      replacements.push({
        sender,
        previousTrack,
        promise: throwOnReplaceError ? replacement : replacement.catch((err) => {
          this.log.error(err);
        })
      });
    }

    try {
      await waitForMediaTrackReplacements(replacements.map(({promise}) => promise));
    } catch(err) {
      // A rejection may coexist with other senders already carrying the new stream: restore the complete previous sender set.
      const rollbackResults = await Promise.allSettled(replacements.map(({sender, previousTrack}) => {
        return replaceTrackUntilClosed(conference.connection, sender, previousTrack);
      }));
      rollbackResults.forEach((result) => {
        if(result.status === 'rejected') this.log.error('replaceTrack rollback failed', result.reason);
      });
      throw err;
    }
  }

  public stop() {
    try {
      const tracks = this.inputStream.getTracks().concat(this.items.filter((item) => {
        return item.type === 'output' && item.kind === 'audio';
      }).map((item) => item.track));
      tracks.forEach((track) => {
        stopTrack(track);
      });
    } catch(e) {
      this.log.error(e);
    }

    while(this.items.length) {
      this.discardItem(this.items.length - 1);
    }

    // Close the context (an audio thread per leftover manager otherwise), once only: Firefox refuses a second close before `state` says `closed`.
    const wasStopped = this.stopped;
    this.stopped = true;
    const {context} = this;
    if(!wasStopped && context && context.state !== 'closed' && typeof context.close === 'function') {
      context.close().catch((err) => {
        this.log.error('closing the audio context failed', err);
      });
    }
  }
}
