/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/** Resampled to 16 kHz mono 40 ms pieces sent over the port the worker reads. Nothing heard is dropped: once more than MAX_AUDIO_BACKLOG pieces wait, `onBacklog` is called (once) and the dictation stops. Runs in the AudioWorklet too: no imports but these. */
import Resampler16k from '@lib/dictation/tinyasr/resampler';
import {MAX_AUDIO_BACKLOG, WorkerToWorklet, WorkletToWorker} from '@lib/dictation/tinyasr/protocol';

export default class PcmForwarder {
  private resampler: Resampler16k;
  private worker: MessagePort;
  private waiting: WorkletToWorker[] = [];
  private sent = 0;
  private taken = 0;
  private behind = false;
  private ended = false;
  private paused = false;
  private heard = false;

  constructor(inputRate: number, private onBacklog: () => void) {
    this.resampler = new Resampler16k(inputRate, (chunk) => this.send(chunk));
  }

  public setPort(port: MessagePort) {
    this.worker = port;
    port.onmessage = (event: MessageEvent<WorkerToWorklet>) => {
      this.taken = Math.max(this.taken, event.data.count);
    };
    const waiting = this.waiting;
    this.waiting = [];
    waiting.forEach((message) => this.post(message, message.type === 'audio' ? message.pcm : undefined));
    if(this.ended) this.end();
  }

  public pause() {
    if(this.ended || this.paused) return;
    this.paused = true;
    this.resampler.flush();
    if(this.heard) this.post({type: 'pause'});
    this.heard = false;
  }

  public resume() {
    this.paused = false;
  }

  public flush() {
    if(this.ended) return;
    this.resampler.flush();
    this.ended = true;
    if(this.worker) this.end();
  }

  public process(channels: ArrayLike<Float32Array>) {
    if(this.ended) return false;
    if(!this.paused && channels?.length) this.resampler.process(channels);
    return true;
  }

  public close() {
    if(this.worker) this.worker.onmessage = null;
  }

  private post(message: WorkletToWorker, chunk?: Float32Array) {
    if(!this.worker) {
      this.waiting.push(message);
      return;
    }

    if(message.type === 'audio') ++this.sent;
    this.worker.postMessage(message, chunk ? [chunk.buffer] : []);
  }

  private end() {
    this.post({type: 'end'});
  }

  private send(chunk: Float32Array) {
    this.heard = true;
    this.post({type: 'audio', pcm: chunk}, chunk);
    const backlog = this.worker ? this.sent - this.taken : this.waiting.length;
    if(backlog > MAX_AUDIO_BACKLOG && !this.behind) {
      this.behind = true;
      this.onBacklog();
    }
  }
}
