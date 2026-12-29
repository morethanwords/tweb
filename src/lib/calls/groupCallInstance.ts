import type {AppGroupCallsManager, GroupCallConnectionType, GroupCallId, GroupCallOutputSource} from '@appManagers/appGroupCallsManager';
import {getAppWindow} from '@helpers/appWindow';
import indexOfAndSplice from '@helpers/array/indexOfAndSplice';
import safeAssign from '@helpers/object/safeAssign';
import pause from '@helpers/schedulers/pause';
import throttle from '@helpers/schedulers/throttle';
import {GroupCall, GroupCallParticipant, InputGroupCall, TextWithEntities} from '@layer';
import {logger} from '@lib/logger';
import {NULL_PEER_ID} from '@appManagers/constants';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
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
import {serializeGroupCallMessage} from '@lib/calls/e2e/groupCallMessage';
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
import {randomLong} from '@helpers/random';
import notifyAllowedToSpeak from '@components/groupCall/allowedToSpeakCue';
import {GroupCallPendingInvite, GroupCallPendingInvitesSnapshot, PendingInvitesMirror, toGroupCallPendingInvite} from '@lib/calls/pendingInvites';
import OpusDredCall from '@lib/calls/opusDred/opusDredCall';

// Screen capture asks for no tab/system audio: there is no in-app toggle yet and the picker would offer whatever else is
// playing (the P2P path, callInstanceBase.requestScreen, asks the same).
const getGroupScreenConstraints = () => getScreenConstraints(true);


// A conference poller that hasn't reached the server this long while the call is alive makes the watchdog force recovery;
// past the poll cadences (chain 1.5s, participants 5s).
const E2E_SYNC_STALL_MS = 15000;
// Ceiling on active ssrc -> user_id mappings, conference media allocations and legacy m-lines: each server-chosen source
// costs a transceiver + decoder.
const MAX_E2E_SSRC_ENTRIES = 1024;
// Consecutive incomplete roster polls (5s timer, so ~15s) before we surface it.
const INCOMPLETE_ROSTER_POLLS_BEFORE_REPORT = 3;
// Consecutive watchdog recoveries that failed to advance the stale poller clock before escalating to a full controller-owned
// rejoin: local recovery can't re-anchor a chain cursor the server has compacted past.
const UNPRODUCTIVE_SYNC_RECOVERIES_BEFORE_REJOIN = 3;
// group_state membership changes that may re-arm a parked unmapped-SSRC resolution: bounds a foreign identity to a few lookups.
const MAX_E2E_MEMBERSHIP_RESOLUTION_RETRIES = 3;
// A server-accepted unmute stays armed for UNMUTE_INTENT_TTL_MS awaiting a confirming self row: a stale muted row landing
// mid-RPC would otherwise leave the server listing us unmuted while capture stays disabled.
// Consecutive GROUPCALL_INVALID answers (the chain poll runs every 1.5s) before we stop pretending to be in the call.
const CALL_INVALID_ANSWERS_BEFORE_LEAVING = 8;
const E2E_CHAIN_POLL_INTERVAL_MS = 1500;
// A pulled verification message stays at the head of the host-side queue until accepted, bounded so a permanent RPC error
// cannot wedge later rounds.
const E2E_OUTBOUND_MAX_ATTEMPTS = 5;
const E2E_OUTBOUND_RETRY_BASE_MS = 250;
const MEDIA_TEARDOWN_MAX_ATTEMPTS = 3;
const MEDIA_TEARDOWN_RETRY_BASE_MS = 250;
// Keep the nearest gap suffix and refetch the rest: bounds a relay-controlled run of far-future push batches while keeping
// the low indexes continuity needs.
const MAX_E2E_PENDING_CHAIN_BLOCKS = 256;
// GroupCallParticipant.volume: 1..20000, 10000 = 100%; absent = 100%.
const PARTICIPANT_VOLUME_DEFAULT = 10000;
// A synchronization source that has not delivered a packet for this long has
// stopped sending (muted, left): its last level must not keep it "speaking".
const SPEAKING_SOURCE_MAX_AGE_MS = 1000;

// Every SSRC a participant can send on, not just the primary: `generateSsrc` collapses a simulcast source_group to its first
// source, but the SFU switches layers and retransmits over FID/RTX SSRCs, and the fail-closed recv transform turns an unmapped
// one into silence. The whole group verifies against the same key.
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

// Roster rows are snapshots from independent push/poll paths, so a later one may be older and thinner. Keep a monotonic
// per-peer source view: only an explicit `left`, or another member's row naming the source, proves it stopped belonging to the
// peer; pressure sweeps must not delete the key mapping of a still-live omitted stream.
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
const E2E_WATCHDOG_INTERVAL_MS = 5000;

// How long a chain member must stay absent from COMPLETE SFU rosters before we remove it from the blockchain. tdesktop prunes
// on the first complete roster, but a real joiner's block reaches the chain when `phone.joinGroupCall` accepts it and the SFU
// may list them a beat later: pruning that window kicks them out of the call they just joined. The row is shown as "has
// access" at once; only the removal waits.
const CONFERENCE_STALE_GRACE_MS = 10000;
// Floor between removal attempts: a rejected removal must not turn the 5s roster poll into an RPC loop.
const CONFERENCE_PRUNE_RETRY_MS = 15000;
// Consecutive removal failures before a breadcrumb: a server that keeps rejecting the removal of a key holder is what the
// user needs told about.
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
  e2eStatus: (status: CallStatusSnapshot) => void,
  // The authenticated e2e members the SFU roster does NOT list changed. They hold the current shared key, so the UI must show
  // them (conferenceMembership.ts); `previous` lets the roster retire the rows it added. `reassert`: the set may be unchanged,
  // every row of it is to be shown again (a roster poll).
  membersWithAccess: (change: {current: PeerId[], previous: PeerId[], reassert?: boolean}) => void,
  // A joined conference lost active-participant authority or its key fell out of the accepted chain. The controller owns the rejoin.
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
  pendingInvites: () => void
}> {
  private _id: GroupCallId;
  public chatId: ChatId;
  public connections: {[k in GroupCallConnectionType]?: GroupCallConnectionInstance};
  public groupCall?: GroupCall;
  public participant: GroupCallParticipant;
  // Who a legacy video chat shows us as when not the account: a channel we speak as. Every main join and rejoin asks for it.
  public joinAsPeerId?: PeerId;
  /** Written in the message field and not sent */
  public messageDraft?: TextWithEntities;
  // The speaker invite of the link the video chat was joined by, handed over by every main join and rejoin
  // (tdesktop GroupCall::_joinHash); rejoinWithInviteHash sets it while the call goes on.
  public inviteHash?: string;

  // Set for a TdE2E conference rather than a legacy voice chat; the worker owns the key and the per-frame crypto. `selfUserId`
  // identifies us in the e2e group_state.
  public e2e?: EncryptWorkerHost;
  /** Opus DRED on the call's audio (lib/calls/opusDred), decided as it starts; undefined without it. */
  public opusDred?: OpusDredCall;
  private opusDredSetup?: Promise<void>;
  public selfUserId?: bigint;
  // attachE2e wires status/transforms before phone.joinGroupCall, but no chain or broadcast traffic may reach the proposed
  // anchor until the server accepted the join.
  private e2eActive = false;
  private e2eActivating = false;
  private e2eActivationPromise: Promise<void> | undefined;
  private e2eFatalError: Error | undefined;
  public e2eStatus?: CallStatusSnapshot;
  public e2eUserBySsrc: Map<number, bigint> = new Map();
  // Cumulative remote entry/transceiver allocations: inactive entries stay in the SDP, so an active-map cap alone doesn't bound churn.
  private e2eAllocatedRecvEntries: Set<number> = new Set();
  private e2eSourceResolutions = new Map<number, {
    attempts: number,
    retry: boolean,
    // The row was returned but its user isn't in the e2e group_state yet: a "chain block still in flight" miss, parked rather than
    // terminal; each membership change re-arms one retry (bounded by membershipRetries).
    awaitingMembership?: boolean,
    membershipRetries?: number
  }>();
  private e2eSourceResolutionPromise: Promise<void> | undefined;

  // Set by the transport controller once ICE is connected; emitted through its setter so UI readiness can't miss the
  // negotiating→joined transition.
  private _joined = false;

  private pinnedSources: Array<GroupCallOutputSource>;
  private participantsSsrcs: Map<PeerId, Ssrc[]>;
  private hadAutoPinnedSources: Set<GroupCallOutputSource>;
  /** The cameras and screencasts each participant's last roster row carried — what `syncParticipantPins` unpins when they stop. */
  private participantVideoSources: Map<PeerId, GroupCallOutputSource[]>;
  private dispatchPinnedThrottled: () => void;
  private startVideoSharingPromise: Promise<void> | undefined;
  private startScreenSharingPromise: Promise<void> | undefined;
  private startScreenSharingPromiseGeneration = 0;
  private videoSharingGeneration = 0;
  private screenSharingGeneration = 0;
  private closedPresentationConnections = new WeakSet<GroupCallConnectionInstance>();
  private completedPresentationLeaves = new WeakSet<GroupCallConnectionInstance>();
  private presentationLeavePromises = new WeakMap<GroupCallConnectionInstance, Promise<void>>();
  private pendingPresentationLeaves = new Set<GroupCallConnectionInstance>();
  private presentationTransitionTail = createSerializedQueue();
  private presentationRecoveryPromise: Promise<void> | undefined;
  private adminMediaTeardownPromise: Promise<void> | undefined;
  private adminMediaTeardownGeneration = 0;
  private adminMediaBlocked = false;
  private selfParticipantRevision = 0;
  // Monotonic clock of a server-accepted unmute awaiting capture (see changeSelfMuted / UNMUTE_INTENT_TTL_MS).
  private pendingUnmuteIntentAt: number | undefined;
  // * the microphone was closed before the server listed us, so it has not been told yet
  private mutedBeforeListed = false;
  private selfMuteTransitionTail = createSerializedQueue();
  private selfParticipantEditTail = createSerializedQueue();
  private remoteNegotiationPending = false;
  private fatalHangUpStarted = false;
  private lifecycleGeneration = 0;
  private observedInputAudioTracks = new WeakSet<MediaStreamTrack>();
  private cameraTrack: MediaStreamTrack | undefined;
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

  public getPendingInvites(): GroupCallPendingInvite[] {
    const isConference = this.isConference;
    return this.pendingInvites.list()
    .filter(({peerId}) => !this.rosterPeerIds.has(peerId) && !this.membersWithAccess.has(peerId))
    .map((entry) => toGroupCallPendingInvite(entry, isConference));
  }

  public applyPendingInvites(snapshot: GroupCallPendingInvitesSnapshot) {
    if(this.pendingInvites.apply(snapshot, this.id)) {
      this.dispatchEvent('pendingInvites');
    }
  }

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
    // Lives on the GLOBAL rootScope, so `super.cleanup()` (own emitter only) never removed it: each conference would leave a
    // listener closing over a torn-down instance.
    if(this.chainBlocksListener) {
      rootScope.removeEventListener('group_call_chain_blocks', this.chainBlocksListener);
      this.chainBlocksListener = undefined;
    }
    if(this.encryptedMessageListener) {
      rootScope.removeEventListener('group_call_encrypted_message', this.encryptedMessageListener);
      this.encryptedMessageListener = undefined;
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
    // A double-terminate is harmless (encryptWorkerHost guards).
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

  // Called before phone.joinGroupCall so transforms and worker status are ready; chain application, polling, roster
  // reconciliation and outbound verification stay gated until activateE2e().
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
          // A newer main tip replaces the verification round wholesale: never retry a commit/reveal naming the abandoned height.
          this.e2eOutboundQueue = this.e2eOutboundQueue.filter((item) => item.height === height);
        }
      }

      this.e2eStatus = ev.status;
      this.dispatchEvent('e2eStatus', ev.status);

      // Conference membership lives on the blockchain (the SFU doesn't push updateGroupCallParticipants for conferences): every
      // applied block re-emits this status, so re-sync the roster and count when the member set changes.
      if(this.e2eActive) this.syncConferenceMembersFromStatus();
    });
    worker.addEventListener('pendingOutbound', () => {
      this.e2eOutboundFlushRequested = true;
      if(this.e2eActive && !this.e2eActivating) void this.flushE2eOutbound();
    });
    worker.addEventListener('callFailed', (ev) => {
      const message = ev?.message || 'Encryption worker failed';
      // A newer accepted membership block can replace our public key when two clients join concurrently: the key is unusable but
      // the call isn't, so rebuild on the latest head through the controller-owned full rejoin, as for GROUPCALL_FORBIDDEN.
      if(message.startsWith('NOT_PARTICIPANT:') && this.e2eActive && !this.e2eActivating) {
        this.log.warn('e2e membership lost — requesting full rejoin', message);
        this.requestConferenceRecovery('membership-lost');
        return;
      }

      this.log.error('e2e: callFailed — leaving; reason:', message);
      this.e2eFatalError ??= new Error(message);
      // Leave, do NOT discard: hangUp(true) → phone.discardGroupCall ends the conference for EVERYONE, and our unusable e2e state
      // says nothing about the others. Before/during activation the join transaction owns rollback: let activateE2e reject into
      // it instead of racing it with a second leave.
      if(this.e2eActive && !this.e2eActivating) this.hangUpAfterFatalFailure();
    });

    // Recv-transform breadcrumb. A sustained `unmapped` is "seen but not heard": an inbound SSRC the e2e map never learned.
    // `mappedUser` is what WE pushed for it; '(none)' starts a targeted lookup below, as the media path can beat the roster.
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

    // sub_chain_id 0 is the block chain, 1 the verification broadcast channel. Pushes are best-effort, so we poll too (tdlib
    // Call::joined → shortPoll).
    this.chainBlocksListener = ({callId, subChainId, blocks, nextOffset}) => {
      if(callId !== this.id || !this.e2e) return;
      void this.deliverE2eChainBlocks(subChainId, blocks, nextOffset).catch((err) => {
        // During post-accept activation a main-chain apply failure rejects so the join transaction rolls back; a push has no
        // direct caller, so observe that rejection here.
        this.log.error('pushed e2e chain delivery failed', err);
      });
    };
    rootScope.addEventListener('group_call_chain_blocks', this.chainBlocksListener);

    this.encryptedMessageListener = ({callId, fromId, data}) => {
      if(String(callId) !== String(this.id) || !this.e2e || !fromId.isUser()) return;
      this.e2e.decryptMessage(BigInt(fromId.toUserId()), data).then((decrypted) => {
        return this.managers.appGroupCallMessagesManager.addDecryptedMessage(this.id, fromId, decrypted);
      }).catch((err) => {
        this.log.warn('conference message dropped', {fromId}, err);
      });
    };
    rootScope.addEventListener('group_call_encrypted_message', this.encryptedMessageListener);
  }

  /** A text message to everyone in the call, as the one picked to take part in it, before our row says so too */
  public async sendMessage(text: TextWithEntities): Promise<void> {
    const {managers, id} = this;
    if(!this.isConference) {
      return managers.appGroupCallMessagesManager.sendMessage(id, text, this.joinAsPeerId ?? this.myId);
    }

    if(!this.e2e) throw new Error('Conference encryption worker is gone');
    const encrypted = await this.e2e.encryptMessage(serializeGroupCallMessage(randomLong(), text));
    return managers.appGroupCallMessagesManager.sendEncryptedMessage(id, text, encrypted);
  }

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
      // Join-response pushes and retry-head fetches can arrive while the gate is closed: restore their indexed order before
      // opening fresh polling, so a newer response can't overtake the accepted join block.
      await this.drainE2eChainPending();
      if(this.e2eFatalError) throw this.e2eFatalError;
      if(!this.e2e || !this.e2eActive) {
        throw new Error('Conference was closed while activating encryption');
      }

      this.syncConferenceMembersFromStatus();

      // Open the flush gate only after the accepted backlog has drained, so pullOutbound sees the final verification round.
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

// Per-subchain polling as tdlib's shortPoll: the next-offset cursor is kept per subchain and `phone.getGroupCallChainBlocks`
// re-issued on a slow tick; pushes from `updateGroupCallChainBlocks` advance it too.
  private e2eChainPollInterval: ReturnType<typeof setInterval> | undefined;
  private e2eChainOffsets: {0: number; 1: number} = {0: 0, 1: 0};
  private e2eChainPending: {0: Map<number, Uint8Array>; 1: Map<number, Uint8Array>} = {
    0: new Map(),
    1: new Map()
  };

  public seedE2eChainOffsets(offsets: Partial<{0: number; 1: number}>): void {
    if(this.e2e) {
      this.log.warn('seedE2eChainOffsets: ignored after e2e attach');
      return;
    }

    ([0, 1] as const).forEach((subChainId) => {
      const offset = offsets[subChainId];
      if(typeof offset === 'number' && Number.isSafeInteger(offset) && offset >= 0) {
        this.e2eChainOffsets[subChainId] = offset;
      }
    });
  }

  /** Buffers the identity-checked slices the accepted join RPC returned: authoritative for the initial verification cursor, and may hold only Telegram's retained tail. */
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

  /** Moves attached cursors forward after a join retry re-anchors the worker on a newer tip; older buffered blocks belong to the abandoned proposal. */
  public advanceE2eChainOffsets(offsets: Partial<{0: number; 1: number}>): void {
    ([0, 1] as const).forEach((subChainId) => {
      const offset = offsets[subChainId];
      if(typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < this.e2eChainOffsets[subChainId]) return;
      this.e2eChainOffsets[subChainId] = offset;
      const pending = this.e2eChainPending[subChainId];
      for(const pendingOffset of pending.keys()) {
        if(pendingOffset < offset) pending.delete(pendingOffset);
      }
    });
  }

  // The one member-set change detector for the worker `status` listener and activation: a string-key diff avoids re-polling on
  // unrelated status churn. A change re-syncs the SFU roster and re-arms unmapped-SSRC resolutions parked for exactly this.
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

  // `prevConferenceMembers` is the last member set synced; the periodic timer backstops changes the blockchain doesn't surface
  // promptly (e.g. an ungraceful disconnect the SFU drops before a removal block lands).
  private prevConferenceMembers = '';
  private conferenceParticipantsInterval: ReturnType<typeof setInterval> | undefined;
  private refreshingConferenceParticipants = false;
  private selfParticipantHydrationRequested = false;
  private incompleteRosterPolls = 0;
  private consecutiveCallInvalid = 0;
  // A newer height invalidates the queued commit/reveal broadcasts of the old round.
  private verificationRoundHeight: number | undefined;

  // Authenticated e2e members a COMPLETE SFU roster doesn't list. They hold the current shared key, so they must be shown, and
  // the protocol requires removing them and rotating the key (`only_left`); see conferenceMembership.ts. Client-side synthetic
  // participants: never saved to the manager cache, never dispatched as `group_call_participant`, `source: 0`.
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
  private failedE2eTransform = false;
  // Recovery triggers can arrive concurrently from the worker, chain polling,
  // roster refresh, pruning and verification broadcast. Request one
  // controller-owned rejoin and stop this instance's traffic immediately.
  private conferenceRecoveryDispatched = false;

  // Both conference pollers bail SILENTLY when the cached `groupCall` is missing/discarded (getGroupCallInput throws): media
  // keeps flowing but unmutes/joins are no longer learned, so an unmuted participant is seen but not heard (their SSRC never
  // enters the e2e recv map). These track when each poller last REACHED the server; the watchdog re-hydrates `groupCall` and
  // re-kicks them when either goes stale.
  private lastChainPollAt = 0;
  private lastParticipantsRefreshAt = 0;
  private lastPollBailReason = '';
  private e2eWatchdogInterval: ReturnType<typeof setInterval> | undefined;
  private recoveringConferenceSync = false;
  private conferenceSyncRecoveryStartedAt = 0;
  private unproductiveSyncRecoveries = 0;
  private reportedBugAt: Map<string, number> = new Map();

  private startE2eChainPolling(): void {
    if(this.e2eChainPollInterval) return;
    // Seed the watchdog clocks so it grants a full stall window before the first poll lands (invitee/slug joins hydrate lazily).
    this.lastChainPollAt = this.lastParticipantsRefreshAt = performance.now();
    const tick = (): void => { void this.pollE2eChain(); };
    tick();
    // 1500ms balances emoji-verification latency (commit/reveal needs both peers' broadcasts) against load.
    this.e2eChainPollInterval = setInterval(tick, E2E_CHAIN_POLL_INTERVAL_MS);

    // Backstop SFU participant poll for roster changes with no chain delta; 5s matches the official Android conference poll.
    if(!this.conferenceParticipantsInterval) {
      this.conferenceParticipantsInterval = setInterval(() => {
        void this.refreshConferenceParticipants();
      }, 5000);
    }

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
    const rejoin = this.conferenceRejoin;
    if(!rejoin) return Promise.resolve();
    // * the last row said we may not speak: the button raises a hand there, and nothing unmutes
    if(kind === 'muted' && rejoin.muted && this.participant && !this.participant.pFlags.can_self_unmute) {
      return Promise.resolve();
    }

    rejoin[kind] = !rejoin[kind];
    this.dispatchEvent('state', this.state);
    this.checkRejoinMedia();
    return Promise.resolve();
  }

  private checkRejoinMedia(): void {
    const rejoin = this.conferenceRejoin;
    if(!rejoin) return;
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

  // No-op for legacy voice chats and while closed; guards overlapping runs and a torn-down call.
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
        // Skipping reconciliation on a truncated roster is safe, but exactly what a backend hiding a chain participant wants (no
        // disclosure, no only_left rekey): a roster that never completes is reported, repeatedly.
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
   * Compares authenticated e2e membership with the complete SFU roster. The chain is the access list: anyone on it but off the
   * roster is (a) surfaced at once and (b) scheduled for `only_left` removal, which rotates the key away. Only (b) leaves the
   * user blind when removal is refused; only (a) shares the key forever.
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

    // Rebuilding the map drops anyone who reappeared on the roster, so a member who flaps starts their window over.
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

    // Publish BEFORE the grace window: an identity with call access is shown the moment it's known, and stays until the removal
    // AND its rotated key are accepted (this recomputes off group_state, so the row clears itself).
    this.updateMembersWithAccess(true);

    if(!prunable.length || this.pruningConferenceMembers) return;
    if(this.lastPruneAttemptAt !== undefined &&
       now - this.lastPruneAttemptAt < CONFERENCE_PRUNE_RETRY_MS) return;

    // Detached on purpose: this runs inside the roster poller's `refreshingConferenceParticipants` guard, and a removal RPC that
    // never settles would wedge the roster refresh for the rest of the call; `pruningConferenceMembers` guards overlap instead.
    void this.pruneConferenceMembers(prunable);
  }

  /**
   * Chain members shown as having the call's key without being in it: every one no row of the list accounts for, as tdesktop
   * shows them (setupWithAccessUsers), whether or not the server ever completes its list. That is a member the last complete
   * roster left out (whom the removal is for), and one with no row whom a roster fetch had the chance to list (a `left` row, a
   * list that never completes, an error answer); once no fetch has come back for a stall window, anyone without a row. A member
   * who joined after the last fetch went out isn't counted yet. `reassert`: tell the list again even if nothing changed.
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

  private publishMembersWithAccess(userIds: bigint[], reassert?: boolean): void {
    const next = new Map<PeerId, GroupCallParticipant>();
    for(const userId of userIds) {
      const peerId = conferenceUserIdToPeerId(userId);
      // validateGroupState rejects non-positive user_ids, so this never fires on a validated chain; the row list would read 0 as
      // ourselves and a negative id as a chat, naming the wrong key holder. Report instead of rendering; the identity still goes
      // through the exact-id removal.
      if(peerId === NULL_PEER_ID || !peerId.isUser()) {
        this.reportConferenceBug(
          'an e2e member id cannot be shown as a user — it would render as ourselves or as a chat',
          {peerId, userIds: userIds.map(String)}
        );
        continue;
      }

      // The roster list is keyed by PeerId, so two chain ids rounding to the same one (only above 2^53, see
      // conferenceMembership.ts) can be only ONE row; removal covers both (exact ids). Real ids are nowhere near that range, so
      // the server is feeding ids no real account has: say so.
      if(next.has(peerId)) {
        this.reportConferenceBug(
          'two e2e members share one displayed peer — one of them cannot be shown',
          {peerId, userIds: userIds.map(String)}
        );
        continue;
      }

      next.set(peerId, this.membersWithAccess.get(peerId) ?? this.makeMemberWithAccess(userId));
    }

    const previous = [...this.membersWithAccess.keys()];
    const unchanged = next.size === previous.length && previous.every((peerId) => next.has(peerId));

    if(unchanged && (!next.size || !reassert)) {
      return;
    }

    this.membersWithAccess = next;
    if(!unchanged && [...next.keys(), ...previous].some((peerId) => this.pendingInvites.has(peerId))) {
      this.dispatchEvent('pendingInvites');
    }
    if(next.size && !unchanged) {
      this.log.warn(
        'conference: e2e members no row of the call accounts for —', [...next.keys()],
        '— they hold the current call key; showing them'
      );
    }

    // Re-assert on every poll even when the set is identical: the disclosure is a security claim, and anything that drops one of
    // these rows (a `left` push racing the roster, a list rebuild) would otherwise never be undone.
    this.dispatchEvent('membersWithAccess', {current: [...next.keys()], previous, reassert: unchanged});
  }

  // Chain-only members render through the real participant row widget (as tdesktop updateStateWithAccess) in a minimal shape:
  // `date: 0` parks them below everyone connected in the descending sort.
  private makeMemberWithAccess(userId: bigint): GroupCallParticipant {
    return {
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: userId.toString()},
      pFlags: {muted: true, can_self_unmute: true},
      source: 0,
      date: 0
    };
  }

  // The block carries the trimmed group_state and a fresh shared key addressed only to the survivors.
  private async pruneConferenceMembers(userIds: bigint[]): Promise<void> {
    const input = this.toInputGroupCall();
    // Re-check here, not just at the call site: this runs detached, so a throw escapes as an unhandled rejection.
    if(!input || !this.e2e) return;

    this.pruningConferenceMembers = true;
    this.lastPruneAttemptAt = performance.now();
    let ids = userIds.map(String);
    try {
      // The worker reads state only when this request reaches its serialized queue, after any queued applyBlock; it returns the
      // exact identities the block represents so RPC ids and key rotation can't describe different deltas.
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

      // The chain moved between build and submit (someone joined, or another client pruned first): benign, the next pass rebuilds.
      if(type === 'CONF_WRITE_CHAIN_INVALID' || type === 'BLOCK_INVALID') {
        this.log('conference: removal raced the chain, retrying next pass —', type);
      } else {
        this.log.error('conference: removal failed', err);
      }

      // Persistent refusal while the identity keeps holding the key is what a hostile relay looks like: leave a trace.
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
   * The creator removing someone (tdesktop kickParticipantSure): drops them from the e2e state and hands a fresh key to everyone
   * else; `kick` keeps the invite link from letting them back in.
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
      // The chain moved between building and sending (someone joined, or stale-member pruning wrote first): ours builds on it once the next poll brings it in.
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

  public isMemberWithAccess(peerId: PeerId): boolean {
    return this.membersWithAccess.has(peerId);
  }

  private async pollE2eChain(): Promise<void> {
    if(!this.e2e || this.conferenceRecoveryDispatched) return;
    // Lazy-hydrate `groupCall` for invitee paths: the join response's updateGroupCall (real id+access_hash) is cached by the
    // manager, but the instance's own reference wasn't set during joinConferenceCommon.
    if(!this.groupCall) {
      const cached = await this.managers.appGroupCallsManager
      .getGroupCall(this.id)
      .catch((): undefined => undefined);
      if(cached && cached._ === 'groupCall') {
        this.groupCall = cached;
        // The hydration fires no event and the topbar/popup first rendered off an undefined ref (count fallback "1"): nudge a
        // re-render or the count stays frozen.
        this.dispatchEvent('state', this.state);
      }
    }
    const input = this.toInputGroupCall();
    if(!input) {
      this.notePollBail(this.groupCall ? 'groupCall discarded' : 'groupCall missing');
      return;
    }
    this.notePollBail('');
    // Poll both subchains in parallel. Outcomes: 'matched' (a cursor-bound slice was validated and delivered); 'bare' (an answer
    // without a chain update, an empty-mailbox shape tdlib/tdesktop accept as healthy; deriving a stall from it would churn the
    // watchdog forever); 'failed' (error, ambiguous container, or a slice failing validation such as a cursor gap, which the
    // watchdog must keep seeing as a stall so it can re-anchor via a full rejoin).
    const outcomes = await Promise.all([0, 1].map(async(sub): Promise<'matched' | 'bare' | 'failed'> => {
      const subChainId = sub as 0 | 1;
      try {
        // Bind the response to the cursor sent with this request: a push can advance the live cursor mid-flight, and validating
        // against it would reject a sound response or accept a batch that never answered.
        const requestedOffset = this.e2eChainOffsets[subChainId];
        const updates = await this.managers.appCallsManager.getGroupCallChainBlocks(
          input,
          subChainId,
          requestedOffset,
          // limit must be > 0 (the server picks no default); a window big enough to catch a backlog after a brief disconnect.
          16
        );
        const chainUpdate = findGroupCallChainUpdate(updates, subChainId, input);
        if(!chainUpdate) {
          // Keep ordinary update side effects either way. A bare answer still proves reachability and call recognition, but one
          // carrying this subchain's update for a DIFFERENT call identity is not ours to trust and must not feed the liveness clock.
          await this.managers.apiUpdatesManager.processUpdateMessage(updates);
          this.log.warn('pollE2eChain: response had no matching update for subchain', subChainId);
          const hasForeignChainUpdate = getUpdatesList(updates).some((update) => {
            return update._ === 'updateGroupCallChainBlocks' && update.sub_chain_id === subChainId;
          });
          return hasForeignChainUpdate ? 'failed' : 'bare';
        }

        // A poll has one cursor and so one authoritative slice: reject an ambiguous container before the ordinary pipeline can
        // echo a second, unvalidated update back through the push listener.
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
          // Not through the ordinary Updates pipeline: AppCallsManager would echo the rejected slice back as a push, bypassing the
          // request-bound validation below.
          this.log.warn('pollE2eChain: rejected malformed response for subchain', subChainId);
          return 'failed';
        }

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
        this.log.warn('pollE2eChain: subchain', subChainId, err);
        this.noteConferenceApiResult(err);
        return 'failed';
      }
    }));
    // Liveness needs BOTH subchains answered without an error or rejected slice. A 'bare' answer counts: reference clients derive
    // no stall signal from the echo's shape, and doing so kept the watchdog recovering every few seconds.
    if(outcomes.every((outcome) => outcome !== 'failed')) this.lastChainPollAt = performance.now();
  }

  /**
   * Registers the outcome of a conference API call. GROUPCALL_INVALID means the server doesn't recognise this call FOR US
   * (removed, or ended). Swallowing it kept media flowing while the client stopped learning who is in the call, and the
   * fail-closed recv transform dropped anything started after that; continuing would also show an encrypted-call UI whose access
   * list we can't verify. Surface it and leave.
   */
  private noteConferenceApiResult(err?: unknown): void {
    // * a request of a call whose checks have stopped (a rejoin's replacement judges the call now)
    if(this.conferenceRecoveryDispatched) return;
    const type = (err as ApiError)?.type as string | undefined;
    if(type !== 'GROUPCALL_INVALID') {
      // Any answer that isn't "this call is not yours" clears the streak, network failures included (the pollers retry through them).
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

  // Logs once when the chain poll starts or stops being unable to reach the server, not every tick.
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

  // Deduped diagnostic for the "can't hear someone / had to re-join" class of conference bug, kept in the logger for exported logs.
  private reportConferenceBug(reason: string, details: Record<string, unknown>): void {
    const monotonicNow = performance.now();
    const lastReportedAt = this.reportedBugAt.get(reason);
    if(lastReportedAt !== undefined && monotonicNow - lastReportedAt < 60000) return;
    this.reportedBugAt.set(reason, monotonicNow);

    const payload = {reason, at: new Date().toISOString(), callId: String(this.id), ...details};
    this.log.error('CONFERENCE BUG —', reason, payload);
  }

  // Public surface for the controller's media-transport watchdog: ICE reached `connected` but the RTCPeerConnection never did
  // (DTLS didn't complete), so no media flows.
  public reportMediaTransportStall(details: Record<string, unknown>): void {
    this.reportConferenceBug('media transport stalled — ICE connected but DTLS did not complete (no audio/video)', details);
  }

  // Re-hydrates `groupCall` (what both pollers silently bail on) and re-kicks them; re-seeds the manager cache from our copy
  // first, because once the manager loses the call getGroupCallInput throws and getGroupCallFull can't bootstrap. Guarded against overlap.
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

      await Promise.all([this.pollE2eChain(), this.refreshConferenceParticipants()]);

      // A local re-hydrate can't fix everything (a chain cursor the server compacted past, a roster it refuses to serve): after a
      // few unproductive rounds stop looping and rebuild the call.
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
          // A status event can discard this stale item while the request is in flight: don't shift the newer round that replaced it.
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

  // Serialises application after each subchain's indexed buffer restored a contiguous prefix; push and poll can arrive in either
  // order, and next_offset is the authoritative index after the last block of a batch.
  private e2eDeliveryQueue = createSerializedQueue();
  private chainBlocksListener: ((payload: {callId: GroupCallId; subChainId: number; blocks: Uint8Array[]; nextOffset: number}) => void) | undefined;
  private encryptedMessageListener: ((payload: BroadcastEvents['group_call_encrypted_message']) => void) | undefined;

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
      // The verification broadcast chain is an append-only mailbox, not the main blockchain: Telegram may compact old broadcasts
      // and answer the first offset=0 poll with the retained tail, so `next_offset` can far exceed `blocks.length`. Official
      // clients anchor it at `next_offset - blocks.length`; rejecting it leaves commit/reveal pending forever. Main-chain gaps and
      // later verification gaps stay rejected.
      const isInitialVerificationTail =
        subChainId === 1 &&
        requestedOffset === 0 &&
        this.e2eChainOffsets[1] === 0 &&
        firstOffset > 0;
      // A push can advance the live cursor mid-flight; the response stays usable when its retained slice covers that cursor (only
      // the unseen suffix is applied; TDLib's `next_offset - current_offset <= blocks.size()`) and doesn't end before the cursor
      // it was requested for.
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
      // A push with no data cannot legitimately move or rewind the cursor (exact empty polls pass their captured requestedOffset).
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
            // Consumed all the same: the cursor MUST move past it, or the refused broadcast is re-delivered every poll and queues
            // every later commit/reveal behind it.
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
        // Keep this index queued and the cursor in place: advancing would skip the block for good. A main-chain failure while the
        // post-accept gate opens is fatal: reject the join transaction synchronously so it owns the one rollback instead of
        // racing a worker-event leave.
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

  // Attach a recv transform to ONE receiver before the codec produces a frame, or Chrome silently bypasses it (createEncodedStreams
  // throws "Too late"). Used by the pre-emptive addTransceiver path in groupCallsController.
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
   * Fallback for a receiver that got no transform at transceiver creation (see onParticipantUpdate). Best-effort ONLY: Chrome
   * binds the decoder before `track` fires and silently bypasses a later transform, so media the relay puts on an unsignalled
   * SSRC could reach the decoder unauthenticated. That is unobservable from here, so make it loud.
   */
  public attachE2eRecvTransformLate(receiver: RTCRtpReceiver, kind: 'audio' | 'video'): void {
    if(!this.e2e || (receiver as any).transform) return;

    // A late transform can't establish the badge's authentication claim: stop the track synchronously, then take the fail-closed
    // instance path.
    receiver.track?.stop();
    this.failE2eTransform(
      'recv',
      new Error(`inbound ${kind} track appeared before its e2e transform was attached`)
    );
  }

  // A conference whose media path lacks our transforms isn't end-to-end encrypted whatever the badge says (plaintext out,
  // unauthenticated in), so an attach failure ends the call instead of downgrading it. Leave (not discard): only our client
  // can't secure its media. Deferred a microtask because this fires inside the sender/transceiver setup loop, which must not be
  // torn down under it.
  private failE2eTransform(direction: 'send' | 'recv', err: unknown): void {
    this.log.error(`attachE2e${direction === 'send' ? 'Send' : 'Recv'}Transform`, err);
    this.reportConferenceBug(
      'end-to-end encryption could not be attached to the media path — leaving the call',
      {direction, error: (err as Error)?.message || String(err)}
    );
    // Attach runs per sender/receiver, so one broken environment fails many times: tear down once.
    if(this.failedE2eTransform) return;
    this.failedE2eTransform = true;
    queueMicrotask(() => this.hangUpAfterFatalFailure());
  }

  // Attach a send transform to ONE sender from the streamManager's `onSenderCreated` hook: between addTransceiver and
  // replaceTrack, the only window where Chrome accepts it without silently dropping frames.
  public attachE2eSendTransform(
    sender: RTCRtpSender,
    kind: 'audio' | 'video',
    channelId = 0,
    opusDred = false
  ): void {
    if(!this.e2e || (sender as any).transform) return;
    try {
      sender.transform = this.e2e.newRtcScriptTransform({direction: 'send', channelId, kind, opusDred: opusDred && kind === 'audio'});
    } catch(err) {
      this.failE2eTransform('send', err);
    }
  }

  // `sync = false` lets registerE2eUserSsrcGroup batch a source group into ONE worker sync: a sync serializes the ENTIRE table
  // into the worker's rpc queue (behind crypto ops), so per-source syncs made one camera participant ~8 full-table posts at join.
  public registerE2eUserSsrc(userId: bigint, ssrc: number, sync = true): boolean {
    const normalized = fromTelegramSource(ssrc);
    const current = this.e2eUserBySsrc.get(normalized);
    if(current === userId) return true;

    // Only NEW keys are capped, before anything is mutated: a rebind can't grow the map, and capping it would abandon the update
    // half-applied (peerId moved, map not written), the two-structures-disagree state the rebind below prevents.
    if(current === undefined && this.e2eUserBySsrc.size >= MAX_E2E_SSRC_ENTRIES) {
      // Reclaim dead mappings before refusing a new one, or a long call that churns sources wedges at the ceiling.
      this.sweepE2eSsrcs();
    }

    if(current === undefined && this.e2eUserBySsrc.size >= MAX_E2E_SSRC_ENTRIES) {
      this.reportConferenceBug(
        'the call server announced more media streams than this call can hold',
        {ssrc: normalized, size: this.e2eUserBySsrc.size}
      );
      return false;
    }

    // Two structures are built from this untrusted input and must never disagree: this map picks the Ed25519 key that verifies a
    // frame, the ConferenceEntry's peerId picks whose tile renders it. A server pointing a second participant at a live SSRC would
    // render X's authentic media under Y's name. Move both together.
    // before the entry follows: what the worker is told then (setEntryOwner) is the map with it
    this.e2eUserBySsrc.set(normalized, userId);
    if(current !== undefined) {
      // Look the entry up by the RAW source: `entriesBySource` is keyed by the signed int32 Telegram sends, this map unsigned;
      // normalising first missed every source with the high bit set.
      const entry = this.description?.getEntryBySource(ssrc);
      if(entry) {
        this.setEntryOwner(entry, conferenceUserIdToPeerId(userId));
      }

      // The previous owner's remembered sources (mergeE2eParticipantSsrcs) are a third view of the same rows: left there, the
      // source would go back to them (frames verified with the new owner's key shown as theirs) and their `left` would take the new
      // owner's stream down. A stream it headed goes from them as a whole (other layers and retransmissions too) unless another
      // stream of theirs still names them.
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

      // Reassigning a live SSRC isn't something an honest SFU does: leave a breadcrumb.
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
    this.description?.setEntryPeerId(entry, peerId);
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

  // Reserve every primary/SIM/FID source of one announced media entry before its ConferenceEntry, transceiver and transform exist:
  // a per-source check could accept half a simulcast group at the ceiling, leaving a decoder whose RTX/layer frames can never
  // authenticate.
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

    // One m-line per (primary SSRC, media kind): the kind in the key keeps the lifetime cap honest when the SFU reuses an
    // inactive audio SSRC for video.
    const allocationKey = normalizedPrimary * 2 + (ssrc.type === 'video' ? 1 : 0);
    if(!exactEntry && !this.e2eAllocatedRecvEntries.has(allocationKey) &&
      this.e2eAllocatedRecvEntries.size >= MAX_E2E_SSRC_ENTRIES) {
      this.reportConferenceBug(
        'the call server exhausted the conference media allocation limit',
        {ssrc: normalizedPrimary, allocations: this.e2eAllocatedRecvEntries.size}
      );
      return false;
    }

    let changed = false;
    try {
      for(const source of sources) {
        const before = this.e2eUserBySsrc.get(fromTelegramSource(source));
        if(!this.registerE2eUserSsrc(userId, source, false)) return false;
        if(before !== userId) changed = true;
      }
    // A later source may fail after earlier ones changed the host map. Publish those changes so the worker's map stays in sync.
    } finally {
      if(changed) this.syncSsrcMapToWorker();
    }
    if(!exactEntry) this.e2eAllocatedRecvEntries.add(allocationKey);
    return true;
  }

  // Drops mappings belonging to no participant we know. Runs only when the table is under pressure and against the UNION of every
  // participant's sources, so one stale update can't un-map a live stream: over-eager pruning costs silence for the rest of the
  // call, a delayed one a few map entries.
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

  // Does this SSRC belong to a participant the roster told us about? Separates "we failed to map a real participant" from "the
  // relay sends media from someone not in the call" (correctly dropped); checks the per-participant source lists, since the key
  // map is what's suspected incomplete.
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
      // A sustained diagnostic can arrive after the one-shot state was released: count the earlier lookup so it schedules exactly
      // the one permitted retry.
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

      // A sustained signal received during the first request is the permission for one immediate retry, consumed only when the
      // second attempt is selected.
      if(state.attempts > 0) state.retry = false;
      ++state.attempts;
      sources.push(source);
      if(sources.length >= GROUP_CALL_PARTICIPANTS_LOAD_LIMIT) break;
    }
    if(!sources.length) return;

    const generation = this.lifecycleGeneration;
    const callId = this.id;
    // Sources whose row WAS returned but whose user isn't in the e2e group_state yet (block still in flight): burning the attempt
    // budget on this deterministic miss wrote real participants off, so park them for the membership-change kick.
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
        // The ordinary roster path may have resolved this source while the targeted RPC was in flight: that newer binding wins.
        if(requestedSourceWasMapped()) continue;
        await this.managers.appGroupCallsManager.saveApiParticipant(callId, participant);
        if(generation !== this.lifecycleGeneration || !this.e2e || !this.e2eActive || this.isClosing) return;
        if(requestedSourceWasMapped()) continue;
        // Manager events normally route this row back through the controller: apply it directly only if that event hasn't
        // installed the mapping by the time the proxy resolves, so the first frame doesn't depend on cross-worker event timing.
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
            // The server names an owner for this source and only their chain block hasn't applied locally: park until the
            // group_state gains members instead of writing the stream off.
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
            // A first-sighting miss with no sustained signal is complete. Keep no tombstone, or one-frame foreign SSRCs fill the
            // bounded table and block resolution of later real streams.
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

  private syncSsrcMapToWorker(): Promise<void> {
    if(!this.e2e) return Promise.resolve();
    const entries: Array<[number, bigint]> = [];
    for(const [ssrc, userId] of this.e2eUserBySsrc) entries.push([ssrc, userId]);
    return this.e2e.setSsrcUsers(entries).catch((err) => {
      this.log.warn('syncSsrcMapToWorker failed', err);
    });
  }

  // Returns undefined for discarded calls (no access_hash).
  public toInputGroupCall(): InputGroupCall | undefined {
    const c = this.groupCall;
    if(!c || c._ === 'groupCallDiscarded') return undefined;
    return groupCallToInput(c);
  }

  get connectionState() {
    // Optional: `connections.main` exists only from createConnectionInstance, but the pollers start earlier (attachE2e; worker.init's
    // first `status` → roster refresh). Undefined reads as "not closed" and as CONNECTING in `state`, which is what that window is.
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
      // Conference invitee paths may reach `connected` before our self-participant update arrives: what we send says it until then.
      if(!participant) {
        return this.isMicrophoneMuted ? GROUP_CALL_STATE.MUTED : GROUP_CALL_STATE.UNMUTED;
      }
      if(!participant.pFlags.can_self_unmute) {
        return GROUP_CALL_STATE.MUTED_BY_ADMIN;
      }

      // Claim UNMUTED only if the capture track is really live: our participant row is server-supplied and `saveApiParticipant`
      // replaces it wholesale, so a `left` row for our peer dropped `muted: true` and showed an open microphone on a disabled
      // track. The track is the truth.
      return this.isMuted ? GROUP_CALL_STATE.MUTED : GROUP_CALL_STATE.UNMUTED;
    }
  }

  // Whether our audio is actually captured and sent (`setMuted` toggles `track.enabled`); no track is not "transmitting".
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

  // The browser ends a capture on its own when the camera is unplugged or its permission revoked. `stopTrack` dispatches the same
  // `ended` for our own stops and swaps: `cameraTrack` is another track, or none, by then.
  private observeCameraTrack(track: MediaStreamTrack): void {
    this.cameraTrack = track;
    track.addEventListener('ended', () => {
      if(this.cameraTrack !== track || !this.isMediaRuntimeReady) return;
      void this.stopVideoSharing().catch((err) => this.log.error('stop camera after capture ended', err));
    }, {once: true});
  }

  get participants() {
    return this.managers.appGroupCallsManager.getCachedParticipants(this.id);
  }

  get isSharingScreen() {
    return !!this.connections.presentation;
  }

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

    // A `min` row arrives already merged with what we knew (saveApiParticipant → keepPersonalFieldsFromCachedParticipant keeps our
    // muted_by_you and volume, taking the row's volume only when an admin set it, which must apply).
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
  public get streamManager(): StreamManager | undefined {
    return this.connections.main?.streamManager;
  }

  public get description(): localConferenceDescription | undefined {
    return this.connections.main?.description;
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
   * What a row of the list shows for `peerId`. We're listed from the start (tdesktop applyMeInCallLocally): a conference takes our
   * row only from a roster carrying this connection's source, ~5 s after joining, so until then it's a stand-in, never saved nor
   * dispatched (the self-source check in onParticipantUpdate never sees it). It stays for as long as we're in the call (tdesktop
   * isMe): a `left` row about our peer that isn't about this connection only drops the cached row.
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

    // * a conference may be entered with the microphone open, and there is nothing to edit on the server for some
    // * seconds: the sound stops at once, the server hears of it from onParticipantUpdate
    if(!this.participant && (this.mutedBeforeListed || !this.isMicrophoneMuted)) {
      this.mutedBeforeListed = !this.mutedBeforeListed;
      this.setMuted(this.mutedBeforeListed);
      this.dispatchEvent('state', this.state);
      return Promise.resolve();
    }

    return this.requestAudioSource(true).then(() => {
      // Decide from the capture-backed state, not participant.pFlags: a delayed/minimal self row can claim "unmuted" while the track
      // is disabled, and inverting pFlags would send another mute and block the user from opening their microphone.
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
    if(!participant) {
      return;
    }
    await this.editParticipant(participant, {muted});
  }

  private async changeSelfMuted(muted?: boolean): Promise<void> {
    const participant = await this.getParticipantByPeerId(NULL_PEER_ID);
    if(!participant) {
      return;
    }
    if(participant.pFlags.can_self_unmute) {
      muted = muted === undefined ? !participant.pFlags.muted : muted;
    }

    if(muted === undefined) {
      await this.editParticipant(participant, {muted});
      return;
    }

    // Muting is safety-sensitive: cut capture before the worker/RPC roundtrip. Unmuting keeps every track disabled until
    // editGroupCallParticipant accepts; worker update processing is non-optimistic here, so a revision change mid-RPC proves a
    // newer server row arrived and must win over a rejection rollback.
    const participantRevision = this.selfParticipantRevision;
    const previousPFlags = {...participant.pFlags};
    if(muted) {
      this.pendingUnmuteIntentAt = undefined;
      this.setMuted(true);
      this.dispatchEvent('state', this.state);
    }

    try {
      await this.editParticipant(participant, {muted}, false);
      // With no self row landed during the RPC, trust `participant` (editParticipant applied the accepted pFlags). Otherwise the
      // newest row wins so a newer admin mute stays fail-closed; a stale "muted" echo computed before our acceptance is covered by
      // the armed intent below.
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
      // A failed microphone mutation stays locally fail-closed: a rejected unmute or a late thin participant row must not open
      // capture tracks.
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
  public getParticipantVideoSource(participant: GroupCallParticipant, type: 'video' | 'presentation'): GroupCallOutputSource | undefined {
    if(participant.pFlags.self) {
      const connectionType: GroupCallConnectionType = type === 'video' ? 'main' : 'presentation';
      return connectionType;
    }

    return participant[type]?.source_groups?.[0]?.sources?.[0];
  }

  /**
   * Keeps pins in step with what a roster row says the participant sends: a fresh screencast is pinned once, one the row no
   * longer carries is unpinned. (Following `onParticipantUpdate`'s media bookkeeping failed: a conference never prunes it, see
   * `mergeE2eParticipantSsrcs`, so a stopped screencast kept a black stage.)
   */
  public syncParticipantPins(participant: GroupCallParticipant) {
    const peerId = getPeerId(participant.peer);
    const types = ['video', 'presentation'] as const;
    const sources = participant.pFlags.left ? [] : types
    .filter((type) => participant[type])
    .map((type) => this.getParticipantVideoSource(participant, type))
    .filter((source): source is GroupCallOutputSource => source !== undefined);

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
    if(source === undefined) return;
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
      // Joined with the camera on (createMainStreamManager): it never went through addInputVideoStream, so our tile had no element.
      const videoTrack = inputStream.getVideoTracks()[0];
      if(videoTrack) this.observeCameraTrack(videoTrack);
      if(videoTrack && !this.getElement('main')) {
        this.saveInputVideoStream(inputStream, 'main');
      }
    }
    return connection;
  }

  /**
   * Transport rejoin of the main connection (groupCallsController.rejoinGroupCall): forgets what was bound to the old description
   * so the replacement rebuilds it from the roster, and remembers our current source as a previous one. Returns the connection
   * being replaced; the caller closes it only after the replacement is `connections.main`, since a closed main connection reads
   * as CLOSED and tears the instance down.
   */
  public prepareMainConnectionRejoin(): GroupCallConnectionInstance | undefined {
    const previous = this.connections.main;
    const source = previous?.sources.audio?.source;
    if(source !== undefined) {
      this.previousOwnAudioSources.add(source);
    }

    // The old connection's receivers die with it; the replacement's tracks get fresh elements.
    this.releaseRemovedEntries(previous?.description?.entries ?? [], true);
    this.participantsSsrcs.clear();
    this.remoteNegotiationPending = false;
    return previous;
  }

  /**
   * Remote entries that are gone (rejected in the latest answer, or with `replaced` belonging to a connection a rejoin replaces):
   * frees the audio and video elements they played through. A replaced connection's video tiles stay registered, so the rejoined
   * stream reaches the ones still on screen.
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

    // A failed initial negotiation can follow an accepted phone.joinGroupCall (presentation source) and precede the answer SDP, and
    // stopScreenSharing may have detached the connection meanwhile: re-check acceptance on the later rollback and compensate
    // exactly once even though the connection is no longer current.
    if(leaveServer) await this.leavePresentationConnection(connectionInstance);
  }

  /** The main connection is being rejoined: presentation self-recovery pauses until finishMainRejoin, or a presentation joined meanwhile could land on the participant the main join replaces and be wiped. */
  public beginMainRejoin() {
    this.mainRejoining = true;
    ++this.mainJoinGeneration;
  }

  /** After a main rejoin, waits out any presentation recovery that started before it (it may have joined the old participant) and rebuilds the presentation on the new join. */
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

    // Rebuild only the missing presentation transport: reopening getDisplayMedia would show a second picker and discard a healthy track.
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
      // A main rejoin started meanwhile and broke (or will wipe) this join: keep the capture and the presentation slot, and let
      // finishMainRejoin rebuild it rather than end screen sharing over a blip the call survives.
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
      if(track === this.cameraTrack) this.cameraTrack = undefined;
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

      // Staleness first: a generation bumped while the picker was open (stop, admin mute, hangUp) must surface as cancellation.
      if(generation !== this.screenSharingGeneration) {
        throw new Error('Screen sharing request was cancelled before media became ready');
      }
      this.assertMediaRuntimeReady();
      await this.drainPendingPresentationLeaves();
      stream ??= await getScreenStream(getGroupScreenConstraints());
      // The picker can stay open for seconds and hangUp() has already walked this.connections without the (not yet existing)
      // presentation connection: building it now would leave the capture live forever, so release and bail.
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
      // The failure may precede addInputVideoStream, so closing the still-empty StreamManager can't release the capture.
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
    // Acquire OUTSIDE the presentation transition tail: getDisplayMedia blocks until the user acts on the picker, and everything
    // queued behind it (stopScreenSharing, hence the hangUp/recovery cleanup that awaits the tail) would freeze for as long.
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
    // Detach synchronously so UI/capture state flips at once, but serialize the source-less leave RPC behind any in-flight
    // join/recovery: a late leave for an old source must finish before a new presentation joins, or leaveGroupCallPresentation
    // would tear down the new one.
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
      // The call can be hung up during the `getUserMedia` window; cleanup() already ran streamManager.stop(), so adding this stream
      // would leak the camera: release it instead.
      if(generation !== this.videoSharingGeneration || !this.isMediaRuntimeReady) {
        throw new Error('Camera request completed after conference media stopped being ready');
      }
      const videoTrack = stream.getVideoTracks()[0];
      if(!videoTrack) throw new Error('Camera capture did not provide a video track');
      connectionInstance = this.connections.main;
      if(!connectionInstance) {
        throw new Error('Camera sharing requires an active main connection');
      }
      this.observeCameraTrack(videoTrack);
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

      // An admin mute/user stop can land while the participant RPC is in flight and the start RPC may still be accepted after it:
      // publish a final stopped state and remove the sender again before reporting cancellation.
      if(generation !== this.videoSharingGeneration ||
         !this.isMediaRuntimeReady ||
         !this.participant.pFlags.can_self_unmute) {
        const cancellationError = new Error('Camera sharing was cancelled while publishing participant state');
        try {
          // An admin mute already owns a retrying stop transaction: await that compensation instead of publishing a duplicate.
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
    // StreamManager may have let go of a track that ended on its own by now; its sender still has to be cleared.
    const track = connectionInstance?.streamManager.inputStream.getVideoTracks()[0] ?? this.cameraTrack;
    const shouldPublishStopped = forceParticipantUpdate || !!track || !!this.participant?.video;
    if(!shouldPublishStopped) {
      return;
    }

    // `stopTrack` only flips `readyState`; the StreamItem stays in `streamManager` until the async `ended` listener fires. Remove
    // it synchronously so `isSharingVideo` flips at once (a fast follow-up toggle would otherwise call stopVideoSharing again) and
    // `appendToConference` clears the sender (`findIndex` → -1) instead of replacing it with the stopped track (a frozen frame
    // remotely). removeTrack is idempotent.
    if(connectionInstance && track) await this.removeInputTracks(connectionInstance, [track]);

    // An authoritative unmute can supersede an admin teardown while the sender replacement above is in flight, and the user may
    // have started a newer camera track by then: never let the old transaction publish `videoStopped` after it.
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

  // CallInstanceBase hook for a mid-call device swap: walks every connection we own (main + presentation) so screen sharing keeps
  // working; connections not up yet are skipped, the next negotiation picks the track up from streamManager.appendToConference.
  protected async replaceSenderTrack(
    kind: 'audio' | 'video',
    oldTrack: MediaStreamTrack,
    newTrack: MediaStreamTrack
  ): Promise<void> {
    if(kind === 'audio') this.observeInputAudioTrack(newTrack);
    else this.observeCameraTrack(newTrack);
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
      connection?.closeConnectionAndStream(!rejoin);
    }

    this.dispatchEvent('state', this.state);

    if(isDiscarded) {
      try {
        await presentationCleanup;
      } catch(err) {
        this.log.error('presentation cleanup during conference recovery failed', err);
        try {
          // Recovery replaces the main transport instead of sending a main leave, so it can't rely on that RPC to remove a stale
          // presentation source: retry the exact accepted identity, but don't strand the main recovery if that RPC stays down.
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
        d = discard || (/* this.joined ?  */this.connections.main?.sources.audio?.source ?? 0/*  : undefined */);
      } catch(err) {
        d = 0;
      }

      const [presentationResult, leaveResult] = await Promise.allSettled([
        presentationCleanup,
        this.managers.appGroupCallsManager.hangUp(this.id, d)
      ]);
      if(leaveResult.status === 'rejected') throw leaveResult.reason;
      if(presentationResult.status === 'rejected') {
        // The main leave removes every source: a presentation-specific failure is reconciled once the main RPC succeeds.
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
        // A newer authoritative self row can restore media permission while an older admin-mute cleanup waits on its RPC: the
        // retry must not later tear down camera/screen media started after that unmute.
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
      // Repeated metadata cleanup failures leave the server believing camera/presentation media is active; leaving the call is the
      // only fail-closed reconciliation that removes every source atomically.
      this.hangUpAfterFatalFailure();
    }
  }

  public tryAddTrack(options: Omit<TryAddTrackOptions, 'streamManager'>) {
    const {description} = this;
    const source = super.tryAddTrack(options);

    if(options.type === 'output') {
      const entry = description?.getEntryBySource(+source);
      if(entry) {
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

    if(participant) {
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

      const muted = options.muted;
      if(muted !== undefined) {
        if(participant.pFlags.self) {
          if(muted) {
            participant.pFlags.muted = true;
          } else if(participant.pFlags.can_self_unmute) {
            delete participant.pFlags.muted;
          }
        }
      }

      if(options.raiseHand !== undefined) {
        if(options.raiseHand) participant.raise_hand_rating = '1';
        else delete participant.raise_hand_rating;
      }

      if(isUpdatingMeInCurrentCall) {
        if(options.videoStopped !== undefined) {
          if(options.videoStopped) delete participant.video;
          else participant.video = generateSelfVideo(this.connections.main?.sources.video);
        }

        this.dispatchEvent('state', this.state);
      }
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

    // Every self edit carries a complete participant row into the worker cache: serialize them so an unrelated optimistic
    // video/hand update can't echo the in-flight mute's locally-mutated pFlags and pass as a newer authoritative mute revision.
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
    if(!connectionInstance) return;
    const {connection, description} = connectionInstance;

    const peerId = getPeerId(participant.peer);
    const hasLeft = !!participant.pFlags.left;
    const oldSsrcs = this.participantsSsrcs.get(peerId) || [];
    this.onRosterPeerChange(peerId, !hasLeft, participant.peer._ === 'peerUser' ? String(participant.peer.user_id) : undefined);

    this.syncParticipantPins(participant);

    if(participant.pFlags.self) {
      // A row about a connection other than the one we send on says nothing about it: after a transport rejoin the server still has
      // rows in flight for the previous connection, and `left` means "you were removed" only for the current source (tdesktop
      // applySelfUpdate).
      const ownSource = connectionInstance.sources.audio?.source;
      if(participant.source !== ownSource &&
        (this.previousOwnAudioSources.has(participant.source) || hasLeft)) {
        this.log('ignoring a self row of another connection', participant.source, hasLeft);
        return;
      }

      ++this.selfParticipantRevision;
      this.participant = participant;

      if(hasLeft) {
        // The server removed our current source (the SFU dropped us, or an admin did). tdesktop rejoins; the controller's rejoin
        // replaces the connection and gives up (leaving) if the server refuses again. Without a controller, fail closed: cut
        // capture synchronously, then leave. A row arriving while our own leave is tearing the connection down changes nothing.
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
          // An admin lifted our forced mute. The row still says `muted`, so we stay muted below; the cue tells the user the
          // microphone button works again (tdesktop notifyAboutAllowedToSpeak, gated on having joined like `_hadJoinedState`).
          notifyAllowedToSpeak();
        }
      }

      // A different source we never used: we joined from another device (while a rejoin has produced no new source, nothing to compare).
      if(ownSource !== undefined && ownSource !== participant.source) {
        this.hangUpAfterFatalFailure();
      }

      let mute = false;
      if(adminMediaBlocked) {
        // Include acquisitions/negotiations that haven't published a track or row yet: stop* bumps the matching generation at once,
        // so their late continuations release capture instead of starting media after the admin mute.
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
        // A server-accepted unmute lost the post-RPC check to a stale muted row (see changeSelfMuted): this consistent self row
        // confirms it. Open capture only within the intent's TTL so a long-forgotten click can't surprise-open the microphone.
        const fresh = performance.now() - this.pendingUnmuteIntentAt < UNMUTE_INTENT_TTL_MS;
        this.pendingUnmuteIntentAt = undefined;
        if(fresh) {
          this.setMuted(false);
        }
      }

      if(this.mutedBeforeListed) {
        this.mutedBeforeListed = false;
        if(!mute) {
          this.changeUserMuted(NULL_PEER_ID, true).catch((err) => this.log.error('mute before being listed failed', err));
        }
      }

      this.dispatchEvent('state', this.state);

      return;
    }

    this.updateParticipantPlayback(peerId, participant);

    let ssrcs = hasLeft ? [] : makeSsrcsFromParticipant(participant);

    // A remote row naming one of OUR send sources used to rebind that entry to the remote peer and, once the row stopped listing
    // it, set it inactive, so the next answer rejected our own audio m-line. Our send entries never belong to anyone else: drop
    // such a source before it reaches the key map, the SDP or the participant's remembered set (which the `left` pass inactivates).
    ssrcs = ssrcs.filter((ssrc) => {
      const entry = description.getEntryBySource(ssrc.source);
      if(!entry || !this.isOwnSendEntry(entry)) return true;
      this.reportConferenceBug(
        'the call server assigned our own media stream to another participant',
        {source: ssrc.source, type: ssrc.type, to: peerId}
      );
      return false;
    });

    // For e2e conferences: map every SFU SSRC of this participant to their Telegram user_id (the TdE2E user_id) so recv transforms
    // find the right Ed25519 key.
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
        // Register what this update announces, and do NOT prune the sources it omits: a row isn't a reliable statement of the peer's
        // CURRENT sources (`saveApiParticipant` overwrites the cache wholesale with no staleness check, so a roster page computed
        // before a "video on" push lands after it and omits that source), and un-mapping a live SSRC makes the recv transform drop it:
        // seen but never heard. Explicit `left` removes the accumulated set; MAX_E2E_SSRC_ENTRIES bounds adversarial churn. Capacity
        // is checked for the whole source group before the SDP loop; rejected entries allocate nothing. The row's sources are in no
        // remembered set until committed below: those of a group it has admitted are live all the same for a pressure sweep.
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
      // A conference frame can only be authenticated against a user from the e2e group state: allocate no decoders for an identity
      // that can never be installed in the worker's SSRC map.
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

    const modifiedTypes: Set<WebRTCLineType> = new Set();
    oldSsrcs.forEach((oldSsrc) => {
      const oldSource = oldSsrc.source;
      const newSsrc = ssrcs.find((ssrc) => ssrc.source === oldSource && ssrc.type === oldSsrc.type);
      if(!newSsrc) {
        // A numeric SSRC can be reused across media kinds after its old m-line goes inactive: removing an audio entry must not
        // unpin the video entry that now owns the number; removing video still retires its pin.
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
        // An entry for this SSRC already exists and may belong to someone else (the SFU recycled a source after its owner left, or
        // one participant claims another's live stream). It must follow the identity the key map uses, or the tile renders under the
        // previous owner's name while frames verify against the new owner's key: re-bind rather than inherit the stale peerId.
        if(entry.peerId !== peerId) {
          if(entry.direction !== 'inactive') {
            // Recycling an INACTIVE source is ordinary; moving a live one between participants is not something an honest SFU does.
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

      // The same bound as registerE2eUserSsrcGroup's, on the legacy SFU path, where nothing limited how many decoders one list could demand.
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

      if(ssrc.type === 'video' && ssrc.endpoint !== undefined) {
        entry.setEndpoint(ssrc.endpoint);
      }
      if(ANSWER_SERVER_OFFERS) {
        // The receiver comes from the server's offer, and its transforms with it (negotiateRemoteOffer).
        entry.setDirection('recvonly');
      } else {
        entry.createTransceiver(connection, {direction: 'recvonly'});
        // Attach the recv transform RIGHT NOW, between createTransceiver and the next negotiate() that binds the decoder: the only
        // window Chrome accepts it. Later (the connection's `track` event) it silently bypasses the transform and the decoder
        // gets encrypted frames. One transceiver per SSRC gives one decoder and one transform per remote stream, as on the legacy
        // SFU path: the server signals only SSRCs, we mint the m-lines.
        this.attachReceiveTransforms(entry);
      }

      modifiedTypes.add(entry.type);
    });

    if(modifiedTypes.size || this.remoteNegotiationPending) {
      if(modifiedTypes.has('video')) {
        connectionInstance.updateConstraints = true;
      }

      this.remoteNegotiationPending = true;
      // Firefox makes no transceiver for a roster change (its receivers come from the server's offer), so the browser never asks for
      // this negotiation: it is asked for here, and the controller negotiates on it and recovers the call if that fails.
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
