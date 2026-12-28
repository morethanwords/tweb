import getGroupCallAudioAsset from '@components/groupCall/getAudioAsset';
import {DEBUG, MOUNT_CLASS_TO} from '@config/debug';
import {IS_CHROMIUM} from '@environment/userAgent';
import EventListenerBase from '@helpers/eventListenerBase';
import noop from '@helpers/noop';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import {GroupCallParticipant, GroupCallParticipantVideo, GroupCallParticipantVideoSourceGroup} from '@layer';
import {GroupCallId, GroupCallConnectionType} from '@appManagers/appGroupCallsManager';
import {AppManagers, TabManagers} from '@lib/managers';
import {logger} from '@lib/logger';
import rootScope from '@lib/rootScope';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import type GroupCallConnectionInstance from '@lib/calls/groupCallConnectionInstance';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import createMainStreamManager from '@lib/calls/helpers/createMainStreamManager';
import {
  findGroupCallChainUpdate
} from '@lib/calls/helpers/groupCallUpdates';
import sameInputGroupCall from '@lib/calls/helpers/sameInputGroupCall';
import {isSdpSafeSourceGroups, isSdpSafeString} from '@lib/calls/helpers/sdpSafety';
import senderKind from '@lib/calls/helpers/senderKind';
import {generateSsrc} from '@lib/calls/localConferenceDescription';
import {WebRTCLineType} from '@lib/calls/sdpBuilder';
import StreamManager from '@lib/calls/streamManager';
import {Ssrc} from '@lib/calls/types';
import {toTelegramSource} from '@lib/calls/utils';
import {EncryptWorkerHost} from '@lib/calls/e2e/encryptWorkerHost';
import type {GroupParticipant} from '@lib/calls/e2e/tlTypes';
import type {InputGroupCall, Updates} from '@layer';
import {NULL_PEER_ID} from '@appManagers/constants';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import {CallAccount, captureCallAccount, getCallAccountOf} from '@lib/calls/callAccount';

const IS_MUTED = true;

// How long after ICE `connected` the full connection (which flips only once DTLS completes) may take before the media
// transport counts as stalled; DTLS normally finishes in well under a second.
const CONNECTION_ESTABLISH_TIMEOUT_MS = 10000;
// While reconnecting after having been connected, ask the server whether it still knows our source: if not, waiting cannot
// help (iOS startCheckingCallIfNeeded, tdesktop kCheckJoinedTimeout).
const CHECK_JOINED_INTERVAL_MS = 4000;
// Legacy rejoins without the transport reaching `connected` before the call is given up; the pause between failed attempts is × n.
const MAX_GROUP_CALL_REJOIN_ATTEMPTS = 3;
const GROUP_CALL_REJOIN_RETRY_DELAY_MS = 1000;
const MEDIA_LIVENESS_INTERVAL_MS = 5000;
const OUTBOUND_MEDIA_BLACKHOLE_PROGRESS_SAMPLES = 3;
const OUTBOUND_MEDIA_MIN_PACKETS = 10;
const OUTBOUND_MEDIA_MIN_RMS = .01;
const OUTBOUND_MEDIA_BLACKHOLE_REASON = 'outbound-media-blackhole';

type ConferenceRtcStat = RTCStats & {
  kind?: string,
  mediaType?: string,
  packetsSent?: number,
  remoteId?: string,
  localId?: string,
  ssrc?: number,
  transportId?: string,
  mediaSourceId?: string,
  selectedCandidatePairId?: string,
  selected?: boolean,
  nominated?: boolean,
  state?: string,
  totalAudioEnergy?: number,
  totalSamplesDuration?: number
};

type ConferenceJoinOptions = {
  input: InputGroupCall;
  // Canonical identity from preview, used only to validate responses before promotion (`input` stays the authorization).
  expectedCanonicalInput?: InputGroupCall.inputGroupCall;
  selfUserId: bigint;
  chatId?: ChatId;
  muted?: boolean;
  joinVideo?: boolean;
  /** Present only for an automatic recovery that can be cancelled by a new call. */
  transitionGeneration?: number;
  outboundMediaRecoveryUsed?: boolean;
  /**
   * The call a recovery rejoins, on the screen as connecting until this join is in (holdForConferenceRejoin):
   * its microphone and camera are what the join captures, and it closes right before this one is published.
   */
  replacing?: GroupCallInstance;
  /** Abandons the join as ConferenceStartOptions' does: the capture stops at once, the rest at its next step. */
  signal?: AbortSignal;
  /** The account the call is joined on: the tab's when left out, the previous call's for a rejoin. */
  account?: CallAccount;
  /**
   * The conference is the call on screen, its join still under way: what has to go with its closing from
   * here on is attached now. Once per attempt - a retried join publishes a new instance.
   */
  onPublished?: (instance: GroupCallInstance) => void;
};
type ConferenceStartOptions = {
  chatId?: ChatId;
  selfUserId: bigint;
  muted?: boolean;
  joinVideo?: boolean;
  account?: CallAccount;
  /**
   * Made in the background, for a call that takes over from another only if it succeeds (a 1-on-1's Add
   * People): it is the controller's call, but nothing shows it until `publishGroupCall`.
   */
  unpublished?: boolean;
  /**
   * Abandons the start: the microphone and camera it took are stopped at once, and whatever it has made
   * by its next step is rolled back as a failed join is.
   */
  signal?: AbortSignal;
};

class ConferenceTransitionCancelledError extends Error {}

export function makeSsrcsFromParticipant(participant: GroupCallParticipant): Ssrc[] {
  // A source group's semantics goes into `a=ssrc-group:` verbatim and its
  // sources into every `a=ssrc:` line, the endpoint into the stream name — a
  // malformed one is dropped here rather than handed to the SDP builder.
  const isSafeVideo = (video: GroupCallParticipantVideo | undefined): video is GroupCallParticipantVideo => {
    return !!video && isSdpSafeSourceGroups(video.source_groups) && isSdpSafeString(video.endpoint);
  };
  const video = isSafeVideo(participant.video) ? participant.video : undefined;
  const presentation = isSafeVideo(participant.presentation) ? participant.presentation : undefined;
  return [
    makeSsrcFromParticipant(participant, 'audio', participant.source),
    video?.audio_source ? makeSsrcFromParticipant(participant, 'audio', video.audio_source) : undefined,
    video ? makeSsrcFromParticipant(participant, 'video', video.source_groups, video.endpoint) : undefined,
    presentation?.audio_source ? makeSsrcFromParticipant(participant, 'audio', presentation.audio_source) : undefined,
    presentation ? makeSsrcFromParticipant(participant, 'video', presentation.source_groups, presentation.endpoint) : undefined
  ].filter((ssrc): ssrc is Ssrc => !!ssrc);
};

export function makeSsrcFromParticipant(participant: GroupCallParticipant, type: WebRTCLineType, source?: number | GroupCallParticipantVideoSourceGroup[], endpoint?: string): Ssrc | undefined {
  if(source === undefined) return;
  return generateSsrc(type, source, endpoint);
}

export function generateSelfVideo(source?: Ssrc, audioSource?: number): GroupCallParticipantVideo | undefined {
  return source && {
    _: 'groupCallParticipantVideo',
    pFlags: {},
    endpoint: '',
    source_groups: source.sourceGroups || [],
    audio_source: audioSource
  };
}

export class GroupCallsController extends EventListenerBase<{
  instance: (instance: GroupCallInstance, isRecovery?: boolean) => void
}> {
  private audioAsset: ReturnType<typeof getGroupCallAudioAsset>;
  private log: ReturnType<typeof logger>;
  private currentGroupCall: GroupCallInstance | null | undefined;
  // * the current call while it is made in the background, before anything shows it (`unpublished`)
  private unpublishedGroupCall: GroupCallInstance | undefined;
  // * calls made in the background make no sound until they are published: the call on screen, the
  // * 1-on-1 they are to replace, goes on meanwhile; one dropped unpublished goes without its end tone
  private silentGroupCalls = new WeakSet<GroupCallInstance>();
  private managers: TabManagers;
  private pendingConferenceJoin: {
    key: string,
    promise: Promise<GroupCallInstance>
  } | undefined;
  private recoveringConferences = new WeakSet<GroupCallInstance>();
  private conferenceRecoveryAuthorizations = new WeakMap<
    GroupCallInstance,
    Pick<ConferenceJoinOptions, 'input' | 'expectedCanonicalInput'>
  >();
  private conferenceTransitionGeneration = 0;
  private conferenceRecovery?: {generation: number, promise: Promise<void>};
  private conferenceTransitionReservations = 0;
  private pendingConferenceRecovery?: {instance: GroupCallInstance, reason: string};
  private outboundMediaRecoveryUsed = new WeakSet<GroupCallInstance>();
  private groupCallRejoins = new WeakMap<GroupCallInstance, Promise<void>>();
  // * a first join holding that place: the recovery asked for meanwhile (its reason), run once it settles
  private groupCallFirstJoins = new WeakMap<GroupCallInstance, {recoveryReason?: string}>();
  private groupCallRejoinAttempts = new WeakMap<GroupCallInstance, number>();

  public construct(managers: TabManagers) {
    this.managers = managers;
    this.audioAsset = getGroupCallAudioAsset();
    this.log = logger('GCC');

    rootScope.addEventListener('group_call_update', (groupCall) => {
      const {currentGroupCall} = this;
      if(currentGroupCall && currentGroupCall.id === groupCall.id) {
        const previous = currentGroupCall.groupCall;
        currentGroupCall.groupCall = groupCall;

        if(previous?._ === 'groupCall' && groupCall._ === 'groupCall' && !previous.record_start_date !== !groupCall.record_start_date) {
          toastNew({
            langPackKey: groupCall.record_start_date ?
              (groupCall.pFlags.record_video_active ? 'VoiceChat.Recording.StartedVideo' : 'VoiceChat.Recording.Started') :
              'VoiceChat.Recording.Stopped'
          });
        }

        if(groupCall._ === 'groupCallDiscarded') {
          this.log.warn('the server ended the group call', groupCall.id);
          void currentGroupCall.hangUp(false, false, true).catch((err) => {
            this.log.error('cleanup after discarded group call failed', err);
          });
        }
      }
    });

    rootScope.addEventListener('group_call_participant', ({groupCallId, participant}) => {
      const {currentGroupCall} = this;
      if(currentGroupCall && currentGroupCall.id === groupCallId) {
        currentGroupCall.onParticipantUpdate(participant);
      }
    });

    rootScope.addEventListener('group_call_pending_invites', (snapshot) => {
      this.currentGroupCall?.applyPendingInvites(snapshot);
    });

    // A closed tab lingers as a ghost participant until the server times it out (still holding a chain key in a conference). The
    // SharedWorker outlives the tab, so a leave posted from pagehide reaches the server: best-effort, not awaited, no UI teardown,
    // never a discard.
    if(typeof window !== 'undefined') {
      window.addEventListener('pagehide', () => this.leaveOnPageHide());
    }
  }

  private leaveOnPageHide(): void {
    const instance = this.currentGroupCall;
    if(!instance) return;
    const target = this.resolveLeaveTarget(instance, instance.connections.main);
    if(!target) return;
    void instance.managers.appGroupCallsManager.leaveGroupCall(target.input, target.source).catch(noop);
  }

  // The server-side identity + audio source a leave for `instance` is addressed
  // with — the reference phone.joinGroupCall accepted when there is one.
  private resolveLeaveTarget(
    instance: GroupCallInstance,
    connectionInstance: GroupCallConnectionInstance | undefined,
    fallbackInput?: InputGroupCall
  ): {input: InputGroupCall, source: number} | undefined {
    const input = connectionInstance?.acceptedCallInput ?? fallbackInput ?? instance.toInputGroupCall();
    if(!input) return;
    const source = connectionInstance?.sources.audio?.source;
    return {input, source: typeof source === 'number' ? source : 0};
  }

  /** The call in progress as the interface knows it: one started `unpublished` is not, until it is published. */
  get groupCall() {
    return this.currentGroupCall === this.unpublishedGroupCall ? undefined : this.currentGroupCall;
  }

  /** Whether `instance` is still the call in progress: what an action started for it checks after each wait. */
  public isCurrentGroupCall(instance: GroupCallInstance) {
    return this.currentGroupCall === instance && !instance.isClosing;
  }

  public setCurrentGroupCall(groupCall: GroupCallInstance | null | undefined, isRecovery = false, publish = true) {
    this.currentGroupCall = groupCall;
    this.unpublishedGroupCall = publish ? undefined : (groupCall ?? undefined);

    if(groupCall && publish) {
      this.dispatchEvent('instance', groupCall, isRecovery);
    }
  }

  /** Show a call started `unpublished` once it has taken over; nothing if it is no longer the current one. */
  public publishGroupCall(groupCall: GroupCallInstance) {
    if(this.isCurrentGroupCall(groupCall) && this.unpublishedGroupCall === groupCall) {
      this.unpublishedGroupCall = undefined;
      this.silentGroupCalls.delete(groupCall);
      // * its join chime, held back while it was made: tdesktop plays group_call_start once the call it
      // * switched to has joined (GroupCall::checkFirstTimeJoined), so here, or when it first connects
      if(groupCall.joined) {
        this.audioAsset.play({name: 'start'});
      }
      this.dispatchEvent('instance', groupCall, false);
    }
  }

  /**
   * Reserves the call-transition window before its first async step. While a reservation is held, conference liveness cannot
   * start a replacement join; a running recovery is cancelled and cleaned up before the caller gets its release token.
   */
  public async reserveConferenceTransition(): Promise<() => void> {
    ++this.conferenceTransitionReservations;
    let released = false;
    const release = () => {
      if(released) return;
      released = true;
      --this.conferenceTransitionReservations;
      this.drainPendingConferenceRecovery();
    };

    try {
      await this.cancelCurrentConferenceRecovery();
      return release;
    } catch(err) {
      release();
      throw err;
    }
  }

  private async cancelCurrentConferenceRecovery(): Promise<void> {
    const recovery = this.conferenceRecovery;
    if(!recovery) return;
    ++this.conferenceTransitionGeneration;
    await recovery.promise;
  }

  private drainPendingConferenceRecovery(): void {
    if(this.conferenceTransitionReservations || this.pendingConferenceJoin || !this.pendingConferenceRecovery) return;

    const pending = this.pendingConferenceRecovery;
    this.pendingConferenceRecovery = undefined;
    void this.recoverConference(pending.instance, pending.reason);
  }

  public startConnectingSound(instance?: GroupCallInstance) {
    if(instance && this.silentGroupCalls.has(instance)) {
      return;
    }

    this.stopConnectingSound();
    this.audioAsset.playWithTimeout({name: 'connect', loop: true}, 2500);
  }

  public stopConnectingSound() {
    this.audioAsset.stop();
    this.audioAsset.cancelDelayedPlay();
  }

  private hangUpAfterTransportFailure(instance: GroupCallInstance): void {
    void instance.hangUp().catch((err) => {
      this.log.warn('group call leave after transport failure failed', err);
    });
  }

  public async joinGroupCall(
    chatId: ChatId,
    groupCallId: GroupCallId,
    muted = IS_MUTED,
    rejoin?: boolean,
    joinVideo?: boolean,
    account = captureCallAccount(this.managers),
    joinAs?: PeerId,
    inviteHash?: string
  ) {
    this.audioAsset.createAudio();

    this.log(`joinGroupCall chatId=${chatId} id=${groupCallId} muted=${muted} rejoin=${rejoin}`);

    // Rejoining the call we are in takes the automatic recovery path.
    if(rejoin) {
      const instance = this.currentGroupCall;
      if(!instance || String(instance.id) !== String(groupCallId)) {
        throw new Error('No current group call to rejoin');
      }

      return this.recoverGroupCall(instance, 'requested');
    }

    const streamManager = await createMainStreamManager(muted, joinVideo);
    return this.joinGroupCallInternal(chatId, groupCallId, streamManager, muted, joinVideo, account, joinAs, inviteHash)
    .then(() => {
      const {currentGroupCall} = this;
      if(!currentGroupCall) return;
      // Roster hydration is best-effort (later participant updates refresh it), but the worker-proxy rejection needs an observer.
      this.replayCachedParticipants(currentGroupCall, 'initial group call participant hydration failed');
    });
  }

  // A new main connection starts with no receivers: route every known remote
  // participant through onParticipantUpdate so their m-lines are rebuilt.
  private replayCachedParticipants(instance: GroupCallInstance, failureMessage: string) {
    void instance.participants.then((participants) => {
      if(this.currentGroupCall !== instance || instance.state === GROUP_CALL_STATE.CLOSED) {
        return;
      }

      participants.forEach((participant) => {
        if(!participant.pFlags.self) {
          instance.onParticipantUpdate(participant);
        }
      });
    }).catch((err) => {
      this.log.warn(failureMessage, err);
    });
  }

  private async joinGroupCallInternal(
    chatId: ChatId,
    groupCallId: GroupCallId,
    streamManager: StreamManager,
    muted: boolean,
    joinVideo: boolean | undefined,
    account: CallAccount,
    joinAs?: PeerId,
    inviteHash?: string
  ) {
    const log = this.log.bindPrefix('joinGroupCallInternal');
    log('start', groupCallId);

    const currentGroupCall = new GroupCallInstance({
      chatId,
      id: groupCallId,
      ...account
    });
    if(joinAs && joinAs !== account.myId) {
      currentGroupCall.joinAsPeerId = joinAs;
    }

    currentGroupCall.inviteHash = inviteHash || undefined;

    // The first join holds the place of a rejoin until it settles: one started meanwhile ("Display me
    // as..." picked while phone.joinGroupCall is out) would replace the connection this join negotiates,
    // and this join's rollback would then close the replacement and end the call.
    // A recovery asked for meanwhile (a transport already failed when the negotiation ends) is held
    // and run after it, instead of being folded into this join and lost.
    const joined = deferredPromise<void>();
    const firstJoin: {recoveryReason?: string} = {};
    this.groupCallRejoins.set(currentGroupCall, joined);
    this.groupCallFirstJoins.set(currentGroupCall, firstJoin);

    try {
      currentGroupCall.fixSafariAudio();

      currentGroupCall.addEventListener('rejoinRequired', (reason) => {
        void this.recoverGroupCall(currentGroupCall, reason);
      });
      currentGroupCall.addEventListener('state', (state) => {
        if(this.currentGroupCall === currentGroupCall && state === GROUP_CALL_STATE.CLOSED) {
          this.setCurrentGroupCall(null);
          this.stopConnectingSound();
          this.audioAsset.play({name: 'end'});
          rootScope.dispatchEvent('chat_update', currentGroupCall.chatId);
        }
      });

      currentGroupCall.groupCall = await currentGroupCall.managers.appGroupCallsManager.getGroupCallFull(groupCallId);

      await this.connectMainConnection(currentGroupCall, streamManager, {
        muted,
        joinVideo,
        beforeNegotiation: () => {
          this.setCurrentGroupCall(currentGroupCall);
          log('set currentGroupCall', groupCallId, currentGroupCall);
        }
      });
    } catch(err) {
      // * a call left meanwhile fails too, and that is no news
      if(!currentGroupCall.isClosing) {
        toastError(err as ApiError, 'joining a group call failed');
      }

      // The microphone and camera were captured before this join and nothing owns them when it fails here (the instance is not
      // current, so no UI could release them): undo the whole join.
      await this.rollbackFailedJoin({
        instance: currentGroupCall,
        connectionInstance: currentGroupCall.connections.main,
        streamManager
      });
      throw err;
    } finally {
      if(this.groupCallRejoins.get(currentGroupCall) === joined) {
        this.groupCallRejoins.delete(currentGroupCall);
      }

      this.groupCallFirstJoins.delete(currentGroupCall);
      // * before the waiters wake: an identity change waits for this rejoin too, and goes after it
      // * (a failed join left no call to recover: the rejoin sees it and does nothing)
      if(firstJoin.recoveryReason !== undefined) {
        void this.recoverGroupCall(currentGroupCall, firstJoin.recoveryReason);
      }

      joined.resolve();
    }
  }

  /**
   * Builds, wires and negotiates the main connection of a legacy call, for the first join and every transport rejoin;
   * startTransportLiveness watches it and turns a failure into a rejoin.
   */
  private async connectMainConnection(instance: GroupCallInstance, streamManager: StreamManager, options: {
    muted: boolean,
    joinVideo?: boolean,
    rejoin?: boolean,
    replacing?: GroupCallConnectionInstance,
    beforeNegotiation?: () => void
  }): Promise<GroupCallConnectionInstance> {
    const log = this.log.bindPrefix('connectMainConnection');
    const type: GroupCallConnectionType = 'main';
    // Before the description: it sets how our microphone is encoded.
    await instance.setupOpusDred();
    const connectionInstance = instance.createConnectionInstance({
      streamManager,
      type,
      options: {
        type,
        isMuted: options.muted,
        joinVideo: options.joinVideo,
        rejoin: options.rejoin,
        joinAs: instance.joinAsPeerId,
        inviteHash: instance.inviteHash
      }
    });

    // Only now: a closed main connection would read as CLOSED for the call.
    if(options.replacing) {
      options.replacing.closeConnection();
      // The old transport may still have been `connected`: show the call as connecting for the whole join round-trip.
      instance.dispatchEvent('state', instance.state);
    }

    const isCurrentConnection = () => instance.connections.main === connectionInstance;
    const connection = connectionInstance.createPeerConnection();
    let initialNegotiationCompleted = false;
    connection.addEventListener('negotiationneeded', () => {
      void connectionInstance.requestNegotiation().catch((err) => {
        // The initial request below observes its own failure and rolls the join back; later dirty negotiations are event-owned: a
        // half-negotiated connection is rebuilt.
        if(!initialNegotiationCompleted ||
           !isCurrentConnection() ||
           this.currentGroupCall !== instance ||
           instance.isClosing) {
          return;
        }
        log.error('group call runtime negotiation failed', err);
        void this.recoverGroupCall(instance, 'renegotiation-failed');
      });
    });

    connection.addEventListener('track', (event) => {
      if(!isCurrentConnection()) return;
      log('ontrack', event);
      instance.onTrack(event);
    });

    this.watchMainConnectionIce(instance, connection, {
      isCurrent: isCurrentConnection,
      onFirstConnected: () => {
        this.audioAsset.play({name: 'start'});
        void instance.managers.appGroupCallsManager.getGroupCallParticipants(instance.id).catch((err) => {
          log.warn('initial group call participant fetch failed', err);
        });
      }
    });

    connectionInstance.createDescription();
    connectionInstance.createDataChannel();

    await connectionInstance.appendStreamToConference((sender) => {
      if(senderKind(connection, sender) === 'audio') {
        instance.opusDred?.attachSend(sender);
      }
    });

    // A hang-up (or newer rejoin) while senders were attached: a connect tone started now would loop on after CLOSED. A first join
    // becomes current only in beforeNegotiation, a rejoin already is.
    const assertStillWanted = () => {
      if(!isCurrentConnection() || instance.isClosing ||
        (!options.beforeNegotiation && this.currentGroupCall !== instance)) {
        throw new Error('Group call connection was superseded while connecting');
      }
    };
    assertStillWanted();
    options.beforeNegotiation?.();
    assertStillWanted();

    this.startConnectingSound();

    await connectionInstance.requestNegotiation();
    initialNegotiationCompleted = true;

    if(isCurrentConnection() && this.currentGroupCall === instance && !instance.isClosing) {
      this.startTransportLiveness(instance, connectionInstance);
    }

    return connectionInstance;
  }

  /**
   * Mirrors a main connection's ICE state into the call (the `state` event and the looping connect tone) and runs the
   * first-connect work on its first `connected`. Shared by the legacy and the conference join.
   */
  private watchMainConnectionIce(instance: GroupCallInstance, connection: RTCPeerConnection, options: {
    // Stops reacting once a rejoin replaced this connection.
    isCurrent?: () => boolean,
    onFirstConnected: () => void
  }) {
    connection.addEventListener('iceconnectionstatechange', () => {
      if(options.isCurrent && !options.isCurrent()) return;
      instance.dispatchEvent('state', instance.state);

      const {iceConnectionState} = connection;
      if(iceConnectionState === 'disconnected' || iceConnectionState === 'checking' || iceConnectionState === 'new') {
        this.startConnectingSound(instance);
      } else {
        this.stopConnectingSound();
      }

      if((iceConnectionState === 'connected' || iceConnectionState === 'completed') && !instance.joined) {
        instance.joined = true;
        options.onFirstConnected();
      }
    });
  }

  /**
   * Replaces a live legacy call's main connection with a fresh RTCPeerConnection joined through phone.joinGroupCall again,
   * keeping the instance and the capture. The SFU is ICE-lite with credentials from the join, so an ICE restart cannot work
   * (tdesktop and iOS rejoin the same way). The call stays on screen as connecting.
   */
  private async reconnectMainConnection(instance: GroupCallInstance) {
    // Read before the swap: the capture-backed mute state and camera are what
    // the new join must announce.
    const muted = instance.isMuted;
    const joinVideo = instance.isSharingVideo;
    const replacing = instance.prepareMainConnectionRejoin();
    if(!replacing) {
      throw new Error('No main connection to rejoin');
    }
    await this.connectMainConnection(instance, replacing.streamManager, {
      muted,
      joinVideo,
      rejoin: true,
      replacing
    });
  }

  /** The transport of `instance` is gone: rejoin it the way its kind allows. */
  private recoverGroupCall(instance: GroupCallInstance, reason: string): Promise<void> {
    return instance.isConference ?
      this.recoverConference(instance, reason) :
      this.rejoinGroupCall(instance, reason);
  }

  /**
   * Legacy counterpart of recoverConference: rebuilds the main connection in place, retrying after a short pause. Bounded by
   * MAX_GROUP_CALL_REJOIN_ATTEMPTS rejoins that never got the transport back to `connected` (reset on every successful connection).
   */
  private rejoinGroupCall(instance: GroupCallInstance, reason: string): Promise<void> {
    const isAlive = () => this.currentGroupCall === instance && !instance.isClosing;
    if(!isAlive()) {
      return Promise.resolve();
    }

    const pending = this.groupCallRejoins.get(instance);
    if(pending) {
      // * a first join is not a rejoin: what it was asked for runs after it (joinGroupCallInternal)
      const firstJoin = this.groupCallFirstJoins.get(instance);
      if(firstJoin) firstJoin.recoveryReason ??= reason;
      return pending;
    }

    instance.beginMainRejoin();
    let rejoined = false;
    const promise = (async() => {
      for(;;) {
        if(!isAlive()) return;

        const attempt = (this.groupCallRejoinAttempts.get(instance) ?? 0) + 1;
        if(attempt > MAX_GROUP_CALL_REJOIN_ATTEMPTS) {
          this.log.error('group call transport did not recover — leaving', {reason, id: instance.id});
          toastNew({langPackKey: 'Error.AnError'});
          this.hangUpAfterTransportFailure(instance);
          return;
        }

        this.groupCallRejoinAttempts.set(instance, attempt);
        this.log.warn('rejoining group call', {reason, id: instance.id, attempt});
        try {
          await this.reconnectMainConnection(instance);
        } catch(err) {
          if(!isAlive()) return;
          this.log.error('group call rejoin failed', err);
          await pause(GROUP_CALL_REJOIN_RETRY_DELAY_MS * attempt);
          continue;
        }

        if(!isAlive()) return;
        rejoined = true;
        this.replayCachedParticipants(instance, 'group call participant replay after rejoin failed');
        void instance.managers.appGroupCallsManager.getGroupCallParticipants(instance.id).catch((err) => {
          this.log.warn('group call participant refresh after rejoin failed', err);
        });
        return;
      }
    })().finally(() => {
      if(this.groupCallRejoins.get(instance) === promise) {
        this.groupCallRejoins.delete(instance);
      }

      // The server ties the presentation to our participant: it is rebuilt after the new join, never concurrently, keeping the
      // screen capture (tdesktop checkNextJoinAction).
      void instance.finishMainRejoin(rejoined).catch((err) => {
        this.log.error('screen sharing rejoin failed', err);
      });
    });

    this.groupCallRejoins.set(instance, promise);
    return promise;
  }

  /**
   * Show us as someone else in a live video chat: join again as them (tdesktop GroupCall::rejoinAs),
   * keeping the microphone and the camera, the way a transport rejoin does. A rejoin already under
   * way finishes first; if it went out as the previous identity, this one follows it.
   */
  public async changeGroupCallJoinAs(instance: GroupCallInstance, joinAs: PeerId): Promise<void> {
    if(instance.isConference) {
      throw new Error('A conference is joined as the account only');
    }

    instance.joinAsPeerId = joinAs !== instance.myId ? joinAs : undefined;
    await this.rejoinUnlessJoined(instance, (options) => options.joinAs === instance.joinAsPeerId, 'join-as');
  }

  /**
   * A link's speaker invite for the video chat we are in: while an admin keeps us muted, join again with it, so that
   * we may speak (tdesktop Instance::activateCurrentCall → GroupCall::rejoinWithHash) - even if we joined with it
   * before, and were muted since. Nothing otherwise.
   */
  public async rejoinWithInviteHash(instance: GroupCallInstance, inviteHash: string): Promise<void> {
    const {participant} = instance;
    if(!inviteHash || instance.isConference || !participant || participant.pFlags.can_self_unmute) {
      return;
    }

    instance.inviteHash = inviteHash;
    // * only a rejoin under way now that goes out with it does instead
    const isRejoining = this.groupCallRejoins.has(instance);
    await this.rejoinUnlessJoined(instance, (options) => isRejoining && options.inviteHash === inviteHash, 'invite-hash');
  }

  /**
   * Join again with what the instance holds now: a rejoin already under way finishes first, and if the connection
   * it leaves went out with that already (`isJoined`), nothing more is done.
   */
  private async rejoinUnlessJoined(
    instance: GroupCallInstance,
    isJoined: (options: Extract<GroupCallConnectionInstance['options'], {type: 'main'}>) => boolean,
    reason: string
  ): Promise<void> {
    for(;;) {
      const pending = this.groupCallRejoins.get(instance);
      if(!pending) break;
      await pending;
    }

    const main = instance.connections.main;
    if(this.currentGroupCall !== instance || instance.isClosing ||
      (main?.options?.type === 'main' && isJoined(main.options))) {
      return;
    }

    await this.rejoinGroupCall(instance, reason);
  }

  // phone.checkGroupCall: which of `sources` the server still has for us.
  private checkGroupCallSources(instance: GroupCallInstance, call: InputGroupCall, sources: number[]): Promise<number[]> {
    return instance.managers.appGroupCallsManager.checkGroupCall(call, sources);
  }

  // Undoes a failed join (closes media, releases the microphone/camera, drops the instance) and compensates a phone.joinGroupCall
  // the server already accepted, which may have installed our participant and source before a later step failed. Exactly once;
  // teardown goes first so capture stays closed during the best-effort leave. Shared by the legacy and conference joins.
  private async rollbackFailedJoin(opts: {
    instance?: GroupCallInstance,
    connectionInstance?: GroupCallConnectionInstance,
    streamManager: StreamManager,
    acceptedCall?: InputGroupCall,
    discard?: boolean
  }): Promise<void> {
    const {instance, connectionInstance, streamManager} = opts;
    this.stopConnectingSound();
    if(!instance) {
      streamManager.stop();
      return;
    }

    const connectionTypes = Object.keys(instance.connections) as GroupCallConnectionType[];
    for(const type of connectionTypes) {
      instance.connections[type]?.closeConnectionAndStream(true);
    }
    if(!connectionTypes.length) streamManager.stop();
    if(this.currentGroupCall === instance) {
      instance.dispatchEvent('state', GROUP_CALL_STATE.CLOSED);
      if(this.currentGroupCall === instance) this.setCurrentGroupCall(null);
    }
    instance.cleanup();

    if(!connectionInstance?.joinAccepted) return;
    const target = this.resolveLeaveTarget(instance, connectionInstance, opts.acceptedCall);
    if(!target) return;
    try {
      if(opts.discard) {
        await instance.managers.appGroupCallsManager.discardGroupCall(target.input);
      } else {
        await instance.managers.appGroupCallsManager.leaveGroupCall(target.input, target.source);
      }
    } catch(leaveError) {
      this.log.warn('conference post-accept rollback failed', leaveError);
    }
  }

  // Fresh starts submit their zero block and SDP atomically through phone.createConferenceCall(join=true); joining an existing
  // conference polls the chain tip first, then submits a self-add (or zero block on an empty chain) through phone.joinGroupCall.
  // The signing key is born in the worker; only the public key reaches this thread.
  private async createConferenceCrypto(selfUserId: bigint) {
    const worker = new EncryptWorkerHost();
    let publicKey: Uint8Array;
    try {
      publicKey = await worker.createKey();
    } catch(err) {
      await worker.terminate().catch((): undefined => undefined);
      throw err;
    }

    const selfParticipant: GroupParticipant = {
      userId: selfUserId,
      publicKey,
      canAddUsers: true,
      canRemoveUsers: true,
      version: 0
    };

    return {publicKey, selfParticipant, worker};
  }

  public startConference(opts: ConferenceStartOptions): Promise<GroupCallInstance> {
    const resolvedOpts = {...opts, account: opts.account ?? captureCallAccount(this.managers)};
    return this.runConferenceAttemptWithRetry(() => this.startConferenceAttempt(resolvedOpts));
  }

  private async startConferenceAttempt(opts: ConferenceStartOptions & {account: CallAccount}): Promise<GroupCallInstance> {
    const {publicKey, selfParticipant, worker} = await this.createConferenceCrypto(opts.selfUserId);
    try {
      const zeroBlock = await worker.createZeroBlock({
        groupState: {participants: [selfParticipant], externalPermissions: 3}
      });
      return await this.joinConferenceCommon({
        createConference: true,
        worker,
        publicKey,
        selfUserId: opts.selfUserId,
        lastBlockServer: zeroBlock,
        chatId: opts.chatId,
        muted: opts.muted,
        joinVideo: opts.joinVideo,
        account: opts.account,
        unpublished: opts.unpublished,
        signal: opts.signal
      });
    } catch(err) {
      await worker.terminate().catch((): undefined => undefined);
      throw err;
    }
  }

  /**
   * `conference`: the call the invite is for - it goes there only while that is still the call in
   * progress, never into one that has replaced it since.
   */
  public inviteConferenceParticipant(
    userId: UserId,
    video?: boolean,
    conference: GroupCallInstance | null | undefined = this.currentGroupCall
  ): Promise<Updates> {
    const call = conference && this.isCurrentGroupCall(conference) && conference.e2e && conference.toInputGroupCall();
    if(!conference || !call) {
      return Promise.reject(new Error('No active conference call'));
    }
    return conference.managers.appCallsManager.inviteConferenceCallParticipant(call, userId, video);
  }

  public declineConferenceInvite(messageId: number): Promise<Updates> {
    return this.managers.appCallsManager.declineConferenceCallInvite(messageId);
  }

  public joinConference(opts: ConferenceJoinOptions): Promise<GroupCallInstance> {
    const resolvedOpts = {...opts, account: opts.account ?? captureCallAccount(this.managers)};
    const key = this.conferenceInputKey(resolvedOpts.input);
    const pending = this.pendingConferenceJoin;
    if(pending) {
      if(pending.key === key) return pending.promise;
      return Promise.reject(new Error('CONFERENCE_JOIN_IN_PROGRESS'));
    }

    const promise = this.runConferenceAttemptWithRetry(
      () => this.joinConferenceAttempt(resolvedOpts),
      true
    ).finally(() => {
      if(this.pendingConferenceJoin?.promise === promise) {
        this.pendingConferenceJoin = undefined;
        this.drainPendingConferenceRecovery();
      }
    });
    this.pendingConferenceJoin = {key, promise};
    return promise;
  }

  private async runConferenceAttemptWithRetry(
    runAttempt: () => Promise<GroupCallInstance>,
    retryMembershipRace = false
  ): Promise<GroupCallInstance> {
    const maxAttempts = 3;
    for(let attempt = 0; ; attempt++) {
      try {
        return await runAttempt();
      } catch(err) {
        const errorType = this.apiErrorType(err);
        const isSsrcCollision = errorType === 'GROUPCALL_SSRC_DUPLICATE_MUCH';
        const isMembershipRace = retryMembershipRace && errorType?.startsWith('NOT_PARTICIPANT:');
        if((!isSsrcCollision && !isMembershipRace) || attempt >= maxAttempts - 1) {
          throw err;
        }
        this.log.warn(
          isSsrcCollision ?
            'conference join SSRC collision; rebuilding the whole media stack' :
            'conference membership changed during join; rebuilding the whole media stack',
          {attempt: attempt + 1}
        );
      }
    }
  }

  private async joinConferenceAttempt(opts: ConferenceJoinOptions & {account: CallAccount}): Promise<GroupCallInstance> {
    this.assertConferenceTransition(opts.transitionGeneration, opts.signal);
    // All three InputGroupCall variants are accepted by phone.getGroupCallChainBlocks and phone.joinGroupCall; the slug and
    // invite-message forms return the real id+access_hash in the join response (tdesktop inputCallSafe).
    if(opts.input._ !== 'inputGroupCall' &&
       opts.input._ !== 'inputGroupCallSlug' &&
       opts.input._ !== 'inputGroupCallInviteMessage') {
      throw new Error(`joinConference: unsupported call ref kind ${(opts.input as any)._}`);
    }
    if(opts.input._ !== 'inputGroupCall' && !opts.expectedCanonicalInput) {
      throw new Error('joinConference: non-canonical authorization requires an expected canonical identity');
    }
    if(opts.input._ === 'inputGroupCall' && opts.expectedCanonicalInput &&
       !sameInputGroupCall(opts.input, opts.expectedCanonicalInput)) {
      throw new Error('joinConference: canonical input does not match its expected identity');
    }
    const {publicKey, selfParticipant, worker} = await this.createConferenceCrypto(opts.selfUserId);
    const initialOffsets: Partial<{0: number; 1: number}> = {};
    const buildJoinBlock = async(): Promise<Uint8Array> => {
      const head = await this.fetchLastConferenceBlock(opts.account.managers, opts.input, opts.expectedCanonicalInput);
      initialOffsets[0] = head.nextOffset;
      return head.block ?
        worker.createSelfAddBlock({
          previousBlockServer: head.block,
          self: selfParticipant
        }) :
        worker.createZeroBlock({
          groupState: {participants: [selfParticipant], externalPermissions: 3}
        });
    };

    // On a chain race the worker is already initialised, so it signs the
    // replacement with its retained key.
    const rebuildJoinBlock = async(): Promise<Uint8Array> => {
      const head = await this.fetchLastConferenceBlock(opts.account.managers, opts.input, opts.expectedCanonicalInput);
      initialOffsets[0] = head.nextOffset;
      if(!head.block) {
        throw new Error('Conference chain stayed empty after CONF_WRITE_CHAIN_INVALID');
      }
      return worker.prepareRejoinBlock({
        previousBlockServer: head.block,
        self: selfParticipant
      });
    };

    try {
      // Always poll the chain head first, as tdlib does for create and join (try_join_group_call).
      const joinBlock = await buildJoinBlock();
      this.assertConferenceTransition(opts.transitionGeneration, opts.signal);

      return await this.joinConferenceCommon({
        input: opts.input,
        expectedCanonicalInput: opts.expectedCanonicalInput,
        worker,
        publicKey,
        selfUserId: opts.selfUserId,
        lastBlockServer: joinBlock,
        initialOffsets,
        rebuildBlock: rebuildJoinBlock,
        commitRebuiltBlock: async() => {
          await worker.commitRejoinBlock();
        },
        chatId: opts.chatId,
        muted: opts.muted,
        joinVideo: opts.joinVideo,
        transitionGeneration: opts.transitionGeneration,
        outboundMediaRecoveryUsed: opts.outboundMediaRecoveryUsed,
        replacing: opts.replacing,
        signal: opts.signal,
        account: opts.account,
        onPublished: opts.onPublished
      });
    } catch(e) {
      await worker.terminate().catch((): undefined => undefined);
      throw e;
    }
  }

  private async joinConferenceCommon(opts: {
    // `inputGroupCall` for the creator and resolved joinees; `inputGroupCallSlug` for fresh invite-link joins; `undefined` only in
    // the legacy create-mode path.
    input?: InputGroupCall;
    createConference?: boolean;
    expectedCanonicalInput?: InputGroupCall.inputGroupCall;
    worker: EncryptWorkerHost;
    publicKey: Uint8Array;
    selfUserId: bigint;
    lastBlockServer: Uint8Array;
    initialOffsets?: Partial<{0: number; 1: number}>;
    chatId?: ChatId;
    muted?: boolean;
    joinVideo?: boolean;
    transitionGeneration?: number;
    outboundMediaRecoveryUsed?: boolean;
    replacing?: GroupCallInstance;
    rebuildBlock?: () => Promise<Uint8Array>;
    // Commits the exact rebuilt proposal in the worker after the server accepted it: keeps packet sequence/replay state and never
    // re-exposes the private seed to the main thread.
    commitRebuiltBlock?: () => Promise<void>;
    account: CallAccount;
    unpublished?: boolean;
    signal?: AbortSignal;
    onPublished?: ConferenceJoinOptions['onPublished'];
  }): Promise<GroupCallInstance> {
    // * nothing is captured for a start abandoned while its crypto was made: no microphone (or its prompt) after that
    this.assertConferenceTransition(opts.transitionGeneration, opts.signal);
    this.audioAsset.createAudio();
    // * a press while the call was rejoined changed what comes back
    const rejoinMedia = opts.replacing?.conferenceRejoinMedia;
    const muted = rejoinMedia ? rejoinMedia.muted : opts.muted ?? true;
    const joinVideo = rejoinMedia ? rejoinMedia.video : opts.joinVideo;
    const streamManager = await createMainStreamManager(muted, joinVideo);
    opts.replacing?.noteRejoinCapture({muted, video: !!joinVideo});
    try {
      this.assertConferenceTransition(opts.transitionGeneration, opts.signal);
    } catch(err) {
      streamManager.stop();
      throw err;
    }
    // * abandoned: the capture stops at once, the rest goes at the next step (the rollback below)
    const onAbort = () => streamManager.stop();
    opts.signal?.addEventListener('abort', onAbort, {once: true});
    if(streamManager.audioInputError) {
      toastNew({langPackKey: 'NoMicrophoneAccess'});
    }
    if(streamManager.videoInputError) {
      toastNew({langPackKey: 'ConferenceCall.Media.CameraError'});
    }
    let instance: GroupCallInstance | undefined;
    let connectionInstance: GroupCallConnectionInstance | undefined;
    let joinedSuccessfully = false;

    try {
      // Placeholder id until the join response brings the real one: id-form input knows it, slug/create modes use a synthetic id.
      // Keep the canonical id in its native `fetchLong` form so it matches the manager's cache key.
      const placeholderId = (opts.input && opts.input._ === 'inputGroupCall') ?
        opts.input.id :
        `pending-conf-${Date.now()}`;
      const createdInstance = new GroupCallInstance({
        chatId: opts.chatId ?? NULL_PEER_ID,
        id: placeholderId,
        ...opts.account
      });
      instance = createdInstance;
      if(opts.unpublished) {
        this.silentGroupCalls.add(createdInstance);
      }
      if(opts.outboundMediaRecoveryUsed) {
        this.outboundMediaRecoveryUsed.add(createdInstance);
      }
      if(opts.input && opts.input._ !== 'inputGroupCall') {
        this.conferenceRecoveryAuthorizations.set(createdInstance, {
          input: opts.input,
          expectedCanonicalInput: opts.expectedCanonicalInput
        });
      }
      createdInstance.addEventListener('conferenceRecoveryRequired', (reason) => {
        void this.recoverConference(createdInstance, reason);
      });
      createdInstance.addEventListener('rejoinRequired', (reason) => {
        void this.recoverGroupCall(createdInstance, reason);
      });
      createdInstance.fixSafariAudio();
      createdInstance.attachE2e(opts.worker, opts.selfUserId, opts.initialOffsets);
      // Run by the encryption worker; before the description, which it shapes.
      await createdInstance.setupOpusDred();

      const createdConnectionInstance = createdInstance.createConnectionInstance({
        streamManager,
        type: 'main',
        options: {
          type: 'main',
          isMuted: muted,
          joinVideo,
          rejoin: false,
          e2ePublicKey: opts.publicKey,
          e2eBlock: opts.lastBlockServer,
          e2eCreateConference: opts.createConference,
          // Pass non-id-form input through: the default getGroupCallInput would synthesise id+access_hash from the placeholder id,
          // which the server rejects for invitees.
          e2eCallInput: (opts.input && opts.input._ !== 'inputGroupCall') ? opts.input : undefined,
          e2eExpectedCallInput: opts.expectedCanonicalInput,
          e2eRebuildBlock: opts.rebuildBlock,
          e2eCommitRebuiltBlock: opts.commitRebuiltBlock && (async() => {
            await opts.commitRebuiltBlock?.();
            createdInstance.advanceE2eChainOffsets(opts.initialOffsets || {});
          }),
          e2eActivate: () => createdInstance.activateE2e()
        }
      });
      connectionInstance = createdConnectionInstance;

      await opts.worker.init({
        userId: opts.selfUserId,
        lastBlockServer: opts.lastBlockServer
      });

      createdInstance.addEventListener('state', (state) => {
        if(this.currentGroupCall === createdInstance && state === GROUP_CALL_STATE.CLOSED) {
          this.setCurrentGroupCall(null);
          this.stopConnectingSound();
          if(joinedSuccessfully && !this.recoveringConferences.has(createdInstance) && !this.silentGroupCalls.has(createdInstance)) {
            this.audioAsset.play({name: 'end'});
          }
          if(joinedSuccessfully) {
            void opts.worker.terminate().catch((): undefined => undefined);
          }
        }
      });

      if(opts.input && opts.input._ === 'inputGroupCall') {
        createdInstance.groupCall = await createdInstance.managers.appGroupCallsManager
        .getGroupCallFull(opts.input.id)
        .catch((): GroupCallInstance['groupCall'] => undefined);
      }

      const connection = createdConnectionInstance.createPeerConnection();
      connection.addEventListener('negotiationneeded', () => {
        void createdConnectionInstance.requestNegotiation().catch((err) => {
          // The initial request below observes the same Promise and owns the rollback; runtime negotiation failures must not become
          // unhandled rejections.
          if(!joinedSuccessfully || createdInstance.isClosing || this.currentGroupCall !== createdInstance) return;
          this.log.error('conference runtime negotiation failed', err);
          void this.recoverConference(createdInstance, 'renegotiation-failed');
        });
      });
      connection.addEventListener('track', (event) => createdInstance.onTrack(event));
      this.watchMainConnectionIce(createdInstance, connection, {
        // Without the roster refresh the SFU never sends our own participant row (`instance.participant` stays undefined). The join
        // chime is the audible "media is live", not repeated for a recovery replacement.
        onFirstConnected: () => {
          if(opts.transitionGeneration === undefined && !this.silentGroupCalls.has(createdInstance)) {
            this.audioAsset.play({name: 'start'});
          }
          createdInstance.requestSelfParticipantHydration();
        }
      });

      createdConnectionInstance.createDescription();
      createdConnectionInstance.createDataChannel();

      // Senders: attach the transform between createTransceiver and replaceTrack, the only window Chrome accepts; the description
      // iterates audio first so the kind sequence matches `types`.
      await createdConnectionInstance.appendStreamToConference((sender) => {
        // sender.track isn't bound yet: infer the kind from the transceiver's receiver track. Main connection → default channel 0.
        createdInstance.attachE2eSendTransform(sender, senderKind(connection, sender), undefined, true);
      }, true);

      // Receive-side e2e transforms are attached per remote SSRC in GroupCallInstance.onParticipantUpdate, right after each recvonly
      // transceiver is created and before its decoder binds (the only window Chrome accepts); the SFU exposes SSRCs, not m-lines,
      // so one recvonly m-line is minted per SSRC. This `track` listener is a fallback only: a late attach is not reliably honoured,
      // so it reports a receiver it had to attach, whose media may reach the decoder unauthenticated.
      connection.addEventListener('track', (event) => {
        const kind = event.track.kind === 'video' ? 'video' : 'audio';
        createdInstance.attachE2eRecvTransformLate(event.receiver, kind);
      });

      const isRecovery = opts.transitionGeneration !== undefined;
      this.assertConferenceTransition(opts.transitionGeneration, opts.signal);
      if(!isRecovery) {
        this.setCurrentGroupCall(createdInstance, false, !opts.unpublished);
        if(!opts.unpublished) opts.onPublished?.(createdInstance);
      }
      this.startConnectingSound(createdInstance);
      await createdConnectionInstance.requestNegotiation();
      this.assertConferenceTransition(opts.transitionGeneration, opts.signal);
      joinedSuccessfully = true;
      if(isRecovery) {
        createdInstance.messageDraft = opts.replacing?.messageDraft;
        // the call on the screen as connecting goes first, then this one takes its place (topbarCall)
        opts.replacing?.endConferenceRejoin();
        this.setCurrentGroupCall(createdInstance, true);
        if(createdInstance.joined) createdInstance.requestSelfParticipantHydration();
        // Roster rows dispatched while `currentGroupCall` was null (the whole recovery join) were saved to the cache but never routed
        // to this instance (no recv transceivers, no e2e SSRC mappings): replay the cache now rather than wait for the next poll.
        this.replayCachedParticipants(createdInstance, 'cached participant replay after recovery failed');
      }
      window.setTimeout(() => {
        if(this.currentGroupCall === createdInstance && !createdInstance.isClosing) {
          this.startTransportLiveness(createdInstance);
        }
      }, 0);
      return createdInstance;
    } catch(err) {
      await this.rollbackFailedJoin({
        instance,
        connectionInstance,
        streamManager,
        acceptedCall: opts.input,
        discard: opts.createConference
      });
      await opts.worker.terminate().catch((): undefined => undefined);
      throw err;
    } finally {
      opts.signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * Watches one main connection and turns a lost transport into a rejoin (recoverGroupCall) instead of ending the call:
   * `failed`, `disconnected` past CONNECTION_ESTABLISH_TIMEOUT_MS, ICE up but no DTLS, never connecting, or, while reconnecting,
   * the server no longer knowing our source. A conference also probes for an outbound media blackhole after a route change.
   * Stops once the connection is replaced or closed.
   */
  private startTransportLiveness(
    instance: GroupCallInstance,
    connectionInstance: GroupCallConnectionInstance | undefined = instance.connections.main
  ): void {
    const connection = connectionInstance?.connection;
    if(!connectionInstance || !connection) return;

    const isConference = instance.isConference;
    let stopped = false;
    let transportTimer: number | undefined;
    let checkJoinedTimer: number | undefined;
    let hadConnected = connection.connectionState === 'connected';
    let mediaTimer: number | undefined;
    let mediaProbePending = false;
    let selectedCandidatePairId: string | undefined;
    let routeChangeObserved = false;
    let previousOutboundPackets: number | undefined;
    let previousSourceEnergy: number | undefined;
    let previousSamplesDuration: number | undefined;
    let previousRemoteInboundTimestamp: number | undefined;
    let outboundProgressSamples = 0;

    const clearTimer = (timer: number | undefined) => {
      if(timer !== undefined) clearTimeout(timer);
    };
    const resetMediaActivity = () => {
      previousOutboundPackets = undefined;
      previousSourceEnergy = undefined;
      previousSamplesDuration = undefined;
      previousRemoteInboundTimestamp = undefined;
      outboundProgressSamples = 0;
    };
    const resetMediaEvidence = () => {
      selectedCandidatePairId = undefined;
      routeChangeObserved = false;
      resetMediaActivity();
    };
    const stopMediaProbe = () => {
      if(mediaTimer !== undefined) clearInterval(mediaTimer);
      mediaTimer = undefined;
      resetMediaEvidence();
    };
    const clearCheckJoined = () => {
      clearTimer(checkJoinedTimer);
      checkJoinedTimer = undefined;
    };
    const stop = () => {
      if(stopped) return;
      stopped = true;
      clearTimer(transportTimer);
      transportTimer = undefined;
      clearCheckJoined();
      stopMediaProbe();
      // A legacy call outlives many of these watchers (one per rejoin); a
      // stopped one must not keep its closed connection reachable.
      instance.removeEventListener('state', onInstanceState);
      connection.removeEventListener('connectionstatechange', onConnectionState);
      connection.removeEventListener('iceconnectionstatechange', onIceState);
    };
    // A closed connection fires no events, so a watcher whose connection a
    // rejoin replaced (connectMainConnection announces the swap as a `state`)
    // learns it here rather than holding on to it until hang-up.
    const onInstanceState = (state: GROUP_CALL_STATE) => {
      if(state === GROUP_CALL_STATE.CLOSED || !isCurrentTransport()) stop();
    };
    const isCurrentTransport = () => {
      return !stopped &&
        this.currentGroupCall === instance &&
        instance.connections.main === connectionInstance &&
        !instance.isClosing;
    };
    const recover = (reason: string) => {
      if(!isCurrentTransport()) {
        stop();
        return;
      }

      stop();
      if(reason === 'dtls-timeout') {
        instance.reportMediaTransportStall?.({
          connectionState: connection.connectionState,
          iceConnectionState: connection.iceConnectionState
        });
      }

      void this.recoverGroupCall(instance, reason);
    };
    const armTransportTimeout = (reason: string) => {
      clearTimer(transportTimer);
      transportTimer = window.setTimeout(() => {
        transportTimer = undefined;
        if(connection.connectionState !== 'connected') recover(reason);
      }, CONNECTION_ESTABLISH_TIMEOUT_MS);
    };
    const isConnected = () => connection.connectionState === 'connected';
    const checkJoined = async() => {
      checkJoinedTimer = undefined;
      if(!isCurrentTransport() || isConnected()) return;

      const source = connectionInstance.sources?.audio?.source;
      const input = instance.toInputGroupCall();
      let known: boolean | undefined;
      if(source !== undefined && input) {
        try {
          const sources = await this.checkGroupCallSources(instance, input, [source]);
          known = sources.some((value) => toTelegramSource(value) === toTelegramSource(source));
        } catch(err) {
          this.log.warn('checking our group call source failed', err);
        }
      }

      if(!isCurrentTransport() || isConnected()) return;
      if(known === false) {
        recover('source-unknown');
        return;
      }

      armCheckJoined();
    };
    const armCheckJoined = () => {
      if(checkJoinedTimer !== undefined || !hadConnected) return;
      checkJoinedTimer = window.setTimeout(() => {
        void checkJoined();
      }, CHECK_JOINED_INTERVAL_MS);
    };
    const onConnectionState = () => {
      if(!isCurrentTransport()) {
        stop();
        return;
      }

      if(connection.connectionState === 'connected') {
        clearTimer(transportTimer);
        transportTimer = undefined;
        clearCheckJoined();
        hadConnected = true;
        this.groupCallRejoinAttempts.delete(instance);
      } else if(connection.connectionState === 'failed' || connection.connectionState === 'closed') {
        recover(`connection-${connection.connectionState}`);
      }
    };
    const onIceState = () => {
      if(!isCurrentTransport()) {
        stop();
        return;
      }

      const {iceConnectionState} = connection;
      if(iceConnectionState === 'failed' || iceConnectionState === 'closed') {
        recover(`ice-${iceConnectionState}`);
      } else if(iceConnectionState === 'disconnected' || iceConnectionState === 'checking') {
        if(iceConnectionState === 'disconnected') {
          armTransportTimeout('ice-disconnected');
        }

        armCheckJoined();
      } else if((iceConnectionState === 'connected' || iceConnectionState === 'completed') &&
        connection.connectionState !== 'connected') {
        armTransportTimeout('dtls-timeout');
      }
    };
    const isMediaTransportReady = () => {
      if(this.currentGroupCall !== instance || instance.isClosing) return false;
      if(connection.connectionState !== 'connected' ||
         (connection.iceConnectionState !== 'connected' && connection.iceConnectionState !== 'completed')) {
        return false;
      }

      return true;
    };
    const isMediaActivityEligible = () => {
      if(!isMediaTransportReady() || instance.isMuted) return false;

      return instance.description?.entries.some((entry) => {
        return entry.type === 'audio' && entry.direction === 'recvonly';
      }) ?? false;
    };
    const sampleMediaLiveness = async() => {
      if(stopped || mediaProbePending) return;
      if(!isMediaTransportReady()) {
        if(this.currentGroupCall !== instance || instance.isClosing) stop();
        else resetMediaActivity();
        return;
      }

      mediaProbePending = true;
      try {
        const report = await connection.getStats();
        if(stopped || !isMediaTransportReady()) {
          if(this.currentGroupCall !== instance || instance.isClosing) stop();
          else resetMediaActivity();
          return;
        }

        const audioSource = instance.connections.main?.sources.audio?.source;
        // The report can hold hundreds of entries on a big conference (a recvonly m-line per remote SSRC): collect the few stats
        // needed in one pass and look the rest up by id, rather than clone it every 5 s.
        let transport: ConferenceRtcStat | undefined;
        let fallbackPair: ConferenceRtcStat | undefined;
        let outbound: ConferenceRtcStat | undefined;
        const candidatePairsById = new Map<string, ConferenceRtcStat>();
        const mediaSourcesById = new Map<string, ConferenceRtcStat>();
        const remoteInboundCandidates: ConferenceRtcStat[] = [];
        report.forEach((value) => {
          const stat = value as ConferenceRtcStat;
          if(stat.type === 'transport') {
            if(!transport && stat.selectedCandidatePairId) transport = stat;
          } else if(stat.type === 'candidate-pair') {
            candidatePairsById.set(stat.id, stat);
            if(!fallbackPair && (stat.selected || (stat.nominated && stat.state === 'succeeded'))) {
              fallbackPair = stat;
            }
          } else if(stat.type === 'media-source') {
            mediaSourcesById.set(stat.id, stat);
          } else if(stat.type === 'outbound-rtp') {
            if(!outbound &&
              (stat.kind === 'audio' || stat.mediaType === 'audio') &&
              typeof stat.ssrc === 'number' &&
              typeof audioSource === 'number' &&
              (stat.ssrc >>> 0) === (audioSource >>> 0)) {
              outbound = stat;
            }
          } else if(stat.type === 'remote-inbound-rtp') {
            remoteInboundCandidates.push(stat);
          }
        });
        const selectedPair = transport?.selectedCandidatePairId ?
          candidatePairsById.get(transport.selectedCandidatePairId) :
          fallbackPair;
        if(!selectedPair) {
          resetMediaEvidence();
          return;
        }

        const pairId = selectedPair.id;
        if(selectedCandidatePairId === undefined) {
          selectedCandidatePairId = pairId;
          resetMediaActivity();
          return;
        }
        if(pairId !== selectedCandidatePairId) {
          selectedCandidatePairId = pairId;
          routeChangeObserved = true;
          resetMediaActivity();
          return;
        }
        // While the one-shot recovery latch is held the probe runs observe-only: a fresh RTCP ack proves the rebuilt transport carries
        // media and releases the latch, so a later route change is detected again (a permanent latch left the second network flip
        // with no detector).
        const recoveryLatched = this.outboundMediaRecoveryUsed.has(instance);
        if(!routeChangeObserved && !recoveryLatched) return;
        if(!isMediaActivityEligible()) {
          resetMediaActivity();
          return;
        }

        const mediaSource = outbound?.mediaSourceId && mediaSourcesById.get(outbound.mediaSourceId);
        if(!outbound || !mediaSource || mediaSource.type !== 'media-source' ||
           !Number.isFinite(outbound.packetsSent) ||
           !Number.isFinite(mediaSource.totalAudioEnergy) ||
           !Number.isFinite(mediaSource.totalSamplesDuration)) {
          resetMediaActivity();
          return;
        }

        const outboundStat = outbound;
        const remoteInbound = remoteInboundCandidates.find((stat) => {
          return stat.localId === outboundStat.id ||
            outboundStat.remoteId === stat.id ||
            (typeof stat.ssrc === 'number' && (stat.ssrc >>> 0) === (outboundStat.ssrc! >>> 0));
        });
        const packetsSent = outbound.packetsSent!;
        const sourceEnergy = mediaSource.totalAudioEnergy!;
        const samplesDuration = mediaSource.totalSamplesDuration!;
        const remoteInboundTimestamp = remoteInbound?.timestamp;
        const updateBaseline = () => {
          previousOutboundPackets = packetsSent;
          previousSourceEnergy = sourceEnergy;
          previousSamplesDuration = samplesDuration;
          previousRemoteInboundTimestamp = remoteInboundTimestamp;
        };

        if(previousOutboundPackets === undefined ||
           previousSourceEnergy === undefined ||
           previousSamplesDuration === undefined) {
          updateBaseline();
          return;
        }

        if(remoteInbound && (previousRemoteInboundTimestamp === undefined ||
           remoteInbound.timestamp > previousRemoteInboundTimestamp)) {
          if(recoveryLatched) {
            this.log('conference media confirmed after blackhole recovery — re-arming the probe');
            this.outboundMediaRecoveryUsed.delete(instance);
          }
          resetMediaEvidence();
          return;
        }

        if(recoveryLatched) {
          // Never chain a second automatic rejoin before the rebuilt transport has acknowledged anything: that is the rejoin loop the
          // latch prevents.
          updateBaseline();
          return;
        }

        const packetDelta = packetsSent - previousOutboundPackets!;
        const energyDelta = sourceEnergy - previousSourceEnergy!;
        const durationDelta = samplesDuration - previousSamplesDuration!;
        updateBaseline();
        const rms = durationDelta > 0 && energyDelta >= 0 ? Math.sqrt(energyDelta / durationDelta) : 0;
        if(packetDelta < OUTBOUND_MEDIA_MIN_PACKETS || rms < OUTBOUND_MEDIA_MIN_RMS) {
          outboundProgressSamples = 0;
          return;
        }

        if(++outboundProgressSamples < OUTBOUND_MEDIA_BLACKHOLE_PROGRESS_SAMPLES) return;

        recover(OUTBOUND_MEDIA_BLACKHOLE_REASON);
      } catch(err) {
        resetMediaEvidence();
        this.log.warn('conference media liveness sample failed', err);
      } finally {
        mediaProbePending = false;
      }
    };
    instance.addEventListener('state', onInstanceState);
    connection.addEventListener('connectionstatechange', onConnectionState);
    connection.addEventListener('iceconnectionstatechange', onIceState);
    onConnectionState();
    onIceState();
    if(stopped) return;
    if(connection.connectionState !== 'connected' && transportTimer === undefined) {
      armTransportTimeout('connection-timeout');
    }
    if(IS_CHROMIUM && isConference) {
      mediaTimer = window.setInterval(() => {
        void sampleMediaLiveness();
      }, MEDIA_LIVENESS_INTERVAL_MS);
      void sampleMediaLiveness();
    }
  }

  private recoverConference(instance: GroupCallInstance, reason: string): Promise<void> {
    if(reason === OUTBOUND_MEDIA_BLACKHOLE_REASON) {
      this.outboundMediaRecoveryUsed.add(instance);
    }
    if(this.recoveringConferences.has(instance) || instance.isClosing) {
      return Promise.resolve();
    }
    // Kept for later, not dropped: the request may come from a rejoin's replacement still joining, which
    // becomes the current call only once its join settles — and its media has stopped meanwhile
    // (GroupCallInstance.requestConferenceRecovery), so a lost request would leave the call silent for good.
    if(this.conferenceTransitionReservations || this.pendingConferenceJoin) {
      this.pendingConferenceRecovery = {instance, reason};
      return Promise.resolve();
    }
    if(this.currentGroupCall !== instance) {
      return Promise.resolve();
    }
    const authorization = this.conferenceRecoveryAuthorizations.get(instance);
    const input = authorization?.input ?? instance.toInputGroupCall();
    const selfUserId = instance.selfUserId;
    if(!input || selfUserId === undefined) {
      this.log.error('cannot recover conference without canonical input/key identity', reason);
      return instance.hangUp(false, false, true).then(() => {
        toastNew({langPackKey: 'Error.AnError'});
      }).catch((err) => {
        this.log.error('conference cleanup without recovery identity failed', err);
        toastNew({langPackKey: 'Error.AnError'});
      });
    }

    const generation = ++this.conferenceTransitionGeneration;
    this.recoveringConferences.add(instance);
    const chatId = instance.chatId;
    const outboundMediaRecoveryUsed = this.outboundMediaRecoveryUsed.has(instance);
    this.log.warn('rejoining conference', {reason, id: instance.id});
    // The call stays on the screen as connecting until its replacement is in, as tdesktop keeps it. Leaving it
    // there (or the server ending it) ends the rejoin: the replacement's capture stops at once and the rest of
    // its join at its next step. A press on the microphone or the camera that the replacement has captured
    // otherwise asks for its join again, with what the press asked for.
    let attempt: AbortController | undefined;
    let restart = false;
    instance.holdForConferenceRejoin({
      onEnd: () => {
        if(this.conferenceTransitionGeneration === generation) ++this.conferenceTransitionGeneration;
        attempt?.abort();
        // * and it is left as any call is, with its sound
        this.recoveringConferences.delete(instance);
      },
      onMediaChange: () => {
        restart = true;
        attempt?.abort();
      }
    });
    const join = (): Promise<unknown> => {
      this.assertConferenceTransition(generation);
      attempt = new AbortController();
      restart = false;
      return this.joinConference({
        input,
        ...(authorization?.expectedCanonicalInput ? {
          expectedCanonicalInput: authorization.expectedCanonicalInput
        } : {}),
        selfUserId,
        chatId,
        transitionGeneration: generation,
        ...(outboundMediaRecoveryUsed ? {outboundMediaRecoveryUsed: true} : {}),
        replacing: instance,
        signal: attempt.signal,
        account: getCallAccountOf(instance)
      }).catch((err) => {
        // superseded by a press, whatever its own failure was
        if(restart && this.conferenceTransitionGeneration === generation) return join();
        throw err;
      });
    };
    const promise = (async() => {
      try {
        await instance.hangUp(false, false, true);
        await join();
      } catch(err) {
        if(err instanceof ConferenceTransitionCancelledError) {
          this.log('conference rejoin cancelled by a newer call transition');
          if(this.currentGroupCall === instance) this.setCurrentGroupCall(null);
        } else {
          this.log.error('conference rejoin failed', err);
          toastNew({langPackKey: 'Error.AnError'});
        }
      } finally {
        // not rejoined (failed, cancelled, left): it closes now
        instance.endConferenceRejoin();
        this.recoveringConferences.delete(instance);
        if(this.conferenceRecovery?.generation === generation) {
          this.conferenceRecovery = undefined;
        }
      }
    })();
    this.conferenceRecovery = {generation, promise};
    return promise;
  }

  private assertConferenceTransition(generation?: number, signal?: AbortSignal): void {
    if(generation !== undefined && generation !== this.conferenceTransitionGeneration) {
      throw new ConferenceTransitionCancelledError('Conference recovery was superseded');
    }
    if(signal?.aborted) {
      throw new ConferenceTransitionCancelledError('Conference start was abandoned');
    }
  }

  private conferenceInputKey(input: InputGroupCall): string {
    switch(input._) {
      case 'inputGroupCall': return `id:${input.id}`;
      case 'inputGroupCallSlug': return `slug:${input.slug}`;
      case 'inputGroupCallInviteMessage': return `message:${input.msg_id}`;
    }
  }

  private apiErrorType(error: unknown): string | undefined {
    if(error && typeof error === 'object' && 'type' in error) {
      const type = (error as {type?: unknown}).type;
      if(typeof type === 'string') return type;
    }
    return error instanceof Error ? error.message : undefined;
  }

  // The tip and confirmed next cursor of subchain 0; `block` is absent for an empty chain (the caller builds a zero block).
  // Accepts inputGroupCall or inputGroupCallSlug.
  private async fetchLastConferenceBlock(
    managers: AppManagers,
    input: InputGroupCall,
    expectedCanonicalInput?: InputGroupCall.inputGroupCall
  ): Promise<{
    block?: Uint8Array,
    nextOffset: number
  }> {
    const updates = await managers.appCallsManager.getGroupCallChainBlocks(input, 0, -1, 1);
    await managers.apiUpdatesManager.processUpdateMessage(updates);
    const chainUpdate = findGroupCallChainUpdate(updates, 0, input, expectedCanonicalInput);
    if(!chainUpdate) {
      throw new Error('Conference chain response did not contain a matching block update');
    }
    const {blocks, next_offset: nextOffset} = chainUpdate;
    if(!Number.isSafeInteger(nextOffset) || nextOffset < 0 || nextOffset < blocks.length) {
      throw new Error('Conference chain response contained an invalid next_offset');
    }
    if(!blocks.length && nextOffset !== 0) {
      throw new Error('Conference chain response omitted a non-empty chain tip');
    }
    return {
      block: blocks[blocks.length - 1],
      nextOffset
    };
  }
}

// made once: a hot update keeps it and moves it onto the edited class (see @helpers/hotRegistry)
const groupCallsController = new GroupCallsController();
DEBUG && (MOUNT_CLASS_TO.groupCallController = groupCallsController);
export default groupCallsController;

if(import.meta.hot) import.meta.hot.accept();
