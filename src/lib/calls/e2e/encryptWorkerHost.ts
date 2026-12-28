import EventListenerBase from '@helpers/eventListenerBase';
// A module worker; the `*.worker.ts` name matters: `optimizeDeps.entries` scans it to pre-bundle the deps only it reaches (aes-js, libsodium-wrappers).
import EncryptWorker from './encrypt.worker.ts?worker';
import type {
  HostRequest,
  HostResponse,
  RequestKind,
  RequestResultMap,
  WorkerEvent
} from './encryptWorkerProtocol';

type Pending = {resolve: (v: unknown) => void; reject: (e: Error) => void};

// Terminating the thread must not depend on `destroy`: a wedged crypto op ahead of it in the queue would keep the worker and its keys.
const DESTROY_TIMEOUT_MS = 500;

type HostEvents = {
  status: (event: Extract<WorkerEvent, {kind: 'status'}>) => void;
  pendingOutbound: (event: Extract<WorkerEvent, {kind: 'pendingOutbound'}>) => void;
  callFailed: (event: Extract<WorkerEvent, {kind: 'callFailed'}>) => void;
  recvDiag: (event: Extract<WorkerEvent, {kind: 'recvDiag'}>) => void;
  [key: string]: (...args: any[]) => any;
};

export class EncryptWorkerHost extends EventListenerBase<HostEvents> {
  private readonly worker: Worker;
  private readonly pending = new Map<number, Pending>();
  private nextId = 1;
  private destroyed = false;
  private failed = false;
  private terminating = false;
  private terminationPromise: Promise<void> | undefined;

  constructor() {
    super(false);
    this.worker = new EncryptWorker({name: 'tde2e-encrypt'});
    this.worker.addEventListener('message', this.onMessage);
    this.worker.addEventListener('error', this.onError);
  }

  public createKey(): Promise<RequestResultMap['createKey']> {
    return this.invoke('createKey');
  }

  public createZeroBlock(args: Extract<HostRequest, {kind: 'createZeroBlock'}>['args']): Promise<RequestResultMap['createZeroBlock']> {
    return this.invoke('createZeroBlock', args);
  }

  public createSelfAddBlock(args: Extract<HostRequest, {kind: 'createSelfAddBlock'}>['args']): Promise<RequestResultMap['createSelfAddBlock']> {
    return this.invoke('createSelfAddBlock', args);
  }

  public init(args: Extract<HostRequest, {kind: 'init'}>['args']): Promise<RequestResultMap['init']> {
    return this.invoke('init', args);
  }

  public prepareRejoinBlock(
    args: Extract<HostRequest, {kind: 'prepareRejoinBlock'}>['args']
  ): Promise<RequestResultMap['prepareRejoinBlock']> {
    return this.invoke('prepareRejoinBlock', args);
  }

  /** Re-anchor to the exact block returned by the latest prepareRejoinBlock call. */
  public commitRejoinBlock(): Promise<RequestResultMap['commitRejoinBlock']> {
    return this.invoke('commitRejoinBlock');
  }

  public applyBlock(args: Extract<HostRequest, {kind: 'applyBlock'}>['args']): Promise<RequestResultMap['applyBlock']> {
    return this.invoke('applyBlock', args);
  }

  public buildRemoveParticipantsBlock(
    args: Extract<HostRequest, {kind: 'buildRemoveParticipantsBlock'}>['args']
  ): Promise<RequestResultMap['buildRemoveParticipantsBlock']> {
    return this.invoke('buildRemoveParticipantsBlock', args);
  }

  public pullOutbound(): Promise<RequestResultMap['pullOutbound']> {
    return this.invoke('pullOutbound');
  }

  public receiveInbound(args: Extract<HostRequest, {kind: 'receiveInbound'}>['args']): Promise<RequestResultMap['receiveInbound']> {
    return this.invoke('receiveInbound', args);
  }

  public getStatus(): Promise<RequestResultMap['getStatus']> {
    return this.invoke('getStatus');
  }

  public encryptMessage(data: Uint8Array): Promise<RequestResultMap['encryptMessage']> {
    return this.invoke('encryptMessage', {data});
  }

  public decryptMessage(fromUserId: bigint, data: Uint8Array): Promise<RequestResultMap['decryptMessage']> {
    return this.invoke('decryptMessage', {fromUserId, data});
  }

  public setupOpusDred(setup: Extract<HostRequest, {kind: 'opusDredSetup'}>['args']): Promise<void> {
    return this.invoke('opusDredSetup', setup);
  }

  public updateOpusDred(update: Extract<HostRequest, {kind: 'opusDredUpdate'}>['args']): Promise<void> {
    return this.invoke('opusDredUpdate', update);
  }

  public reportOpusDred(): Promise<RequestResultMap['opusDredReport']> {
    return this.invoke('opusDredReport');
  }

  public terminate(): Promise<void> {
    if(this.terminationPromise) return this.terminationPromise;
    if(this.destroyed) return Promise.resolve();

    this.terminating = true;
    this.terminationPromise = this.terminateInternal();
    return this.terminationPromise;
  }

  // `channelId` is the e2e stream id (0-1023): a stable value per (sender, media kind). `unencryptedPrefixLength` keeps the
  // leading N codec bytes in the clear, still authenticated (1 for VP8 so the SFU sees the picture descriptor).
  public newRtcScriptTransform(options: {
    direction: 'send' | 'recv';
    channelId: number;
    unencryptedPrefixLength?: number;
    kind?: 'audio' | 'video';
    opusDred?: boolean;
  }): RTCRtpScriptTransform {
    // RTCRtpScriptTransform is missing from older TS DOM libs.
    const Ctor = (globalThis as unknown as {RTCRtpScriptTransform?: typeof RTCRtpScriptTransform}).RTCRtpScriptTransform;
    if(!Ctor) throw new Error('RTCRtpScriptTransform is not supported in this browser');
    return new Ctor(this.worker, options);
  }

  // Call whenever the SFU participant set changes: the recv transform reads this table on every frame.
  public setSsrcUsers(entries: Array<[number, bigint]>): Promise<void> {
    return this.invoke('setSsrcUsers', {entries});
  }

  private invoke<K extends RequestKind>(
    kind: K,
    args?: K extends 'createKey' | 'pullOutbound' | 'getStatus' | 'commitRejoinBlock' | 'opusDredReport' | 'destroy' ?
      undefined :
      Extract<HostRequest, {kind: K}> extends {args: infer A} ? A : undefined
  ): Promise<RequestResultMap[K]> {
    if(this.failed && kind !== 'destroy') {
      return Promise.reject(new Error('EncryptWorkerHost: failed'));
    }
    if(this.destroyed) {
      return Promise.reject(new Error('EncryptWorkerHost: terminated'));
    }
    if(this.terminating && kind !== 'destroy') {
      return Promise.reject(new Error('EncryptWorkerHost: terminating'));
    }
    const id = this.nextId++;
    return new Promise<RequestResultMap[K]>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (v: unknown) => resolve(v as RequestResultMap[K]),
        reject
      });
      const req = {kind, id, ...(args !== undefined ? {args} : {})} as HostRequest;
      try {
        this.worker.postMessage(req);
      } catch(err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private async terminateInternal(): Promise<void> {
    try {
      await this.invokeDestroyWithTimeout();
    } catch{
    } finally {
      this.destroyed = true;
      this.worker.removeEventListener('message', this.onMessage);
      this.worker.removeEventListener('error', this.onError);
      this.worker.terminate();
      this.rejectPending(new Error('Worker terminated'));
      super.cleanup();
    }
  }

  private invokeDestroyWithTimeout(): Promise<void> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if(settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, DESTROY_TIMEOUT_MS);
      this.invoke('destroy').then(finish, finish);
    });
  }

  private rejectPending(error: Error): void {
    for(const {reject} of this.pending.values()) reject(error);
    this.pending.clear();
  }

  private onMessage = (ev: MessageEvent<HostResponse>) => {
    if(this.destroyed) return;
    const msg = ev.data;
    if(msg.kind === 'event') {
      if(this.failed) return;
      // @ts-ignore - dispatchEvent's signature is too strict for our union.
      this.dispatchEvent(msg.event.kind, msg.event);
      return;
    }
    const pending = this.pending.get(msg.id);
    if(!pending) return;
    this.pending.delete(msg.id);
    if(msg.kind === 'ok') pending.resolve(msg.result);
    else pending.reject(new Error(msg.message));
  };

  private onError = (ev: ErrorEvent) => {
    // A worker-level error makes the crypto runtime untrustworthy even with no request pending: fail once, accept no more
    // work, and take the fail-closed path of a `callFailed` event.
    if(this.failed || this.terminating || this.destroyed) return;

    this.failed = true;
    const message = ev.message || 'Encryption worker failed';
    const error = new Error(message);
    this.rejectPending(error);

    this.dispatchEvent('callFailed', {kind: 'callFailed', message});
    void this.terminate();
  };
}
