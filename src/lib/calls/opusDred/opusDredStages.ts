import OpusLibrary from '@lib/calls/opusDred/opusCodec';
import type {OpusDredAssets} from '@lib/calls/opusDred/opusDredAssets';
import DredReceiver, {DredReceiverStats, DROP_PACKET} from '@lib/calls/opusDred/dredReceiver';
import DredSender, {AdaptiveLossFigure, DredSendConfig, DredSenderStats} from '@lib/calls/opusDred/dredSender';

export {DROP_PACKET};

export type OpusDredSetup = {
  send?: DredSendConfig,
  receive: boolean
};

export type OpusDredSendUpdate = {
  lossFraction?: number,
  bitrate?: number
};

export type OpusDredReport = {
  send?: DredSenderStats & {description: string},
  receive?: DredReceiverStats & {streams: number},
  errors: number,
  failure?: string
};

export type OpusDredStreamMetadata = {
  synchronizationSource?: number,
  sequenceNumber?: number,
  rtpTimestamp?: number,
  mimeType?: string
};

export type OpusDredStage<T extends unknown[]> = {
  process: (packet: Uint8Array, ...args: T) => Uint8Array | undefined,
  dispose: () => void
};

// An audio line may carry other codecs (comfort noise, DTMF).
function isOpus(mimeType: string | undefined) {
  return !mimeType || mimeType.toLowerCase() === 'audio/opus';
}

const MAX_ERRORS = 50;
const STREAM_IDLE_MS = 60000;
const IDLE_SWEEP_MS = 10000;

type Stream = {receiver: DredReceiver, lastAt: number};

function sumInto<T extends Record<string, number>>(total: T, add: T) {
  for(const key in add) {
    (total as Record<string, number>)[key] = (total[key] || 0) + add[key];
  }
}

export default class OpusDredStages {
  private library: OpusLibrary;
  private setup: OpusDredSetup;
  private senders = new Set<DredSender>();
  private receiveStages = new Set<Map<number, Stream>>();
  private lossFigure = new AdaptiveLossFigure();
  private bitrate: number;
  private errors = 0;
  private failure: string;
  private finishedSenderStats: DredSenderStats;
  private finishedReceiverStats: DredReceiverStats;
  private sweptAt = 0;

  public load(assets: OpusDredAssets) {
    if(this.library) {
      return;
    }

    try {
      this.library = new OpusLibrary(assets.module, assets.weights);
    } catch(err) {
      this.failure = String(err);
      throw err;
    }
  }

  public configure(setup: OpusDredSetup) {
    this.setup = {send: setup.send, receive: setup.receive};
  }

  private get active() {
    return this.library ? this.setup : undefined;
  }

  public update(update: OpusDredSendUpdate) {
    if(update.lossFraction !== undefined) {
      this.lossFigure.update(Math.max(0, Math.min(1, update.lossFraction)), performance.now());
    }

    if(update.bitrate !== undefined) {
      this.bitrate = update.bitrate;
    }

    for(const sender of this.senders) {
      this.adapt(sender);
    }
  }

  private adapt(sender: DredSender) {
    sender.setPacketLossPercent(this.lossFigure.percent);
    if(this.bitrate !== undefined) sender.setBitrate(this.bitrate);
  }

  public createSendStage(): OpusDredStage<[mimeType?: string]> {
    let sender: DredSender;
    let errors = 0;
    const release = () => {
      if(!sender) return;
      this.senders.delete(sender);
      this.finishSender(sender);
      sender = undefined;
    };

    return {
      process: (packet, mimeType) => {
        const send = this.active?.send;
        if(!send || errors >= MAX_ERRORS || !isOpus(mimeType)) {
          return;
        }

        try {
          if(!sender) {
            sender = new DredSender(this.library, send);
            this.senders.add(sender);
            this.adapt(sender);
          }

          return sender.process(packet);
        } catch(err) {
          ++this.errors;
          if(++errors === MAX_ERRORS) {
            this.failure = `sending: ${err}`;
            release();
          }
        }
      },
      dispose: () => {
        errors = MAX_ERRORS;
        release();
      }
    };
  }

  public createReceiveStage(): OpusDredStage<[metadata: OpusDredStreamMetadata]> {
    const streams = new Map<number, Stream>();
    this.receiveStages.add(streams);
    let errors = 0;
    return {
      process: (packet, metadata) => {
        if(!this.active?.receive || errors >= MAX_ERRORS || !isOpus(metadata.mimeType)) {
          return;
        }

        const ssrc = metadata.synchronizationSource ?? 0;
        const arrivedAt = performance.now();
        // A participant who stopped speaking sends nothing to its own transform: the streams that still do sweep the others.
        if(arrivedAt - this.sweptAt > IDLE_SWEEP_MS) {
          this.sweptAt = arrivedAt;
          for(const stage of this.receiveStages) this.forgetIdleStreams(stage, arrivedAt);
        }

        let stream = streams.get(ssrc);
        try {
          if(!stream) {
            stream = {receiver: new DredReceiver(this.library), lastAt: arrivedAt};
            streams.set(ssrc, stream);
          }

          stream.lastAt = arrivedAt;
          return stream.receiver.process(packet, metadata.sequenceNumber, metadata.rtpTimestamp, arrivedAt);
        } catch(err) {
          ++this.errors;
          if(++errors === MAX_ERRORS) {
            this.failure = `receiving: ${err}`;
          }
        }
      },
      dispose: () => {
        errors = MAX_ERRORS;
        this.receiveStages.delete(streams);
        for(const {receiver} of streams.values()) this.finishReceiver(receiver);
        streams.clear();
      }
    };
  }

  public report(): OpusDredReport {
    const report: OpusDredReport = {errors: this.errors, failure: this.failure};
    if(this.setup?.send) {
      const stats = {...this.finishedSenderStats} as DredSenderStats;
      let description: string;
      for(const sender of this.senders) {
        sumInto(stats, sender.stats);
        description = sender.description;
      }

      report.send = {...stats, description};
    }

    if(this.setup?.receive) {
      const stats = {...this.finishedReceiverStats} as DredReceiverStats;
      let maxOwedMs = stats.maxOwedMs || 0, streams = 0;
      for(const stage of this.receiveStages) {
        for(const {receiver} of stage.values()) {
          sumInto(stats, receiver.stats);
          maxOwedMs = Math.max(maxOwedMs, receiver.stats.maxOwedMs);
          ++streams;
        }
      }

      report.receive = {...stats, maxOwedMs, streams};
    }

    return report;
  }

  private forgetIdleStreams(streams: Map<number, Stream>, at: number) {
    for(const [ssrc, {receiver, lastAt}] of streams) {
      if(at - lastAt > STREAM_IDLE_MS) {
        streams.delete(ssrc);
        this.finishReceiver(receiver);
      }
    }
  }

  private finishSender(sender: DredSender) {
    sumInto(this.finishedSenderStats ??= {} as DredSenderStats, sender.stats);
    sender.destroy();
  }

  private finishReceiver(receiver: DredReceiver) {
    const stats = this.finishedReceiverStats ??= {} as DredReceiverStats;
    const maxOwedMs = Math.max(stats.maxOwedMs || 0, receiver.stats.maxOwedMs);
    sumInto(stats, receiver.stats);
    stats.maxOwedMs = maxOwedMs;
    receiver.destroy();
  }

  public destroy() {
    for(const sender of this.senders) sender.destroy();
    for(const stage of this.receiveStages) {
      for(const {receiver} of stage.values()) receiver.destroy();
      stage.clear();
    }

    this.senders.clear();
    this.receiveStages.clear();
    this.library = undefined;
    this.setup = undefined;
  }
}
