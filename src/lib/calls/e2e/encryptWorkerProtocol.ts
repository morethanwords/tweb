import type {VerificationStateSnapshot} from './emoji';
import type {OpusDredReport, OpusDredSendUpdate, OpusDredSetup} from '@lib/calls/opusDred/opusDredStages';
import type {OpusDredAssets} from '@lib/calls/opusDred/opusDredAssets';
import type {GroupParticipant, GroupState} from './tlTypes';

export type HostRequest =
  // Generates the call's key inside the worker and retains it; only the public key comes back, so the main thread never sees
  // key material. Block builders and `init` sign with it when no `privateSeed` is given (unit tests pass one; it is zeroed on arrival).
  | {kind: 'createKey'; id: number}
  | {kind: 'createZeroBlock'; id: number; args: {
      privateSeed?: Uint8Array;
      groupState: GroupState;
    }}
  | {kind: 'createSelfAddBlock'; id: number; args: {
      privateSeed?: Uint8Array;
      previousBlockServer: Uint8Array;
      self: GroupParticipant;
    }}
  | {kind: 'init'; id: number; args: {
      userId: bigint;
      privateSeed?: Uint8Array;
      lastBlockServer: Uint8Array;
    }}
  // Two-phase seedless rejoin: prepare retains the exact signed bytes; commit re-anchors to them once joinGroupCall accepts.
  | {kind: 'prepareRejoinBlock'; id: number; args: {
      previousBlockServer: Uint8Array;
      self: GroupParticipant;
    }}
  | {kind: 'commitRejoinBlock'; id: number}
  | {kind: 'applyBlock'; id: number; args: {
      serverBlock: Uint8Array;
    }}
  | {kind: 'buildRemoveParticipantsBlock'; id: number; args: {
      userIds: bigint[];
    }}
  | {kind: 'pullOutbound'; id: number}
  | {kind: 'receiveInbound'; id: number; args: {
      serverMessage: Uint8Array;
    }}
  | {kind: 'getStatus'; id: number}
  | {kind: 'setSsrcUsers'; id: number; args: {
      entries: Array<[number, bigint]>;
    }}
  // A text message of the call, under the keys and the seqno of its media.
  | {kind: 'encryptMessage'; id: number; args: {data: Uint8Array}}
  | {kind: 'decryptMessage'; id: number; args: {fromUserId: bigint; data: Uint8Array}}
  | {kind: 'opusDredSetup'; id: number; args: {assets: OpusDredAssets; setup: OpusDredSetup}}
  | {kind: 'opusDredUpdate'; id: number; args: OpusDredSendUpdate}
  | {kind: 'opusDredReport'; id: number}
  | {kind: 'destroy'; id: number};

export interface CallStatusSnapshot {
  height: number;
  groupState: GroupState;
  lastBlockHash: Uint8Array;
  verification: VerificationStateSnapshot | undefined;
  failed: string | null;
}

export interface OutboundBroadcast {
  bytes: Uint8Array;
  // The host drops queued messages from older rounds as soon as a newer status arrives.
  height: number;
}

export interface ReceiveInboundResult {
  status: CallStatusSnapshot;
  // `dropped`: the future-broadcast buffer did not retain this item. It is consumed anyway — parking the cursor on it stalled every later round.
  disposition: 'consumed' | 'dropped';
}

export type WorkerEvent =
  | {kind: 'status'; status: CallStatusSnapshot}
  | {kind: 'pendingOutbound'} // hint: call pullOutbound()
  | {kind: 'callFailed'; message: string}
  // Recv-transform breadcrumb, deduped per ssrc+reason, for a frame that cannot become plaintext (`unmapped`: no user for its SSRC;
  // `decryptErr`: decryption threw). `sustained` is the re-emit once it outlasts a transient at-join blip; the host escalates it.
  // Stays on in production so exported logs carry the trace.
  | {kind: 'recvDiag'; ssrc: number; reason: 'unmapped' | 'decryptErr'; message?: string; sustained?: boolean};

export type HostResponse =
  | {kind: 'ok'; id: number; result: unknown}
  | {kind: 'err'; id: number; message: string}
  | {kind: 'event'; event: WorkerEvent};

export interface RequestResultMap {
  createKey: Uint8Array; // 32-byte Ed25519 public key
  createZeroBlock: Uint8Array; // server-format block bytes
  createSelfAddBlock: Uint8Array;
  init: CallStatusSnapshot;
  prepareRejoinBlock: Uint8Array;
  commitRejoinBlock: CallStatusSnapshot;
  applyBlock: CallStatusSnapshot;
  buildRemoveParticipantsBlock: {
    block: Uint8Array;
    removedUserIds: bigint[];
  } | undefined;
  pullOutbound: OutboundBroadcast[];
  receiveInbound: ReceiveInboundResult;
  getStatus: CallStatusSnapshot;
  setSsrcUsers: void;
  encryptMessage: Uint8Array;
  decryptMessage: Uint8Array;
  opusDredSetup: void;
  opusDredUpdate: void;
  opusDredReport: OpusDredReport;
  destroy: void;
}

export type RequestKind = keyof RequestResultMap;
