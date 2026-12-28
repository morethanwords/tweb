import {appendAudioTrailer, stripAudioTrailer} from './audioTrailer';
import {normalizeSsrc} from '@lib/calls/utils';
import {E2E_MAIN_CHANNEL_ID} from '@lib/calls/constants';
import createSerializedQueue from '@helpers/createSerializedQueue';
import noop from '@helpers/noop';
import {E2eCall} from './call';
import {ensureCryptoReady, randomBytes} from './crypto';
import type {CallStatusSnapshot, HostRequest, HostResponse, WorkerEvent} from './encryptWorkerProtocol';
import {PrivateKey} from './keys';
import OpusDredStages, {DROP_PACKET, OpusDredStreamMetadata} from '@lib/calls/opusDred/opusDredStages';

declare const self: DedicatedWorkerGlobalScope;

let call: E2eCall | undefined;
let privateKey: PrivateKey | undefined;
let pendingRejoinBlock: Uint8Array | undefined;
// DRED goes on before encryption and comes off after decryption: only authenticated audio reaches it.
const opusDred = new OpusDredStages();

function post(msg: HostResponse): void {
  self.postMessage(msg);
}

function emit(event: WorkerEvent): void {
  post({kind: 'event', event});
}

function snapshot(): CallStatusSnapshot {
  if(!call) {
    throw new Error('Call not initialized');
  }
  return {
    height: call.getHeight(),
    groupState: call.getGroupState(),
    lastBlockHash: call.getLastBlockHash(),
    verification: call.getVerificationState(),
    failed: call.getStatus()?.message ?? null
  };
}

// The seed is a structured-clone copy, so wipe it as soon as synchronous key derivation returns or throws.
function consumePrivateSeed(seed: Uint8Array): PrivateKey {
  try {
    return PrivateKey.fromSeed(seed);
  } finally {
    seed.fill(0);
  }
}

function requestKey(privateSeed: Uint8Array | undefined): {key: PrivateKey; owned: boolean} {
  if(privateSeed) return {key: consumePrivateSeed(privateSeed), owned: true};
  if(!privateKey) throw new Error('no signing key: createKey first');
  return {key: privateKey, owned: false};
}

async function handle(req: HostRequest): Promise<unknown> {
  switch(req.kind) {
    case 'createKey': {
      if(call) throw new Error('createKey: already initialized');
      privateKey?.destroy();
      privateKey = consumePrivateSeed(randomBytes(32));
      return new Uint8Array(privateKey.publicKeyBytes);
    }

    case 'createZeroBlock': {
      const {key, owned} = requestKey(req.args.privateSeed);
      try {
        return await E2eCall.createZeroBlock(key, req.args.groupState);
      } finally {
        if(owned) key.destroy();
      }
    }

    case 'createSelfAddBlock': {
      const {key, owned} = requestKey(req.args.privateSeed);
      try {
        return await E2eCall.createSelfAddBlock(
          key,
          req.args.previousBlockServer,
          req.args.self
        );
      } finally {
        if(owned) key.destroy();
      }
    }

    case 'init': {
      if(call) {
        req.args.privateSeed?.fill(0);
        throw new Error('init: already initialized');
      }
      pendingRejoinBlock = undefined;
      const {key, owned} = requestKey(req.args.privateSeed);
      if(owned) privateKey?.destroy();
      privateKey = undefined;
      try {
        const nextCall = await E2eCall.create(req.args.userId, key, req.args.lastBlockServer);
        privateKey = key;
        call = nextCall;
      } catch(e) {
        key.destroy();
        throw e;
      }
      const snap = snapshot();
      emit({kind: 'status', status: snap});
      emit({kind: 'pendingOutbound'});
      return snap;
    }

    case 'prepareRejoinBlock': {
      if(!call || !privateKey) throw new Error('prepareRejoinBlock: not initialized');
      if(req.args.self.userId !== call.userId) {
        throw new Error('prepareRejoinBlock: self user_id does not match the live call');
      }
      pendingRejoinBlock = undefined;
      const block = await E2eCall.createSelfAddBlock(
        privateKey,
        req.args.previousBlockServer,
        req.args.self
      );
      pendingRejoinBlock = block;
      return block;
    }

    case 'commitRejoinBlock': {
      if(!call) throw new Error('commitRejoinBlock: not initialized');
      if(!pendingRejoinBlock) throw new Error('commitRejoinBlock: no prepared block');
      await call.reanchor(pendingRejoinBlock);
      pendingRejoinBlock = undefined;
      const snap = snapshot();
      emit({kind: 'status', status: snap});
      emit({kind: 'pendingOutbound'});
      return snap;
    }

    case 'applyBlock': {
      if(!call) throw new Error('applyBlock: not initialized');
      try {
        await call.applyBlockBytes(req.args.serverBlock);
      } catch(e) {
        emit({kind: 'callFailed', message: (e as Error).message});
        throw e;
      }
      const snap = snapshot();
      emit({kind: 'status', status: snap});
      emit({kind: 'pendingOutbound'});
      return snap;
    }

    case 'buildRemoveParticipantsBlock': {
      if(!call) throw new Error('buildRemoveParticipantsBlock: not initialized');
      return call.buildRemoveParticipantsBlock(req.args.userIds);
    }

    case 'pullOutbound': {
      if(!call) throw new Error('pullOutbound: not initialized');
      const verification = call.getVerificationState();
      if(!verification) return [];
      return call.pullOutbound().map((bytes) => ({bytes, height: verification.height}));
    }

    case 'receiveInbound': {
      if(!call) throw new Error('receiveInbound: not initialized');
      const disposition = await call.receiveInbound(req.args.serverMessage);
      const snap = snapshot();
      emit({kind: 'status', status: snap});
      if(disposition === 'consumed') emit({kind: 'pendingOutbound'});
      return {status: snap, disposition};
    }

    case 'getStatus':
      return snapshot();

    case 'setSsrcUsers': {
      ssrcToUser.clear();
      for(const [ssrc, userId] of req.args.entries) {
        ssrcToUser.set(normalizeSsrc(ssrc), userId);
      }
      for(const ssrc of [...unmappedFrames.keys()]) {
        if(ssrcToUser.has(ssrc)) unmappedFrames.delete(ssrc);
      }
      decryptErrFrames.clear();
      return undefined;
    }

    case 'encryptMessage':
      if(!call) throw new Error('encryptMessage: not initialized');
      return call.encrypt(E2E_MAIN_CHANNEL_ID, req.args.data, 0);

    case 'decryptMessage':
      if(!call) throw new Error('decryptMessage: not initialized');
      return call.decrypt(req.args.fromUserId, E2E_MAIN_CHANNEL_ID, req.args.data);

    case 'opusDredSetup':
      opusDred.load(req.args.assets);
      opusDred.configure(req.args.setup);
      return undefined;

    case 'opusDredUpdate':
      opusDred.update(req.args);
      return undefined;

    case 'opusDredReport':
      return opusDred.report();

    case 'destroy': {
      opusDred.destroy();
      call?.destroy();
      call = undefined;
      privateKey?.destroy();
      privateKey = undefined;
      pendingRejoinBlock = undefined;
      ssrcToUser.clear();
      return undefined;
    }
  }
}

const ssrcToUser = new Map<number, bigint>();

// 150 frames (≈3 s of 50fps Opus, ~5 s of 30fps VP8) without recovery re-emits recvDiag as sustained, past a transient at-join blip.
const RECV_DIAG_SUSTAINED_FRAMES = 150;
const unmappedFrames = new Map<number, number>();
const decryptErrFrames = new Map<number, number>();

// Stateful RPCs must not interleave: handlers read the call's state, await crypto, then write it back, and chain blocks
// arrive concurrently (pushed updates and the poll). Read-only requests ride the queue too, so none sees a half-applied block.
const rpcQueue = createSerializedQueue();

self.addEventListener('message', (ev: MessageEvent<HostRequest>) => {
  const req = ev.data;
  const handlePromise = rpcQueue.enqueue(() => ensureCryptoReady().then(() => handle(req)));
  handlePromise.then(
    (result) => post({kind: 'ok', id: req.id, result}),
    (err: Error) => post({kind: 'err', id: req.id, message: err.message || String(err)})
  );
});

// Both directions fail closed: forwarding an undecryptable inbound frame would let the relay inject media (a plaintext
// Opus/VP8 frame decodes fine) and defeat the per-frame signature. libtgcalls GroupInstanceCustomImpl.cpp:1494 does the same.

interface TransformOptions {
  direction: 'send' | 'recv';
  channelId: number;
  unencryptedPrefixLength?: number;
  // Defaults to 'audio': the official client always expects the libtgcalls trailer on Opus frames.
  kind?: 'audio' | 'video';
  opusDred?: boolean;
}

interface RTCEncodedFrameMetadata extends OpusDredStreamMetadata {
  contributingSources?: number[];
}

interface RTCEncodedFrameLike {
  data: ArrayBuffer;
  // The RTP timestamp, where the metadata lacks it (Firefox, Safari).
  timestamp?: number;
  type?: string;
  getMetadata?: () => RTCEncodedFrameMetadata;
}

function isEncodedFrame(value: unknown): value is RTCEncodedFrameLike {
  return !!value && typeof value === 'object' && 'data' in value;
}

// The ArrayBuffer for `frame.data`: never SharedArrayBuffer-backed, never aliasing the input; a decrypt result is handed over
// as is when the view spans it, else copied.
function toFrameData(bytes: Uint8Array): ArrayBuffer {
  if(bytes.buffer instanceof ArrayBuffer && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) {
    return bytes.buffer;
  }
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

// The VP8 payload header stays in the clear for the SFU and the decoder (libtgcalls calculateVp8FramePlaintextHeaderSize):
// 10 bytes on a key frame, 1 on a delta. VP8 only; H264 is not implemented.
function vp8PlaintextPrefixLength(frame: Uint8Array): number {
  if(frame.length === 0) return 0;
  return Math.min(isVp8KeyFrame(frame) ? 10 : 1, frame.length);
}

function isVp8KeyFrame(frame: Uint8Array): boolean {
  return frame.length > 0 && (frame[0] & 0x01) === 0;
}

type OpusDredSendStage = ReturnType<OpusDredStages['createSendStage']>['process'];
type OpusDredReceiveStage = ReturnType<OpusDredStages['createReceiveStage']>['process'];

async function processSend(opts: TransformOptions, frame: RTCEncodedFrameLike, dredSend?: OpusDredSendStage): Promise<RTCEncodedFrameLike | undefined> {
  if(!call) return undefined;
  try {
    const kind = opts.kind ?? 'audio';
    let input: Uint8Array = new Uint8Array(frame.data);
    if(dredSend) {
      input = dredSend(input, frame.getMetadata?.()?.mimeType) ?? input;
    }

    // Video keeps the VP8 header in the clear: encrypting the whole frame left outbound video undecodable at the peer.
    const plain = kind === 'audio' ? appendAudioTrailer(input) : input;
    const unencryptedPrefixLength = kind === 'audio' ?
      (opts.unencryptedPrefixLength ?? 0) :
      vp8PlaintextPrefixLength(input);
    const encrypted = await call.encrypt(
      opts.channelId,
      plain,
      unencryptedPrefixLength
    );
    frame.data = toFrameData(encrypted);
    return frame;
  } catch{
    return undefined;
  }
}

async function processRecv(opts: TransformOptions, frame: RTCEncodedFrameLike, dredReceive?: OpusDredReceiveStage): Promise<RTCEncodedFrameLike | undefined> {
  if(!call) return undefined;
  const meta = frame.getMetadata?.();
  if(!meta) return undefined;
  // The SFU can multiplex several senders onto one m-line, so look up the verification key by SSRC on every frame.
  const ssrc = meta?.synchronizationSource;
  if(ssrc === undefined) return undefined;
  const fromUserId = ssrcToUser.get(normalizeSsrc(ssrc));
  if(fromUserId === undefined) {
    const key = normalizeSsrc(ssrc);
    const n = (unmappedFrames.get(key) || 0) + 1;
    unmappedFrames.set(key, n);
    if(n === 1) emit({kind: 'recvDiag', ssrc: key, reason: 'unmapped'});
    else if(n === RECV_DIAG_SUSTAINED_FRAMES) emit({kind: 'recvDiag', ssrc: key, reason: 'unmapped', sustained: true});
    return undefined;
  }
  try {
    const encrypted = new Uint8Array(frame.data);
    let decrypted = await call.decrypt(fromUserId, opts.channelId, encrypted);
    const kind = opts.kind ?? 'audio';
    if(kind === 'audio') {
      decrypted = stripAudioTrailer(decrypted);
      if(dredReceive) {
        const packet = dredReceive(decrypted, {
          synchronizationSource: ssrc,
          sequenceNumber: meta.sequenceNumber,
          rtpTimestamp: meta.rtpTimestamp ?? frame.timestamp,
          mimeType: meta.mimeType
        });
        if(packet === DROP_PACKET) return undefined;
        decrypted = packet ?? decrypted;
      }
    }
    frame.data = toFrameData(decrypted);
    if(decryptErrFrames.size) decryptErrFrames.delete(normalizeSsrc(ssrc));
    return frame;
  } catch(err) {
    const message = (err as Error)?.message?.slice(0, 80) || '';
    const key = normalizeSsrc(ssrc);
    const n = (decryptErrFrames.get(key) || 0) + 1;
    decryptErrFrames.set(key, n);
    if(n === 1) emit({kind: 'recvDiag', ssrc: key, reason: 'decryptErr', message});
    else if(n === RECV_DIAG_SUSTAINED_FRAMES) emit({kind: 'recvDiag', ssrc: key, reason: 'decryptErr', sustained: true, message});
    return undefined;
  }
}

// A dropped video frame strands those that reference it, so the receive transform asks the sender for a keyframe (an RTCP
// PLI through the SFU) and keeps asking on later authenticated delta frames until one gets through. Each request costs the
// sender a keyframe for everyone: at most one a second per transform, the gap doubling up to 10 s.
const KEYFRAME_REQUEST_INTERVAL_MS = 1000;
const KEYFRAME_REQUEST_MAX_INTERVAL_MS = 10000;

interface KeyFrameRecovery {
  onDropped(): void;
  // Call before the frame is enqueued: the sink may detach its data.
  onDelivered(frame: RTCEncodedFrameLike): void;
}

function createKeyFrameRecovery(transformer: {sendKeyFrameRequest?: () => Promise<void>}): KeyFrameRecovery | undefined {
  // sendKeyFrameRequest() is receiver-only and missing in some engines.
  if(typeof transformer.sendKeyFrameRequest !== 'function') return;
  let awaitingKeyFrame = false;
  let lastRequestAt = -Infinity;
  let interval = KEYFRAME_REQUEST_INTERVAL_MS;
  const request = () => {
    if(!call) return;
    const now = performance.now();
    if(now - lastRequestAt < interval) return;
    if(lastRequestAt !== -Infinity) {
      interval = Math.min(interval * 2, KEYFRAME_REQUEST_MAX_INTERVAL_MS);
    }
    lastRequestAt = now;
    Promise.resolve().then(() => transformer.sendKeyFrameRequest?.()).catch(noop);
  };
  return {
    onDropped: () => {
      awaitingKeyFrame = true;
      request();
    },
    onDelivered: (frame) => {
      if(!awaitingKeyFrame) return;
      const isKeyFrame = typeof frame.type === 'string' ?
        frame.type === 'key' :
        isVp8KeyFrame(new Uint8Array(frame.data));
      if(isKeyFrame) {
        awaitingKeyFrame = false;
        lastRequestAt = -Infinity;
        interval = KEYFRAME_REQUEST_INTERVAL_MS;
      } else {
        request();
      }
    }
  };
}

// Install onrtctransform unconditionally: in Chrome the property exists only after the event type has been observed.
(self as any).onrtctransform = (event: any) => {
  const transformer = event.transformer;
  const options = transformer.options as TransformOptions;
  const withDred = options.opusDred && (options.kind ?? 'audio') === 'audio';
  const dredStage = !withDred ? undefined :
    options.direction === 'send' ? opusDred.createSendStage() : opusDred.createReceiveStage();
  const handler = (opts: TransformOptions, frame: RTCEncodedFrameLike) => opts.direction === 'send' ?
    processSend(opts, frame, dredStage?.process as OpusDredSendStage) :
    processRecv(opts, frame, dredStage?.process as OpusDredReceiveStage);
  const keyFrameRecovery = options.direction === 'recv' && options.kind === 'video' ?
    createKeyFrameRecovery(transformer) :
    undefined;

  // pipeThrough → pipeTo as the spec samples do: the manual reader/writer pump stalled at ~6 frames in Chrome.
  const xform = new TransformStream({
    async transform(frame, controller) {
      if(!isEncodedFrame(frame)) {
        controller.enqueue(frame);
        return;
      }
      try {
        const out = await handler(options, frame);
        if(out) {
          keyFrameRecovery?.onDelivered(out);
          controller.enqueue(out);
        } else {
          keyFrameRecovery?.onDropped();
        }
      } catch{
        keyFrameRecovery?.onDropped();
      }
    }
  });
  transformer.readable.pipeThrough(xform).pipeTo(transformer.writable).catch(() => {}).finally(() => dredStage?.dispose());
};
