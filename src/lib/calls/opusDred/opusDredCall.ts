/**
 * Opus DRED in one call, on the main thread: whether the call has it
 * (opusDredSettings.ts) and its assets (opusDredAssets.ts), the frame
 * transforms on its audio senders and receivers (opusDred.worker.ts), or the
 * setup handed to a conference's encryption worker, whose transforms run the
 * same stages around the encryption; and the call log's lines about it.
 *
 * A call's transforms go only onto a worker known to run: frames handed to a
 * worker that never started (a script that did not load) would stall the
 * call's audio. So a worker is started as a call is about to begin
 * (preloadOpusDredWorker), and a call takes it once it has loaded the library;
 * a 1:1 call only if it has, a group call after waiting a while.
 *
 * Nothing about DRED is signalled: it rides inside the Opus packets, and a
 * client without it skips it. Each end decides alone whether to send it and
 * whether to use it.
 */
import type {EncryptWorkerHost} from '@lib/calls/e2e/encryptWorkerHost';
import {getLoadedOpusDredAssets, IS_OPUS_DRED_SUPPORTED, loadOpusDredAssets, OpusDredAssets, waitOpusDredAssets} from '@lib/calls/opusDred/opusDredAssets';
import type {OpusDredTransformOptions, OpusDredWorkerRequest, OpusDredWorkerResponse} from '@lib/calls/opusDred/opusDredProtocol';
import {getGroupCallDredSettings, isP2PCallDredRequested} from '@lib/calls/opusDred/opusDredSettings';
import type {OpusDredReport, OpusDredSendUpdate} from '@lib/calls/opusDred/opusDredStages';
import {DredSendConfig, P2P_DRED_MAX_BITRATE, P2P_DRED_MIN_BITRATE} from '@lib/calls/opusDred/dredSender';
import type {Logger} from '@lib/logger';
import Modes from '@config/modes';
import withTimeout from '@helpers/schedulers/withTimeout';
import OpusDredWorker from '@lib/calls/opusDred/opusDred.worker.ts?worker';

/** iOS's group-call packets with DRED: the figures the quality test measured. */
export const GROUP_DRED_PACKET_MS = 60;
/**
 * What the browser's own encoder is allowed while DRED re-encodes its
 * packets: enough that the second encoding loses next to nothing. Only the
 * re-encoded packets are sent.
 */
export const DRED_SOURCE_BITRATE = 64000;
const REPORT_INTERVAL_MS = 30000;
const FINAL_REPORT_TIMEOUT_MS = 1000;
// A worker that has not loaded the library by then is given up on.
const WORKER_START_TIMEOUT_MS = 3000;
// A started worker no call has taken is let go after this long.
const WORKER_IDLE_MS = 120000;
// The app config is in the tab almost always; asked for, a group call waits for it this long at most.
const APP_CONFIG_WAIT_MS = 2000;

type OpusDredCallOptions = {
  assets: OpusDredAssets,
  send?: DredSendConfig,
  receive: boolean,
  /** A conference's encryption worker: its own transforms run DRED. */
  e2e?: EncryptWorkerHost,
  /** Otherwise the worker the transforms run in, the library loaded. */
  worker?: Worker,
  log: Logger
};

/** Whether calls here can have DRED at all: the browser can, and Settings → Experimental has not turned it off. */
function isOpusDredAvailable(log?: Logger) {
  if(!IS_OPUS_DRED_SUPPORTED) {
    log?.('Opus DRED off (not supported here)');
    return false;
  }

  if(!Modes.opusDred) {
    log?.('Opus DRED off (turned off in Experimental settings)');
    return false;
  }

  return true;
}

/** A new worker with the library loaded in it, or undefined if it fails or takes too long. */
function startWorker(assets: OpusDredAssets): Promise<Worker | undefined> {
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new OpusDredWorker({name: 'opus-dred'});
    } catch{
      resolve(undefined);
      return;
    }

    const finish = (ready: boolean) => {
      clearTimeout(timer);
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      if(!ready) worker.terminate();
      resolve(ready ? worker : undefined);
    };
    const onMessage = (event: MessageEvent<OpusDredWorkerResponse>) => {
      if(event.data.type === 'ready') finish(true);
      else if(event.data.type === 'failed') finish(false);
    };
    const onError = () => finish(false);
    const timer = setTimeout(() => finish(false), WORKER_START_TIMEOUT_MS);
    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage({type: 'load', assets} satisfies OpusDredWorkerRequest);
  });
}

// The worker started for the next call, until a call takes it.
type WarmWorker = {promise: Promise<Worker | undefined>, worker?: Worker, timer?: ReturnType<typeof setTimeout>};
let warm: WarmWorker;

/**
 * Starts a worker for a call about to begin, with the assets (preloadCallAssets):
 * the call need not wait for one.
 */
export function preloadOpusDredWorker() {
  if(warm || !isOpusDredAvailable()) {
    return;
  }

  const slot: WarmWorker = warm = {promise: undefined};
  slot.promise = loadOpusDredAssets().then(startWorker, (): undefined => undefined).then((worker) => {
    if(warm !== slot || !worker) {
      if(warm === slot) warm = undefined;
      worker?.terminate();
      return;
    }

    slot.worker = worker;
    slot.timer = setTimeout(() => {
      if(warm !== slot) return;
      warm = undefined;
      worker.terminate();
    }, WORKER_IDLE_MS);
    return worker;
  });
}

/** The started worker, if it has loaded the library: taken, it is the call's. */
function takeWarmWorker() {
  const slot = warm;
  if(!slot?.worker) {
    return;
  }

  warm = undefined;
  clearTimeout(slot.timer);
  return slot.worker;
}

/** The started worker once it has loaded the library, or a new one: undefined if it does not start. */
async function getWorker(assets: OpusDredAssets) {
  const slot = warm;
  if(slot && await slot.promise && warm === slot) {
    return takeWarmWorker();
  }

  return startWorker(assets);
}

function formatMs(ms: number) {
  return `${Math.round(ms)} ms`;
}

export default class OpusDredCall {
  public readonly send?: DredSendConfig;
  public readonly receive: boolean;
  private worker?: Worker;
  private e2e?: EncryptWorkerHost;
  private log: Logger;
  private reportTimer: ReturnType<typeof setInterval>;
  private pendingReports = new Map<number, (report: OpusDredReport) => void>();
  private nextReportId = 0;
  private destroyed = false;

  /**
   * A group call's DRED, decided as it starts: the app config's switches, and
   * the assets and a worker if they come in time. Undefined: the call has none.
   */
  public static async forGroupCall(options: {getAppConfig: () => Promise<MTAppConfig>, e2e?: EncryptWorkerHost, log: Logger}) {
    const {log} = options;
    if(!isOpusDredAvailable(log)) {
      return;
    }

    // Not the server's word: no DRED rather than a call kept waiting.
    const appConfig = await withTimeout(options.getAppConfig().catch((): undefined => undefined), APP_CONFIG_WAIT_MS);
    if(!appConfig) {
      log('Opus DRED off, no app config');
      return;
    }

    const {sendLossPercent, receive} = getGroupCallDredSettings(appConfig);
    const what = `send ${sendLossPercent ? sendLossPercent + '%' : 'off'}, receive ${receive ? 'on' : 'off'}`;
    if(!sendLossPercent && !receive) {
      log(`Opus DRED ${what}`);
      return;
    }

    const assets = await waitOpusDredAssets();
    if(!assets) {
      log(`Opus DRED ${what}, no weights`);
      return;
    }

    return OpusDredCall.create({
      assets,
      send: sendLossPercent ? {mode: 'fixed', packetLossPercent: sendLossPercent} : undefined,
      receive,
      e2e: options.e2e,
      log
    });
  }

  /**
   * A 1:1 call's DRED: on unless its custom parameters say `audio_dred`
   * false, and only if the assets and a worker are in (it waits for neither).
   * `fec`: whether the call negotiated in-band FEC.
   */
  public static forP2PCall(options: {audioDred: unknown, fec: boolean, log: Logger}) {
    const {log} = options;
    if(!isOpusDredAvailable(log)) {
      return;
    }

    if(!isP2PCallDredRequested(options.audioDred)) {
      log('Opus DRED off (audio_dred false)');
      return;
    }

    const assets = getLoadedOpusDredAssets();
    if(!assets) {
      log('Opus DRED off, no weights');
      return;
    }

    const worker = takeWarmWorker();
    if(!worker) {
      log('Opus DRED off, its worker has not started');
      return;
    }

    return new OpusDredCall({assets, worker, send: {mode: 'adaptive', fec: options.fec}, receive: true, log});
  }

  /**
   * DRED as given, whatever the switches say: what forGroupCall ends with, and
   * tests. Undefined if its worker does not start.
   */
  public static async create(options: Omit<OpusDredCallOptions, 'worker'>) {
    if(options.e2e) {
      return new OpusDredCall(options);
    }

    const worker = await getWorker(options.assets);
    if(!worker) {
      options.log.warn('Opus DRED off, its worker did not start');
      return;
    }

    return new OpusDredCall({...options, worker});
  }

  private constructor(options: OpusDredCallOptions) {
    const {assets, send, receive, e2e, worker, log} = options;
    this.send = send;
    this.receive = receive;
    this.e2e = e2e;
    this.log = log;
    if(e2e) {
      e2e.setupOpusDred({assets, setup: {send, receive}}).catch((err) => log.error('Opus DRED setup failed', err));
    } else {
      this.worker = worker;
      worker.addEventListener('message', this.onMessage);
      this.post({type: 'setup', setup: {send, receive}});
    }

    const sendDescription = !send ? 'off' :
      send.mode === 'fixed' ? `${send.packetLossPercent}%` :
      `adaptive, audio ${P2P_DRED_MIN_BITRATE}-${P2P_DRED_MAX_BITRATE} bps`;
    log(`Opus DRED send ${sendDescription}, receive ${receive ? 'on' : 'off'}, weights ${assets.weights.byteLength} bytes`);
    this.reportTimer = setInterval(() => void this.logReport(), REPORT_INTERVAL_MS);
  }

  /** A transform for the call's microphone sender; a conference's are its encryption's. */
  public attachSend(sender: RTCRtpSender) {
    if(this.send) {
      this.attach(sender, 'send');
    }
  }

  /** A transform for an incoming audio receiver; a conference's are its encryption's. */
  public attachReceive(receiver: RTCRtpReceiver) {
    if(this.receive) {
      this.attach(receiver, 'recv');
    }
  }

  private attach(target: RTCRtpSender | RTCRtpReceiver, direction: 'send' | 'recv') {
    // Before the first frame: Chrome passes frames by a transform set later.
    if(!this.worker || this.destroyed || target.transform) {
      return;
    }

    try {
      const options: OpusDredTransformOptions = {opusDred: true, direction};
      target.transform = new RTCRtpScriptTransform(this.worker, options);
    } catch(err) {
      this.log.warn('Opus DRED transform failed', err);
    }
  }

  /** What an adaptive sender follows: the loss the peer reports, the bandwidth estimate. */
  public update(update: OpusDredSendUpdate) {
    if(this.send?.mode !== 'adaptive' || this.destroyed) {
      return;
    }

    if(this.e2e) {
      this.e2e.updateOpusDred(update).catch(() => {});
    } else {
      this.post({type: 'update', update});
    }
  }

  public getReport(): Promise<OpusDredReport | undefined> {
    if(this.destroyed) {
      return Promise.resolve(undefined);
    }

    if(this.e2e) {
      return this.e2e.reportOpusDred().catch((): undefined => undefined);
    }

    const id = ++this.nextReportId;
    return new Promise((resolve) => {
      this.pendingReports.set(id, resolve);
      this.post({type: 'report', id});
    });
  }

  /** The call log's line about DRED so far. */
  public async logReport() {
    const report = await this.getReport();
    if(!report) {
      return;
    }

    const parts: string[] = [];
    const {send, receive} = report;
    if(send?.packets) {
      parts.push(`send ${send.description}: ${send.packets} packets, ${send.bytesIn} → ${send.bytesOut} bytes` +
        (send.silent ? `, ${send.silent} of silence` : '') +
        (send.noLoss ? `, ${send.noLoss} while the peer lost none` : '') +
        (send.passedThrough ? `, ${send.passedThrough} sent as they were` : '') +
        `, ${formatMs(send.busyMs)} busy`);
    }

    if(receive?.packets) {
      parts.push(`receive: ${receive.streams} streams, ${receive.dredPackets} of ${receive.packets} packets with DRED, ` +
        `${receive.gaps} gaps, ${formatMs(receive.lostMs)} lost, ` +
        `${formatMs(receive.rebuiltMs)} rebuilt, ${receive.skippedGaps} not rebuilt, ` +
        (receive.restarts ? `${receive.restarts} restarts, ` : '') +
        (receive.lateDropped ? `${receive.lateDropped} late packets left out, ` : '') +
        `late by ${formatMs(receive.owedMsSum / Math.max(1, receive.packets))} on average and ${formatMs(receive.maxOwedMs)} at most, ` +
        `${formatMs(receive.busyMs)} busy`);
    }

    if(report.errors) {
      parts.push(`${report.errors} errors${report.failure ? ` (${report.failure})` : ''}`);
    }

    if(parts.length) {
      this.log(`Opus DRED ${parts.join('; ')}`);
    }
  }

  private post(request: OpusDredWorkerRequest) {
    this.worker?.postMessage(request);
  }

  private onMessage = (event: MessageEvent<OpusDredWorkerResponse>) => {
    const response = event.data;
    if(response.type === 'report') {
      const resolve = this.pendingReports.get(response.id);
      this.pendingReports.delete(response.id);
      resolve?.(response.report);
    }
  };

  public async destroy() {
    if(this.destroyed) {
      return;
    }

    clearInterval(this.reportTimer);
    // The last line of the log, unless the worker cannot give it any more.
    await withTimeout(this.logReport().catch(() => {}), FINAL_REPORT_TIMEOUT_MS);
    this.destroyed = true;
    for(const resolve of this.pendingReports.values()) resolve(undefined);
    this.pendingReports.clear();
    if(this.worker) {
      this.worker.removeEventListener('message', this.onMessage);
      this.worker.terminate();
      this.worker = undefined;
    }
  }
}
