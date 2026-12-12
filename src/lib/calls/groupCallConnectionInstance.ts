import forEachReverse from '@helpers/array/forEachReverse';
import createSerializedQueue from '@helpers/createSerializedQueue';
import {GroupCallConnectionType, JoinGroupCallJsonPayload} from '@appManagers/appGroupCallsManager';
import {AppManagers} from '@lib/managers';
import CallConnectionInstanceBase, {CallConnectionInstanceOptions} from '@lib/calls/callConnectionInstanceBase';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import filterServerCodecs from '@lib/calls/helpers/filterServerCodecs';
import fixLocalOffer from '@lib/calls/helpers/fixLocalOffer';
import processMediaSection from '@lib/calls/helpers/processMediaSection';
import {getUnsafeConnectionDataReason} from '@lib/calls/helpers/sdpSafety';
import sameInputGroupCall from '@lib/calls/helpers/sameInputGroupCall';
import senderKind from '@lib/calls/helpers/senderKind';
import {
  applyVideoSendParameters,
  getVideoSimulcastLayerCount,
  SenderVideoConstraint,
  VideoSendContent
} from '@lib/calls/helpers/videoSendParameters';
import {E2E_MAIN_CHANNEL_ID, E2E_SCREENCAST_CHANNEL_ID} from '@lib/calls/constants';
import {ConferenceEntry} from '@lib/calls/localConferenceDescription';
import SDP from '@lib/calls/sdp';
import SDPMediaSection from '@lib/calls/sdp/mediaSection';
import {parseSdp} from '@lib/calls/sdp/utils';
import ANSWER_SERVER_OFFERS from '@lib/calls/answerServerOffers';
import {WebRTCLineType} from '@lib/calls/sdpBuilder';
import {UpdateGroupCallConnectionData} from '@lib/calls/types';
import {InputGroupCall} from '@layer';
import {DRED_SOURCE_BITRATE, GROUP_DRED_PACKET_MS} from '@lib/calls/opusDred/opusDredCall';

// What we ask the server to forward must not scale with the participants it announces: at most this many endpoints get a
// non-zero constraint, the pinned one first.
const MAX_REQUESTED_VIDEO_ENDPOINTS = 16;
// Receive tiers as Telegram iOS requests them (VideoChatParticipantsComponent): pinned at full quality, other tiles as
// thumbnails, medium for all when nothing is pinned. Only the pinned one is "on stage", like tgcalls.
const PINNED_VIDEO_MAX_HEIGHT = 720;
const THUMBNAIL_VIDEO_MAX_HEIGHT = 180;
const GRID_VIDEO_MAX_HEIGHT = 360;
const MIN_VIDEO_HEIGHT = 180;
const REMOTE_VIDEO_CONSTRAINTS_DEBOUNCE_MS = 100;
const REMOTE_VIDEO_CONSTRAINTS_REFRESH_MS = 5000;

export default class GroupCallConnectionInstance extends CallConnectionInstanceBase {
  private groupCall: GroupCallInstance;
  public updateConstraints?: boolean;
  private type: GroupCallConnectionType;
  public options: {
    type: Extract<GroupCallConnectionType, 'main'>,
    isMuted?: boolean,
    joinVideo?: boolean,
    rejoin?: boolean,
    // Who a legacy video chat shows us as: a channel we speak as, or (unset) the account.
    joinAs?: PeerId,
    inviteHash?: string,
    // Conference join: passed as `public_key` + `block`; the server treats the join as a conference iff BOTH are present.
    e2ePublicKey?: Uint8Array,
    e2eBlock?: Uint8Array,
    e2eCreateConference?: boolean,
    // Overrides `inputGroupCall(id, access_hash)`: an invite-link / invite-message join has no personal access_hash yet, and the
    // server echoes the real id+access_hash in the join response.
    e2eCallInput?: InputGroupCall,
    // Canonical identity from previewing a slug/invite-message: the only identity the response may promote to.
    e2eExpectedCallInput?: InputGroupCall.inputGroupCall,
    // Called on CONF_WRITE_CHAIN_INVALID (the chain advanced between fetch and submit): re-fetch the chain head and return a fresh
    // self-add block. WebRTC state is kept; only the block changes (tdlib try_join_group_call).
    e2eRebuildBlock?: () => Promise<Uint8Array>,
    // Completes the worker-local half of a rebuilt join only after the server accepted the exact block, so a rejected proposal never becomes the worker's anchor.
    e2eCommitRebuiltBlock?: () => Promise<void>,
    e2eActivate?: () => Promise<void>,
  } | {
    type: Extract<GroupCallConnectionType, 'presentation'>,
  };

  private updateConstraintsInterval: number;
  private updateConstraintsTimeout: number;
  private negotiationRequested = false;
  private negotiationQueue: Promise<void>;
  private senderVideoConstraint = new SenderVideoConstraint(() => {
    void this.updateVideoSendParameters();
  });
  // setParameters needs the latest getParameters result, so two applied at once would fail the second.
  private videoSendParametersQueue = createSerializedQueue();

  private managers: AppManagers;
  public joinAccepted = false;
  public acceptedCallInput?: InputGroupCall;
  private offeredEntries?: Map<string, ConferenceEntry>;

  constructor(options: CallConnectionInstanceOptions & {
    groupCall: GroupCallConnectionInstance['groupCall'],
    type: GroupCallConnectionInstance['type'],
    options: GroupCallConnectionInstance['options'],
    managers: AppManagers
  }) {
    super(options);
  }

  /** Coalesces negotiationneeded bursts without losing a dirty event that arrives mid-offer; a rejected attempt leaves the flag set so the next event or recovery retries. */
  public requestNegotiation(): Promise<void> {
    this.negotiationRequested = true;
    if(this.negotiationQueue) return this.negotiationQueue;

    const queue = Promise.resolve().then(async() => {
      try {
        while(this.negotiationRequested) {
          this.negotiationRequested = false;
          const joinedExistingNegotiation = !!this.negotiating;
          try {
            await this.negotiate();
          } catch(err) {
            this.negotiationRequested = true;
            throw err;
          }

          // A negotiation already in flight cannot include the change this request was made for.
          if(joinedExistingNegotiation) this.negotiationRequested = true;
        }
      } finally {
        // Clear before the queue Promise settles: in an outer finally a request could mark it dirty in the microtask gap and be lost.
        this.negotiationQueue = undefined;
      }
    });
    this.negotiationQueue = queue;
    return queue;
  }

  public createPeerConnection() {
    if(this.connection) {
      return this.connection;
    }

    const connection = super.createPeerConnection({
      iceServers: [],
      iceTransportPolicy: 'all',
      bundlePolicy: 'max-bundle',
      rtcpMuxPolicy: 'require',
      iceCandidatePoolSize: 0
    });

    // Registered before anyone else's `track` listener: a receiver the server's offer makes takes its entry and transform while
    // the offer is applied, before the answer lets a frame reach it.
    if(ANSWER_SERVER_OFFERS) {
      connection.addEventListener('track', (event) => this.bindOfferedReceiver(event.transceiver));
    }

    return connection;
  }

  private bindOfferedReceiver(transceiver: RTCRtpTransceiver) {
    const entry = this.offeredEntries?.get(transceiver.mid);
    if(!entry || entry.transceiver) {
      return;
    }

    entry.transceiver = transceiver;
    this.groupCall.attachReceiveTransforms(entry);
  }

  public createDataChannel() {
    if(this.dataChannel) {
      return this.dataChannel;
    }

    const dataChannel = super.createDataChannel();

    dataChannel.addEventListener('open', () => {
      this.maybeUpdateRemoteVideoConstraints();
    });

    dataChannel.addEventListener('close', () => {
      this.clearUpdateConstraintsInterval();
    });

    return dataChannel;
  }

  private clearUpdateConstraintsInterval() {
    if(this.updateConstraintsInterval) {
      clearInterval(this.updateConstraintsInterval);
      this.updateConstraintsInterval = undefined;
    }

    if(this.updateConstraintsTimeout) {
      clearTimeout(this.updateConstraintsTimeout);
      this.updateConstraintsTimeout = undefined;
    }
  }

  public closeConnection() {
    // pc.close() does not reliably fire the data channel's `close`, so the constraints timer is stopped here.
    this.clearUpdateConstraintsInterval();
    this.senderVideoConstraint.dispose();
    super.closeConnection();
  }

  protected onDataChannelMessage(message: Record<string, unknown>) {
    if(message.colibriClass !== 'SenderVideoConstraints') {
      return;
    }

    const idealHeight = (message.videoConstraints as {idealHeight?: unknown})?.idealHeight;
    if(typeof idealHeight === 'number') {
      this.log('SenderVideoConstraints', idealHeight);
      this.senderVideoConstraint.request(idealHeight);
    }
  }

  private get videoSendContent(): VideoSendContent {
    return this.type === 'presentation' ? 'screencast' : 'camera';
  }

  /** One layer in Firefox: layers are written into the offer the join is read from, which Firefox never applies (ANSWER_SERVER_OFFERS), so it would send none of the others. */
  public get simulcastLayers() {
    return ANSWER_SERVER_OFFERS ? 1 : getVideoSimulcastLayerCount(this.videoSendContent, !!this.groupCall?.isConference);
  }

  private getVideoSender(): RTCRtpSender | undefined {
    const entry = this.description?.findEntry((entry) => {
      return entry.type === 'video' &&
        (entry.direction === 'sendonly' || entry.direction === 'sendrecv') &&
        !!entry.transceiver;
    });
    return entry?.transceiver.sender;
  }

  /** Encodings only exist once the (munged) offer is applied, so this runs after every negotiation and on each SenderVideoConstraints change. */
  public updateVideoSendParameters(): Promise<void> {
    return this.videoSendParametersQueue.enqueue(async() => {
      try {
        const sender = this.getVideoSender();
        if(!sender || this.connection?.signalingState === 'closed') {
          return;
        }

        await applyVideoSendParameters(sender, this.videoSendContent, this.senderVideoConstraint.value);
      } catch(err) {
        this.log?.warn?.('setting video sender parameters failed', err);
      }
    });
  }

// The SFU's answer is interpolated into the SDP (ufrag/pwd/fingerprints, codec tables), so it gets the 1-on-1 signalling's
// shape-and-line-safety check; throwing is the fail-closed path.
  private parseConnectionData(raw: string): UpdateGroupCallConnectionData {
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch(err) {
      this.log.error('group call connection data is not JSON', err);
    }

    const reason = getUnsafeConnectionDataReason(data);
    if(reason !== undefined) {
      throw new Error(`Invalid group call connection data: ${reason}`);
    }

    return data as UpdateGroupCallConnectionData;
  }

  public createDescription() {
    if(this.description) {
      return this.description;
    }

    const description = super.createDescription();
    // Our microphone re-encoded with Opus DRED: iOS's 60 ms packets, made
    // from a 64 kbit/s source (OpusDredCall).
    if(this.type === 'main' && this.groupCall.opusDred?.send) {
      description.outgoingAudio = {packetMs: GROUP_DRED_PACKET_MS, maxAverageBitrate: DRED_SOURCE_BITRATE};
    }

    return description;
  }

  public appendStreamToConference(
    onSenderCreated?: (sender: RTCRtpSender) => void,
    throwOnReplaceError = false
  ) {
    return super.appendStreamToConference(onSenderCreated, throwOnReplaceError);
  }

  private async invokeGroupCallConnection(localSdp: SDP, mainChannels: SDPMediaSection[], options: GroupCallConnectionInstance['options']) {
    const {groupCall, description} = this;
    const groupCallId = groupCall.id;

    // DTLS role (client = passive, SFU = active) is the same for legacy and conference calls.
    const processedChannels = mainChannels.map((section) => {
      const processed = processMediaSection(localSdp, section);

      this.sources[processed.entry.type as 'video' | 'audio'] = processed.entry;

      return processed;
    });

    const audioChannel = processedChannels.find((channel) => channel.media.mediaType === 'audio');
    const videoChannel = processedChannels.find((channel) => channel.media.mediaType === 'video');
    let {source, params} = audioChannel || {};
    const useChannel = videoChannel || audioChannel;

    const channels: {[type in WebRTCLineType]?: typeof audioChannel} = {
      audio: audioChannel,
      video: videoChannel
    };

    description.entries.forEach((entry) => {
      if(entry.direction === 'sendonly') {
        const channel = channels[entry.type];
        if(!channel) return;

        description.setEntrySource(entry, channel.sourceGroups || channel.source);
        description.setEntryPeerId(entry, this.groupCall.myId);
      }
    });

    if(params !== useChannel.params) {
      const data: JoinGroupCallJsonPayload = JSON.parse(useChannel.params.data);
      // A screen-only offer can have no audio source, so its join payload can omit `ssrc`.
      if(source) data.ssrc = source;
      else delete data.ssrc;
      params = {
        _: 'dataJSON',
        data: JSON.stringify(data)
      };
    }

    // CONF_WRITE_CHAIN_INVALID (the chain advanced between fetch and submit) refetches the head, rebuilds the self-add block and
    // resubmits, up to 5 times. The rebuild callback is stripped before forwarding: `this.managers` is a worker proxy and
    // postMessage's structured clone refuses functions (silently hanging the call on some browsers).
    const rebuildBlock = options.type === 'main' && !options.e2eCreateConference ?
      options.e2eRebuildBlock :
      undefined;
    const commitRebuiltBlock = options.type === 'main' ? options.e2eCommitRebuiltBlock : undefined;
    const activateE2e = options.type === 'main' ? options.e2eActivate : undefined;
    const stripCallback = <T extends typeof options>(o: T): T =>
      (o.type === 'main' ? {
        ...o,
        e2eRebuildBlock: undefined,
        e2eCommitRebuiltBlock: undefined,
        e2eActivate: undefined
      } : o) as T;
    const maxRetries = 5;
    let update: Awaited<ReturnType<typeof this.managers.appGroupCallsManager.joinGroupCall>>;
    let activeOptions = options;
    let rebuiltBlock = false;
    for(let attempt = 0; ; attempt++) {
      try {
        if(activeOptions.type === 'main' && activeOptions.e2eCreateConference) {
          update = await this.managers.appGroupCallsManager.createConferenceCall(
            params,
            stripCallback(activeOptions)
          );
        } else {
          update = await this.managers.appGroupCallsManager.joinGroupCall(
            groupCallId,
            params,
            stripCallback(activeOptions)
          );
        }
        break;
      } catch(err) {
        const msg = (err as {type?: string} | Error & {type?: string})?.type ??
          (err instanceof Error ? err.message : String(err));
        const isChainRace = typeof msg === 'string' && msg.startsWith('CONF_WRITE_CHAIN_INVALID');
        if(!isChainRace || attempt >= maxRetries - 1) throw err;
        if(!rebuildBlock) throw err;
        const newBlock = await rebuildBlock();
        rebuiltBlock = true;
        activeOptions = {...activeOptions, e2eBlock: newBlock} as typeof activeOptions;
      }
    }

    // Invitee paths join under a placeholder instance id; the server hands back the real id+access_hash in updateGroupCall.
    const extras = update;
    // Store the accepted identity before anything that can throw: the server has already installed our participant and source.
    this.acceptedCallInput = extras.acceptedCallInput ??
      (activeOptions.type === 'main' ? activeOptions.e2eCallInput : undefined);
    this.joinAccepted = true;
    const promotedPlaceholder = extras.resolvedCallId != null && extras.resolvedCallId !== this.groupCall.id;
    if(promotedPlaceholder) {
      this.groupCall.id = extras.resolvedCallId;
    }

    // Take the access_hash the join returned: a cached call left over from an earlier session carries a stale one (a rejoin mints
    // a new hash), and every request built from it fails GROUPCALL_INVALID.
    if(extras.resolvedGroupCall) {
      this.groupCall.groupCall = extras.resolvedGroupCall;
    }
    const cachedCall = this.groupCall.groupCall;
    if(extras.resolvedAccessHash != null && cachedCall?._ === 'groupCall') {
      cachedCall.access_hash = extras.resolvedAccessHash as typeof cachedCall.access_hash;
    }

    const canonicalInput = this.groupCall.toInputGroupCall();
    if(!canonicalInput) {
      throw new Error('Conference join response did not resolve a canonical group call');
    }

    const acceptedChainUpdates: NonNullable<typeof extras.resolvedChainUpdates> = [];
    const acceptedSubChains = new Set<number>();
    for(const chainUpdate of extras.resolvedChainUpdates || []) {
      if(!sameInputGroupCall(chainUpdate.call, canonicalInput)) continue;
      if(acceptedSubChains.has(chainUpdate.sub_chain_id)) {
        throw new Error('Conference join response contained multiple chain slices for one subchain');
      }
      acceptedSubChains.add(chainUpdate.sub_chain_id);
      acceptedChainUpdates.push(chainUpdate);
    }

    // A rebuilt proposal becomes the worker anchor only after the RPC carrying it was accepted and the placeholder promoted.
    if(rebuiltBlock) {
      if(!commitRebuiltBlock) {
        throw new Error('Conference join block was rebuilt without a worker commit callback');
      }
      await commitRebuiltBlock();
    }

    // Apply the join response through its authoritative initial path before activation: invite placeholders missed the push that
    // canonical joins may have buffered, and later pushes must not rebase the compacted verification cursor.
    for(const chainUpdate of acceptedChainUpdates) {
      const accepted = await this.groupCall.deliverAcceptedE2eJoinChainBlocks(
        chainUpdate.sub_chain_id,
        chainUpdate.blocks,
        chainUpdate.next_offset
      );
      if(!accepted) {
        throw new Error('Conference join response contained an invalid chain slice');
      }
    }

    await activateE2e?.();

    const data = this.parseConnectionData(update.params.data);

    data.audio = data.audio || groupCall.connections.main.description.audio;
    description.setData(data);
    filterServerCodecs(mainChannels, data);

    return data;
  }

  // The entry of each section of a negotiated SDP, in its order; one whose entry is gone stays, rejected.
  private getSectionEntries(sections: SDPMediaSection[]) {
    return sections.map((section) => {
      let entry = this.description.getEntryByMid(section.mid);
      if(!entry) {
        entry = new ConferenceEntry(section.mid, section.mediaType);
        entry.setDirection('inactive');
      }

      return entry;
    });
  }

  /** The server's side as its answers describe it. Sections whose participants left are rejected, and their entries and playback elements go with them — even if applying the SDP fails. */
  private generateServerSdp(bundle: string[], entries: ConferenceEntry[]) {
    const {description} = this;
    const sdp = description.generateSdp({bundle, entries, isAnswer: true});
    const rejected = entries.filter((entry) => entry.shouldBeSkipped(true) && description.getEntryByMid(entry.mid) === entry);
    rejected.forEach((entry) => description.deleteEntry(entry));
    if(rejected.length) {
      this.groupCall?.releaseRemovedEntries?.(rejected);
    }

    return sdp;
  }

  private async negotiateRemoteOffer() {
    const {connection, description} = this;
    const log = this.log.bindPrefix('remoteOffer');
    const negotiatedSections = connection.remoteDescription ? parseSdp(connection.remoteDescription.sdp).media : [];
    const negotiatedMids = new Set(negotiatedSections.map((section) => section.mid));
    const entries = this.getSectionEntries(negotiatedSections);
    description.entries.filter((entry) => !negotiatedMids.has(entry.mid)).forEach((entry) => {
      if(entry.direction === 'inactive') {
        description.deleteEntry(entry);
        return;
      }

      // A rejected section takes a new stream of its kind, as a browser's own offer reuses one, so the call doesn't grow a section per participant that came and went.
      const rejected = entries.findIndex((section) => section.type === entry.type && !description.getEntryByMid(section.mid));
      if(rejected !== -1) entries[rejected] = entry;
      else entries.push(entry);
    });

    const sdp = this.generateServerSdp(
      entries.filter((entry) => !entry.shouldBeSkipped(true)).map((entry) => entry.mid),
      entries
    );

    this.offeredEntries = new Map(entries.filter((entry) => !entry.transceiver).map((entry) => [entry.mid, entry]));
    try {
      log('[sdp] setRemoteDescription', sdp);
      await connection.setRemoteDescription({type: 'offer', sdp});
      // A receiver that fired no `track` still takes its entry before the answer lets a frame through.
      connection.getTransceivers().forEach((transceiver) => this.bindOfferedReceiver(transceiver));
    } finally {
      this.offeredEntries = undefined;
    }

    const answer = await connection.createAnswer();
    log('[sdp] setLocalDescription', answer.sdp);
    await connection.setLocalDescription(answer);
    log('end');
  }

  protected async negotiateInternal() {
    const {connection, description} = this;
    const isNewConnection = connection.iceConnectionState === 'new' && !description.getEntryByMid('0').source;
    if(ANSWER_SERVER_OFFERS && !isNewConnection) {
      return this.negotiateRemoteOffer();
    }

    const log = this.log.bindPrefix('startNegotiation');
    log('start');

    const originalOffer = await connection.createOffer({iceRestart: false});

    if(isNewConnection && this.dataChannel) {
      const dataChannelEntry = description.createEntry('application');
      dataChannelEntry.setDirection('sendrecv');
    }

    const {sdp: localSdp, offer} = fixLocalOffer({
      offer: originalOffer,
      data: description,
      simulcastLayers: this.simulcastLayers
    });

    // Firefox only reads its offer for the join: the server's side is offered to it after.
    if(!ANSWER_SERVER_OFFERS) {
      log('[sdp] setLocalDescription', offer.sdp);
      await connection.setLocalDescription(offer);
    }

    const mainChannels = localSdp.media.filter((media) => {
      return media.mediaType !== 'application' && media.isSending;
    });

    if(isNewConnection) {
        await this.invokeGroupCallConnection(localSdp, mainChannels, this.options);
      this.clearE2eJoinSecrets();
    }

    if(ANSWER_SERVER_OFFERS) {
      return this.negotiateRemoteOffer();
    }

    const isAnswer = true;
    const bundle = localSdp.bundle;
    forEachReverse(bundle, (mid, idx, arr) => {
      const entry = description.getEntryByMid(mid);
      // Mids added by addTransceiver outside the LocalConferenceDescription (pre-added recvonly transceivers for receive-side e2e
      // transforms) have no entry: leave them as-is, Chrome's SDP for them is valid.
      if(entry && entry.shouldBeSkipped(isAnswer)) {
        arr.splice(idx, 1);
      }
    });

    const answerDescription: RTCSessionDescriptionInit = {
      type: 'answer',
      sdp: this.generateServerSdp(bundle, this.getSectionEntries(localSdp.media))
    };

    log(`[sdp] setRemoteDescription signaling=${connection.signalingState} ice=${connection.iceConnectionState} gathering=${connection.iceGatheringState} connection=${connection.connectionState}`, answerDescription.sdp);
    await connection.setRemoteDescription(answerDescription);

    log('end');
  }

  public negotiate() {
    let promise = this.negotiating;
    if(promise) {
      return promise;
    }

    promise = super.negotiate();

    // Don't attach e2e transforms here: Chrome rejects RTCRtpScriptTransform after the first encoded frame. Senders get theirs
    // pre-negotiate in groupCallsController.joinConferenceCommon, receivers in GroupCallInstance.onParticipantUpdate.

    if(this.updateConstraints) {
      void promise.then(() => {
        this.updateConstraints = false;
        this.scheduleRemoteVideoConstraintsUpdate();
      }, (): undefined => undefined);
    }

    void promise.then(() => this.updateVideoSendParameters(), (): undefined => undefined);

    return promise;
  }

  public clearE2eJoinSecrets(): void {
    if(this.options.type !== 'main') return;
    this.options.e2eRebuildBlock = undefined;
    this.options.e2eCommitRebuiltBlock = undefined;
    this.options.e2eActivate = undefined;
  }

  /** Sends ReceiverVideoConstraints shortly; debounced so a burst is one message (the periodic resend is up to 5 s away). */
  public scheduleRemoteVideoConstraintsUpdate() {
    if(this.updateConstraintsTimeout) {
      return;
    }

    this.updateConstraintsTimeout = window.setTimeout(() => {
      this.updateConstraintsTimeout = undefined;
      this.maybeUpdateRemoteVideoConstraints();
    }, REMOTE_VIDEO_CONSTRAINTS_DEBOUNCE_MS);
  }

  public maybeUpdateRemoteVideoConstraints() {
    if(this.dataChannel?.readyState !== 'open') {
      return;
    }

    this.log('maybeUpdateRemoteVideoConstraints');

    // * https://github.com/TelegramMessenger/tgcalls/blob/6f2746e04c9b040f8c8dfc64d916a1853d09c4ce/tgcalls/group/GroupInstanceCustomImpl.cpp#L2549
    type VideoConstraints = {minHeight?: number, maxHeight: number};
    const obj: {
      colibriClass: 'ReceiverVideoConstraints',
      constraints: {[endpoint: string]: VideoConstraints},
      defaultConstraints: VideoConstraints,
      onStageEndpoints: string[]
    } = {
      colibriClass: 'ReceiverVideoConstraints',
      constraints: {},
      defaultConstraints: {maxHeight: 0},
      onStageEndpoints: []
    };

    const pinnedSource = this.groupCall?.pinnedSource;
    const videoEntries = this.description.entries.filter((entry) => {
      return entry.direction === 'recvonly' && entry.type === 'video';
    });
    // Anything pinned — our own camera or screen included — takes the stage and
    // moves every other tile to the thumbnail column.
    const hasPinned = pinnedSource !== undefined;
    videoEntries.sort((a, b) => Number(b.source === pinnedSource) - Number(a.source === pinnedSource));
    for(const entry of videoEntries.slice(0, MAX_REQUESTED_VIDEO_ENDPOINTS)) {
      const {endpoint} = entry;
      let maxHeight: number;
      if(!hasPinned) {
        maxHeight = GRID_VIDEO_MAX_HEIGHT;
      } else if(entry.source === pinnedSource) {
        maxHeight = PINNED_VIDEO_MAX_HEIGHT;
        obj.onStageEndpoints.push(endpoint);
      } else {
        maxHeight = THUMBNAIL_VIDEO_MAX_HEIGHT;
      }

      obj.constraints[endpoint] = {minHeight: MIN_VIDEO_HEIGHT, maxHeight};
    }

    this.sendDataChannelData(obj);

    if(!Object.keys(obj.constraints).length) {
      this.clearUpdateConstraintsInterval();
    } else if(!this.updateConstraintsInterval) {
      this.updateConstraintsInterval = window.setInterval(
        this.maybeUpdateRemoteVideoConstraints.bind(this),
        REMOTE_VIDEO_CONSTRAINTS_REFRESH_MS
      );
    }
  }

  public addInputVideoStream(stream: MediaStream): Promise<void> {
    this.groupCall.saveInputVideoStream(stream, this.type);

    this.streamManager.addStream(stream, 'input');
    return this.appendInputStreamWithE2e();
  }

  /** Re-attaches the StreamManager's input tracks to a new presentation connection; the transform hook stays here to keep the createTransceiver → transform → replaceTrack order. */
  public appendInputStreamWithE2e(): Promise<void> {
    // Attach the e2e send transform in the createTransceiver→replaceTrack gap (the only window Chrome accepts it). The main
    // connection's senders are wired at join; this fires for the presentation connection, whose screen share would otherwise go
    // out UNENCRYPTED.
    return this.appendStreamToConference((sender) => {
      const kind = senderKind(this.connection, sender);
      // Screencast video gets its own e2e channel so its replay window doesn't contend with camera/audio; only distinctness
      // matters (the peer doesn't validate the id).
      const channelId = this.type === 'presentation' && kind === 'video' ?
        E2E_SCREENCAST_CHANNEL_ID :
        E2E_MAIN_CHANNEL_ID;
      this.groupCall.attachE2eSendTransform(sender, kind, channelId, this.type === 'main');
    }, true);
  }
}
