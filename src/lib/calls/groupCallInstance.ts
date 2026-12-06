import type {AppGroupCallsManager, GroupCallConnectionType, GroupCallId, GroupCallOutputSource} from '@appManagers/appGroupCallsManager';
import {getAppWindow} from '@helpers/appWindow';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import safeAssign from '@helpers/object/safeAssign';
import pause from '@helpers/schedulers/pause';
import throttle from '@helpers/schedulers/throttle';
import {GroupCall, GroupCallParticipant, InputGroupCall} from '@layer';
import {logger} from '@lib/logger';
import {NULL_PEER_ID} from '@appManagers/constants';
import rootScope from '@lib/rootScope';
import CallInstanceBase, {DEFAULT_OUTPUT_AUDIO_STATE, OutputAudioState, TryAddTrackOptions} from '@lib/calls/callInstanceBase';
import SpeakingDetector from '@lib/calls/helpers/speakingDetector';
import GroupCallConnectionInstance from '@lib/calls/groupCallConnectionInstance';
import ANSWER_SERVER_OFFERS from '@lib/calls/answerServerOffers';
import {replaceTrackUntilClosed} from '@lib/calls/helpers/settleOnClose';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import getScreenConstraints from '@lib/calls/helpers/getScreenConstraints';
import getScreenStream from '@lib/calls/helpers/getScreenStream';
import getStream from '@lib/calls/helpers/getStream';
import getVideoConstraints from '@lib/calls/helpers/getVideoConstraints';
import {findGroupCallChainUpdate, getUpdatesList, groupCallToInput} from '@lib/calls/helpers/groupCallUpdates';
import stopTrack, {stopStreamTracks} from '@lib/calls/helpers/stopTrack';
import localConferenceDescription, {ConferenceEntry} from '@lib/calls/localConferenceDescription';
import {WebRTCLineType} from '@lib/calls/sdpBuilder';
import StreamManager, {waitForMediaTrackReplacements} from '@lib/calls/streamManager';
import {Ssrc} from '@lib/calls/types';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {AppManagers} from '@lib/managers';
import {generateSelfVideo, makeSsrcsFromParticipant} from '@lib/calls/groupCallsController';
import type {EncryptWorkerHost} from '@lib/calls/e2e/encryptWorkerHost';
import type {CallStatusSnapshot} from '@lib/calls/e2e/encryptWorkerProtocol';
import type {CallMedia} from '@lib/calls/callsController';
import {
  conferenceUserIdToPeerId,
  findChainOnlyMembers
} from '@lib/calls/e2e/conferenceMembership';
import {GROUP_CALL_PARTICIPANTS_LOAD_LIMIT, UNMUTE_INTENT_TTL_MS} from '@lib/calls/constants';
import {fromTelegramSource, normalizeSsrc} from '@lib/calls/utils';
import createSerializedQueue from '@helpers/createSerializedQueue';
import tsNow from '@helpers/tsNow';
import notifyAllowedToSpeak from '@components/groupCall/allowedToSpeakCue';
import {GroupCallPendingInvite, GroupCallPendingInvitesSnapshot, PendingInvitesMirror, toGroupCallPendingInvite} from '@lib/calls/pendingInvites';
import OpusDredCall from '@lib/calls/opusDred/opusDredCall';

// Screen capture is requested without tab / system audio. There is no in-app
// "share system audio" toggle yet (tdesktop asks explicitly in its picker), so
// audio-less is the privacy default: the browser's picker would otherwise offer
// the audio of whatever else is playing, and the P2P path
// (callInstanceBase.requestScreen) already asks this way.
const getGroupScreenConstraints = () => getScreenConstraints(true);


// If a conference poller hasn't reached the server in this long while the call
// is alive, the watchdog forces recovery. Comfortably past the poll cadences
// (chain 1.5s, participants 5s) so transient network hiccups don't trip it.
const E2E_SYNC_STALL_MS = 15000;
// Ceiling on active ssrc -> user_id mappings, lifetime conference media
// allocations and the legacy call's m-lines alike. Each source is
// server-chosen and costs a transceiver + decoder; real calls are far smaller.
const MAX_E2E_SSRC_ENTRIES = 1024;
// Consecutive incomplete roster polls before we surface it. The roster poll is
// on a 5s timer, so this is ~15s of a server refusing to say who is in the call.
const INCOMPLETE_ROSTER_POLLS_BEFORE_REPORT = 3;
// Consecutive watchdog recoveries that failed to advance the stale poller
// clock before the local re-hydrate loop is declared unable to fix the stall
// and the call escalates to a full controller-owned rejoin. Local recovery can
// only refresh `groupCall` and re-kick the pollers — it cannot re-anchor a
// chain cursor the server has compacted past, and tdesktop's answer to that
// state is likewise a rebuilt call. Without this cap the watchdog re-ran the
// same unproductive refresh every tick for the rest of the call.
const UNPRODUCTIVE_SYNC_RECOVERIES_BEFORE_REJOIN = 3;
// How many group_state membership changes may re-arm a parked unmapped-SSRC
// resolution. Bounds a genuinely foreign identity to a handful of targeted
// lookups over the call's lifetime while covering any realistic chain lag.
const MAX_E2E_MEMBERSHIP_RESOLUTION_RETRIES = 3;
// A server-accepted unmute stays armed for UNMUTE_INTENT_TTL_MS waiting for a
// self row that confirms it. A stale muted row can land mid-RPC and win the
// post-RPC check; without the armed intent the server would keep listing us as
// unmuted while capture stays disabled — peers see a speaker and hear silence.
// Consecutive GROUPCALL_INVALID answers before we stop pretending to be in the
// call. The chain poll runs every 1.5s, so this is a few seconds of the server
// telling us this call is not ours.
const CALL_INVALID_ANSWERS_BEFORE_LEAVING = 8;
// how often the e2e chain is polled for blocks we were not pushed
const E2E_CHAIN_POLL_INTERVAL_MS = 1500;
// Verification broadcasts are small and ordered. Keep a pulled message at the
// head of the host-side queue until it is accepted, but bound the delay so a
// permanent RPC error cannot wedge later rounds forever.
const E2E_OUTBOUND_MAX_ATTEMPTS = 5;
const E2E_OUTBOUND_RETRY_BASE_MS = 250;
const MEDIA_TEARDOWN_MAX_ATTEMPTS = 3;
const MEDIA_TEARDOWN_RETRY_BASE_MS = 250;
// Keep the nearest gap suffix and refetch anything beyond it. This bounds a
// relay-controlled sequence of far-future push batches without sacrificing the
// low indexes needed to restore continuity.
const MAX_E2E_PENDING_CHAIN_BLOCKS = 256;
// GroupCallParticipant.volume: 1..20000, 10000 = 100%; absent = 100%.
const PARTICIPANT_VOLUME_DEFAULT = 10000;
// A synchronization source that has not delivered a packet for this long has
// stopped sending (muted, left): its last level must not keep it "speaking".
const SPEAKING_SOURCE_MAX_AGE_MS = 1000;

// Every SSRC a participant can actually send on, not just the primary.
//
// `generateSsrc` collapses a video source_group list down to
// `sourceGroups[0].sources[0]`, so registering `ssrc.source` alone covered ONE
// of a simulcast sender's layers. The SFU switches layers on its own (see
// maybeUpdateRemoteVideoConstraints) and retransmits over the FID/RTX SSRCs, so
// frames routinely arrive on a source that was never mapped — and the recv
// transform is fail-closed, which turns "the relay picked another layer" into
// silence or a frozen tile with an `unmapped SSRC` breadcrumb. Map the whole
// group: every layer and every retransmission SSRC belongs to the same sender,
// so they all verify against the same key.
export function e2eSourcesOf(ssrc: Ssrc): number[] {
  const sources: number[] = [];
  const add = (source: number) => {
    if(source && !sources.includes(source)) sources.push(source);
  };

  add(ssrc.source);
  for(const group of ssrc.sourceGroups || []) {
    for(const source of group.sources || []) add(source);
  }

  return sources;
}

// Conference roster rows are snapshots from independent push/poll paths and a
// later-arriving row may be older and thinner than one already applied. Build a
// monotonic per-peer source view: only an explicit `left`, or another member's
// row naming the source (registerE2eUserSsrc forgets it here), proves that a
// source stopped belonging to the peer. This also keeps pressure sweeps from deleting
// the verification-key mapping of a still-live omitted stream.
function mergeE2eParticipantSsrcs(previous: Ssrc[], announced: Ssrc[]): Ssrc[] {
  const merged = previous.slice();
  for(const current of announced) {
    const index = merged.findIndex(({source, type}) => source === current.source && type === current.type);
    if(index === -1) {
      merged.push(current);
      continue;
    }

    const old = merged[index];
    const sourceGroups = (old.sourceGroups || []).slice();
    for(const group of current.sourceGroups || []) {
      const duplicate = sourceGroups.some((candidate) =>
        candidate.semantics === group.semantics &&
        candidate.sources.length === group.sources.length &&
        candidate.sources.every((source, sourceIndex) => source === group.sources[sourceIndex])
      );
      if(!duplicate) sourceGroups.push(group);
    }
    merged[index] = {
      ...old,
      ...current,
      sourceGroups: sourceGroups.length ? sourceGroups : undefined
    };
  }

  return merged;
}
// How often the watchdog checks for the stall above.
const E2E_WATCHDOG_INTERVAL_MS = 5000;

// How long a chain member must stay absent from COMPLETE SFU rosters before we
// remove it from the blockchain.
//
// tdesktop prunes on the first complete roster (`checkStaleParticipants`), but
// it only ever compares after re-requesting the participant list. Our roster
// poll is on a timer, so the same immediacy would race a real joiner: their
// block reaches the chain the moment `phone.joinGroupCall` accepts it, and the
// SFU can list them a beat later — pruning that window kicks people out of the
// call they just joined. The row is published as "has access" the instant it's
// detected, so the disclosure requirement is met immediately; only the removal
// waits out this window.
const CONFERENCE_STALE_GRACE_MS = 10000;
// Floor between removal attempts. A rejected removal (chain raced ahead — or a
// server that refuses to prune) must not turn the 5s roster poll into an RPC
// loop.
const CONFERENCE_PRUNE_RETRY_MS = 15000;
// Consecutive removal failures before we surface a breadcrumb. A server that
// keeps rejecting the removal while the identity keeps holding the call key is
// exactly the case the user needs told about.
const CONFERENCE_PRUNE_FAILURES_BEFORE_REPORT = 3;

function mediaCleanupError(message: string, operationError: unknown, cleanupError: unknown): Error {
  const error = new Error(message);
  (error as Error & {cause?: unknown}).cause = {operationError, cleanupError};
  return error;
}

export type GroupCallUserMediaKind = 'microphone' | 'camera' | 'screen';

export default class GroupCallInstance extends CallInstanceBase<{
  state: (state: GROUP_CALL_STATE) => void,
  pinned: (source?: GroupCallOutputSource) => void,
  // Fired whenever the e2e worker reports a new snapshot — UI listens for
  // verification phase + emoji fingerprint changes. Only fires when this
  // instance is a conference (i.e. `e2e` is set).
  e2eStatus: (status: CallStatusSnapshot) => void,
  // Fired when the set of authenticated e2e members that the SFU roster does
  // NOT list changes. These identities hold the current shared key, so the UI
  // must show them (see conferenceMembership.ts). `previous` lets the roster
  // list retire the rows it added.
  // `reassert`: the set may be unchanged, every row of it is to be shown again (a roster poll)
  membersWithAccess: (change: {current: PeerId[], previous: PeerId[], reassert?: boolean}) => void,
  // A joined conference can lose active-participant authority or its key can
  // fall out of the accepted membership chain. The controller owns the rejoin.
  conferenceRecoveryRequired: (reason: string) => void,
  // The server removed our current source (a `left` self row): rejoin, as
  // tdesktop applySelfUpdate does. The controller owns the rejoin.
  rejoinRequired: (reason: string) => void,
  // A participant started or stopped actually speaking (audio level, not the
  // mute flag). `peerId` is the participant row's peer, ours included.
  speaking: (change: {peerId: PeerId, speaking: boolean}) => void,
  // The user's own press of the microphone, the camera or the screen (the browser's "Stop sharing"
  // included), before it takes effect: what was set on their behalf and not done yet gives way to it
  // (see CallsController.carryCallMediaOver, carryScreenOver).
  userMediaAction: (kind: GroupCallUserMediaKind, target: boolean) => void,
  // Who the call has invited and is not in it yet changed (getPendingInvites).
  pendingInvites: () => void
}> {
  private _id: GroupCallId;
  public chatId: ChatId;
  public connections: {[k in GroupCallConnectionType]?: GroupCallConnectionInstance};
  public groupCall: GroupCall;
  public participant: GroupCallParticipant;
  // Who a legacy video chat shows us as when it is not the account: a channel we speak as.
  // Every main join (and rejoin) asks for it; changeGroupCallJoinAs switches it.
  public joinAsPeerId?: PeerId;
  // The speaker invite of the link the video chat was joined by, handed over by every main join and rejoin
  // (tdesktop GroupCall::_joinHash); rejoinWithInviteHash sets it while the call goes on.
  public inviteHash?: string;

  // ===== E2E (conference) mode =====
  // When set, this instance is a TdE2E-encrypted conference call rather than
  // a legacy voice chat. The worker owns the private key + per-frame crypto;
  // the SFU plumbing below stays identical. `selfUserId` identifies us in the
  // e2e group_state (matches our PrivateKey's publicKey).
  public e2e?: EncryptWorkerHost;
  /** Opus DRED on the call's audio (lib/calls/opusDred), decided as it starts; undefined without it. */
  public opusDred?: OpusDredCall;
  private opusDredSetup?: Promise<void>;
  public selfUserId?: bigint;
  // attachE2e wires status/transforms before phone.joinGroupCall, but no chain
  // or broadcast traffic may reach the proposed anchor until the server has
  // accepted the join (and a chain-race replacement has been committed).
  private e2eActive = false;
  private e2eActivating = false;
  private e2eActivationPromise: Promise<void> | undefined;
  private e2eFatalError: Error | undefined;
  // Latest snapshot from the worker (height, group state, emoji fingerprint).
  public e2eStatus?: CallStatusSnapshot;
  // ssrc → e2e user_id mapping. Populated from SFU signaling so the recv
  // RTCRtpScriptTransform knows who sent each frame for Ed25519 verify.
  public e2eUserBySsrc: Map<number, bigint> = new Map();
  // Cumulative remote ConferenceEntry/transceiver allocations. Inactive
  // entries remain in the SDP, so an active-map cap alone does not bound churn.
  private e2eAllocatedRecvEntries: Set<number> = new Set();
  private e2eSourceResolutions = new Map<number, {
    attempts: number,
    retry: boolean,
    // The row WAS returned but its user was not yet in the e2e group_state —
    // a deterministic "chain block still in flight" miss, not a failed lookup.
    // Parked instead of terminal; each membership change re-arms one retry
    // (bounded by membershipRetries so a never-joining identity cannot retry
    // forever).
    awaitingMembership?: boolean,
    membershipRetries?: number
  }>();
  private e2eSourceResolutionPromise: Promise<void> | undefined;

  // Set by the transport controller once ICE is connected. Keep the public
  // property for existing callers, but emit through its setter so UI readiness
  // cannot miss the exact transition from negotiating to joined.
  private _joined = false;

  private pinnedSources: Array<GroupCallOutputSource>;
  private participantsSsrcs: Map<PeerId, Ssrc[]>;
  private hadAutoPinnedSources: Set<GroupCallOutputSource>;
  /** The cameras and screencasts each participant's last roster row carried — what `syncParticipantPins` unpins when they stop. */
  private participantVideoSources: Map<PeerId, GroupCallOutputSource[]>;
  private dispatchPinnedThrottled: () => void;
  private startVideoSharingPromise: Promise<void>;
  private startScreenSharingPromise: Promise<void>;
  private startScreenSharingPromiseGeneration = 0;
  private videoSharingGeneration = 0;
  private screenSharingGeneration = 0;
  private closedPresentationConnections = new WeakSet<GroupCallConnectionInstance>();
  private completedPresentationLeaves = new WeakSet<GroupCallConnectionInstance>();
  private presentationLeavePromises = new WeakMap<GroupCallConnectionInstance, Promise<void>>();
  private pendingPresentationLeaves = new Set<GroupCallConnectionInstance>();
  private presentationTransitionTail = createSerializedQueue();
  private presentationRecoveryPromise: Promise<void>;
  private adminMediaTeardownPromise: Promise<void>;
  private adminMediaTeardownGeneration = 0;
  private adminMediaBlocked = false;
  private selfParticipantRevision = 0;
  // Monotonic clock of a server-accepted unmute still waiting for capture to
  // open (see changeSelfMuted / UNMUTE_INTENT_TTL_MS). Undefined = no intent.
  private pendingUnmuteIntentAt: number | undefined;
  private selfMuteTransitionTail = createSerializedQueue();
  private selfParticipantEditTail = createSerializedQueue();
  private remoteNegotiationPending = false;
  private fatalHangUpStarted = false;
  private lifecycleGeneration = 0;
  private observedInputAudioTracks = new WeakSet<MediaStreamTrack>();
  // How each remote participant is heard here (their row's per-viewer volume
  // and muted_by_you), applied to their audio elements.
  private participantAudioStates = new Map<PeerId, OutputAudioState>();
  // Remote participants whose row says they are muted: they send no audio, so
  // their receivers are not polled for levels.
  private mutedRemotePeers = new Set<PeerId>();
  // Audio sources this instance joined with before a transport rejoin. A late
  // self row carrying one of them is about our previous connection, not about
  // another device taking our place (tdesktop GroupCall::_mySsrcs).
  private previousOwnAudioSources = new Set<number>();
  private speakingDetector: SpeakingDetector<PeerId>;
  private speakingWatchers = 0;
  // What the detector read last, for the waves behind the speakers' avatars.
  private audioLevels = new Map<PeerId, number>();
  // A transport rejoin of the main connection is in flight
  // (groupCallsController.rejoinGroupCall). The presentation is joined onto
  // our participant, so — like tdesktop checkNextJoinAction — it is rebuilt
  // only after the main join, never concurrently with it.
  private mainRejoining = false;
  private mainJoinGeneration = 0;
  // Who the call has invited and is not in it yet: the account's store, in appGroupCallsManager
  private pendingInvites = new PendingInvitesMirror();
  // The peers the roster lists now: a pending row of one of them is not shown
  private rosterPeerIds = new Set<PeerId>();

  constructor(options: {
    id: GroupCallInstance['id'],
    chatId: GroupCallInstance['chatId'],
    connections?: GroupCallInstance['connections'],
    managers: AppManagers,
    accountNumber?: GroupCallInstance['accountNumber'],
    myId?: PeerId
  }) {
    super();

    safeAssign(this, options);
    this.bindAccount();
    this.heldCall.setId(this.id);
    this.syncPendingInvites();

    if(!this.log) {
      this.log = logger('GROUP-CALL');
    }

    if(!this.connections) {
      this.connections = {};
    }

    this.speakingDetector = new SpeakingDetector({
      sample: () => {
        this.audioLevels = new Map(this.sampleSpeakingLevels());
        return this.audioLevels;
      },
      onChange: (peerId, speaking) => {
        this.dispatchEvent('speaking', {peerId, speaking});
      }
    });

    this.pinnedSources = [];
    this.participantsSsrcs = new Map();
    this.hadAutoPinnedSources = new Set();
    this.participantVideoSources = new Map();
    this.dispatchPinnedThrottled = throttle(() => {
      this.dispatchEvent('pinned', this.pinnedSource);
    }, 0, false);

    this.addEventListener('state', (state) => {
      if(state === GROUP_CALL_STATE.CLOSED) {
        this.cleanup();
      }
    });
  }

  // * a conference joined by a link or an invitation learns its id from the join
  public get id() {
    return this._id;
  }

  public set id(id: GroupCallId) {
    const changed = this._id !== id;
    this._id = id;
    this.heldCall?.setId(id);
    if(changed && this.managers) {
      this.syncPendingInvites();
    }
  }

  // ===== Pending invitations =====

  /** Who the call has invited and is not in it yet, in the order they were invited. */
  public getPendingInvites(): GroupCallPendingInvite[] {
    const isConference = this.isConference;
    return this.pendingInvites.list()
    .filter(({peerId}) => !this.rosterPeerIds.has(peerId) && !this.membersWithAccess.has(peerId))
    .map((entry) => toGroupCallPendingInvite(entry, isConference));
  }

  /** The store's word on the call's rows (the `group_call_pending_invites` event). */
  public applyPendingInvites(snapshot: GroupCallPendingInvitesSnapshot) {
    if(this.pendingInvites.apply(snapshot, this.id)) {
      this.dispatchEvent('pendingInvites');
    }
  }

  /** What the store has for this call already: invited before this instance was made, or under another id. */
  private syncPendingInvites() {
    const id = this.id;
    if(id === undefined) {
      return;
    }

    Promise.resolve()
    .then(() => this.managers.appGroupCallsManager.getPendingInvites(id))
    .then((snapshot) => this.applyPendingInvites(snapshot), (err) => {
      this.log.warn('pending invites: could not read the store', err);
    });
  }

  /**
   * The 1-on-1's other side, carried into the conference made from it: called, with no invitation message of
   * ours to stop or discard (tdesktop calls_call.cpp:1633). Shown at once, before the call is.
   */
  public registerHandoffPendingInvite(peerId: PeerId) {
    if(this.pendingInvites.addLocal({peerId, calling: true, outgoingMessageIds: []})) {
      this.dispatchEvent('pendingInvites');
    }

    Promise.resolve()
    .then(() => this.managers.appGroupCallsManager.registerPendingInvite(this.id, peerId, true))
    .catch((err) => {
      this.log.warn('pending invites: could not register the hand-off peer', err);
    })
    .then(() => {
      if(this.pendingInvites.forgetLocal(peerId)) {
        this.dispatchEvent('pendingInvites');
      }

      this.syncPendingInvites();
    });
  }

  /** "Stop calling": a conference's invitation declined for them; the row stays, as invited. */
  public async stopCallingInvite(peerId: PeerId): Promise<void> {
    if(!this.isConference) {
      return;
    }

    await this.managers.appGroupCallsManager.stopCallingPendingInvite(this.id, peerId);
  }

  /** "Discard invite": a conference's invitation messages deleted for both sides; the row goes. */
  public async discardInvite(peerId: PeerId): Promise<void> {
    if(!this.isConference) {
      return;
    }

    await this.managers.appGroupCallsManager.discardPendingInvite(this.id, peerId);
  }

  // `userId`: the row's own, exact — the PeerId is lossy above 2^53, and the chain is compared by exact ids
  private onRosterPeerChange(peerId: PeerId, inRoster: boolean, userId?: string) {
    const changed = inRoster ? !this.rosterPeerIds.has(peerId) : this.rosterPeerIds.has(peerId);
    if(inRoster) this.rosterPeerIds.add(peerId);
    else this.rosterPeerIds.delete(peerId);
    if(!changed) return;
    if(!inRoster && this.e2e && userId !== undefined &&
      this.e2eStatus?.groupState?.participants.some((member) => member.userId.toString() === userId)) {
      this.leftSinceRoster.add(userId);
    }
    if(this.e2e) this.updateMembersWithAccess();
    if(this.pendingInvites.has(peerId)) {
      this.dispatchEvent('pendingInvites');
    }
  }

  public cleanup(): void {
    this.speakingDetector.stop();
    this.participantAudioStates.clear();
    this.mutedRemotePeers.clear();
    this.stopE2eChainPolling();
    // This one lives on the GLOBAL rootScope, so `super.cleanup()` — which only
    // clears this instance's own emitter — never touched it. Every conference in
    // a session left another live listener closing over a torn-down instance.
    if(this.chainBlocksListener) {
      rootScope.removeEventListener('group_call_chain_blocks', this.chainBlocksListener);
      this.chainBlocksListener = undefined;
    }
    this.membersWithAccess.clear();
    this.rosterCheckedUserIds.clear();
    this.leftSinceRoster.clear();
    this.pendingInvites.clear();
    this.rosterPeerIds.clear();
    this.staleSince.clear();
    this.e2eOutboundQueue.length = 0;
    this.e2eOutboundFlushRequested = false;
    this.e2eChainPending[0].clear();
    this.e2eChainPending[1].clear();
    this.e2eAllocatedRecvEntries.clear();
    this.e2eSourceResolutions.clear();
    this.e2eSourceResolutionPromise = undefined;
    // Before the e2e worker goes: its report is that worker's to give.
    if(this.opusDred) {
      void this.opusDred.destroy();
      this.opusDred = undefined;
    }
    this.opusDredSetup = undefined;
    // Terminate the e2e worker so its Web Worker thread exits. Best-effort —
    // the controller may have already done so via its own state listener,
    // but a double-terminate is harmless (encryptWorkerHost guards).
    if(this.e2e) {
      void this.e2e.terminate().catch((): undefined => undefined);
      this.e2e = undefined;
    }
    this.e2eActive = false;
    this.e2eActivating = false;
    this.pendingUnmuteIntentAt = undefined;
    super.cleanup();
  }

  /**
   * Decides on Opus DRED for the call before its main connection is made: a
   * conference's once its encryption worker is attached (attachE2e), which
   * then runs it. At most iOS's 4 s for the assets on a first call.
   */
  public setupOpusDred() {
    return this.opusDredSetup ??= OpusDredCall.forGroupCall({
      getAppConfig: () => this.managers.apiManager.getAppConfig(),
      e2e: this.e2e,
      log: this.log
    }).then((opusDred) => {
      if(this.opusDredSetup && !this.opusDred) {
        this.opusDred = opusDred;
      } else {
        void opusDred?.destroy();
      }
    }, (err) => {
      this.log.error('Opus DRED setup failed', err);
    });
  }

  // ===== E2E (conference) hookup =====
  //
  // Called before phone.joinGroupCall so transforms and worker status are ready.
  // Chain application, polling, roster reconciliation and outbound verification
  // remain gated until activateE2e() after the server accepts the join.
  public attachE2e(
    worker: EncryptWorkerHost,
    selfUserId: bigint,
    initialOffsets?: Partial<{0: number; 1: number}>
  ): void {
    if(initialOffsets) {
      this.seedE2eChainOffsets(initialOffsets);
    }
    this.e2e = worker;
    this.selfUserId = selfUserId;

    worker.addEventListener('status', (ev) => {
      const height = ev.status.verification?.height;
      if(height !== this.verificationRoundHeight) {
        this.verificationRoundHeight = height;
        if(height !== undefined) {
          // A newer main tip replaces the verification round wholesale. Never
          // keep retrying a commit/reveal that names the abandoned height.
          this.e2eOutboundQueue = this.e2eOutboundQueue.filter((item) => item.height === height);
        }
      }

      this.e2eStatus = ev.status;
      this.dispatchEvent('e2eStatus', ev.status);

      // Conference membership lives on the e2e blockchain — the SFU doesn't push
      // `updateGroupCallParticipants` for conferences the way it does for legacy
      // voice chats. Every applied chain block re-emits this status, so when the
      // group_state member set changes (someone joined/left), re-sync the SFU
      // participant roster + count off it.
      if(this.e2eActive) this.syncConferenceMembersFromStatus();
    });
    worker.addEventListener('pendingOutbound', () => {
      this.e2eOutboundFlushRequested = true;
      if(this.e2eActive && !this.e2eActivating) void this.flushE2eOutbound();
    });
    worker.addEventListener('callFailed', (ev) => {
      const message = ev?.message || 'Encryption worker failed';
      // A newer accepted membership block can replace our public key while two
      // clients join/rejoin concurrently. The key is no longer usable, but the
      // canonical call still is: rebuild on the latest head through the same
      // controller-owned full rejoin as GROUPCALL_FORBIDDEN.
      if(message.startsWith('NOT_PARTICIPANT:') && this.e2eActive && !this.e2eActivating) {
        this.log.warn('e2e membership lost — requesting full rejoin', message);
        this.requestConferenceRecovery('membership-lost');
        return;
      }

      this.log.error('e2e: callFailed — leaving; reason:', message);
      this.e2eFatalError ??= new Error(message);
      // Leave, do NOT discard. `hangUp(true)` routes to phone.discardGroupCall,
      // which ends the conference for EVERY participant — so one client failing
      // to apply a block used to tear down everyone else's call. Our e2e state
      // being unusable is a statement about this client only; the others may be
      // perfectly healthy, and if they are not, they will each decide that for
      // themselves.
      // Before/during activation the join transaction owns rollback. Let
      // activateE2e reject into it instead of racing it with a second leave.
      if(this.e2eActive && !this.e2eActivating) this.hangUpAfterFatalFailure();
    });

    // Recv-transform breadcrumb (deduped worker-side). A sustained `unmapped`
    // is the "seen but not heard" failure: an inbound SSRC the e2e map never
    // learned, so its frames stay encrypted → silence. `mappedUser` shows what
    // WE pushed for that SSRC — '(none)' starts a targeted participant lookup
    // below because the media path can beat the ordinary roster update.
    worker.addEventListener('recvDiag', (ev) => {
      const source = normalizeSsrc(ev.ssrc);
      const mappedUser = this.e2eUserBySsrc.get(source);
      this.log.warn(
        'e2e recv diagnostic:', ev.reason, ev.sustained ? '(SUSTAINED)' : '',
        'ssrc', source,
        'mappedUser', mappedUser !== undefined ? mappedUser.toString() : '(none)',
        ev.message || ''
      );
      if(ev.reason === 'unmapped') {
        // Audio/video SSRCs can appear before their participant row reaches the
        // roster. Resolve exactly this source through phone.getGroupParticipants
        // instead of permanently classifying it as foreign and dropping it.
        this.resolveUnmappedE2eSource(source, !!ev.sustained);
      } else if(ev.sustained) {
        this.reportConferenceBug(
          'inbound media failed to decrypt (stale key?)',
          {
            ssrc: source,
            mappedUser: mappedUser !== undefined ? mappedUser.toString() : null,
            message: ev.message
          }
        );
      }
    });

    // Inbound chain delivery — sub_chain_id 0 is the block chain, 1 is the
    // verification broadcast channel. The server pushes these updates when it
    // can, but we also poll because conference push delivery is best-effort
    // (tdlib: TdE2E::Call::joined → shortPoll(0); shortPoll(1)).
    this.chainBlocksListener = ({callId, subChainId, blocks, nextOffset}) => {
      if(callId !== this.id || !this.e2e) return;
      void this.deliverE2eChainBlocks(subChainId, blocks, nextOffset).catch((err) => {
        // During post-accept activation a main-chain apply failure rejects so
        // the join transaction can roll back. Push delivery has no direct
        // caller, so observe that same rejection while the activation queue
        // retains the exact failed block for the owner to see.
        this.log.error('pushed e2e chain delivery failed', err);
      });
    };
    rootScope.addEventListener('group_call_chain_blocks', this.chainBlocksListener);
  }

  /**
   * Open the conference's network side effects after phone.joinGroupCall has
   * accepted our exact block and invite placeholders have their canonical id.
   */
  public activateE2e(): Promise<void> {
    if(this.e2eActivationPromise) return this.e2eActivationPromise;
    if(this.e2eActive) return Promise.resolve();
    if(!this.e2e) return Promise.reject(new Error('Conference encryption worker is unavailable during activation'));

    const run = this.activateE2eInternal().finally(() => {
      if(this.e2eActivationPromise === run) this.e2eActivationPromise = undefined;
    });
    this.e2eActivationPromise = run;
    return run;
  }

  private async activateE2eInternal(): Promise<void> {
    if(this.e2eFatalError) throw this.e2eFatalError;
    this.e2eActivating = true;
    this.e2eActive = true;

    try {
      // Join-response pushes and retry-head fetches can arrive while the gate is
      // closed. Restore their indexed order before opening fresh polling, so a
      // newer network response cannot overtake the accepted join block.
      await this.drainE2eChainPending();
      if(this.e2eFatalError) throw this.e2eFatalError;
      if(!this.e2e || !this.e2eActive) {
        throw new Error('Conference was closed while activating encryption');
      }

      this.syncConferenceMembersFromStatus();

      // Opening the flush gate only after the complete accepted backlog has
      // drained ensures pullOutbound sees the final verification round, not an
      // intermediate commit from the first buffered main block.
      this.e2eActivating = false;
      this.startE2eChainPolling();
      if(this.e2eOutboundFlushRequested) void this.flushE2eOutbound();
    } catch(err) {
      this.e2eActive = false;
      this.stopE2eChainPolling();
      throw err;
    } finally {
      this.e2eActivating = false;
    }
  }

  // ===== TdE2E chain polling =====
  //
  // Mirrors tdlib's per-subchain polling (TdE2E::Call::shortPoll). Both
  // subchains advance independently; we keep the next-offset cursor per
  // subchain and re-issue `phone.getGroupCallChainBlocks` on a slow tick.
  // The push from `updateGroupCallChainBlocks` advances the cursor too.
  private e2eChainPollInterval: ReturnType<typeof setInterval> | undefined;
  private e2eChainOffsets: {0: number; 1: number} = {0: 0, 1: 0};
  private e2eChainPending: {0: Map<number, Uint8Array>; 1: Map<number, Uint8Array>} = {
    0: new Map(),
    1: new Map()
  };

  /** Seed already-applied subchain cursors before attachE2e starts polling. */
  public seedE2eChainOffsets(offsets: Partial<{0: number; 1: number}>): void {
    if(this.e2e) {
      this.log.warn('seedE2eChainOffsets: ignored after e2e attach');
      return;
    }

    ([0, 1] as const).forEach((subChainId) => {
      const offset = offsets[subChainId];
      if(Number.isSafeInteger(offset) && offset >= 0) {
        this.e2eChainOffsets[subChainId] = offset;
      }
    });
  }

  /**
   * Buffer the identity-checked chain slices returned by the accepted join RPC.
   * Unlike an arbitrary push, that response is authoritative for the initial
   * verification cursor and may contain only Telegram's retained tail.
   */
  public deliverAcceptedE2eJoinChainBlocks(
    subChainId: number,
    blocks: Uint8Array[],
    nextOffset: number
  ): Promise<boolean> {
    if(!this.e2e || this.e2eActive) {
      this.log.warn('deliverAcceptedE2eJoinChainBlocks: ignored outside the pre-activation gate');
      return Promise.resolve(false);
    }

    const requestedOffset = subChainId === 0 || subChainId === 1 ?
      this.e2eChainOffsets[subChainId] :
      0;
    if(!this.isValidE2eChainBatch(subChainId, blocks, nextOffset, requestedOffset)) {
      return Promise.resolve(false);
    }

    const firstOffset = nextOffset - blocks.length;
    if(subChainId === 1 && requestedOffset === 0 && firstOffset > 0) {
      this.log('conference: anchored accepted join verification tail at', firstOffset);
      this.advanceE2eChainOffsets({1: firstOffset});
    }

    return this.deliverE2eChainBlocks(subChainId, blocks, nextOffset);
  }

  /**
   * Move already-attached cursors forward after a join retry re-anchors the
   * worker on a newer chain tip. Older buffered blocks belong to the abandoned
   * proposal and must not be applied to the replacement anchor.
   */
  public advanceE2eChainOffsets(offsets: Partial<{0: number; 1: number}>): void {
    ([0, 1] as const).forEach((subChainId) => {
      const offset = offsets[subChainId];
      if(!Number.isSafeInteger(offset) || offset < this.e2eChainOffsets[subChainId]) return;
      this.e2eChainOffsets[subChainId] = offset;
      const pending = this.e2eChainPending[subChainId];
      for(const pendingOffset of pending.keys()) {
        if(pendingOffset < offset) pending.delete(pendingOffset);
      }
    });
  }

  // The one member-set change detector for both the worker `status` listener
  // and activation. Cheap string-key diff avoids re-polling on unrelated status
  // churn (e.g. emoji verification phases). On a change it re-syncs the SFU
  // roster AND re-arms any unmapped-SSRC resolutions that were parked waiting
  // for exactly this: their owner's chain block applying locally.
  private syncConferenceMembersFromStatus(): void {
    const members = (this.e2eStatus?.groupState?.participants || [])
    .map((participant) => participant.userId.toString())
    .sort()
    .join(',');
    if(members === this.prevConferenceMembers) return;
    this.prevConferenceMembers = members;
    this.updateMembersWithAccess();
    this.kickE2eMembershipResolutions();
    void this.refreshConferenceParticipants();
  }

  // Re-arm parked unmapped-SSRC resolutions once the e2e group_state gains
  // members — the condition their targeted lookup deterministically failed on.
  private kickE2eMembershipResolutions(): void {
    let kicked = false;
    for(const state of this.e2eSourceResolutions.values()) {
      if(!state.awaitingMembership) continue;
      state.awaitingMembership = false;
      state.membershipRetries = (state.membershipRetries ?? 0) + 1;
      state.attempts = 1;
      state.retry = true;
      kicked = true;
    }
    if(kicked) this.drainE2eSourceResolutions();
  }

  // Conference participant reconciliation (see refreshConferenceParticipants).
  // `prevConferenceMembers` is the last e2e group_state member set we synced;
  // the periodic timer is a backstop for changes the blockchain doesn't surface
  // promptly (e.g. an ungraceful disconnect that the SFU drops before a removal
  // block lands). `refreshingConferenceParticipants` de-dupes overlapping runs.
  private prevConferenceMembers = '';
  private conferenceParticipantsInterval: ReturnType<typeof setInterval> | undefined;
  private refreshingConferenceParticipants = false;
  private selfParticipantHydrationRequested = false;
  // Consecutive polls that came back with an incomplete roster. Reset by any
  // complete one; drives the breadcrumb above.
  private incompleteRosterPolls = 0;
  // Consecutive GROUPCALL_INVALID answers across the conference API paths.
  private consecutiveCallInvalid = 0;
  // Height owns the outbound commit/reveal queue for the current verification
  // round. A newer height invalidates queued broadcasts from the old round.
  private verificationRoundHeight: number | undefined;

  // ===== Chain-only members (blockchain ↔ SFU roster reconciliation) =====
  //
  // Authenticated e2e members that a COMPLETE SFU roster doesn't list. They
  // hold the current shared key, so tdlib's Encryption.md requires us to show
  // them; the protocol additionally requires removing them and rotating the key
  // (`only_left` pruning). See conferenceMembership.ts for the full rationale.
  //
  // Client-side synthetic participants: never saved into the manager cache,
  // never dispatched as `group_call_participant`, `source: 0` so no SSRC map
  // ever sees them.
  private membersWithAccess: Map<PeerId, GroupCallParticipant> = new Map();
  // The chain members a settled roster fetch had the chance to list — the chain as it stood when the
  // fetch went out (see updateMembersWithAccess).
  private rosterCheckedUserIds = new Set<string>();
  // Chain members whose row went `left` after the last complete roster was compared. A `left` row says
  // the SFU dropped them, not that they lost the key, so the next comparison counts them as absent even
  // if that roster lists them again — or a server listing a key holder in every answer and taking the
  // row back after each would keep it on the chain for good.
  private leftSinceRoster = new Set<string>();
  // when our stand-in row (getParticipantRow) took its place in the list
  private selfStandInDate: number;
  // user_id → when we first saw it missing, for the grace window.
  private staleSince: Map<string, number> = new Map();
  private pruningConferenceMembers = false;
  private lastPruneAttemptAt: number | undefined;
  private consecutivePruneFailures = 0;
  // Set once the media path could not be secured — see failE2eTransform.
  private failedE2eTransform = false;
  // Recovery triggers can arrive concurrently from the worker, chain polling,
  // roster refresh, pruning and verification broadcast. Request one
  // controller-owned rejoin and stop this instance's traffic immediately.
  private conferenceRecoveryDispatched = false;

  // ===== Conference-sync watchdog =====
  //
  // Both conference pollers (pollE2eChain, refreshConferenceParticipants) bail
  // SILENTLY when our cached `groupCall` is missing/discarded — getGroupCallInput
  // throws without it. If that state persists, media keeps flowing but the call
  // stops learning about unmutes/joins: a participant who unmutes is seen (SFU
  // speaking signal is plaintext) but not heard — their audio SSRC never enters
  // the e2e recv map, so the recv transform drops them (silence). Observed
  // live: a ~19-minute stall that only cleared on a manual re-join. These track
  // when each poller last actually REACHED the server; the watchdog re-hydrates
  // `groupCall` and re-kicks the pollers when either goes stale.
  private lastChainPollAt = 0;
  private lastParticipantsRefreshAt = 0;
  private lastPollBailReason = '';
  private e2eWatchdogInterval: ReturnType<typeof setInterval> | undefined;
  private recoveringConferenceSync = false;
  private conferenceSyncRecoveryStartedAt = 0;
  private unproductiveSyncRecoveries = 0;
  // Cooldown (per reason) for the user-facing bug breadcrumb — see reportConferenceBug.
  private reportedBugAt: Map<string, number> = new Map();

  private startE2eChainPolling(): void {
    if(this.e2eChainPollInterval) return;
    // Seed the watchdog clocks so it grants a full stall window before the
    // first successful poll lands (invitee/slug joins hydrate `groupCall`
    // lazily — see pollE2eChain).
    this.lastChainPollAt = this.lastParticipantsRefreshAt = performance.now();
    const tick = (): void => { void this.pollE2eChain(); };
    // Immediate kick — tdlib does this in `joined()`.
    tick();
    // Steady-state interval: 1500ms is a balance between latency for emoji
    // verification (commit/reveal needs both peers' broadcasts) and load.
    this.e2eChainPollInterval = setInterval(tick, E2E_CHAIN_POLL_INTERVAL_MS);

    // Backstop SFU participant poll. The blockchain-change trigger (in the
    // worker `status` handler) covers the common join/leave case; this catches
    // anything that changes the SFU roster without a chain delta. 5s matches
    // the official Android conference poll cadence.
    if(!this.conferenceParticipantsInterval) {
      this.conferenceParticipantsInterval = setInterval(() => {
        void this.refreshConferenceParticipants();
      }, 5000);
    }

    // Watchdog: detect + self-heal a silent poller stall (see field comment).
    if(!this.e2eWatchdogInterval) {
      this.e2eWatchdogInterval = setInterval(() => {
        this.e2eWatchdogTick();
      }, E2E_WATCHDOG_INTERVAL_MS);
    }
  }

  private stopE2eChainPolling(): void {
    if(this.e2eChainPollInterval) {
      clearInterval(this.e2eChainPollInterval);
      this.e2eChainPollInterval = undefined;
    }
    if(this.conferenceParticipantsInterval) {
      clearInterval(this.conferenceParticipantsInterval);
      this.conferenceParticipantsInterval = undefined;
    }
    if(this.e2eWatchdogInterval) {
      clearInterval(this.e2eWatchdogInterval);
      this.e2eWatchdogInterval = undefined;
    }
  }

  private requestConferenceRecoveryForForbidden(reason: string, err: unknown): boolean {
    if((err as ApiError)?.type !== 'GROUPCALL_FORBIDDEN') return false;
    this.requestConferenceRecovery(reason);
    return true;
  }

  private requestConferenceRecovery(reason: string): void {
    if(this.conferenceRecoveryDispatched) return;

    this.stopConferenceChecks();
    this.log.warn('conference recovery required — requesting full rejoin', {reason});
    this.dispatchEvent('conferenceRecoveryRequired', reason);
  }

  // The media work under way goes with the media (cleanup, and a hold for a rejoin, whose call is not
  // closing): what a device swap, a camera or screen start, an admin mute's teardown or a source lookup
  // would finish later is dropped.
  protected cancelPendingMediaWork() {
    ++this.lifecycleGeneration;
    ++this.videoSharingGeneration;
    ++this.screenSharingGeneration;
    ++this.adminMediaTeardownGeneration;
    super.cancelPendingMediaWork();
  }

  // Every check of who holds the key stops, and with them the media: nothing may go on being encrypted to
  // whoever the chain holds unchecked. The transforms of a terminated worker drop every frame both ways
  // until the rejoin brings a worker and a key of its own — and a call transition may hold that rejoin off
  // for as long as it lasts.
  private stopConferenceChecks(): void {
    this.conferenceRecoveryDispatched = true;
    this.e2eActive = false;
    this.e2eOutboundFlushRequested = false;
    this.e2eOutboundQueue.length = 0;
    this.stopE2eChainPolling();
    void this.e2e?.terminate().catch((): undefined => undefined);
  }

  // ===== A conference being rejoined =====
  //
  // recoverConference replaces this instance with one of its own — a new key, a new connection — and until
  // that one is in, this one stays on the screen as connecting, as tdesktop keeps a call while it rejoins:
  // its media gone, nothing checked, no rows taken. The first teardown after the hold is the rejoin's own
  // (its transport goes); any later one — left from the screen, ended by the server — ends the rejoin
  // (`onEnd`). The microphone and the camera are what the rejoin is to bring back: a press on either
  // changes that, and once the replacement has captured otherwise, asks for it again (`onMediaChange`).
  private conferenceRejoin?: CallMedia & {
    ownTeardown: boolean,
    captured?: CallMedia,
    onEnd: () => void,
    onMediaChange: () => void
  };

  public holdForConferenceRejoin(callbacks: {onEnd: () => void, onMediaChange: () => void}): void {
    this.stopConferenceChecks();
    // * a device swap or an admin mute's teardown under way would act on a call whose media are gone
    this.cancelPendingMediaWork();
    this.conferenceRejoin = {muted: this.isMuted, video: this.isSharingVideo, ownTeardown: true, ...callbacks};
  }

  public get isRejoining(): boolean {
    return !!this.conferenceRejoin;
  }

  /** What the rejoin is to bring back; none once there is no rejoin. */
  public get conferenceRejoinMedia(): CallMedia | undefined {
    const rejoin = this.conferenceRejoin;
    return rejoin && {muted: rejoin.muted, video: rejoin.video};
  }

  /** What the replacement's join has captured with: a press that differs from it asks for the join again. */
  public noteRejoinCapture(captured: CallMedia): void {
    const rejoin = this.conferenceRejoin;
    if(!rejoin) return;
    rejoin.captured = captured;
    this.checkRejoinMedia();
  }

  private changeRejoinMedia(kind: keyof CallMedia): Promise<void> {
    // * the last row said we may not speak: the button raises a hand there, and nothing unmutes
    if(kind === 'muted' && this.conferenceRejoin.muted && this.participant && !this.participant.pFlags.can_self_unmute) {
      return Promise.resolve();
    }

    this.conferenceRejoin[kind] = !this.conferenceRejoin[kind];
    this.dispatchEvent('state', this.state);
    this.checkRejoinMedia();
    return Promise.resolve();
  }

  private checkRejoinMedia(): void {
    const rejoin = this.conferenceRejoin;
    const {captured} = rejoin;
    if(captured && (captured.muted !== rejoin.muted || captured.video !== rejoin.video)) {
      rejoin.captured = undefined;
      rejoin.onMediaChange();
    }
  }

  /** The replacement is in, or the rejoin is over: this instance closes. */
  public endConferenceRejoin(): void {
    if(!this.conferenceRejoin) return;
    this.conferenceRejoin = undefined;
    this.dispatchEvent('state', this.state);
  }

  public requestSelfParticipantHydration(): void {
    if(this.participant?.pFlags.self) {
      this.selfParticipantHydrationRequested = false;
      return;
    }
    this.selfParticipantHydrationRequested = true;
    void this.refreshConferenceParticipants();
  }

  // Reconcile the SFU participant roster + count for a conference. No-op for
  // legacy voice chats (gated on `this.e2e`) and while closed. The heavy
  // lifting (fresh fetch, leave reconciliation, count) lives in the manager;
  // here we just guard against overlapping runs and a torn-down call.
  private async refreshConferenceParticipants(): Promise<void> {
    if(!this.e2e || this.conferenceRecoveryDispatched || this.refreshingConferenceParticipants) return;
    if(this.connectionState === 'closed') return;
    this.refreshingConferenceParticipants = true;
    const checkedUserIds = new Set((this.e2eStatus?.groupState?.participants || []).map(({userId}) => userId.toString()));
    try {
      // `false` => the manager bailed (no cached groupCall), so the roster sync
      // isn't actually running. Only stamp the watchdog clock on a real fetch.
      const includeSelf = this.selfParticipantHydrationRequested && !this.participant?.pFlags.self;
      // Hand the manager our live audio source so it can drop a self row from a
      // lagging server snapshot instead of feeding it to the self-source kill
      // switch in onParticipantUpdate (which would end the whole call).
      const selfSource = this.connections.main?.sources?.audio?.source;
      const fetched = await this.managers.appGroupCallsManager.refreshConferenceParticipants(
        this.id,
        includeSelf ? {includeSelf: true, ...(selfSource !== undefined ? {selfSource} : {})} : undefined
      );
      if(!fetched) {
        return;
      }

      if(this.participant?.pFlags.self) {
        this.selfParticipantHydrationRequested = false;
      }

      this.lastParticipantsRefreshAt = performance.now();
      this.rosterCheckedUserIds = checkedUserIds;
      // A truncated roster can't tell "absent" from "on a page we never got", so
      // it must never drive a removal. Who no row accounts for is shown all the same.
      if(fetched.complete) {
        this.incompleteRosterPolls = 0;
        await this.reconcileConferenceMembership(fetched.userIds);
        return;
      }

      this.updateMembersWithAccess();
      if(++this.incompleteRosterPolls >= INCOMPLETE_ROSTER_POLLS_BEFORE_REPORT) {
        // Skipping reconciliation is the SAFE response to one truncated roster,
        // but it is also exactly what a backend wants if it is hiding a chain
        // participant: no disclosure, no only_left rekey, no noise. A roster
        // that never completes is not a quiet condition — say so, and keep
        // saying it, rather than letting the defence stay silently disabled.
        this.incompleteRosterPolls = 0;
        this.reportConferenceBug(
          'the call server will not return a complete participant list — who holds the call key cannot be verified',
          {userIds: fetched.userIds.length}
        );
      }
    } catch(err) {
      if(this.requestConferenceRecoveryForForbidden('roster-forbidden', err)) return;
      this.log.warn('refreshConferenceParticipants', err);
      this.noteConferenceApiResult(err);
      // a server that answers with errors has had its chance to list them too
      this.rosterCheckedUserIds = checkedUserIds;
      this.updateMembersWithAccess();
    } finally {
      this.refreshingConferenceParticipants = false;
    }
  }

  /**
   * Compare authenticated e2e membership against the complete SFU roster.
   *
   * The blockchain is the access list: a participant in `group_state` holds the
   * current shared key whether or not the server lists them. So anyone on the
   * chain but off the roster is (a) surfaced to the user right away and (b)
   * scheduled for the protocol's `only_left` removal, which rotates the key
   * away from them. Doing only (b) would leave the user blind whenever the
   * removal is refused; doing only (a) would leave the key shared forever.
   */
  private async reconcileConferenceMembership(rosterUserIds: string[]): Promise<void> {
    const {e2eStatus, selfUserId} = this;
    if(!this.e2e || !e2eStatus || selfUserId === undefined) return;
    if(this.connectionState === 'closed') return;

    const leftSinceRoster = this.leftSinceRoster;
    this.leftSinceRoster = new Set();
    const chainOnly = findChainOnlyMembers({
      participants: e2eStatus.groupState.participants,
      rosterUserIds: rosterUserIds.filter((userId) => !leftSinceRoster.has(userId)),
      selfUserId
    });

    // Age each identity. Rebuilding the map drops anyone who reappeared on the
    // roster, so a member who flaps starts their window over rather than
    // accumulating time towards removal.
    const now = performance.now();
    const staleSince = new Map<string, number>();
    const prunable: bigint[] = [];
    for(const userId of chainOnly) {
      const key = userId.toString();
      const since = this.staleSince.get(key) ?? now;
      staleSince.set(key, since);
      if(now - since >= CONFERENCE_STALE_GRACE_MS) {
        prunable.push(userId);
      }
    }
    this.staleSince = staleSince;

    // Publish BEFORE the grace window: an identity with call access is shown
    // the moment it's known, and stays shown until the removal AND its rotated
    // key have actually been accepted (this recomputes off group_state, so the
    // row clears itself once the removal block lands).
    this.updateMembersWithAccess(true);

    if(!prunable.length || this.pruningConferenceMembers) return;
    if(this.lastPruneAttemptAt !== undefined &&
       now - this.lastPruneAttemptAt < CONFERENCE_PRUNE_RETRY_MS) return;

    // Detached on purpose: this runs inside the roster poller's
    // `refreshingConferenceParticipants` guard, and a removal RPC that never
    // settles (dead connection) would otherwise wedge the roster refresh for
    // the rest of the call. `pruningConferenceMembers` guards overlap instead.
    void this.pruneConferenceMembers(prunable);
  }

  /**
   * Who is shown as having the call's key without being in it: every chain member no row of the list
   * accounts for, as tdesktop shows them (calls_group_members.cpp, setupWithAccessUsers) — whether or
   * not the server ever completes its list. That is a member the last complete roster left out (and
   * whom the removal is for), and one with no row whom a roster fetch has had the chance to list: a
   * row that went `left`, a list that never completes, an answer that is an error. Once no fetch has
   * come back for a stall window, anyone without a row. A member who joined the chain after the last
   * fetch went out is not counted yet: their row comes with the fetch their join starts.
   * `reassert`: tell the list again even if nothing changed (a roster poll; see publishMembersWithAccess).
   */
  private updateMembersWithAccess(reassert?: boolean): void {
    const {e2eStatus, selfUserId} = this;
    if(!this.e2e || !e2eStatus || selfUserId === undefined || this.connectionState === 'closed') return;
    const rosterOverdue = this.lastParticipantsRefreshAt > 0 &&
      performance.now() - this.lastParticipantsRefreshAt >= E2E_SYNC_STALL_MS;
    const userIds: bigint[] = [];
    const seen = new Set<string>();
    for(const {userId} of e2eStatus.groupState.participants) {
      const key = userId.toString();
      if(userId === selfUserId || seen.has(key)) continue;
      seen.add(key);
      // staleSince: the ones the last complete roster left out (a live row takes precedence: they are
      // on the list as they are, with its actions, and the removal still counts them)
      if((this.staleSince.has(key) || rosterOverdue || this.rosterCheckedUserIds.has(key) || this.leftSinceRoster.has(key)) &&
        !this.rosterPeerIds.has(conferenceUserIdToPeerId(userId))) {
        userIds.push(userId);
      }
    }

    this.publishMembersWithAccess(userIds, reassert);
  }

  // Swap in the chain-only set and tell the UI, but only on a real change —
  // or on a roster poll (`reassert`).
  private publishMembersWithAccess(userIds: bigint[], reassert?: boolean): void {
    const next = new Map<PeerId, GroupCallParticipant>();
    for(const userId of userIds) {
      const peerId = conferenceUserIdToPeerId(userId);
      // validateGroupState rejects user_ids that are not positive, so on a
      // validated chain this never fires — but the row list would read 0 as
      // ourselves (getParticipantByPeerId's NULL_PEER_ID branch) and a negative
      // id as a chat, naming the wrong party as the key holder. Report instead
      // of rendering; the identity still goes through the exact-id removal.
      if(peerId === NULL_PEER_ID || !peerId.isUser()) {
        this.reportConferenceBug(
          'an e2e member id cannot be shown as a user — it would render as ourselves or as a chat',
          {peerId, userIds: userIds.map(String)}
        );
        continue;
      }

      // The roster list is keyed by PeerId, so two chain ids that round to the
      // same one (only possible above 2^53 — see conferenceMembership.ts) can
      // only ever be ONE row. Removal still covers both, since that works off
      // exact ids, but one identity would go undisclosed until it lands. Real
      // user ids are nowhere near that range, so this means the server is
      // feeding us ids no real account has: say so rather than show one row.
      if(next.has(peerId)) {
        this.reportConferenceBug(
          'two e2e members share one displayed peer — one of them cannot be shown',
          {peerId, userIds: userIds.map(String)}
        );
        continue;
      }

      // Reuse the existing synthetic so the row keeps its identity (and its
      // sort index) across polls.
      next.set(peerId, this.membersWithAccess.get(peerId) ?? this.makeMemberWithAccess(userId));
    }

    const previous = [...this.membersWithAccess.keys()];
    const unchanged = next.size === previous.length && previous.every((peerId) => next.has(peerId));

    // Nothing to show and nothing shown — the common case, stay quiet.
    if(unchanged && (!next.size || !reassert)) {
      return;
    }

    this.membersWithAccess = next;
    if(!unchanged && [...next.keys(), ...previous].some((peerId) => this.pendingInvites.has(peerId))) {
      this.dispatchEvent('pendingInvites');
    }
    // Only announce a genuine change; re-dispatching below is repair, not news.
    if(next.size && !unchanged) {
      this.log.warn(
        'conference: e2e members no row of the call accounts for —', [...next.keys()],
        '— they hold the current call key; showing them'
      );
    }

    // Re-assert on every poll even when the set is identical. The disclosure is
    // a security claim, and anything that drops one of these rows — a server
    // `left` push racing the roster, a list rebuild — would otherwise never be
    // undone, because "set unchanged" used to mean "don't touch the UI". The
    // set is tiny and this only runs while it is non-empty.
    this.dispatchEvent('membersWithAccess', {current: [...next.keys()], previous, reassert: unchanged});
  }

  // The roster UI renders chain-only members through the same row widget as
  // real participants (tdesktop does the same via `updateStateWithAccess`), so
  // give it the minimal participant shape: muted, no video, `date: 0` so the
  // descending sort parks them below everyone actually connected.
  private makeMemberWithAccess(userId: bigint): GroupCallParticipant {
    return {
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: userId.toString()},
      pFlags: {muted: true, can_self_unmute: true},
      source: 0,
      date: 0
    };
  }

  // Build + submit the `only_left` removal. The block carries both the trimmed
  // group_state and a fresh shared key addressed only to the survivors, so the
  // removed identity can't decrypt anything past it.
  private async pruneConferenceMembers(userIds: bigint[]): Promise<void> {
    const input = this.toInputGroupCall();
    // Re-check both here, not just at the reconcile call site: this runs
    // detached, so anything thrown escapes as an unhandled rejection rather
    // than reaching a caller.
    if(!input || !this.e2e) return;

    this.pruningConferenceMembers = true;
    this.lastPruneAttemptAt = performance.now();
    let ids = userIds.map(String);
    try {
      // The worker reads the current state only when this request reaches its
      // serialized queue, after any already-queued applyBlock. It returns the
      // exact identities represented by the block so RPC ids and key rotation
      // can never describe different membership deltas.
      const removal = await this.e2e.buildRemoveParticipantsBlock({userIds});
      if(!removal) return;
      const {block, removedUserIds} = removal;
      ids = removedUserIds.map(String);

      await this.managers.appCallsManager.deleteConferenceCallParticipants({
        call: input,
        ids,
        block,
        onlyLeft: true
      });

      this.consecutivePruneFailures = 0;
      this.log('conference: removed stale e2e members + rotated the key —', ids);
    } catch(err) {
      const type = (err as ApiError)?.type as string | undefined;
      if(this.requestConferenceRecoveryForForbidden('member-prune-forbidden', err)) return;
      ++this.consecutivePruneFailures;

      // The chain moved under us between build and submit (someone joined or
      // another client pruned first). Benign — our own state advances with the
      // new block and the next pass rebuilds on top of it.
      if(type === 'CONF_WRITE_CHAIN_INVALID' || type === 'BLOCK_INVALID') {
        this.log('conference: removal raced the chain, retrying next pass —', type);
      } else {
        this.log.error('conference: removal failed', err);
      }

      // Persistent refusal while the identity keeps holding the key is the
      // shape a hostile relay would take, so make sure it leaves a trace.
      if(this.consecutivePruneFailures >= CONFERENCE_PRUNE_FAILURES_BEFORE_REPORT) {
        this.reportConferenceBug(
          'could not remove e2e members that are absent from the call roster (they still hold the call key)',
          {ids, error: type || String(err), attempts: this.consecutivePruneFailures}
        );
      }
    } finally {
      this.pruningConferenceMembers = false;
    }
  }

  /**
   * The creator removing someone from the conference (tdesktop kickParticipantSure). The block drops
   * them from the e2e state and hands a fresh key to everyone else, so nothing said after it is
   * readable to them, and `kick` keeps the invite link from letting them back in.
   */
  public async kickConferenceParticipant(peerId: PeerId, retried?: boolean): Promise<void> {
    const input = this.toInputGroupCall();
    if(!input || !this.e2e || !peerId.isUser() || peerId === this.selfPeerId) {
      throw new Error('not a conference participant');
    }

    const removal = await this.e2e.buildRemoveParticipantsBlock({userIds: [BigInt(peerId.toUserId())]});
    if(!removal) {
      throw new Error('the participant is not on the conference chain');
    }

    try {
      await this.managers.appCallsManager.deleteConferenceCallParticipants({
        call: input,
        ids: removal.removedUserIds.map(String),
        block: removal.block,
        kick: true
      });
    } catch(err) {
      // The chain moved between building the block and sending it — someone joined, or the stale
      // member pruning wrote first. Once the next poll has brought that block in, ours builds on it.
      const type = (err as ApiError)?.type as string | undefined;
      if(retried || (type !== 'CONF_WRITE_CHAIN_INVALID' && type !== 'BLOCK_INVALID')) {
        throw err;
      }

      await new Promise((resolve) => setTimeout(resolve, E2E_CHAIN_POLL_INTERVAL_MS));
      return this.kickConferenceParticipant(peerId, true);
    }
  }

  /** Peers on the e2e chain that the SFU roster doesn't list. */
  public get memberWithAccessPeerIds(): PeerId[] {
    return [...this.membersWithAccess.keys()];
  }

  /** Whether this row is a chain-only member rather than a real participant. */
  public isMemberWithAccess(peerId: PeerId): boolean {
    return this.membersWithAccess.has(peerId);
  }

  private async pollE2eChain(): Promise<void> {
    if(!this.e2e || this.conferenceRecoveryDispatched) return;
    // Lazy-hydrate `groupCall` for invitee paths (slug / inviteMessage join):
    // the join response carries `updateGroupCall` with the real id+access_hash
    // and the manager caches it, but the instance's own `groupCall` reference
    // wasn't set during joinConferenceCommon (we didn't have the id yet).
    // Pull from the cache here once it lands.
    if(!this.groupCall) {
      const cached = await this.managers.appGroupCallsManager
      .getGroupCall(this.id)
      .catch((): undefined => undefined);
      if(cached && cached._ === 'groupCall') {
        this.groupCall = cached;
        // For invitee/slug joins the real groupCall (with participants_count,
        // title, …) only lands here, AFTER the topbar/popup first rendered off
        // an undefined ref (showing the "1" fallback count). The hydration
        // itself fires no event, so nudge a re-render — otherwise the count
        // stays frozen at 1 until the next unrelated state/participant change.
        this.dispatchEvent('state', this.state);
      }
    }
    const input = this.toInputGroupCall();
    if(!input) {
      // The silent stall the watchdog exists for. Trace it on transition.
      this.notePollBail(this.groupCall ? 'groupCall discarded' : 'groupCall missing');
      return;
    }
    this.notePollBail('');
    // Poll both subchains in parallel. Each returns the slice from
    // `offset` onward; we advance `offset` by the number of blocks returned.
    // Outcomes: 'matched' — a cursor-bound slice was validated and delivered;
    // 'bare' — the server answered our call-bound request without echoing a
    // chain update (an empty mailbox shape tdlib/tdesktop accept as a healthy
    // answer — deriving a stall from it would churn the watchdog forever);
    // 'failed' — error, ambiguous container, or a slice that failed validation
    // (e.g. a cursor gap), which the watchdog must keep seeing as a stall so
    // its escalation can re-anchor via a full rejoin.
    const outcomes = await Promise.all([0, 1].map(async(sub): Promise<'matched' | 'bare' | 'failed'> => {
      const subChainId = sub as 0 | 1;
      try {
        // Bind the response to the exact cursor sent on this request. A push can
        // advance the live cursor while the RPC is in flight, so validating
        // against the later mutable value would reject an otherwise sound
        // response (or accept a batch that never answered this request).
        const requestedOffset = this.e2eChainOffsets[subChainId];
        const updates = await this.managers.appCallsManager.getGroupCallChainBlocks(
          input,
          subChainId,
          requestedOffset,
          // limit must be > 0 — server doesn't auto-pick a default. Pull a
          // generous window so we catch any backlog from a brief disconnect
          // but small enough to stay cheap.
          16
        );
        const chainUpdate = findGroupCallChainUpdate(updates, subChainId, input);
        if(!chainUpdate) {
          // Keep ordinary update side effects either way. A truly bare answer
          // (no chain update for this subchain at all) still proves
          // reachability and call recognition — the server answered our
          // call-bound request without an error — but an answer that carries
          // this subchain's update for a DIFFERENT call identity is not ours
          // to trust and must not feed the liveness clock.
          await this.managers.apiUpdatesManager.processUpdateMessage(updates);
          this.log.warn('pollE2eChain: response had no matching update for subchain', subChainId);
          const hasForeignChainUpdate = getUpdatesList(updates).some((update) => {
            return update._ === 'updateGroupCallChainBlocks' && update.sub_chain_id === subChainId;
          });
          return hasForeignChainUpdate ? 'failed' : 'bare';
        }

        // A poll has one cursor and therefore exactly one authoritative slice.
        // Reject an ambiguous container before the ordinary pipeline can echo a
        // second, unvalidated matching update back through the push listener.
        const nextMatchingChainUpdate = updates._ === 'updates' || updates._ === 'updatesCombined' ?
          findGroupCallChainUpdate({
            ...updates,
            updates: updates.updates.filter((update) => update !== chainUpdate)
          }, subChainId, input) :
          undefined;
        if(nextMatchingChainUpdate) {
          this.log.warn('pollE2eChain: response had multiple matching updates for subchain', subChainId);
          return 'failed';
        }

        const blocks = chainUpdate.blocks || [];
        if(!this.isValidE2eChainBatch(subChainId, blocks, chainUpdate.next_offset, requestedOffset)) {
          // Do not pass this container through the ordinary Updates pipeline:
          // AppCallsManager would echo the rejected chain slice back to this
          // instance as a push, bypassing the request-bound validation below.
          this.log.warn('pollE2eChain: rejected malformed response for subchain', subChainId);
          return 'failed';
        }

        // Keep all ordinary update side effects, including updateGroupCall,
        // once the identity-proven chain slice is structurally sound.
        await this.managers.apiUpdatesManager.processUpdateMessage(updates);
        const accepted = await this.deliverE2eChainBlocks(
          subChainId,
          blocks,
          chainUpdate.next_offset,
          requestedOffset
        );
        if(accepted) {
          this.noteConferenceApiResult();
          return 'matched';
        }
        this.log.warn('pollE2eChain: rejected response for subchain', subChainId);
        return 'failed';
      } catch(err) {
        if(this.requestConferenceRecoveryForForbidden('chain-forbidden', err)) return 'failed';
        // Transient errors are expected (network blips, brief auth churn).
        // Log and let the next tick retry.
        this.log.warn('pollE2eChain: subchain', subChainId, err);
        this.noteConferenceApiResult(err);
        return 'failed';
      }
    }));
    // Liveness needs BOTH subchains answered without an error or a rejected
    // slice. A 'bare' answer still counts: the reference clients derive no
    // stall signal from the echo's shape, and treating it as one kept the
    // watchdog recovering every few seconds for the whole call.
    if(outcomes.every((outcome) => outcome !== 'failed')) this.lastChainPollAt = performance.now();
  }

  /**
   * Register the outcome of a conference API call.
   *
   * GROUPCALL_INVALID means the server does not recognise this call FOR US —
   * we were removed, or it ended. Every conference path used to swallow it and
   * retry forever: the chain poll, the roster refresh and the recovery all
   * logged and moved on. Meanwhile the media already negotiated keeps flowing,
   * so the call looks alive while the client has silently stopped learning who
   * is in it — and since the recv transform is fail-closed, anything a peer
   * starts after that point is never mapped and is dropped. Observed live as
   * "I see their video but hear nothing", with the roster frozen behind it.
   *
   * Continuing in that state also means showing an encrypted-call UI whose
   * access list we can no longer verify, which is exactly what this stack is
   * supposed to refuse to do. Surface it and leave.
   */
  private noteConferenceApiResult(err?: unknown): void {
    // * a request of a call whose checks have stopped (a rejoin's replacement judges the call now)
    if(this.conferenceRecoveryDispatched) return;
    const type = (err as ApiError)?.type as string | undefined;
    if(type !== 'GROUPCALL_INVALID') {
      // Any answer that is not "this call is not yours" clears the streak,
      // including ordinary network failures — those are the transient case the
      // pollers already retry through.
      if(!err || type) this.consecutiveCallInvalid = 0;
      return;
    }

    if(++this.consecutiveCallInvalid < CALL_INVALID_ANSWERS_BEFORE_LEAVING) {
      return;
    }

    this.consecutiveCallInvalid = 0;
    this.reportConferenceBug(
      'the call server no longer recognises this call — leaving rather than showing an encrypted call we cannot verify',
      {callId: String(this.id)}
    );
    this.hangUpAfterFatalFailure();
  }

  // Transition-logged bail tracing for pollE2eChain — logs once when the chain
  // poll starts (or stops) being unable to reach the server, not every tick.
  private notePollBail(reason: string): void {
    if(reason === this.lastPollBailReason) return;
    const wasBailing = !!this.lastPollBailReason;
    this.lastPollBailReason = reason;
    if(reason) this.log.warn('pollE2eChain: not polling —', reason);
    else if(wasBailing) this.log('pollE2eChain: reached server, resuming');
  }

  // Runs on E2E_WATCHDOG_INTERVAL_MS. If either conference poller hasn't reached
  // the server within E2E_SYNC_STALL_MS while the call is alive, force recovery.
  private e2eWatchdogTick(): void {
    if(!this.e2e || this.connectionState === 'closed') return;
    // a roster that stopped coming back has had its chance to list whoever holds the key
    this.updateMembersWithAccess();
    const now = performance.now();
    const chainStall = now - this.lastChainPollAt;
    const participantsStall = now - this.lastParticipantsRefreshAt;
    if(chainStall < E2E_SYNC_STALL_MS && participantsStall < E2E_SYNC_STALL_MS) return;

    // The recovery waits on the same server. One still waiting a whole stall window later, with the
    // pollers still stale, is the stall itself — and it would hold off every later tick for good.
    if(this.recoveringConferenceSync) {
      if(now - this.conferenceSyncRecoveryStartedAt >= E2E_SYNC_STALL_MS) {
        this.requestConferenceRecovery('sync-recovery-stalled');
      }
      return;
    }

    this.log.warn(
      'conference sync stalled — chainPoll', Math.round(chainStall / 1000) + 's ago,',
      'participants', Math.round(participantsStall / 1000) + 's ago;',
      'lastBail:', this.lastPollBailReason || '(none)', '— forcing recovery'
    );
    this.reportConferenceBug('conference sync stalled (pollers not reaching the server)', {
      chainStallSec: Math.round(chainStall / 1000),
      participantsStallSec: Math.round(participantsStall / 1000),
      lastBail: this.lastPollBailReason || '(none)'
    });
    this.recoverConferenceSyncDetached('conference watchdog recovery failed');
  }

  private recoverConferenceSyncDetached(context: string): void {
    void this.recoverConferenceSync().catch((err) => {
      this.log.error(context, err);
    });
  }

  // Deduped diagnostic for the "I can't hear someone / had to re-join" class of
  // conference bug. The regular logger retains it for exported logs without
  // adding production globals or a separate console reporting path.
  private reportConferenceBug(reason: string, details: Record<string, unknown>): void {
    const monotonicNow = performance.now();
    const lastReportedAt = this.reportedBugAt.get(reason);
    if(lastReportedAt !== undefined && monotonicNow - lastReportedAt < 60000) return;
    this.reportedBugAt.set(reason, monotonicNow);

    const payload = {reason, at: new Date().toISOString(), callId: String(this.id), ...details};
    this.log.error('CONFERENCE BUG —', reason, payload);
  }

  // Public surface for the controller's media-transport watchdog
  // (groupCallsController): ICE reached `connected` but the RTCPeerConnection
  // never did, i.e. the DTLS handshake didn't complete, so no audio/video ever
  // flows. Reuses the same user-visible breadcrumb + ring-buffer log path.
  public reportMediaTransportStall(details: Record<string, unknown>): void {
    this.reportConferenceBug('media transport stalled — ICE connected but DTLS did not complete (no audio/video)', details);
  }

  // Re-hydrate `groupCall` (the dependency both pollers silently bail on) and
  // re-kick them. Re-seeds the manager cache from our own copy first, because
  // once the manager loses the call `getGroupCallInput` throws and getGroupCallFull
  // can't bootstrap. Guarded against overlapping runs.
  private async recoverConferenceSync(): Promise<void> {
    if(this.recoveringConferenceSync) return;
    this.recoveringConferenceSync = true;
    this.conferenceSyncRecoveryStartedAt = performance.now();
    try {
      const chainWasStale = performance.now() - this.lastChainPollAt >= E2E_SYNC_STALL_MS;
      const participantsWereStale = performance.now() - this.lastParticipantsRefreshAt >= E2E_SYNC_STALL_MS;

      if(this.groupCall && this.groupCall._ === 'groupCall') {
        await this.managers.appGroupCallsManager.saveGroupCall(this.groupCall)
        .catch((err) => this.log.warn('recoverConferenceSync: saveGroupCall', err));
      }

      const fresh = await this.managers.appGroupCallsManager.getGroupCallFull(this.id, true)
      .catch((err): undefined => {
        if(!this.requestConferenceRecoveryForForbidden('sync-refresh-forbidden', err)) {
          this.log.warn('recoverConferenceSync: getGroupCallFull failed', err);
        }
        return undefined;
      });
      if(this.conferenceRecoveryDispatched) return;
      if(fresh && fresh._ === 'groupCall') {
        this.groupCall = fresh;
      }

      // Re-kick both pollers now that the cache should be warm. They stamp the
      // watchdog clocks themselves on success, quieting the next tick.
      await Promise.all([this.pollE2eChain(), this.refreshConferenceParticipants()]);

      // Did this recovery actually unstick the clock(s) it fired for? A local
      // re-hydrate cannot fix everything (a chain cursor the server compacted
      // past, a roster it refuses to serve) — after a few unproductive rounds
      // stop looping and rebuild the call, which re-anchors both.
      const now = performance.now();
      const chainStillStale = chainWasStale && now - this.lastChainPollAt >= E2E_SYNC_STALL_MS;
      const participantsStillStale = participantsWereStale && now - this.lastParticipantsRefreshAt >= E2E_SYNC_STALL_MS;
      if(chainStillStale || participantsStillStale) {
        if(++this.unproductiveSyncRecoveries >= UNPRODUCTIVE_SYNC_RECOVERIES_BEFORE_REJOIN) {
          this.unproductiveSyncRecoveries = 0;
          this.requestConferenceRecovery('sync-unrecoverable-locally');
        }
      } else {
        this.unproductiveSyncRecoveries = 0;
      }
    } finally {
      this.recoveringConferenceSync = false;
    }
  }

  private e2eOutboundQueue: Array<{bytes: Uint8Array; height: number; attempts: number}> = [];
  private e2eOutboundFlushPromise: Promise<void> | undefined;
  private e2eOutboundFlushRequested = false;

  private flushE2eOutbound(): Promise<void> {
    this.e2eOutboundFlushRequested = true;
    if(!this.e2eActive || this.e2eActivating) return Promise.resolve();
    if(this.e2eOutboundFlushPromise) return this.e2eOutboundFlushPromise;

    const run = this.flushE2eOutboundLoop().finally(() => {
      if(this.e2eOutboundFlushPromise !== run) return;
      this.e2eOutboundFlushPromise = undefined;
      if(this.e2eOutboundFlushRequested && this.e2e && this.e2eActive) {
        void this.flushE2eOutbound();
      }
    });
    this.e2eOutboundFlushPromise = run;
    return run;
  }

  private async flushE2eOutboundLoop(): Promise<void> {
    while(this.e2eOutboundFlushRequested && this.e2e && this.e2eActive) {
      this.e2eOutboundFlushRequested = false;
      const input = this.toInputGroupCall();
      if(!input) return;

      try {
        const messages = await this.e2e.pullOutbound();
        this.e2eOutboundQueue.push(...messages.map(({bytes, height}) => ({bytes, height, attempts: 0})));
      } catch(err) {
        this.log.error('flushE2eOutbound: pullOutbound failed', err);
        return;
      }

      while(this.e2eOutboundQueue.length && this.e2e) {
        const current = this.e2eOutboundQueue[0];
        const currentHeight = this.e2eStatus?.verification?.height;
        if(currentHeight !== undefined && current.height !== currentHeight) {
          this.e2eOutboundQueue.shift();
          continue;
        }
        try {
          await this.managers.appCallsManager.sendConferenceCallBroadcast(input, current.bytes);
          // A status event can discard this stale item while the request is in
          // flight. Do not shift the newer round that replaced it.
          if(this.e2eOutboundQueue[0] === current) this.e2eOutboundQueue.shift();
        } catch(err) {
          if(this.e2eOutboundQueue[0] !== current) continue;
          if(this.requestConferenceRecoveryForForbidden('broadcast-forbidden', err)) return;
          ++current.attempts;
          if(current.attempts >= E2E_OUTBOUND_MAX_ATTEMPTS) {
            this.e2eOutboundQueue.shift();
            this.log.error('flushE2eOutbound: broadcast exhausted retries', err);
            this.reportConferenceBug(
              'could not publish the e2e verification broadcast after bounded retries',
              {attempts: current.attempts, error: (err as Error)?.message || String(err)}
            );
            continue;
          }

          const delay = E2E_OUTBOUND_RETRY_BASE_MS * (2 ** (current.attempts - 1));
          this.log.warn('flushE2eOutbound: broadcast failed, retrying', {attempt: current.attempts, delay}, err);
          await pause(delay);
        }
      }
    }
  }

  // Serialises application after each subchain's indexed buffer has restored a
  // contiguous prefix. Push and poll can arrive in either order; next_offset
  // is the authoritative index after the last block in each batch.
  private e2eDeliveryQueue = createSerializedQueue();
  // Held so cleanup() can detach it from the global rootScope.
  private chainBlocksListener: ((payload: {callId: GroupCallId; subChainId: number; blocks: Uint8Array[]; nextOffset: number}) => void) | undefined;

  private isValidE2eChainBatch(
    subChainId: number,
    blocks: Uint8Array[],
    nextOffset: number,
    requestedOffset?: number
  ): subChainId is 0 | 1 {
    if(subChainId !== 0 && subChainId !== 1) {
      this.log.warn('deliverE2eChainBlocks: unknown sub_chain_id', subChainId);
      return false;
    }
    if(!Number.isSafeInteger(nextOffset) || nextOffset < blocks.length) {
      this.log.warn('deliverE2eChainBlocks: invalid indexed batch', {subChainId, blocks: blocks.length, nextOffset});
      return false;
    }

    if(requestedOffset !== undefined) {
      const firstOffset = nextOffset - blocks.length;
      // The verification broadcast chain is an append-only mailbox, not the
      // authenticated main blockchain. Telegram may compact its old broadcasts
      // and answer the very first offset=0 poll with the retained tail, so its
      // `next_offset` can be much larger than `blocks.length`. Official clients
      // anchor that first response at `next_offset - blocks.length`; rejecting
      // it forever leaves commit/reveal pending and keeps polling offset 0.
      // Main-chain gaps and every later verification gap remain rejected.
      const isInitialVerificationTail =
        subChainId === 1 &&
        requestedOffset === 0 &&
        this.e2eChainOffsets[1] === 0 &&
        firstOffset > 0;
      // A push can advance the live cursor while this request is in flight.
      // The response remains usable when its retained slice covers that live
      // cursor; only its unseen suffix is applied. This is TDLib's
      // `next_offset - current_offset <= blocks.size()` rule. Also require the
      // response not to end before the cursor it was requested for, so an old
      // unrelated slice cannot masquerade as this request's answer.
      const currentOffset = this.e2eChainOffsets[subChainId];
      const coversCurrentOffset = nextOffset <= currentOffset ||
        nextOffset - currentOffset <= blocks.length;
      const matchesRequest = nextOffset >= requestedOffset && coversCurrentOffset;
      if(!Number.isSafeInteger(requestedOffset) ||
         requestedOffset < 0 ||
         (!matchesRequest && !isInitialVerificationTail)) {
        this.log.warn('deliverE2eChainBlocks: response does not match requested cursor', {
          subChainId,
          blocks: blocks.length,
          nextOffset,
          requestedOffset
        });
        return false;
      }
    } else if(!blocks.length && nextOffset !== this.e2eChainOffsets[subChainId]) {
      // A push with no data cannot legitimately move (or rewind) the cursor.
      // Exact empty polls pass their captured requestedOffset above instead.
      this.log.warn('deliverE2eChainBlocks: empty batch does not confirm current cursor', {
        subChainId,
        nextOffset,
        currentOffset: this.e2eChainOffsets[subChainId]
      });
      return false;
    }

    return true;
  }

  private deliverE2eChainBlocks(
    subChainId: number,
    blocks: Uint8Array[],
    nextOffset: number,
    requestedOffset?: number
  ): Promise<boolean> {
    if(!this.isValidE2eChainBatch(subChainId, blocks, nextOffset, requestedOffset)) {
      return Promise.resolve(false);
    }

    const firstOffset = nextOffset - blocks.length;
    if(subChainId === 1 && requestedOffset === 0 && this.e2eChainOffsets[1] === 0 && firstOffset > 0) {
      this.log('conference: anchored initial verification tail at', firstOffset);
      this.advanceE2eChainOffsets({1: firstOffset});
    }
    const pending = this.e2eChainPending[subChainId];
    for(let i = 0; i < blocks.length; ++i) {
      const offset = firstOffset + i;
      if(offset < this.e2eChainOffsets[subChainId] || pending.has(offset)) continue;
      if(pending.size >= MAX_E2E_PENDING_CHAIN_BLOCKS) {
        let farthest = offset;
        for(const candidate of pending.keys()) farthest = Math.max(farthest, candidate);
        if(farthest <= offset) {
          this.reportConferenceBug(
            'the call server announced too many future e2e chain blocks before filling the gap',
            {subChainId, offset: this.e2eChainOffsets[subChainId], pending: pending.size}
          );
          continue;
        }
        pending.delete(farthest);
      }
      pending.set(offset, blocks[i]);
    }

    // The queue itself never rejects — one bad batch must not wedge the rest.
    return this.e2eDeliveryQueue.enqueue(async() => {
      await this.deliverE2eChainBlocksLocked(subChainId);
      return true;
    });
  }

  private async deliverE2eChainBlocksLocked(subChainId: 0 | 1): Promise<void> {
    if(!this.e2e || !this.e2eActive) return;
    const pending = this.e2eChainPending[subChainId];
    while(this.e2e) {
      const offset = this.e2eChainOffsets[subChainId];
      const block = pending.get(offset);
      if(!block) return;

      try {
        if(subChainId === 0) {
          await this.e2e.applyBlock({serverBlock: block});
        } else {
          const result = await this.e2e.receiveInbound({serverMessage: block});
          if(result.disposition === 'dropped') {
            // Consumed all the same: the cursor MUST move past it. Parking on a
            // broadcast the buffer refused re-delivered it on every poll and
            // queued every later honest commit/reveal behind it — one message
            // from any participant silenced the emoji fingerprint for good.
            this.reportConferenceBug(
              'a verification broadcast was dropped (far-future height or buffer overflow)',
              {offset, height: result.status.height}
            );
          }
        }
      } catch(err) {
        if(this.conferenceRecoveryDispatched) return;
        this.log.error(
          subChainId === 0 ?
            'deliverE2eChainBlocks: applyBlock failed' :
            'deliverE2eChainBlocks: receiveInbound failed',
          err
        );
        // Keep this exact index queued and keep the cursor in place. Advancing
        // would turn an application failure into a permanently skipped block.
        // A main-chain failure while the post-accept gate is opening is fatal:
        // reject the join transaction synchronously so it owns the one rollback
        // instead of continuing SDP and racing a worker-event leave.
        if(subChainId === 0 && this.e2eActivating) {
          this.e2eFatalError ??= err instanceof Error ? err : new Error(String(err));
          throw this.e2eFatalError;
        }
        return;
      }

      pending.delete(offset);
      this.e2eChainOffsets[subChainId] = offset + 1;
    }
  }

  private drainE2eChainPending(): Promise<void> {
    return this.e2eDeliveryQueue.enqueue(async() => {
      await this.deliverE2eChainBlocksLocked(0);
      await this.deliverE2eChainBlocksLocked(1);
    });
  }

  /**
   * A remote stream's receiver gets its transforms before a frame can reach it: a conference's encryption
   * (no-op for a voice chat — attachE2eRecvTransform returns early unless `this.e2e` is set), and a voice
   * chat's audio Opus DRED's (a conference runs DRED in its encryption transform).
   */
  public attachReceiveTransforms(entry: ConferenceEntry) {
    const {receiver} = entry.transceiver;
    this.attachE2eRecvTransform(receiver, entry.type === 'video' ? 'video' : 'audio');
    if(!this.e2e && entry.type === 'audio') {
      this.opusDred?.attachReceive(receiver);
    }
  }

  // Attach a recv transform to ONE receiver. Used by the pre-emptive
  // `addTransceiver` path in groupCallsController — receivers must have
  // their transform attached BEFORE the codec produces a frame, or Chrome
  // silently bypasses them (the parallel createEncodedStreams API throws
  // "Too late to create encoded streams" for the same condition).
  public attachE2eRecvTransform(
    receiver: RTCRtpReceiver,
    kind: 'audio' | 'video',
    channelId = 0
  ): void {
    if(!this.e2e || (receiver as any).transform) return;
    try {
      receiver.transform = this.e2e.newRtcScriptTransform({direction: 'recv', channelId, kind, opusDred: kind === 'audio'});
    } catch(err) {
      this.failE2eTransform('recv', err);
    }
  }

  /**
   * Fallback for a remote track whose receiver never got a recv transform at
   * transceiver-creation time (the normal attach point — see onParticipantUpdate).
   *
   * Attaching one now is best-effort ONLY: Chrome binds the decoder before the
   * `track` event fires and silently bypasses a transform attached after that,
   * so frames from this receiver may never pass through our decryption at all.
   * That is security-relevant, not just broken audio — media the relay puts on
   * an SSRC it never signalled would reach the decoder without being
   * authenticated. The bypass isn't observable from here, so at least make the
   * condition loud instead of silent.
   */
  public attachE2eRecvTransformLate(receiver: RTCRtpReceiver, kind: 'audio' | 'video'): void {
    // Attached at creation time — the expected path, nothing to say.
    if(!this.e2e || (receiver as any).transform) return;

    // The decoder may already be consuming this receiver, so a late transform
    // assignment cannot establish the badge's authentication claim. Stop the
    // track synchronously, then use the same fail-closed instance path as an
    // exception during pre-attachment.
    receiver.track?.stop();
    this.failE2eTransform(
      'recv',
      new Error(`inbound ${kind} track appeared before its e2e transform was attached`)
    );
  }

  // A conference whose media path is missing our transforms is not end-to-end
  // encrypted, whatever the badge in the header says: outbound frames would
  // reach the SFU as plaintext, and inbound frames would reach the decoder
  // unauthenticated. There is no safe degraded mode, so an attach failure ends
  // the call rather than quietly downgrading it — the previous behaviour was to
  // log and carry on, which shipped the user's microphone in the clear.
  //
  // Leaving (not discarding) is the proportionate response: our client can't
  // secure its own media, but everyone else's call is unaffected. Deferred a
  // microtask because this fires from inside the sender/transceiver setup loop,
  // which must not have the connections torn down under it.
  private failE2eTransform(direction: 'send' | 'recv', err: unknown): void {
    this.log.error(`attachE2e${direction === 'send' ? 'Send' : 'Recv'}Transform`, err);
    this.reportConferenceBug(
      'end-to-end encryption could not be attached to the media path — leaving the call',
      {direction, error: (err as Error)?.message || String(err)}
    );
    // Attach runs per sender/receiver, so one broken environment fails it many
    // times over; tear down once.
    if(this.failedE2eTransform) return;
    this.failedE2eTransform = true;
    queueMicrotask(() => this.hangUpAfterFatalFailure());
  }

  // Attach a send transform to ONE sender. Called from the streamManager's
  // `onSenderCreated` hook so we slot the transform between addTransceiver
  // and replaceTrack — the only window where Chrome will accept it without
  // silently dropping frames.
  public attachE2eSendTransform(
    sender: RTCRtpSender,
    kind: 'audio' | 'video',
    channelId = 0,
    // The main connection's microphone: Opus DRED goes on in the same worker.
    opusDred = false
  ): void {
    if(!this.e2e || (sender as any).transform) return;
    try {
      sender.transform = this.e2e.newRtcScriptTransform({direction: 'send', channelId, kind, opusDred: opusDred && kind === 'audio'});
    } catch(err) {
      this.failE2eTransform('send', err);
    }
  }

  // ssrc ↔ user_id mapping is populated externally as the SFU signals
  // participants. Push the full table to the worker so its recv transform
  // can dispatch each frame by `frame.getMetadata().synchronizationSource`.
  // `sync = false` lets registerE2eUserSsrcGroup batch a whole source group
  // into ONE worker sync — the sync serializes the ENTIRE table into the
  // worker's rpc queue (behind crypto ops), so per-source syncs turned one
  // camera participant into ~8 back-to-back full-table posts at join time.
  public registerE2eUserSsrc(userId: bigint, ssrc: number, sync = true): boolean {
    const normalized = fromTelegramSource(ssrc);
    const current = this.e2eUserBySsrc.get(normalized);
    if(current === userId) return true;

    // Only NEW keys are capped, and the check runs before anything is mutated.
    // A rebind cannot grow the map, so capping it there would abandon the
    // update half-applied — moving the entry's peerId and then returning before
    // the map write — which is precisely the two-structures-disagree state the
    // rebind below exists to prevent.
    if(current === undefined && this.e2eUserBySsrc.size >= MAX_E2E_SSRC_ENTRIES) {
      // Reclaim dead mappings before refusing a legitimate new one — otherwise
      // a long call that churns sources would wedge permanently at the ceiling.
      this.sweepE2eSsrcs();
    }

    if(current === undefined && this.e2eUserBySsrc.size >= MAX_E2E_SSRC_ENTRIES) {
      this.reportConferenceBug(
        'the call server announced more media streams than this call can hold',
        {ssrc: normalized, size: this.e2eUserBySsrc.size}
      );
      return false;
    }

    // Two structures are built from this same untrusted input and they must
    // never disagree: this map decides which Ed25519 key verifies the frame,
    // while the ConferenceEntry for the SSRC carries the peerId that decides
    // whose tile renders it. The entry is created once and was never re-bound,
    // so a server pointing a second participant at a live SSRC used to leave
    // X's genuine, correctly-verified media rendering under Y's name — the
    // frame is authentic, the attribution is not. Move both together.
    // before the entry follows: what the worker is told then (setEntryOwner) is the map with it
    this.e2eUserBySsrc.set(normalized, userId);
    if(current !== undefined) {
      // Look the entry up by the RAW source. `entriesBySource` is keyed by the
      // signed int32 Telegram sends, while this map is keyed unsigned (the recv
      // transform reads an unsigned SSRC off the frame metadata). Normalising
      // before the lookup missed every source with the high bit set, so the
      // rebind below silently never ran for half the SSRC space.
      const entry = this.description?.getEntryBySource(ssrc);
      if(entry) {
        this.setEntryOwner(entry, conferenceUserIdToPeerId(userId));
      }

      // The previous owner's remembered sources (mergeE2eParticipantSsrcs) are a third view of the
      // same rows, and their next row is merged with them: left there, the source would go straight
      // back to them — frames verified with the new owner's key shown as theirs — and their `left`
      // would take the new owner's stream down.
      // A stream it headed goes from them as a whole: its other layers and retransmissions no longer
      // verify as theirs either — unless another stream of theirs still names them — or they would stay
      // mapped with nothing left to retire them.
      const previousPeerId = conferenceUserIdToPeerId(current);
      const remembered = this.participantsSsrcs.get(previousPeerId);
      if(remembered) {
        const kept = remembered.filter((group) => fromTelegramSource(group.source) !== normalized);
        const stillNamed = new Set(kept.flatMap((group) => e2eSourcesOf(group).map(fromTelegramSource)));
        for(const group of remembered) {
          if(kept.includes(group)) continue;
          for(const source of e2eSourcesOf(group).map(fromTelegramSource)) {
            if(!stillNamed.has(source) && this.e2eUserBySsrc.get(source) === current) this.e2eUserBySsrc.delete(source);
          }
        }
        this.participantsSsrcs.set(previousPeerId, kept);
      }

      // Reassigning a live SSRC is not something an honest SFU does; the
      // rebinding above keeps us consistent either way, but leave a breadcrumb.
      this.reportConferenceBug(
        'the call server moved one media stream to a different participant',
        {ssrc: normalized, from: current.toString(), to: userId.toString()}
      );
    }

    if(sync) void this.syncSsrcMapToWorker();
    return true;
  }

  // An entry that changes owner keeps its audio element, which would go on playing at the previous
  // owner's volume and "mute for me": nothing else re-applies them while the track lives. Muting applies
  // at once; anything else once the worker verifies the stream as the new owner's — until then a frame
  // may still be the previous owner's.
  private setEntryOwner(entry: ConferenceEntry, peerId: PeerId) {
    this.description.setEntryPeerId(entry, peerId);
    // * an answer for a handoff another one has replaced since says nothing about the current owner
    const handoff = (this.entryHandoffs.get(entry) ?? 0) + 1;
    this.entryHandoffs.set(entry, handoff);
    const refresh = () => {
      if(this.entryHandoffs.get(entry) === handoff) this.refreshOutputAudioState([entry.source]);
    };
    if(!this.e2e || this.getOutputAudioState('' + entry.source).muted) refresh();
    else void this.syncSsrcMapToWorker().then(refresh);
  }
  private entryHandoffs = new WeakMap<ConferenceEntry, number>();

  // Reserve every primary/SIM/FID source for one server-announced media entry
  // before its ConferenceEntry, transceiver and script transform are created.
  // A per-source check could accept half a simulcast group at the ceiling,
  // leaving an allocated decoder whose RTX/layer frames can never authenticate.
  private registerE2eUserSsrcGroup(userId: bigint, ssrc: Ssrc): boolean {
    const sources = e2eSourcesOf(ssrc);
    if(!sources.length) {
      this.reportConferenceBug('the call server announced a media stream with no valid SSRC', {type: ssrc.type});
      return false;
    }

    const countNewSources = () => sources.reduce(
      (count, source) => count + (this.e2eUserBySsrc.has(fromTelegramSource(source)) ? 0 : 1),
      0
    );
    if(this.e2eUserBySsrc.size + countNewSources() > MAX_E2E_SSRC_ENTRIES) {
      this.sweepE2eSsrcs();
    }
    if(this.e2eUserBySsrc.size + countNewSources() > MAX_E2E_SSRC_ENTRIES) {
      this.reportConferenceBug(
        'the call server announced more media streams than this call can hold',
        {ssrc: fromTelegramSource(ssrc.source), sources: sources.length, size: this.e2eUserBySsrc.size}
      );
      return false;
    }

    const normalizedPrimary = fromTelegramSource(ssrc.source);
    const indexedEntry = this.description?.getEntryBySource(ssrc.source);
    const exactEntry = indexedEntry?.type === ssrc.type ? indexedEntry :
      this.description?.findEntry((entry) => entry.source === ssrc.source && entry.type === ssrc.type);
    if(indexedEntry && indexedEntry !== exactEntry && indexedEntry.direction !== 'inactive') {
      this.reportConferenceBug(
        'the call server assigned one active SSRC to both audio and video',
        {ssrc: normalizedPrimary, from: indexedEntry.type, to: ssrc.type}
      );
      return false;
    }

    // One RTP m-line is allocated per (primary SSRC, media kind). Encoding the
    // kind into the key keeps the lifetime cap honest when the SFU legitimately
    // reuses an inactive audio SSRC for video, or vice versa.
    const allocationKey = normalizedPrimary * 2 + (ssrc.type === 'video' ? 1 : 0);
    if(!exactEntry && !this.e2eAllocatedRecvEntries.has(allocationKey) &&
      this.e2eAllocatedRecvEntries.size >= MAX_E2E_SSRC_ENTRIES) {
      this.reportConferenceBug(
        'the call server exhausted the conference media allocation limit',
        {ssrc: normalizedPrimary, allocations: this.e2eAllocatedRecvEntries.size}
      );
      return false;
    }

    // One worker sync for the whole group — including the early-failure path,
    // which must still publish the sources already inserted.
    let changed = false;
    try {
      for(const source of sources) {
        const before = this.e2eUserBySsrc.get(fromTelegramSource(source));
        if(!this.registerE2eUserSsrc(userId, source, false)) return false;
        if(before !== userId) changed = true;
      }
    } finally {
      if(changed) this.syncSsrcMapToWorker();
    }
    if(!exactEntry) this.e2eAllocatedRecvEntries.add(allocationKey);
    return true;
  }

  // Drop mappings that belong to no participant we currently know about.
  //
  // Runs only when the table is under pressure, and against the UNION of every
  // participant's sources rather than one row, so a single stale update can
  // never un-map a live stream. That is the difference that matters: an
  // over-eager prune costs silence for the rest of the call, while a delayed
  // one only costs a few map entries.
  // The sources of the participant row being registered (onParticipantUpdate), live for a sweep.
  private registeringE2eSources?: Set<number>;

  private sweepE2eSsrcs(): void {
    if(this.e2eUserBySsrc.size < MAX_E2E_SSRC_ENTRIES) {
      return;
    }

    const live = new Set<number>(this.registeringE2eSources);
    for(const ssrcs of this.participantsSsrcs.values()) {
      for(const ssrc of ssrcs) {
        for(const source of e2eSourcesOf(ssrc)) live.add(fromTelegramSource(source));
      }
    }

    let changed = false;
    for(const source of [...this.e2eUserBySsrc.keys()]) {
      if(!live.has(source) && this.e2eUserBySsrc.delete(source)) changed = true;
    }

    if(changed) this.syncSsrcMapToWorker();
  }

  // Does this SSRC belong to a participant the roster has told us about?
  //
  // Distinguishes "we failed to map a real participant" (our bug) from "the
  // relay is sending media from someone who is not in the call" (correctly
  // dropped). Checks the per-participant source lists rather than the key map,
  // since the key map is exactly what is suspected of being incomplete.
  private isKnownParticipantSource(source: number): boolean {
    for(const ssrcs of this.participantsSsrcs.values()) {
      for(const ssrc of ssrcs) {
        if(e2eSourcesOf(ssrc).some((candidate) => fromTelegramSource(candidate) === source)) return true;
      }
    }

    return false;
  }

  private resolveUnmappedE2eSource(source: number, sustained: boolean): void {
    source = normalizeSsrc(source);
    if(!this.e2e || !this.e2eActive || this.isClosing || this.e2eUserBySsrc.has(source)) return;

    let state = this.e2eSourceResolutions.get(source);
    if(!state) {
      if(this.e2eSourceResolutions.size >= MAX_E2E_SSRC_ENTRIES) {
        this.reportConferenceBug(
          'the call server announced too many unknown media streams to resolve safely',
          {sources: this.e2eSourceResolutions.size}
        );
        return;
      }
      // A sustained diagnostic can arrive after the one-shot state was already
      // released following its negative lookup. Count that earlier lookup so
      // the sustained event schedules exactly the one permitted retry.
      state = {attempts: sustained ? 1 : 0, retry: sustained};
      this.e2eSourceResolutions.set(source, state);
    }
    if(sustained) state.retry = true;
    this.drainE2eSourceResolutions();
  }

  private drainE2eSourceResolutions(): void {
    if(this.e2eSourceResolutionPromise || !this.e2e || !this.e2eActive || this.isClosing) return;

    const sources: number[] = [];
    for(const [source, state] of this.e2eSourceResolutions) {
      if(this.e2eUserBySsrc.has(source)) {
        this.e2eSourceResolutions.delete(source);
        continue;
      }
      if(state.attempts >= 2 || (state.attempts > 0 && !state.retry)) continue;

      // Keep a sustained signal received during the first request as the
      // permission for one immediate retry. Consuming a retry request happens
      // only when the second attempt is actually selected.
      if(state.attempts > 0) state.retry = false;
      ++state.attempts;
      sources.push(source);
      if(sources.length >= GROUP_CALL_PARTICIPANTS_LOAD_LIMIT) break;
    }
    if(!sources.length) return;

    const generation = this.lifecycleGeneration;
    const callId = this.id;
    // Sources whose row WAS returned but whose user is not yet in the e2e
    // group_state — the chain block is still in flight. Burning the attempt
    // budget on this deterministic "too early" miss wrote real participants
    // off forever; park them for the membership-change kick instead.
    const membershipPending = new Set<number>();
    const request = this.managers.appGroupCallsManager.getGroupCallParticipantsBySources(callId, sources)
    .then(async(participants) => {
      if(generation !== this.lifecycleGeneration || !this.e2e || !this.e2eActive || this.isClosing) return;

      const memberIds = new Set(
        (this.e2eStatus?.groupState?.participants || []).map((participant) => participant.userId.toString())
      );
      const selfUserId = this.selfUserId?.toString();
      const requestedSources = new Set(sources);
      const claims = new Map<number, GroupCallParticipant[]>();
      for(const participant of participants) {
        if(participant.pFlags.left || participant.pFlags.self || participant.peer?._ !== 'peerUser') continue;
        const userId = String(participant.peer.user_id);
        if(userId === selfUserId) continue;
        const membershipMissing = !memberIds.has(userId);

        const claimed = new Set<number>();
        for(const ssrc of makeSsrcsFromParticipant(participant)) {
          for(const participantSource of e2eSourcesOf(ssrc)) {
            const normalized = fromTelegramSource(participantSource);
            if(requestedSources.has(normalized)) claimed.add(normalized);
          }
        }

        if(membershipMissing) {
          for(const source of claimed) membershipPending.add(source);
          continue;
        }

        for(const source of claimed) {
          const candidates = claims.get(source) || [];
          candidates.push(participant);
          claims.set(source, candidates);
        }
      }

      const resolvedParticipants = new Set<GroupCallParticipant>();
      for(const source of sources) {
        const candidates = claims.get(source) || [];
        if(candidates.length > 1) {
          this.reportConferenceBug(
            'the call server assigned one unknown media stream to multiple e2e members',
            {ssrc: source, peers: candidates.map(({peer}) => peer._ === 'peerUser' ? String(peer.user_id) : peer._)}
          );
          this.e2eSourceResolutions.delete(source);
        } else if(candidates.length === 1) {
          resolvedParticipants.add(candidates[0]);
        }
      }

      for(const participant of resolvedParticipants) {
        if(generation !== this.lifecycleGeneration || !this.e2e || !this.e2eActive || this.isClosing) return;
        const participantSources = makeSsrcsFromParticipant(participant)
        .flatMap((ssrc) => e2eSourcesOf(ssrc).map((participantSource) => fromTelegramSource(participantSource)));
        const requestedSourceWasMapped = () => participantSources.some((participantSource) => {
          return requestedSources.has(participantSource) && this.e2eUserBySsrc.has(participantSource);
        });
        // The ordinary roster path may have resolved this source while the
        // targeted RPC was in flight. That newer binding wins; publishing this
        // response could otherwise reassign its key/tile to a stale row.
        if(requestedSourceWasMapped()) continue;
        await this.managers.appGroupCallsManager.saveApiParticipant(callId, participant);
        if(generation !== this.lifecycleGeneration || !this.e2e || !this.e2eActive || this.isClosing) return;
        if(requestedSourceWasMapped()) continue;
        // Manager events normally route this row back through the controller.
        // Apply it directly only if that event has not installed the mapping by
        // the time the proxy resolves, so the first decrypted frame does not
        // depend on cross-worker event timing.
        if(participantSources.some((participantSource) =>
          requestedSources.has(participantSource) && !this.e2eUserBySsrc.has(participantSource))) {
          this.onParticipantUpdate(participant);
        }
      }
    })
    .catch((err) => {
      if(generation === this.lifecycleGeneration) {
        if(this.requestConferenceRecoveryForForbidden('source-resolution-forbidden', err)) return;
        this.log.warn('conference source resolution failed', {ssrcs: sources}, err);
      }
    })
    .finally(() => {
      if(generation === this.lifecycleGeneration && this.e2e && this.e2eActive && !this.isClosing) {
        for(const source of sources) {
          const state = this.e2eSourceResolutions.get(source);
          if(!state) continue;
          if(this.e2eUserBySsrc.has(source)) {
            this.e2eSourceResolutions.delete(source);
          } else if(membershipPending.has(source) && (state.membershipRetries ?? 0) < MAX_E2E_MEMBERSHIP_RESOLUTION_RETRIES) {
            // The server names an owner for this source; only their chain block
            // hasn't applied locally yet. Park until the group_state gains
            // members instead of writing the stream off.
            state.awaitingMembership = true;
            state.retry = false;
          } else if(state.attempts >= 2) {
            this.reportConferenceBug(
              this.isKnownParticipantSource(source) ?
                'inbound media undecryptable — a participant we know is not in the key map (seen but not heard)' :
                'the call server is forwarding media from an identity that is not in this call — dropping it',
              {ssrc: source, attempts: state.attempts}
            );
            this.e2eSourceResolutions.delete(source);
          } else if(!state.retry) {
            // A first-sighting miss with no sustained signal is complete. Keep
            // no tombstone: otherwise one-frame foreign SSRCs permanently fill
            // the bounded table and block resolution of later real streams.
            this.e2eSourceResolutions.delete(source);
          }
        }
      }
      if(this.e2eSourceResolutionPromise !== request) return;
      this.e2eSourceResolutionPromise = undefined;
      if(generation === this.lifecycleGeneration) this.drainE2eSourceResolutions();
    });
    this.e2eSourceResolutionPromise = request;
  }

  // Replace the SSRC table on the worker side. Cheap enough on every
  // change — the table is small (one entry per active participant).
  private syncSsrcMapToWorker(): Promise<void> {
    if(!this.e2e) return Promise.resolve();
    const entries: Array<[number, bigint]> = [];
    for(const [ssrc, userId] of this.e2eUserBySsrc) entries.push([ssrc, userId]);
    return this.e2e.setSsrcUsers(entries).catch((err) => {
      this.log.warn('syncSsrcMapToWorker failed', err);
    });
  }

  // Convenience: build an InputGroupCall from our cached groupCall payload.
  // Returns undefined for discarded calls (no access_hash).
  public toInputGroupCall(): InputGroupCall | undefined {
    const c = this.groupCall;
    if(!c || c._ === 'groupCallDiscarded') return undefined;
    return groupCallToInput(c);
  }

  get connectionState() {
    // Optional: `connections.main` only exists from createConnectionInstance
    // onward, but the conference pollers start earlier — attachE2e kicks them
    // off, and `worker.init` emits its first `status` (→ roster refresh →
    // membership reconciliation) before the connection is built. Dereferencing
    // blindly threw a TypeError there, which surfaced as an unhandled rejection
    // in the poller and skipped the FIRST reconciliation of the call. Undefined
    // reads as "not closed" below and as CONNECTING in `state`, which is what
    // that window actually is.
    return this.connections.main?.connection?.iceConnectionState;
  }

  get state() {
    const {connectionState} = this;
    if(connectionState === 'closed') {
      return this.conferenceRejoin ? GROUP_CALL_STATE.CONNECTING : GROUP_CALL_STATE.CLOSED;
    } else if(connectionState !== 'connected' && connectionState !== 'completed') {
      return GROUP_CALL_STATE.CONNECTING;
    } else {
      const {participant} = this;
      // Conference invitee paths may reach `connected` before the server
      // sends our self-participant update (the SFU lists us in the next
      // `phone.getGroupCallParticipants` reply, which lands after the SDP
      // exchange completes). Treat "connected but no self yet" as MUTED —
      // we asked to join muted, and waiting for the participant payload
      // is purely informational.
      if(!participant) {
        return GROUP_CALL_STATE.MUTED;
      }
      if(!participant.pFlags.can_self_unmute) {
        return GROUP_CALL_STATE.MUTED_BY_ADMIN;
      }

      // Only claim UNMUTED if the capture track really is live. This getter
      // drives the microphone indicator, and it used to trust our own
      // participant row alone — a row the server supplies and
      // `saveApiParticipant` replaces wholesale, including swapping the whole
      // `pFlags` object and synthesising `can_self_unmute` when a minimal row
      // carries neither flag. A `left` row for our own peer therefore dropped
      // `muted: true` and flipped the button to "unmuted" while the track
      // stayed disabled: the UI told the user their microphone was open when it
      // was not. Between the row and the track, the track is the truth.
      return this.isMuted ? GROUP_CALL_STATE.MUTED : GROUP_CALL_STATE.UNMUTED;
    }
  }

  // Whether our own audio is actually being captured and sent. `setMuted`
  // toggles `track.enabled`, so this is what the microphone indicator must
  // reflect. Undefined-safe: before the connection exists there is no track,
  // and "no track" is not "transmitting".
  private isCaptureLive(): boolean {
    const tracks = this.connections.main?.streamManager?.inputStream?.getAudioTracks?.();
    if(!tracks?.length) {
      return false;
    }

    tracks.forEach((track) => this.observeInputAudioTrack(track));
    return tracks.some((track) => track.enabled && this.isInputTrackAvailable(track));
  }

  private observeInputAudioTrack(track: MediaStreamTrack | undefined): void {
    if(!track || this.observedInputAudioTracks.has(track)) return;
    this.observedInputAudioTracks.add(track);

    const dispatchCaptureState = () => {
      if(!this.isClosing) this.dispatchEvent('state', this.state);
    };
    track.addEventListener('mute', dispatchCaptureState);
    track.addEventListener('unmute', dispatchCaptureState);
    track.addEventListener('ended', dispatchCaptureState, {once: true});
  }

  get participants() {
    return this.managers.appGroupCallsManager.getCachedParticipants(this.id);
  }

  get isSharingScreen() {
    return !!this.connections.presentation;
  }

  /** The screen being shared, none while it is not. */
  get screenCaptureStream(): MediaStream | undefined {
    return this.connections.presentation?.streamManager.inputStream;
  }

  public get joined(): boolean {
    return this._joined;
  }

  public set joined(joined: boolean) {
    if(this._joined === joined) return;
    this._joined = joined;
    this.updateSpeakingDetector();
    this.dispatchEvent('state', this.state);
  }

  /**
   * Levels are sampled only while something shows them (the call panel's
   * participant list): a call in the background does no per-tick work.
   * Returns the release callback.
   */
  public watchSpeaking(): () => void {
    ++this.speakingWatchers;
    this.updateSpeakingDetector();

    let released = false;
    return () => {
      if(released) return;
      released = true;
      --this.speakingWatchers;
      this.updateSpeakingDetector();
    };
  }

  private updateSpeakingDetector() {
    if(this.speakingWatchers > 0 && this.joined && !this.isClosing) {
      this.speakingDetector.start();
    } else if(this.speakingDetector.isRunning) {
      this.speakingDetector.stop();
      this.audioLevels.clear();
    }
  }

  /** `peerId`'s audio level (linear 0..1) at the last reading, while speaking is watched. */
  public getAudioLevel(peerId: PeerId) {
    return this.audioLevels.get(peerId);
  }

  public get isConference(): boolean {
    return !!this.e2e || this.selfUserId !== undefined;
  }

  /** Whether `peerId` (a participant row's peer, ours included) is speaking. */
  public isSpeaking(peerId: PeerId): boolean {
    return this.speakingDetector.isSpeaking(peerId);
  }

  public get selfPeerId(): PeerId {
    return this.participant ? getPeerId(this.participant.peer) : (this.joinAsPeerId ?? this.myId);
  }

  /**
   * Current audio level per participant: ours from the microphone analyser,
   * everyone else's from the RTP audio-level header extension the SFU
   * forwards (RTCRtpReceiver.getSynchronizationSources — no decoding, no Web
   * Audio). Only unmuted participants' receivers are read.
   */
  private sampleSpeakingLevels(): Array<[PeerId, number]> {
    const main = this.connections.main;
    const description = main?.description;
    if(!description || this.isClosing || getAppWindow().document.hidden) {
      return [];
    }

    const levels = new Map<PeerId, number>();
    if(!this.isMuted) {
      const level = main.streamManager?.getInputAudioLevel?.();
      if(level !== undefined) {
        levels.set(this.selfPeerId, level);
      }
    }

    const now = performance.timeOrigin + performance.now();
    for(const entry of description.entries ?? []) {
      if(entry.type !== 'audio' ||
        entry.direction !== 'recvonly' ||
        entry.peerId === undefined ||
        this.mutedRemotePeers.has(entry.peerId)) {
        continue;
      }

      const receiver = entry.transceiver?.receiver;
      if(typeof receiver?.getSynchronizationSources !== 'function') {
        continue;
      }

      let level = 0;
      for(const source of receiver.getSynchronizationSources()) {
        if(now - source.timestamp > SPEAKING_SOURCE_MAX_AGE_MS) continue;
        // Absent when the audio-level header extension was not negotiated.
        if(typeof source.audioLevel === 'number' && source.audioLevel > level) {
          level = source.audioLevel;
        }
      }

      if(level > (levels.get(entry.peerId) ?? 0)) {
        levels.set(entry.peerId, level);
      }
    }

    return [...levels];
  }

  protected getOutputAudioState(source: string): OutputAudioState {
    const entry = this.connections.main?.description?.getEntryBySource(+source);
    return (entry && this.participantAudioStates.get(entry.peerId)) || DEFAULT_OUTPUT_AUDIO_STATE;
  }

  /**
   * Remember how a remote participant is to be heard and apply it to every
   * audio element of theirs. Telegram's volume goes up to 200%; an element
   * cannot amplify, so anything above 100% plays at 100% (Web Audio gain would
   * take remote WebRTC audio out of the element path Chromium's echo canceller
   * uses as its reference).
   */
  private updateParticipantPlayback(peerId: PeerId, participant: GroupCallParticipant) {
    if(participant.pFlags.left) {
      this.participantAudioStates.delete(peerId);
      this.mutedRemotePeers.delete(peerId);
      this.speakingDetector.reset(peerId);
      return;
    }

    if(participant.pFlags.muted) {
      if(!this.mutedRemotePeers.has(peerId)) {
        this.mutedRemotePeers.add(peerId);
        this.speakingDetector.reset(peerId);
      }
    } else {
      this.mutedRemotePeers.delete(peerId);
    }

    // A `min` row arrives here already merged with what we knew: the manager
    // (saveApiParticipant → keepPersonalFieldsFromCachedParticipant) keeps our
    // muted_by_you and own volume, and takes the row's volume only when an
    // admin set it (volume_by_admin) — which must apply.
    const volume = (participant.volume ?? PARTICIPANT_VOLUME_DEFAULT) / PARTICIPANT_VOLUME_DEFAULT;
    const state: OutputAudioState = {volume, muted: !!participant.pFlags.muted_by_you};
    const previous = this.participantAudioStates.get(peerId) ?? DEFAULT_OUTPUT_AUDIO_STATE;
    if(previous.volume === state.volume && previous.muted === state.muted) {
      return;
    }

    if(state.volume === DEFAULT_OUTPUT_AUDIO_STATE.volume && !state.muted) {
      this.participantAudioStates.delete(peerId);
    } else {
      this.participantAudioStates.set(peerId, state);
    }

    const entries = this.connections.main?.description?.getEntriesByPeerId(peerId);
    if(entries) {
      this.refreshOutputAudioState([...entries].filter((entry) => entry.type === 'audio').map((entry) => entry.source));
    }
  }

  /**
   * Camera/screen runtime mutations are safe only after transport join and the
   * canonical self participant have both arrived. Changes are observable via
   * the existing `state` event.
   */
  public get isMediaRuntimeReady(): boolean {
    // * a call being rejoined has none: its presses are what the rejoin brings back
    return this.joined && !!this.participant?.pFlags?.self && !this.isClosing && !this.conferenceRejoin;
  }

  get pinnedSource() {
    return this.pinnedSources[this.pinnedSources.length - 1];
  }

  public get isMuted() {
    if(this.conferenceRejoin) return this.conferenceRejoin.muted;
    const participant = this.participant;
    return !participant?.pFlags.can_self_unmute ||
      !!participant.pFlags.muted ||
      !this.isCaptureLive();
  }

  public get isClosing() {
    const {state} = this;
    return state === GROUP_CALL_STATE.CLOSED;
  }

  // * none for a call that never joined: it has no transport yet
  public get streamManager(): StreamManager {
    return this.connections.main?.streamManager;
  }

  public get description(): localConferenceDescription {
    return this.connections.main.description;
  }

  public pinSource(source: GroupCallOutputSource) {
    indexOfAndSplice(this.pinnedSources, source);
    this.pinnedSources.push(source);
    this.onPinnedChange();
  }

  public unpinSource(source: GroupCallOutputSource) {
    this.hadAutoPinnedSources.delete(source);
    indexOfAndSplice(this.pinnedSources, source);
    this.onPinnedChange();
  }

  public unpinAll() {
    this.pinnedSources.length = 0;
    this.onPinnedChange();
  }

  private onPinnedChange() {
    this.dispatchPinnedThrottled();
    // The pinned tile goes full quality and the rest become thumbnails — tell
    // the SFU now rather than at the next periodic constraints resend.
    this.connections.main?.scheduleRemoteVideoConstraintsUpdate?.();
  }

  public async getParticipantByPeerId(peerId: PeerId) {
    if(NULL_PEER_ID === peerId) {
      return this.participant;
    }

    // Real SFU rows win: once a chain-only member finally shows up on the
    // roster, their live state takes over the row in place.
    return (await this.participants).get(peerId) ?? this.membersWithAccess.get(peerId);
  }

  /**
   * What a row of the list shows for `peerId`. We are on the list from the start, the way tdesktop
   * puts us there itself on joining (applyMeInCallLocally): a conference takes our own row only from
   * a roster that already carries this connection's source, a poll (~5 s) after the join. Until then
   * the row is a stand-in — never saved nor dispatched, so the self-source check in
   * onParticipantUpdate never sees it. And a conference keeps us there for as long as we are in it, as
   * tdesktop keeps its own row (calls_group_members.cpp, isMe): a `left` row about our peer that is not
   * about this connection only drops the cached row, and the place our row left would go to whoever
   * the server lists under our name.
   */
  public async getParticipantRow(peerId: PeerId): Promise<GroupCallParticipant | undefined> {
    const participant = await this.getParticipantByPeerId(peerId);
    if(participant || peerId !== this.selfPeerId) {
      return participant;
    }

    if(this.participant) {
      return this.isConference && !this.participant.pFlags.left ? this.participant : undefined;
    }

    return {
      _: 'groupCallParticipant',
      // a channel when we join as one: those are the only other peers getGroupCallJoinAs offers
      peer: peerId.isUser() ? {_: 'peerUser', user_id: peerId.toUserId()} : {_: 'peerChannel', channel_id: peerId.toChatId()},
      pFlags: {self: true, can_self_unmute: true, ...(this.isMicrophoneMuted && {muted: true as const})},
      source: 0,
      // where it sorts stays put
      date: this.selfStandInDate ??= tsNow(true)
    };
  }

  /**
   * Whether our microphone is closed, as the panel shows it. Once the server lists us that is
   * `isMuted`; before, capture is all there is to go by — a call taken over from a private one with
   * the microphone open sends from the start, and must not read as muted meanwhile.
   */
  public get isMicrophoneMuted(): boolean {
    return this.conferenceRejoin || this.participant ? this.isMuted : !this.isCaptureLive();
  }

  /**
   * Tells the listeners the user pressed the microphone, the camera or the screen, before the press can
   * act. `target` is the state the press asks for, never a toggle: `muted` for the microphone, `on` for
   * the camera and the screen - so a press repeated before it acts says the same thing again.
   */
  public announceUserMediaAction(kind: GroupCallUserMediaKind, target: boolean) {
    this.dispatchEvent('userMediaAction', kind, target);
  }

  /** `announced`: the press was already announced when it was queued. */
  public toggleMuted(announced = false) {
    if(!announced) this.announceUserMediaAction('microphone', !this.isMicrophoneMuted);
    if(this.conferenceRejoin) return this.changeRejoinMedia('muted');

    return this.requestAudioSource(true).then(() => {
      // Decide from the capture-backed state, not only participant.pFlags.
      // A delayed/minimal self row can claim "unmuted" while the local track
      // is still disabled; in that state inverting pFlags sends another mute
      // and makes it impossible for the user to open their microphone.
      return this.changeUserMuted(NULL_PEER_ID, !this.isMuted);
    });
  }

  public changeUserMuted(peerId: PeerId, muted?: boolean): Promise<void> {
    if(NULL_PEER_ID === peerId) {
      return this.selfMuteTransitionTail.enqueue(() => this.changeSelfMuted(muted));
    }

    return this.changeOtherParticipantMuted(peerId, muted);
  }

  private async changeOtherParticipantMuted(peerId: PeerId, muted?: boolean): Promise<void> {
    const participant = await this.getParticipantByPeerId(peerId);
    await this.editParticipant(participant, {muted});
  }

  private async changeSelfMuted(muted?: boolean): Promise<void> {
    const participant = await this.getParticipantByPeerId(NULL_PEER_ID);
    if(participant.pFlags.can_self_unmute) {
      muted = muted === undefined ? !participant.pFlags.muted : muted;
    }

    if(muted === undefined) {
      await this.editParticipant(participant, {muted});
      return;
    }

    // Muting is safety-sensitive: cut capture before the worker/RPC roundtrip.
    // Unmuting is the inverse transaction — keep every track disabled until
    // phone.editGroupCallParticipant has actually accepted the change. The
    // worker update processing is deliberately non-optimistic for this path,
    // so a revision change while the RPC is in flight proves a newer server
    // row arrived and must win over any rejection rollback.
    const participantRevision = this.selfParticipantRevision;
    const previousPFlags = {...participant.pFlags};
    if(muted) {
      // An explicit mute always cancels a still-armed unmute intent.
      this.pendingUnmuteIntentAt = undefined;
      this.setMuted(true);
      this.dispatchEvent('state', this.state);
    }

    try {
      await this.editParticipant(participant, {muted}, false);
      // When no self row landed during the RPC, the accepted state lives on
      // `participant` (editParticipant already applied the accepted pFlags to
      // it) — trust it. When a row DID land, the newest row wins so a genuinely
      // newer admin mute stays fail-closed; if that row is a stale "muted" echo
      // computed before our acceptance, the armed intent below lets the next
      // consistent self row open capture instead of losing the unmute forever.
      const currentParticipant = this.selfParticipantRevision === participantRevision ?
        participant :
        (this.participant || participant);
      if(!muted) {
        if(currentParticipant.pFlags.can_self_unmute && !currentParticipant.pFlags.muted) {
          this.pendingUnmuteIntentAt = undefined;
          this.setMuted(false);
          this.dispatchEvent('state', this.state);
        } else if(currentParticipant.pFlags.can_self_unmute) {
          this.pendingUnmuteIntentAt = performance.now();
        }
      }
    } catch(err) {
      // A failed microphone mutation must remain locally fail-closed. This
      // preserves an explicit mute request and prevents a rejected unmute or a
      // late thin participant row from opening current/pending capture tracks.
      this.pendingUnmuteIntentAt = undefined;
      this.setMuted(true);
      if(this.selfParticipantRevision === participantRevision && this.participant === participant) {
        participant.pFlags = {...previousPFlags};
        try {
          await this.managers.appGroupCallsManager.saveApiParticipant(this.id, participant);
        } catch(rollbackError) {
          this.log.error('mute participant rollback failed', rollbackError);
        }
      }
      this.dispatchEvent('state', this.state);
      throw err;
    }
  }

  public getElement(endpoint: GroupCallOutputSource) {
    return super.getElement(endpoint);
  }

  /** What a participant's camera or screencast is pinned, and its element looked up, by. */
  public getParticipantVideoSource(participant: GroupCallParticipant, type: 'video' | 'presentation'): GroupCallOutputSource {
    if(participant.pFlags.self) {
      const connectionType: GroupCallConnectionType = type === 'video' ? 'main' : 'presentation';
      return connectionType;
    }

    return participant[type]?.source_groups?.[0]?.sources?.[0];
  }

  /**
   * Keeps the pins in step with what a roster row says the participant sends.
   *
   * A fresh screencast is pinned once, and a camera or screencast the row no
   * longer carries is unpinned. Pins used to follow the media bookkeeping in
   * `onParticipantUpdate` instead, which a conference never prunes (it keeps
   * every SSRC it has mapped — see `mergeE2eParticipantSsrcs`): a stopped
   * screencast stayed pinned there, and the panel kept a black stage for a tile
   * that no longer existed.
   */
  public syncParticipantPins(participant: GroupCallParticipant) {
    const peerId = getPeerId(participant.peer);
    const types = ['video', 'presentation'] as const;
    const sources = participant.pFlags.left ? [] : types
    .filter((type) => participant[type])
    .map((type) => this.getParticipantVideoSource(participant, type))
    .filter((source) => source !== undefined);

    this.participantVideoSources.get(peerId)?.forEach((source) => {
      if(!sources.includes(source)) {
        // A roster row can be stale, and a fresher one bring someone's screencast back: it stays
        // one we have pinned once, or that row would pin it again over the user's unpin. A new
        // screencast of theirs comes with a new source; ours is always 'presentation', and pins
        // again. Leaving forgets what they send then.
        const wasAutoPinned = this.hadAutoPinnedSources.has(source);
        this.unpinSource(source);
        if(wasAutoPinned && !participant.pFlags.left && !participant.pFlags.self) {
          this.hadAutoPinnedSources.add(source);
        }
      }
    });

    if(sources.length) this.participantVideoSources.set(peerId, sources);
    else this.participantVideoSources.delete(peerId);

    const presentationSource = participant.presentation && !participant.pFlags.left ?
      this.getParticipantVideoSource(participant, 'presentation') :
      undefined;
    if(presentationSource !== undefined && !this.hadAutoPinnedSources.has(presentationSource)) {
      this.hadAutoPinnedSources.add(presentationSource);
      this.pinSource(presentationSource);
    }
  }

  public getVideoElementFromParticipantByType(participant: GroupCallParticipant, type: 'video' | 'presentation') {
    const source = this.getParticipantVideoSource(participant, type);
    const element = this.getElement(source) as HTMLVideoElement;
    if(!element) return;

    return {video: this.cloneVideoElement('' + source, element), source};
  }

  public createConnectionInstance(options: {
    streamManager: StreamManager,
    type: GroupCallConnectionType,
    options: GroupCallConnectionInstance['options'],
  }) {
    const connection = this.connections[options.type] = new GroupCallConnectionInstance({
      groupCall: this,
      log: this.log.bindPrefix(options.type),
      managers: this.managers,
      ...options
    });
    if(options.type === 'main') {
      const {inputStream} = options.streamManager;
      this.observeInputAudioTrack(inputStream.getAudioTracks()[0]);
      // Joined with the camera on (createMainStreamManager): it never went through
      // addInputVideoStream, so our own tile had no element to show.
      const videoTrack = inputStream.getVideoTracks()[0];
      if(videoTrack && !this.getElement('main')) {
        this.saveInputVideoStream(inputStream, 'main');
      }
    }
    return connection;
  }

  /**
   * Transport rejoin of the main connection (groupCallsController
   * rejoinGroupCall): forget what was bound to the old connection's
   * description, so the replacement rebuilds it from the roster, and remember
   * our current source as a previous one. Returns the connection being
   * replaced. The caller closes it only after the replacement is
   * `connections.main` — a closed main connection reads as CLOSED and would
   * tear the whole instance down.
   */
  public prepareMainConnectionRejoin(): GroupCallConnectionInstance | undefined {
    const previous = this.connections.main;
    const source = previous?.sources.audio?.source;
    if(source !== undefined) {
      this.previousOwnAudioSources.add(source);
    }

    // The old connection's receivers die with it; the replacement's tracks get
    // fresh elements, and a participant who left meanwhile leaves none behind.
    this.releaseRemovedEntries(previous?.description?.entries ?? [], true);
    this.participantsSsrcs.clear();
    this.remoteNegotiationPending = false;
    return previous;
  }

  /**
   * Remote entries that are gone — rejected in the latest answer (their
   * participant left or stopped that stream) or, with `replaced`, belonging
   * to a connection a rejoin replaces: free the audio and video elements they
   * played through. A replaced connection's video tiles stay registered, so
   * the rejoined stream reaches the ones still on screen.
   */
  public releaseRemovedEntries(entries: Iterable<ConferenceEntry>, replaced = false) {
    for(const entry of entries) {
      const track = entry.transceiver?.receiver?.track;
      if(entry.source === undefined || !track || this.isOwnSendEntry(entry)) {
        continue;
      }

      if(entry.type === 'audio') {
        this.releaseOutputAudio(entry.source, track);
      } else if(entry.type === 'video') {
        this.releaseOutputVideo(entry.source, track, replaced);
      }
    }
  }

  public changeRaiseHand(raise: boolean) {
    return this.editParticipant(this.participant, {raiseHand: raise});
  }

  private assertMediaRuntimeReady(): void {
    if(!this.isMediaRuntimeReady) {
      throw new Error('Conference media is not ready until join and the self participant are confirmed');
    }
    if(!this.participant.pFlags.can_self_unmute) {
      throw new Error('Conference media cannot start while the participant is muted by an admin');
    }
  }

  private enqueuePresentationTransition(operation: () => Promise<void>): Promise<void> {
    return this.presentationTransitionTail.enqueue(operation);
  }

  private leavePresentationConnection(connectionInstance: GroupCallConnectionInstance): Promise<void> {
    if(!connectionInstance.joinAccepted || this.completedPresentationLeaves.has(connectionInstance)) {
      return Promise.resolve();
    }

    const pending = this.presentationLeavePromises.get(connectionInstance);
    if(pending) return pending;

    const acceptedCallInput = connectionInstance.acceptedCallInput ?? this.toInputGroupCall();
    if(!acceptedCallInput) {
      return Promise.reject(new Error('Cannot leave presentation without its accepted call identity'));
    }

    this.pendingPresentationLeaves.add(connectionInstance);
    const leave = this.managers.appGroupCallsManager.leaveGroupCallPresentation(acceptedCallInput).then(() => {
      this.completedPresentationLeaves.add(connectionInstance);
      this.pendingPresentationLeaves.delete(connectionInstance);
    }).finally(() => {
      this.presentationLeavePromises.delete(connectionInstance);
    });
    this.presentationLeavePromises.set(connectionInstance, leave);
    return leave;
  }

  private async drainPendingPresentationLeaves(): Promise<void> {
    for(const connectionInstance of [...this.pendingPresentationLeaves]) {
      await this.leavePresentationConnection(connectionInstance);
    }
  }

  private async removePresentationConnection(
    connectionInstance: GroupCallConnectionInstance,
    leaveServer: boolean
  ): Promise<void> {
    const isCurrent = this.connections.presentation === connectionInstance;
    if(isCurrent) {
      delete this.connections.presentation;
      this.unpinSource('presentation');
    }

    if(!this.closedPresentationConnections.has(connectionInstance)) {
      this.closedPresentationConnections.add(connectionInstance);
      connectionInstance.closeConnectionAndStream(true);
    }

    let saveParticipant: Promise<void> | undefined;
    if(isCurrent && this.participant?.presentation) {
      delete this.participant.presentation;
      saveParticipant = this.managers.appGroupCallsManager.saveApiParticipant(this.id, this.participant);
    }
    if(isCurrent) this.dispatchEvent('state', this.state);

    if(saveParticipant) {
      void saveParticipant.catch((err) => {
        this.log.error('save detached presentation participant failed', err);
      });
    }

    // A failed initial negotiation can happen after phone.joinGroupCall already
    // accepted the presentation source but before answer SDP was installed.
    // stopScreenSharing may have already detached the local connection while
    // that RPC was in flight. Re-check acceptance on the later rollback and
    // compensate exactly once even though the connection is no longer current.
    if(leaveServer) await this.leavePresentationConnection(connectionInstance);
  }

  /**
   * The main connection is being rejoined. Presentation self-recovery pauses
   * until finishMainRejoin: a presentation joined meanwhile could land on the
   * participant the main join is about to replace and be wiped with it.
   */
  public beginMainRejoin() {
    this.mainRejoining = true;
    ++this.mainJoinGeneration;
  }

  /**
   * After a successful main rejoin, wait out any presentation recovery that
   * started before it (it may have joined the old participant) and rebuild
   * the presentation once more on top of the new join.
   */
  public async finishMainRejoin(rejoined: boolean): Promise<void> {
    this.mainRejoining = false;
    if(!rejoined) return;

    const running = this.presentationRecoveryPromise;
    if(running) {
      await running.catch((): undefined => undefined);
    }

    const presentation = this.connections.presentation;
    if(presentation && !this.isClosing) {
      await this.recoverPresentationConnection(presentation);
    }
  }

  private bindPresentationRuntimeRecovery(connectionInstance: GroupCallConnectionInstance): void {
    const recover = (label: string, err?: unknown) => {
      if(this.connections.presentation !== connectionInstance || this.isClosing) return;
      if(err) this.log.error(label, err);
      else this.log.warn(label);
      void this.recoverPresentationConnection(connectionInstance).catch((recoveryError) => {
        this.log.error('screen sharing recovery failed', recoveryError);
      });
    };

    connectionInstance.connection.addEventListener('negotiationneeded', () => {
      if(this.connections.presentation !== connectionInstance || this.isClosing) return;
      void connectionInstance.requestNegotiation().catch((err) => {
        recover('screen sharing renegotiation failed', err);
      });
    });
    connectionInstance.connection.addEventListener('connectionstatechange', () => {
      const {connectionState} = connectionInstance.connection;
      if(connectionState === 'failed' || connectionState === 'closed') {
        recover(`screen sharing transport ${connectionState}`);
      }
    });
    connectionInstance.connection.addEventListener('iceconnectionstatechange', () => {
      const {iceConnectionState} = connectionInstance.connection;
      if(iceConnectionState === 'failed' || iceConnectionState === 'closed') {
        recover(`screen sharing ICE transport ${iceConnectionState}`);
      }
    });
  }

  public recoverPresentationConnection(expectedConnection: GroupCallConnectionInstance): Promise<void> {
    if(this.connections.presentation !== expectedConnection || this.isClosing) {
      return Promise.resolve();
    }
    // finishMainRejoin rebuilds it once the main join is back.
    if(this.mainRejoining) {
      this.log.warn('screen sharing recovery deferred until the main connection rejoins');
      return Promise.resolve();
    }
    if(this.presentationRecoveryPromise) return this.presentationRecoveryPromise;

    const generation = this.screenSharingGeneration;
    const mainJoinGeneration = this.mainJoinGeneration;
    const recovery = this.enqueuePresentationTransition(() => {
      return this.recoverPresentationConnectionInternal(expectedConnection, generation, mainJoinGeneration);
    });
    const trackedRecovery = recovery.finally(() => {
      if(this.presentationRecoveryPromise === trackedRecovery) {
        this.presentationRecoveryPromise = undefined;
      }
    });
    this.presentationRecoveryPromise = trackedRecovery;
    return trackedRecovery;
  }

  private async recoverPresentationConnectionInternal(
    expectedConnection: GroupCallConnectionInstance,
    generation: number,
    mainJoinGeneration: number
  ): Promise<void> {
    if(generation !== this.screenSharingGeneration ||
       this.connections.presentation !== expectedConnection ||
       this.isClosing ||
       this.mainRejoining) {
      return;
    }
    await this.drainPendingPresentationLeaves();

    const streamManager = expectedConnection.streamManager;
    const videoTrack = streamManager.inputStream.getVideoTracks()[0];
    if(!videoTrack || videoTrack.readyState === 'ended') {
      await this.removePresentationConnection(expectedConnection, true);
      return;
    }

    // Preserve the active capture and rebuild only the missing presentation
    // transport. Reopening getDisplayMedia here would show a second picker and
    // discard a perfectly healthy screen track.
    this.closedPresentationConnections.add(expectedConnection);
    expectedConnection.closeConnectionAndStream(false);

    let replacement: GroupCallConnectionInstance | undefined;
    try {
      replacement = this.createConnectionInstance({
        streamManager,
        type: 'presentation',
        options: {type: 'presentation'}
      });
      replacement.createPeerConnection();
      replacement.createDescription();
      await replacement.appendInputStreamWithE2e();
      await replacement.negotiate();

      if(generation !== this.screenSharingGeneration ||
         this.connections.presentation !== replacement ||
         !this.isMediaRuntimeReady) {
        throw new Error('Screen sharing recovery was cancelled during negotiation');
      }
      this.bindPresentationRuntimeRecovery(replacement);
      this.dispatchEvent('state', this.state);
    } catch(err) {
      // A main rejoin started meanwhile and is what broke this join (or will
      // wipe it). Keep the capture and the presentation slot; the rebuild
      // after the main join (finishMainRejoin) takes it from here instead of
      // ending screen sharing over a blip the call survives.
      if(replacement &&
         this.connections.presentation === replacement &&
         !this.isClosing &&
         (this.mainRejoining || mainJoinGeneration !== this.mainJoinGeneration)) {
        this.log.warn('screen sharing recovery interrupted by a main rejoin', err);
        replacement.closeConnection();
        return;
      }

      let cleanupError: unknown;
      if(!replacement) streamManager.stop();
      if(replacement) {
        try {
          await this.removePresentationConnection(replacement, true);
        } catch(rollbackError) {
          this.log.error('screen sharing recovery rollback failed', rollbackError);
          cleanupError = rollbackError;
        }
      }
      if(!replacement?.joinAccepted) {
        try {
          await this.removePresentationConnection(expectedConnection, true);
        } catch(rollbackError) {
          this.log.error('stale presentation leave failed', rollbackError);
          cleanupError ??= rollbackError;
        }
      }
      if(cleanupError) {
        throw mediaCleanupError('Screen sharing recovery and cleanup failed', err, cleanupError);
      }
      throw err;
    }
  }

  private async removeInputTracks(
    connectionInstance: GroupCallConnectionInstance,
    tracks: MediaStreamTrack[]
  ): Promise<void> {
    for(const track of tracks) {
      stopTrack(track);
      connectionInstance.streamManager.removeTrack(track);
    }
    await connectionInstance.streamManager.appendToConference(
      connectionInstance.description,
      undefined,
      true
    );
    this.dispatchEvent('state', this.state);
  }

  public async startScreenSharingInternal(generation = this.screenSharingGeneration, acquiredStream?: MediaStream): Promise<void> {
    let stream: MediaStream | undefined = acquiredStream;
    let connectionInstance: GroupCallConnectionInstance | undefined;
    try {
      const type: GroupCallConnectionType = 'presentation';

      // Staleness first: a generation bumped while the picker was open (stop,
      // admin mute, hangUp) must surface as cancellation, not as whatever
      // runtime-readiness error that later teardown also produced.
      if(generation !== this.screenSharingGeneration) {
        throw new Error('Screen sharing request was cancelled before media became ready');
      }
      this.assertMediaRuntimeReady();
      await this.drainPendingPresentationLeaves();
      stream ??= await getScreenStream(getGroupScreenConstraints());
      // The screen-picker can stay open for seconds; the user can hang up
      // before it resolves. hangUp() already walked this.connections and never
      // saw the presentation connection (it didn't exist yet), so building it
      // now would leave the screen capture live forever — release and bail.
      if(generation !== this.screenSharingGeneration || !this.isMediaRuntimeReady) {
        throw new Error('Screen sharing request was cancelled before media became ready');
      }
      const videoTrack = stream.getVideoTracks()[0];
      if(!videoTrack) throw new Error('Screen capture did not provide a video track');
      const streamManager = new StreamManager();

      connectionInstance = this.createConnectionInstance({
        streamManager,
        type,
        options: {
          type
        }
      });

      connectionInstance.createPeerConnection();

      videoTrack.addEventListener('ended', () => {
        if(this.connections.presentation) { // maybe user has stopped screensharing through browser's ui
          this.announceUserMediaAction('screen', false);
          void this.stopScreenSharing().catch((err) => this.log.error('stop screen sharing after capture ended', err));
        }
      }, {once: true});

      connectionInstance.createDescription();
      await connectionInstance.addInputVideoStream(stream);
      await connectionInstance.negotiate();

      if(generation !== this.screenSharingGeneration || !this.isMediaRuntimeReady) {
        throw new Error('Screen sharing request was cancelled during negotiation');
      }
      this.bindPresentationRuntimeRecovery(connectionInstance);
    } catch(err) {
      this.log.error('start screen sharing error', err);
      let cleanupError: unknown;
      if(connectionInstance) {
        try {
          await this.removePresentationConnection(connectionInstance, true);
        } catch(rollbackError) {
          this.log.error('start screen sharing rollback failed', rollbackError);
          cleanupError = rollbackError;
        }
      }
      // The failure may precede addInputVideoStream, in which case closing the
      // connection's still-empty StreamManager cannot release the capture.
      stopStreamTracks(stream);
      if(cleanupError) {
        throw mediaCleanupError('Screen sharing start and cleanup failed', err, cleanupError);
      }
      throw err;
    }
  }

  /**
   * `acquiredStream`: a capture made already (a 1-on-1's screen going on in the conference that took the
   * call over), shared instead of asking the browser for one. It is this call's from here on: stopped
   * with the share, or at once when it cannot be shared - a share started or under way already wins.
   */
  public startScreenSharing(acquiredStream?: MediaStream) {
    const releaseAcquired = () => stopStreamTracks(acquiredStream);
    if(this.startScreenSharingPromise &&
       this.startScreenSharingPromiseGeneration === this.screenSharingGeneration) {
      releaseAcquired();
      return this.startScreenSharingPromise;
    }
    if(acquiredStream && this.isSharingScreen) {
      releaseAcquired();
      return Promise.resolve();
    }
    const generation = ++this.screenSharingGeneration;
    // Acquire OUTSIDE the presentation transition tail. getDisplayMedia blocks
    // until the user acts on the picker, and everything queued behind it —
    // stopScreenSharing, and through it the hangUp/recovery cleanup that awaits
    // the tail — would sit frozen exactly as long: a conference recovery fired
    // while the picker was open used to leave a dead call (transport already
    // closed, rejoin unable to start) until the picker was dismissed.
    const start = (async() => {
      try {
        this.assertMediaRuntimeReady();
      } catch(err) {
        releaseAcquired();
        throw err;
      }
      const stream = acquiredStream ?? await getScreenStream(getGroupScreenConstraints());
      return this.enqueuePresentationTransition(() => this.startScreenSharingInternal(generation, stream));
    })();
    const trackedStart = start.finally(() => {
      if(this.startScreenSharingPromise === trackedStart) {
        this.startScreenSharingPromise = undefined;
      }
    });
    this.startScreenSharingPromiseGeneration = generation;
    this.startScreenSharingPromise = trackedStart;
    return trackedStart;
  }

  public stopScreenSharing() {
    ++this.screenSharingGeneration;
    const connectionInstance = this.connections.presentation;
    // Detach synchronously so UI/capture state flips at once, but serialize the
    // source-less leave RPC behind any in-flight join/recovery. A late leave for
    // an old accepted source must complete before a new presentation can join,
    // otherwise phone.leaveGroupCallPresentation would tear down the new one.
    const detach = connectionInstance ?
      this.removePresentationConnection(connectionInstance, false) :
      Promise.resolve();

    return this.enqueuePresentationTransition(async() => {
      await detach;
      if(connectionInstance) await this.removePresentationConnection(connectionInstance, true);
      await this.drainPendingPresentationLeaves();
    });
  }

  public toggleScreenSharing() {
    // a rejoin does not bring a screen back
    if(this.conferenceRejoin) return Promise.resolve();
    this.announceUserMediaAction('screen', !this.isSharingScreen);
    if(this.isSharingScreen) {
      return this.stopScreenSharing();
    } else {
      return this.startScreenSharing();
    }
  }

  public async startVideoSharingInternal(generation = this.videoSharingGeneration): Promise<void> {
    const constraints: MediaStreamConstraints = {
      video: getVideoConstraints()
    };

    this.assertMediaRuntimeReady();
    const participant = this.participant;
    const previousVideo = participant.video;
    const hadPreviousVideo = Object.prototype.hasOwnProperty.call(participant, 'video');
    let participantEditStarted = false;
    let mediaStoppedDuringCancellation = false;
    let stream: MediaStream | undefined;
    let connectionInstance: GroupCallConnectionInstance | undefined;
    try {
      stream = await getStream(constraints, false);
      // The call can be hung up during the `getUserMedia` window. After that
      // cleanup() has already run streamManager.stop(), so adding this stream
      // would leak the camera (LED stuck on) — release it instead.
      if(generation !== this.videoSharingGeneration || !this.isMediaRuntimeReady) {
        throw new Error('Camera request completed after conference media stopped being ready');
      }
      if(!stream.getVideoTracks()[0]) throw new Error('Camera capture did not provide a video track');
      connectionInstance = this.connections.main;
      await connectionInstance.addInputVideoStream(stream);
      await connectionInstance.requestNegotiation();

      if(generation !== this.videoSharingGeneration || !this.isMediaRuntimeReady) {
        throw new Error('Camera sharing request was cancelled during negotiation');
      }

      participantEditStarted = true;
      await this.editParticipant(participant, {
        videoPaused: false,
        videoStopped: false
      });
      participantEditStarted = false;

      // An admin mute/user stop can land after negotiation but while the
      // participant RPC is in flight. The start RPC may still be accepted
      // after that newer stop, so publish a final stopped state and remove the
      // sender again before reporting cancellation.
      if(generation !== this.videoSharingGeneration ||
         !this.isMediaRuntimeReady ||
         !this.participant.pFlags.can_self_unmute) {
        const cancellationError = new Error('Camera sharing was cancelled while publishing participant state');
        try {
          // An admin mute already owns a retrying stop transaction. Await that
          // exact compensation instead of publishing a duplicate stopped edit;
          // an ordinary user cancellation has no such owner and compensates here.
          if(this.adminMediaTeardownPromise) {
            await this.adminMediaTeardownPromise;
          } else {
            await this.stopVideoSharing(true);
          }
          mediaStoppedDuringCancellation = true;
        } catch(cleanupError) {
          throw mediaCleanupError('Camera sharing cancellation cleanup failed', cancellationError, cleanupError);
        }
        throw cancellationError;
      }
    } catch(err) {
      this.log.error('startVideoSharing error', err, constraints);
      let participantRollbackPromise: Promise<void> | undefined;
      if(participantEditStarted && this.participant === participant) {
        if(hadPreviousVideo) participant.video = previousVideo;
        else delete participant.video;
        participantRollbackPromise = (async() => {
          try {
            await this.managers.appGroupCallsManager.saveApiParticipant(this.id, participant);
          } catch(rollbackError) {
            this.log.error('startVideoSharing participant rollback failed', rollbackError);
          }
        })();
        this.dispatchEvent('state', this.state);
      }
      if(connectionInstance && stream && !mediaStoppedDuringCancellation) {
        try {
          await this.removeInputTracks(connectionInstance, stream.getTracks());
        } catch(rollbackError) {
          this.log.error('startVideoSharing rollback failed', rollbackError);
        }
      } else if(stream && !mediaStoppedDuringCancellation) {
        stream.getTracks().forEach((track) => stopTrack(track));
      }
      await participantRollbackPromise;
      throw err;
    }
  }

  public startVideoSharing() {
    if(this.startVideoSharingPromise) return this.startVideoSharingPromise;
    const generation = ++this.videoSharingGeneration;
    return this.startVideoSharingPromise = this.startVideoSharingInternal(generation).finally(() => {
      this.startVideoSharingPromise = undefined;
    });
  }

  public async stopVideoSharing(
    forceParticipantUpdate = false,
    shouldContinue: () => boolean = () => true
  ) {
    ++this.videoSharingGeneration;
    const connectionInstance = this.connections.main;
    const track = connectionInstance.streamManager.inputStream.getVideoTracks()[0];
    const shouldPublishStopped = forceParticipantUpdate || !!track || !!this.participant?.video;
    if(!shouldPublishStopped) {
      return;
    }

    // `stopTrack` only flips `readyState` to "ended"; the StreamItem and the
    // track stay in `streamManager` until the asynchronous `ended` event
    // listener fires later. We do it synchronously here so that:
    //   1. `isSharingVideo` (which reads streamManager.items) flips to
    //      `false` immediately — without this, a fast follow-up
    //      toggleVideoSharing() click reads stale `true` and ends up calling
    //      stopVideoSharing() again instead of startVideoSharing(), and the
    //      toggle "does nothing".
    //   2. `appendToConference` below iterates `inputStream.getTracks()` to
    //      pick a replacement; if the stopped track is still listed, it
    //      replaces senders with the stopped track instead of `undefined`
    //      (the "clear sender" comment) — and remote sees a frozen frame
    //      until the next negotiation. Removing it makes `findIndex` return
    //      -1, so `appendToConference` correctly clears the sender.
    // The async `ended` listener still fires later; removeTrack is idempotent.
    if(track) await this.removeInputTracks(connectionInstance, [track]);

    // An authoritative unmute can supersede an admin teardown while the
    // sender replacement above is still in flight. The user may already have
    // started a newer camera track by the time it resolves; never let the old
    // transaction publish `videoStopped` after that newer start.
    if(!shouldContinue()) return;

    await this.editParticipant(this.participant, {
      videoStopped: true
    });
  }

  public get isSharingVideo() {
    return this.conferenceRejoin ? this.conferenceRejoin.video : super.isSharingVideo;
  }

  public toggleVideoSharing() {
    this.announceUserMediaAction('camera', !this.isSharingVideo);
    if(this.conferenceRejoin) return this.changeRejoinMedia('video');

    if(this.isSharingVideo) {
      return this.stopVideoSharing();
    } else {
      return this.startVideoSharing();
    }
  }

  // CallInstanceBase hook for mid-call device swap. Walks every connection
  // we own (main + presentation) so screen-sharing keeps working when the
  // user picks a different camera while presenting. Quietly skips
  // connections that aren't up yet — the next negotiation will pick up the
  // new track from streamManager.appendToConference instead.
  protected async replaceSenderTrack(
    kind: 'audio' | 'video',
    oldTrack: MediaStreamTrack,
    newTrack: MediaStreamTrack
  ): Promise<void> {
    if(kind === 'audio') this.observeInputAudioTrack(newTrack);
    const replacements: Promise<void>[] = [];
    for(const type in this.connections) {
      const connectionInstance = this.connections[type as GroupCallConnectionType];
      const connection = connectionInstance?.connection;
      if(!connection) continue;
      for(const sender of connection.getSenders()) {
        if(sender.track === oldTrack) {
          replacements.push(replaceTrackUntilClosed(connection, sender, newTrack));
        }
      }
    }
    await waitForMediaTrackReplacements(replacements);
  }


  public async hangUp(discard = false, rejoin = false, isDiscarded = false) {
    // left from the screen, or ended by the server, while it was being rejoined — but its first teardown
    // is the rejoin's own (recoverConference)
    const conferenceRejoin = this.conferenceRejoin;
    if(conferenceRejoin?.ownTeardown && isDiscarded) {
      conferenceRejoin.ownTeardown = false;
    } else if(conferenceRejoin) {
      this.conferenceRejoin = undefined;
      conferenceRejoin.onEnd();
    }

    const presentationCleanup = this.stopScreenSharing();
    for(const type in this.connections) {
      const connection = this.connections[type as GroupCallConnectionType];
      connection.closeConnectionAndStream(!rejoin);
    }

    this.dispatchEvent('state', this.state);

    if(isDiscarded) {
      try {
        await presentationCleanup;
      } catch(err) {
        this.log.error('presentation cleanup during conference recovery failed', err);
        try {
          // Recovery replaces the main transport instead of sending a main
          // leave, so it cannot rely on that RPC to remove a stale presentation
          // source. Retry the exact accepted presentation identity, but do not
          // strand the whole main recovery if the presentation RPC stays down.
          await this.retryMediaTeardown(
            'presentation cleanup during conference recovery',
            () => this.stopScreenSharing()
          );
        } catch(retryError) {
          this.log.error('presentation cleanup exhausted during conference recovery', retryError);
        }
      }
      return;
    }

    if(!rejoin) {
      let d: Parameters<AppGroupCallsManager['hangUp']>[1];
      try {
        d = discard || (/* this.joined ?  */this.connections.main.sources.audio.source/*  : undefined */);
      } catch(err) {
        d = 0;
      }

      const [presentationResult, leaveResult] = await Promise.allSettled([
        presentationCleanup,
        this.managers.appGroupCallsManager.hangUp(this.id, d)
      ]);
      if(leaveResult.status === 'rejected') throw leaveResult.reason;
      if(presentationResult.status === 'rejected') {
        // The main leave removes every source, so a presentation-specific
        // failure is reconciled once the main RPC succeeds.
        this.log.error('presentation cleanup failed before main leave', presentationResult.reason);
      }
    } else {
      await presentationCleanup;
    }
  }

  private hangUpAfterFatalFailure(): void {
    if(this.fatalHangUpStarted) return;
    this.fatalHangUpStarted = true;
    try {
      void (this.hangUp() as Promise<void> | undefined)?.catch((err) => {
        this.log.error('leave after fatal conference failure failed', err);
      });
    } catch(err) {
      this.log.error('leave after fatal conference failure failed', err);
    }
  }

  private async retryMediaTeardown(
    label: string,
    operation: () => Promise<void>,
    shouldContinue: () => boolean = () => true
  ): Promise<void> {
    let lastError: unknown;
    for(let attempt = 0; attempt < MEDIA_TEARDOWN_MAX_ATTEMPTS; ++attempt) {
      if(!shouldContinue()) return;
      try {
        await operation();
        return;
      } catch(err) {
        // A newer authoritative self row can restore media permission while an
        // older admin-mute cleanup is waiting on its RPC. Do not let the retry
        // wake up later and tear down camera/screen media started after that
        // unmute.
        if(!shouldContinue()) return;
        lastError = err;
        this.log.error(`${label} failed`, err);
        if(attempt + 1 < MEDIA_TEARDOWN_MAX_ATTEMPTS) {
          await pause(MEDIA_TEARDOWN_RETRY_BASE_MS * (attempt + 1));
        }
      }
    }
    throw lastError;
  }

  private async enforceAdminMediaTeardown(
    stopScreen: boolean,
    stopVideo: boolean,
    generation: number
  ): Promise<void> {
    const shouldContinue = () => {
      return generation === this.adminMediaTeardownGeneration &&
        this.adminMediaBlocked &&
        !this.isClosing;
    };
    const teardown: Promise<void>[] = [];
    if(stopScreen) {
      teardown.push(this.retryMediaTeardown(
        'stop screen sharing after admin mute',
        () => this.stopScreenSharing(),
        shouldContinue
      ));
    }
    if(stopVideo) {
      teardown.push(this.retryMediaTeardown(
        'stop video sharing after admin mute',
        () => this.stopVideoSharing(true, shouldContinue),
        shouldContinue
      ));
    }

    const results = await Promise.allSettled(teardown);
    if(shouldContinue() && results.some((result) => result.status === 'rejected')) {
      // Repeated metadata cleanup failures leave the server believing camera or
      // presentation media is active. Leaving the call is the only fail-closed
      // reconciliation that removes every source atomically.
      this.hangUpAfterFatalFailure();
    }
  }

  public tryAddTrack(options: Omit<TryAddTrackOptions, 'streamManager'>) {
    const {description} = this;
    const source = super.tryAddTrack(options);

    if(options.type === 'output') {
      const entry = description.getEntryBySource(+source);
      const lifecycleGeneration = this.lifecycleGeneration;
      void this.getParticipantByPeerId(entry.peerId).then((participant) => {
        if(lifecycleGeneration !== this.lifecycleGeneration ||
           this.isClosing ||
           this.connections.main?.description !== description) {
          return;
        }
        if(participant) {
          rootScope.dispatchEventOfAccount(this.accountNumber, 'group_call_participant', {groupCallId: this.id, participant});
        }
      }).catch((err) => {
        this.log.warn('output track participant hydration failed', err);
      });
    }

    return source;
  }

  public async editParticipant(participant: GroupCallParticipant, options: Partial<{
    muted: boolean,
    volume: number,
    raiseHand: boolean,
    videoStopped: boolean,
    videoPaused: boolean,
    presentationPaused: boolean
  }>, optimistic = true) {
    if(!Object.keys(options).length) {
      return;
    }

    // let processUpdate = true;
    if(participant) {
      // const {currentGroupCall} = this;
      // const isCurrentCall = currentGroupCall?.id === groupCallId;
      const isCurrentCall = true;
      const isUpdatingMeInCurrentCall = isCurrentCall && participant.pFlags.self;

      if(isUpdatingMeInCurrentCall) {
        if(options.muted !== undefined && !this.isSharingAudio) {
          delete options.muted;

          if(!Object.keys(options).length) {
            return;
          }
        }
      }

      // if(isCurrentCall) {
      const muted = options.muted;
      if(muted !== undefined) {
        /* const isAdmin = appChatsManager.hasRights(currentGroupCall.chatId, 'manage_call');
          if(isAdmin) {
            if(muted) {
              participant.pFlags.muted = true;
              delete participant.pFlags.can_self_unmute;
            } else {
              participant.pFlags.can_self_unmute = true;
            }
          } else  */if(participant.pFlags.self) {
          if(muted) {
            participant.pFlags.muted = true;
          } else if(participant.pFlags.can_self_unmute) {
            delete participant.pFlags.muted;
          }
        }/*  else {
            if(muted) {
              participant.pFlags.muted_by_you = true;
            } else {
              delete participant.pFlags.muted_by_you;
            }
          } */
      }
      // }

      /* const a: [keyof GroupCallParticipant['pFlags'], keyof typeof options][] = [
        ['muted', 'muted']
      ];

      a.forEach(([key, optionKey]) => {
        const value = options[optionKey];
        if(value === undefined) {
          return;
        }

        if(value) {
          participant.pFlags[key] = true;
        } else {
          delete participant.pFlags[key];
        }
      }); */

      if(options.raiseHand !== undefined) {
        if(options.raiseHand) participant.raise_hand_rating = '1';
        else delete participant.raise_hand_rating;
      }

      if(isUpdatingMeInCurrentCall) {
        if(options.videoStopped !== undefined) {
          if(options.videoStopped) delete participant.video;
          else participant.video = generateSelfVideo(this.connections.main.sources.video);
        }

        this.dispatchEvent('state', this.state);
      }

      // rootScope.dispatchEvent('group_call_participant', {groupCallId, participant});

      /* if(participant.pFlags.self) {
        processUpdate = false;
      } */
    }

    const isSelf = !!participant?.pFlags.self;
    const managerParticipant = isSelf ? {
      ...participant,
      pFlags: {...participant.pFlags}
    } : participant;
    const invoke = () => {
      return this.managers.appGroupCallsManager.editParticipant(
        this.id,
        managerParticipant,
        options,
        optimistic
      );
    };

    if(!isSelf) return invoke();

    // Every self edit carries a complete participant row into the worker cache.
    // Serialize those snapshots so an unrelated optimistic video/hand update
    // cannot echo the in-flight mute's locally-mutated pFlags and masquerade as
    // a newer authoritative mute revision during rollback.
    return this.selfParticipantEditTail.enqueue(invoke);
  }

  private isOwnSendEntry(entry: ConferenceEntry): boolean {
    const isSending = (direction: RTCRtpTransceiverDirection) => direction === 'sendonly' || direction === 'sendrecv';
    return isSending(entry.direction) ||
      isSending(entry.originalDirection) ||
      (!!this.myId && entry.peerId === this.myId);
  }

  public onParticipantUpdate(participant: GroupCallParticipant) {
    // the replacement takes the roster from the cache once it is in (replayCachedParticipants)
    if(this.conferenceRejoin) return;
    const connectionInstance = this.connections.main;
    const {connection, description} = connectionInstance;

    const peerId = getPeerId(participant.peer);
    const hasLeft = !!participant.pFlags.left;
    const oldSsrcs = this.participantsSsrcs.get(peerId) || [];
    this.onRosterPeerChange(peerId, !hasLeft, participant.peer._ === 'peerUser' ? String(participant.peer.user_id) : undefined);

    this.syncParticipantPins(participant);

    if(participant.pFlags.self) {
      // A row about a connection other than the one we send on now says
      // nothing about it: after a transport rejoin the server still has rows
      // in flight for the previous connection (its source, possibly `left`),
      // and `left` only means "you were removed" for the current source
      // (tdesktop applySelfUpdate).
      const ownSource = connectionInstance.sources.audio?.source;
      if(participant.source !== ownSource &&
        (this.previousOwnAudioSources.has(participant.source) || hasLeft)) {
        this.log('ignoring a self row of another connection', participant.source, hasLeft);
        return;
      }

      ++this.selfParticipantRevision;
      this.participant = participant;

      if(hasLeft) {
        // The server removed our current source — the SFU dropped us, or an
        // admin removed us. tdesktop applySelfUpdate rejoins ("I was removed
        // from the call, rejoin"); the controller's rejoin replaces the
        // connection, so the old slot stops getting our microphone, and gives
        // up (leaving the call) if the server refuses us again. Without a
        // controller to rejoin through, fail closed: cut capture synchronously,
        // then leave. A row that arrives while our own leave is already tearing
        // the connection down changes nothing.
        if(this.isClosing) return;
        if(this.listeners.rejoinRequired?.size) {
          this.log.warn('removed from the call — requesting a rejoin');
          this.dispatchEvent('rejoinRequired', 'self-left');
          return;
        }

        this.setMuted(true);
        this.dispatchEvent('state', this.state);
        this.hangUpAfterFatalFailure();
        return;
      }

      const adminMediaBlocked = !participant.pFlags.can_self_unmute;
      const adminMediaBlockChanged = this.adminMediaBlocked !== adminMediaBlocked;
      if(adminMediaBlockChanged) {
        this.adminMediaBlocked = adminMediaBlocked;
        ++this.adminMediaTeardownGeneration;
        if(!adminMediaBlocked && this.joined) {
          // An admin lifted our forced mute. The row still says `muted`, so we
          // stay muted (below) — the cue is what tells the user the microphone
          // button works again (tdesktop notifyAboutAllowedToSpeak, gated on
          // having joined exactly like `_hadJoinedState`).
          notifyAllowedToSpeak();
        }
      }

      // A different source we never used: we joined from another device.
      // (While a rejoin has not produced its new source yet there is nothing to
      // compare against.)
      if(ownSource !== undefined && ownSource !== participant.source) {
        this.hangUpAfterFatalFailure();
      }

      let mute = false;
      if(adminMediaBlocked) {
        // Include acquisitions/negotiations that have not published a track or
        // participant row yet. stop* increments the matching generation
        // immediately, so their late continuations release capture instead of
        // starting media after the admin mute.
        const stopScreen = !!this.startScreenSharingPromise ||
          this.isSharingScreen ||
          this.pendingPresentationLeaves.size > 0 ||
          !!participant.presentation;
        const stopVideo = !!this.startVideoSharingPromise ||
          this.isSharingVideo ||
          !!participant.video;
        if((stopScreen || stopVideo) && (!this.adminMediaTeardownPromise || adminMediaBlockChanged)) {
          const generation = this.adminMediaTeardownGeneration;
          const previousTeardown = this.adminMediaTeardownPromise;
          const teardown = (async() => {
            if(previousTeardown) await previousTeardown.catch(() => {});
            if(generation !== this.adminMediaTeardownGeneration || !this.adminMediaBlocked) return;
            await this.enforceAdminMediaTeardown(stopScreen, stopVideo, generation);
          })();
          const trackedTeardown = teardown.finally(() => {
            if(this.adminMediaTeardownPromise === trackedTeardown) {
              this.adminMediaTeardownPromise = undefined;
            }
          });
          this.adminMediaTeardownPromise = trackedTeardown;
        }
        mute = true;
      } else if(participant.pFlags.muted) {
        mute = true;
      }

      if(adminMediaBlocked) {
        // Admin took the floor away — any armed unmute intent is void.
        this.pendingUnmuteIntentAt = undefined;
      }

      if(mute) {
        this.setMuted(true);
      } else if(
        this.pendingUnmuteIntentAt !== undefined &&
        participant.pFlags.can_self_unmute &&
        this.isMuted
      ) {
        // A server-accepted unmute lost the post-RPC check to a stale muted row
        // (see changeSelfMuted); this consistent self row confirms it. Open
        // capture only within the intent's TTL so a long-forgotten click can
        // never surprise-open the microphone.
        const fresh = performance.now() - this.pendingUnmuteIntentAt < UNMUTE_INTENT_TTL_MS;
        this.pendingUnmuteIntentAt = undefined;
        if(fresh) {
          this.setMuted(false);
        }
      }

      this.dispatchEvent('state', this.state);

      return;
    }

    this.updateParticipantPlayback(peerId, participant);

    let ssrcs = hasLeft ? [] : makeSsrcsFromParticipant(participant);

    // A remote row naming one of OUR send sources used to rebind that entry to
    // the remote peer and, once the row stopped listing it, set it inactive —
    // the next answer then rejected our own audio m-line. Our send entries
    // never belong to anyone else, so drop such a source here, before it can
    // reach the key map, the SDP or this participant's remembered set (which
    // is what the `left` pass below inactivates).
    ssrcs = ssrcs.filter((ssrc) => {
      const entry = description.getEntryBySource(ssrc.source);
      if(!entry || !this.isOwnSendEntry(entry)) return true;
      this.reportConferenceBug(
        'the call server assigned our own media stream to another participant',
        {source: ssrc.source, type: ssrc.type, to: peerId}
      );
      return false;
    });

    // For e2e conferences: map every SFU SSRC for this participant to their
    // Telegram user_id so recv RTCRtpScriptTransform handlers can look up
    // the correct Ed25519 public key for signature verification. The
    // TdE2E "user_id" IS the Telegram user_id — same value namespace.
    if(this.e2e && participant.peer?._ === 'peerUser') {
      const userId = BigInt(participant.peer.user_id);
      if(hasLeft) {
        let changed = false;
        for(const ssrc of oldSsrcs) {
          for(const source of e2eSourcesOf(ssrc)) {
            const normalized = fromTelegramSource(source);
            if(this.e2eUserBySsrc.get(normalized) === userId && this.e2eUserBySsrc.delete(normalized)) {
              changed = true;
            }
          }
        }
        if(changed) this.syncSsrcMapToWorker();
      } else {
        // Register what this update announces. Deliberately do NOT prune the
        // sources it omits: a participant row is not a reliable statement of
        // the peer's CURRENT sources. `saveApiParticipant` overwrites the cache
        // wholesale (safeReplaceObject) with no staleness check, so a roster
        // page computed before a "video on" push lands here after it and omits
        // that source. Differencing against such a row un-mapped a live SSRC,
        // and an unmapped SSRC is dropped by the recv transform — the peer is
        // seen but never heard, for the rest of the call. Explicit `left`
        // removes the accumulated set; until then the hard
        // MAX_E2E_SSRC_ENTRIES cap bounds adversarial churn.
        // Capacity is checked for the whole source group before the SDP loop
        // below. Rejected entries never allocate a ConferenceEntry,
        // transceiver, receiver or script transform.
        // The row's sources are in no remembered set until the row is committed below: those of a group
        // it has admitted are live all the same for a pressure sweep that a later group of it starts.
        const registering = this.registeringE2eSources = new Set<number>();
        try {
          ssrcs = ssrcs.filter((ssrc) => {
            if(!this.registerE2eUserSsrcGroup(userId, ssrc)) return false;
            e2eSourcesOf(ssrc).forEach((source) => registering.add(fromTelegramSource(source)));
            return true;
          });
        } finally {
          this.registeringE2eSources = undefined;
        }
      }
    } else if(this.e2e && !hasLeft && ssrcs.length) {
      // A conference frame can only be authenticated against a Telegram user
      // from the e2e group state. Do not allocate decoders for an identity that
      // cannot ever be installed in the worker's SSRC map.
      this.reportConferenceBug('the call server announced conference media for a non-user peer', {peerId});
      ssrcs = [];
    }

    if(this.e2e && !hasLeft) {
      ssrcs = mergeE2eParticipantSsrcs(oldSsrcs, ssrcs);
    }

    if(!hasLeft) {
      this.participantsSsrcs.set(peerId, ssrcs);
    } else {
      this.participantsSsrcs.delete(peerId);
    }

    // const TEST_OLD = false;

    const modifiedTypes: Set<WebRTCLineType> = new Set();
    oldSsrcs.forEach((oldSsrc) => {
      const oldSource = oldSsrc.source;
      const newSsrc = ssrcs.find((ssrc) => ssrc.source === oldSource && ssrc.type === oldSsrc.type);
      if(!newSsrc) {
        // A numeric SSRC can be reused across media kinds after its old m-line
        // becomes inactive. Removing an audio entry must not unpin the new
        // video entry that now owns that same number; removing video still
        // retires its pin as usual.
        if(oldSsrc.type === 'video' || !ssrcs.some((ssrc) => ssrc.source === oldSource)) {
          this.unpinSource(oldSource);
        }

        const oldEntry = description.getEntryBySource(oldSource);
        if(oldEntry && oldEntry.direction !== 'inactive') {
          oldEntry.setDirection('inactive');
          modifiedTypes.add(oldEntry.type);
        }
      }
    });

    ssrcs.forEach((ssrc) => {
      const indexedEntry = description.getEntryBySource(ssrc.source);
      let entry = indexedEntry?.type === ssrc.type ? indexedEntry :
        description.findEntry((candidate) => candidate.source === ssrc.source && candidate.type === ssrc.type);
      if(indexedEntry && indexedEntry !== entry && indexedEntry.direction !== 'inactive') {
        this.reportConferenceBug(
          'the call server assigned one active SSRC to both audio and video',
          {source: ssrc.source, from: indexedEntry.type, to: ssrc.type}
        );
        return;
      }
      if(entry) {
        if(indexedEntry !== entry) {
          description.setEntrySource(entry, ssrc.sourceGroups || ssrc.source);
        }
        // An entry for this SSRC already exists. It may belong to someone else:
        // either the SFU recycled a source after its previous owner left (the
        // entry is kept, only set inactive), or it is claiming one live
        // participant's stream for another. Either way the entry must follow
        // the identity the key map now uses, or the tile renders under the
        // previous owner's name while frames are verified against the new
        // one's key. Re-bind rather than silently inheriting the stale peerId.
        if(entry.peerId !== peerId) {
          if(entry.direction !== 'inactive') {
            // Recycling an INACTIVE source is ordinary; moving a live one
            // between participants is not something an honest SFU does.
            this.reportConferenceBug(
              'the call server assigned one media stream to two participants',
              {source: ssrc.source, from: entry.peerId, to: peerId}
            );
          }

          this.setEntryOwner(entry, peerId);
        }

        if(entry.direction === 'inactive') {
          entry.setDirection(entry.originalDirection);
          modifiedTypes.add(entry.type);
        }

        return;
      }

      // Conference sources are capped up front in registerE2eUserSsrcGroup;
      // this is the same bound on the legacy SFU path, where nothing else
      // limited how many decoders one participant list could demand.
      if(description.entries.length >= MAX_E2E_SSRC_ENTRIES) {
        this.reportConferenceBug(
          'the call server announced more media streams than this call can hold',
          {source: ssrc.source, entries: description.entries.length}
        );
        return;
      }

      entry = description.createEntry(ssrc.type);
      description.setEntrySource(entry, ssrc.sourceGroups || ssrc.source);
      description.setEntryPeerId(entry, peerId);

      // if(TEST_OLD) {
      //   description.bundleMids.push(entry.mid);
      //   entry.setDirection('recvonly');
      // } else {
      ssrc.type === 'video' && entry.setEndpoint(ssrc.endpoint);
      if(ANSWER_SERVER_OFFERS) {
        // The receiver comes from the server's offer, and its transforms with it (negotiateRemoteOffer).
        entry.setDirection('recvonly');
      } else {
        entry.createTransceiver(connection, {direction: 'recvonly'});
        // RIGHT NOW — in the gap between createTransceiver and the next
        // negotiate() that binds the decoder. This is the only window Chrome
        // accepts a recv transform, mirroring the sender-side constraint.
        // Attaching it later (in the connection's `track` event, after the
        // decoder has produced its first frame) makes Chrome silently bypass it
        // — frames reach the decoder still encrypted and the peer hears noise
        // (the long-standing "recv pumps ~5 frames then halts" symptom). One
        // transceiver per SSRC (this loop) ⇒ one decoder + one transform per
        // remote stream, exactly like the legacy SFU path: the server signals
        // only SSRCs, we mint the m-lines.
        this.attachReceiveTransforms(entry);
      }
      // }

      modifiedTypes.add(entry.type);
    });

    /* if(TEST_OLD) {
      this.setRemoteOffer({
        connection,
        description,
        ssrcs
      });
    } else  */if(modifiedTypes.size || this.remoteNegotiationPending) {
      if(modifiedTypes.has('video')) {
        connectionInstance.updateConstraints = true;
      }

      this.remoteNegotiationPending = true;
      // Firefox makes no transceiver for a change of the roster (its receivers come from the server's offer), so
      // the browser never asks for this negotiation: it is asked for here, and the controller negotiates on it and
      // recovers the call if that fails once the join is in.
      if(ANSWER_SERVER_OFFERS) {
        connection.dispatchEvent(new Event('negotiationneeded'));
      }
      void connectionInstance.requestNegotiation().then(() => {
        if(this.connections.main === connectionInstance) {
          this.remoteNegotiationPending = false;
        }
      }, (err) => {
        // ended by the connection's close (settleOnClose), not failed
        if(connection.signalingState === 'closed') return;
        this.log.error('remote participant renegotiation failed', err);
      });
    }
  }
}
