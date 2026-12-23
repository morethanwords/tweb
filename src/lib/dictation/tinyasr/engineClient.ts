/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import rootScope from '@lib/rootScope';
import {makeWorkerURL} from '@helpers/setWorkerProxy';
import TINYASR_WORKER_URL from '@lib/dictation/tinyasr/tinyasr.worker.ts?worker&url';
import {
  type EngineFrameToPage,
  type PageToEngineFrame,
  TINYASR_FRAME_CONNECT,
  TINYASR_FRAME_DOCUMENT,
  TINYASR_FRAME_TIMEOUT
} from '@lib/dictation/tinyasr/engineFrameDocument';
import type {PageToWorker, WorkerToPage} from '@lib/dictation/tinyasr/protocol';
import {logger} from '@lib/logger';

/** One engine worker for every dictation: it ends a minute after the last one (its model is tens of MB), at once when the page is hidden or the account switched. Threaded builds need a cross-origin isolated realm, which the app's page is not (the header would cut cross-site requests off their cookies), so the worker starts in a hidden isolated frame (engineFrameDocument.ts); where the frame does not say it is isolated within TINYASR_FRAME_TIMEOUT, or fails, the page starts the worker itself for good. */

export const TINYASR_IDLE_TIMEOUT = 60e3;
export {TINYASR_FRAME_TIMEOUT};
const log = logger('TINYASR');

let frameFailed = false;

function shouldTryEngineFrame() {
  return !frameFailed && !self.crossOriginIsolated && typeof(HTMLIFrameElement) !== 'undefined' &&
    'credentialless' in HTMLIFrameElement.prototype;
}

export class TinyAsrEngineWorker extends EventTarget {
  private host: 'pending' | 'frame' | 'page' = 'pending';
  private worker: Worker;
  private port: MessagePort;
  private control: MessagePort;
  private frame: HTMLIFrameElement;
  private frameTimeout: number;
  private waiting: [PageToWorker, Transferable[]][] = [];
  private ended = false;

  constructor() {
    super();
    if(shouldTryEngineFrame()) this.openFrame();
    else this.startInPage();
  }

  public postMessage(message: PageToWorker, transfer: Transferable[] = []) {
    if(this.ended) return;
    const target = this.host === 'frame' ? this.port : this.worker;
    if(target) target.postMessage(message, transfer);
    else this.waiting.push([message, transfer]);
  }

  public terminate() {
    this.ended = true;
    this.waiting = [];
    this.worker?.terminate();
    this.closeFrame();
  }

  private flush(target: MessagePort | Worker) {
    const waiting = this.waiting;
    this.waiting = [];
    waiting.forEach(([message, transfer]) => target.postMessage(message, transfer));
  }

  private forward(target: MessagePort | Worker) {
    target.addEventListener('message', (event: Event) => {
      this.dispatchEvent(new MessageEvent('message', {data: (event as MessageEvent<WorkerToPage>).data}));
    });
    target.addEventListener('messageerror', () => this.dispatchEvent(new Event('messageerror')));
  }

  private startInPage() {
    this.host = 'page';
    let worker: Worker;
    try {
      worker = this.worker = new Worker(TINYASR_WORKER_URL, {type: 'module'});
    } catch(err) {
      // a worker that cannot be made fails by its `error` event once its users listen, never by a throw
      queueMicrotask(() => {
        if(!this.ended) this.dispatchEvent(new ErrorEvent('error', {message: (err as Error)?.message || String(err)}));
      });
      return;
    }

    this.forward(worker);
    worker.addEventListener('error', (event) => this.dispatchEvent(new ErrorEvent('error', {message: event.message})));
    this.flush(worker);
  }

  private openFrame() {
    const frame = this.frame = document.createElement('iframe');
    const engine = new MessageChannel();
    const control = new MessageChannel();
    this.port = engine.port1;
    this.control = control.port1;
    control.port1.onmessage = (event: MessageEvent<EngineFrameToPage>) => this.onFrameMessage(event.data);
    frame.addEventListener('load', () => {
      if(this.ended || this.host !== 'pending') return;
      frame.contentWindow.postMessage({
        type: TINYASR_FRAME_CONNECT,
        url: makeWorkerURL(TINYASR_WORKER_URL).href,
        port: engine.port2,
        control: control.port2
      } satisfies PageToEngineFrame, location.origin, [engine.port2, control.port2]);
    }, {once: true});
    this.frameTimeout = window.setTimeout(() => this.fallBack('no answer'), TINYASR_FRAME_TIMEOUT);

    frame.hidden = true;
    frame.tabIndex = -1;
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('inert', '');
    frame.src = new URL(TINYASR_FRAME_DOCUMENT, location.href).href;
    document.body.append(frame);
  }

  private onFrameMessage(message: EngineFrameToPage) {
    if(this.ended) return;
    if(message.type === 'error') {
      if(this.host === 'frame') this.dispatchEvent(new ErrorEvent('error', {message: message.message}));
      else this.fallBack(`its worker failed (${message.message})`);
      return;
    }

    if(this.host !== 'pending') return;
    if(!message.value) {
      this.fallBack('not isolated');
      return;
    }

    clearTimeout(this.frameTimeout);
    this.host = 'frame';
    this.forward(this.port);
    this.port.start();
    this.flush(this.port);
  }

  private fallBack(reason: string) {
    if(this.ended || this.host !== 'pending') return;
    frameFailed = true;
    log.warn(`the engine frame: ${reason}; the page runs the engine itself`);
    this.closeFrame();
    this.startInPage();
  }

  private closeFrame() {
    clearTimeout(this.frameTimeout);
    this.port?.close();
    this.control?.close();
    this.frame?.remove();
    this.port = this.control = this.frame = undefined;
  }
}

type Engine = {
  worker: TinyAsrEngineWorker,
  users: number,
  idleTimeout?: number,
  busySince?: number
};

let current: Engine;
let lastId = 0;

function onPageHidden() {
  if(document.visibilityState === 'hidden') terminateIfIdle();
}

function terminate(engine: Engine) {
  clearTimeout(engine.idleTimeout);
  engine.worker.terminate();
  if(current !== engine) return;
  current = undefined;
  document.removeEventListener('visibilitychange', onPageHidden);
  window.removeEventListener('pagehide', terminateIfIdle);
  rootScope.removeEventListener('account_switched', terminateIfIdle);
}

function terminateIfIdle() {
  if(current && !current.users) terminate(current);
}

export type TinyAsrEngine = {
  worker: TinyAsrEngineWorker,
  id: number,
  release(): void,
  discard(): void,
  busySince(): number | undefined
};

const ENGINE_DISCARDED = 'discarded';
class EngineDiscardedEvent extends Event {
  constructor(public by: number) {
    super(ENGINE_DISCARDED);
  }
}

export function acquireEngine(): TinyAsrEngine {
  if(!current) {
    const engine: Engine = current = {worker: new TinyAsrEngineWorker(), users: 0};
    // Prewarming can fail before a session installs its error listener.
    engine.worker.addEventListener('error', (event) => {
      log.error('the engine worker broke', event);
      terminate(engine);
    });
    engine.worker.addEventListener('message', (event) => {
      engine.busySince = (event as MessageEvent<WorkerToPage>).data?.type === 'busy' ? Date.now() : undefined;
    });
    document.addEventListener('visibilitychange', onPageHidden);
    window.addEventListener('pagehide', terminateIfIdle);
    rootScope.addEventListener('account_switched', terminateIfIdle);
  }

  const engine = current;
  clearTimeout(engine.idleTimeout);
  ++engine.users;
  let released = false;
  const id = ++lastId;
  return {
    worker: engine.worker,
    id,
    release: () => {
      if(released) return;
      released = true;
      if(--engine.users || current !== engine) return;
      engine.idleTimeout = window.setTimeout(() => terminate(engine), TINYASR_IDLE_TIMEOUT);
    },
    discard: () => {
      if(current !== engine) return;
      terminate(engine);
      engine.worker.dispatchEvent(new EngineDiscardedEvent(id));
    },
    busySince: () => engine.busySince
  };
}

export function listenToEngine(engine: TinyAsrEngine, onMessage: (message: WorkerToPage) => void, onError: (event: Event) => void) {
  const {worker} = engine;
  const message = (event: Event) => onMessage((event as MessageEvent<WorkerToPage>).data);
  const discarded = (event: Event) => {
    if((event as EngineDiscardedEvent).by !== engine.id) onError(event);
  };
  worker.addEventListener('message', message);
  worker.addEventListener('error', onError);
  worker.addEventListener('messageerror', onError);
  worker.addEventListener(ENGINE_DISCARDED, discarded);
  return () => {
    worker.removeEventListener('message', message);
    worker.removeEventListener('error', onError);
    worker.removeEventListener('messageerror', onError);
    worker.removeEventListener(ENGINE_DISCARDED, discarded);
  };
}
