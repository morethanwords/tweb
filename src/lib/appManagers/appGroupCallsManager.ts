/*
 * Originally from:
 * https://github.com/evgeny-nadymov/telegram-react
 * Copyright (C) 2018 Evgeny Nadymov
 * https://github.com/evgeny-nadymov/telegram-react/blob/master/LICENSE
 */

import type GroupCallConnectionInstance from '@lib/calls/groupCallConnectionInstance';
import safeReplaceObject from '@helpers/object/safeReplaceObject';
import {nextRandomUint} from '@helpers/random';
import {Chat, ChatFull, DataJSON, GroupCall, GroupCallParticipant, GroupCallParticipantVideoSourceGroup, GroupCallStreamChannel, InputFileLocation, InputGroupCall, InputPeer, Message, MessageAction, Peer, PhoneGroupCall, PhoneGroupParticipants, PhoneJoinGroupCall, PhoneJoinGroupCallPresentation, Update, Updates} from '@layer';
import {FOLDER_ID_ALL, NULL_PEER_ID} from '@appManagers/constants';
import {AppManager} from '@appManagers/manager';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {DcId} from '@types';
import assumeType from '@helpers/assumeType';
import {parseVideoStreamInfo} from '@lib/calls/videoStreamInfo';
import sameInputGroupCall from '@lib/calls/helpers/sameInputGroupCall';
import {
  findResolvedGroupCallUpdate,
  getGroupCallInviteLinkFromUpdates,
  getInputGroupCallFromUpdates,
  getUpdatesList,
  groupCallToInput
} from '@lib/calls/helpers/groupCallUpdates';
import {fromTelegramSource, toTelegramSource} from '@lib/calls/utils';
import {CONFERENCE_PREVIEW_PARTICIPANTS_LIMIT, GROUP_CALL_PARTICIPANTS_LOAD_LIMIT} from '@lib/calls/constants';
import pause from '@helpers/schedulers/pause';
import filterUnique from '@helpers/array/filterUnique';
import PendingInvitesStore, {GroupCallPendingInvitesSnapshot} from '@lib/calls/pendingInvites';

export type GroupCallId = GroupCall['id'];

export type ActiveGroupCallEntry = {
  peerId: PeerId,
  rtmp: boolean
};
export type MyGroupCall = GroupCall | Exclude<
  InputGroupCall,
  InputGroupCall.inputGroupCallSlug | InputGroupCall.inputGroupCallInviteMessage
>;

export type GroupCallConnectionType = 'main' | 'presentation';

export type GroupCallJoinAsOptions = {
  peerIds: PeerId[],
  savedPeerId?: PeerId,
  defaultPeerId: PeerId
};

export type JoinGroupCallJsonPayload = {
  fingerprints: {
    fingerprint: string;
    setup: string;
    hash: string;
  }[];
  pwd: string;
  ssrc: number;
  'ssrc-groups': GroupCallParticipantVideoSourceGroup.groupCallParticipantVideoSourceGroup[];
  ufrag: string;
};

// Bound the roster walk even if the server keeps returning full pages with fresh cursors.
const MAX_CONFERENCE_ROSTER_PAGES = 20;
const MAX_RTMP_STATE_MIGRATIONS = 3;
// Match tdesktop's `kMaxInvitePerSlice` for `phone.inviteToGroupCall`.
const MAX_INVITES_PER_REQUEST = 10;

// a `min` row carries no muted_by_you / volume for THIS viewer: keep the local ones (replacing the row wholesale reset a local mute and volume)
function keepPersonalFieldsFromCachedParticipant(cached: GroupCallParticipant, min: GroupCallParticipant) {
  const {pFlags} = min;
  // nor whether it is ours, and an admin's mute would not reach the microphone; another source is this account joining elsewhere (TDLib)
  if(cached.pFlags.self && cached.source === min.source) pFlags.self = true;
  if(cached.pFlags.muted_by_you) pFlags.muted_by_you = true;
  else delete pFlags.muted_by_you;
  if(cached.pFlags.volume_by_admin) pFlags.volume_by_admin = true;
  else delete pFlags.volume_by_admin;
  // a volume an admin set is the one thing a min row may carry (tdesktop applyVolumeFromMin)
  if(!cached.pFlags.volume_by_admin) {
    if(cached.volume !== undefined) min.volume = cached.volume;
    else delete min.volume;
  }
}

type NextOffsetSaveMode = 'skip' | 'initialize' | 'replace';

type ResolvedGroupCallConnection = Update.updateGroupCallConnection & {
  acceptedCallInput: InputGroupCall,
  resolvedCallId?: GroupCallId,
  resolvedAccessHash?: GroupCall.groupCall['access_hash'],
  resolvedGroupCall?: GroupCall.groupCall,
  resolvedChainUpdates?: Update.updateGroupCallChainBlocks[]
};

type MainGroupCallConnectionOptions = Extract<
  GroupCallConnectionInstance['options'],
  {type: 'main'}
>;

function getJoinSource(params: DataJSON): number {
  try {
    const source = (JSON.parse(params.data) as {ssrc?: unknown}).ssrc;
    return typeof(source) === 'number' && Number.isSafeInteger(source) ? source : 0;
  } catch{
    return 0;
  }
}

export type GroupCallOutputSource = 'main' | 'presentation' | number;

export interface GroupCallRtmpState {
  channels: GroupCallStreamChannel[];
  dcId: DcId;
  time: number;
}

export interface CallRecordParams {
  name: string;
  recordVideo: boolean;
  videoHorizontal: boolean;
}

export interface ConferenceRosterSnapshot {
  /** Only a complete walk makes "absent" mean "not in the call"; a truncated one must never drive removals. */
  complete: boolean;
  /** Exact decimal `user_id`s, not PeerIds: the e2e chain uses int64 ids that collide in a JS number above 2^53. Non-user rows are skipped. */
  userIds: string[];
}

export class AppGroupCallsManager extends AppManager {
  private groupCalls: Map<GroupCallId, MyGroupCall>;
  private participants: Map<GroupCallId, Map<PeerId, GroupCallParticipant>>;
  private participantRevisions = new WeakMap<GroupCallParticipant, number>();
  private nextOffsets: Map<GroupCallId, string>;
  private participantFetchGenerations: Map<GroupCallId, number>;
  private participantVersions: Map<GroupCallId, number>;

  private cachedStreamChannels: Map<GroupCallId, Promise<GroupCallRtmpState>>;

  // invokeApiSingleProcess cannot span a multi-request walk, so the dedup lives here
  private conferenceRosterFetches: Map<GroupCallId, Promise<ConferenceRosterSnapshot | false>>;

  private participantsResyncs: Map<GroupCallId, Promise<void>>;

  private _pendingInvites: PendingInvitesStore;
  private get pendingInvites() {
    return this._pendingInvites ??= new PendingInvitesStore((snapshot) => {
      this.rootScope.dispatchEvent('group_call_pending_invites', snapshot);
    });
  }

  protected after() {
    this.name = 'GROUP-CALLS';

    this.groupCalls = new Map<GroupCallId, MyGroupCall>();
    this.participants = new Map<GroupCallId, Map<PeerId, GroupCallParticipant>>();
    this.nextOffsets = new Map<GroupCallId, string>();
    this.participantFetchGenerations = new Map<GroupCallId, number>();
    this.participantVersions = new Map<GroupCallId, number>();

    this.cachedStreamChannels = new Map();
    this.conferenceRosterFetches = new Map();
    this.participantsResyncs = new Map();

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateGroupCall: (update) => {
        this.saveGroupCall(update.call, update.peer ? this.appPeersManager.getPeerId(update.peer) : undefined);
      },

      updateGroupCallParticipants: (update) => this.processGroupCallParticipantsUpdate(update)
    });

    this.rootScope.addEventListener('group_call_update', (groupCall) => {
      if(groupCall._ === 'groupCallDiscarded') {
        this.participants.delete(groupCall.id);
        this.pendingInvites.dropCall(groupCall.id);
      }
    });
  }

  public getCachedParticipants(groupCallId: GroupCallId) {
    let participants = this.participants.get(groupCallId);
    if(!participants) {
      this.participants.set(groupCallId, participants = new Map());
    }

    return participants;
  }

  private getParticipantFetchGeneration(groupCallId: GroupCallId): number {
    return this.participantFetchGenerations.get(groupCallId) || 0;
  }

  private isParticipantFetchGenerationCurrent(groupCallId: GroupCallId, generation: number): boolean {
    return this.getParticipantFetchGeneration(groupCallId) === generation;
  }

  private invalidateParticipantFetches(groupCallId: GroupCallId): void {
    this.participantFetchGenerations.set(
      groupCallId,
      this.getParticipantFetchGeneration(groupCallId) + 1
    );
    this.nextOffsets.delete(groupCallId);
    this.conferenceRosterFetches.delete(groupCallId);
  }

  private saveParticipantVersion(groupCallId: GroupCallId, version: number): void {
    if(!Number.isSafeInteger(version)) return;
    const current = this.participantVersions.get(groupCallId);
    if(current === undefined || version > current) {
      this.participantVersions.set(groupCallId, version);
    }
  }

  private isParticipantVersionOlder(groupCallId: GroupCallId, version: number): boolean {
    const current = this.participantVersions.get(groupCallId);
    return current !== undefined && Number.isSafeInteger(version) && version < current;
  }

  /** Nothing re-delivers the rows of a version-gated drop (legacy chats have no roster poll); one in-flight resync per call. Conferences are excluded: their roster walk self-heals. */
  private resyncParticipantsAfterDroppedUpdate(id: GroupCallId): void {
    const groupCall = this.getGroupCall(id);
    if(!groupCall || groupCall._ !== 'groupCall' || groupCall.pFlags?.conference) return;
    const resyncs = this.participantsResyncs ??= new Map();
    if(resyncs.has(id)) return;

    const promise = (async() => {
      for(let attempt = 0; attempt < 2; ++attempt) {
        const generation = this.getParticipantFetchGeneration(id);
        // * the first page replaces the list, and may lack somebody heard now
        const unmutedSources = groupCall.participants_count > GROUP_CALL_PARTICIPANTS_LOAD_LIMIT ?
          [...this.getCachedParticipants(id).values()]
          .filter(({pFlags}) => !pFlags.muted && !pFlags.self)
          .map(({source}) => fromTelegramSource(source)) :
          [];
        let result: PhoneGroupParticipants, unmuted: GroupCallParticipant[];
        try {
          [result, unmuted] = await Promise.all([
            this.apiManager.invokeApi('phone.getGroupParticipants', {
              call: this.getGroupCallInput(id),
              ids: [],
              sources: [],
              offset: '',
              limit: GROUP_CALL_PARTICIPANTS_LOAD_LIMIT
            }),
            this.getGroupCallParticipantsBySources(id, unmutedSources)
          ]);
        } catch(err) {
          this.log.warn('participants resync after dropped update failed', {id}, err);
          return;
        }

        if(!this.isParticipantFetchGenerationCurrent(id, generation)) return;
        if(this.isParticipantVersionOlder(id, result.version)) {
          // the replica is still behind the gate cursor: one beat to converge, then leave healing to the next update
          if(attempt === 0) {
            await pause(1000);
            continue;
          }
          return;
        }

        this.saveParticipantVersion(id, result.version);
        this.appChatsManager.saveApiChats(result.chats);
        this.appUsersManager.saveApiUsers(result.users);
        const participants = [...result.participants, ...unmuted];
        this.saveApiParticipants(id, participants);
        // * those who left in the updates missed are in no row; the rest of a long list is loaded again by its scroll
        this.dropAbsentParticipants(id, new Set(participants.map(({peer}) => getPeerId(peer))));
        this.nextOffsets.set(id, result.participants.length >= result.count ? '' : result.next_offset);
        this.setParticipantsCount(id, result.count);
        return;
      }
    })().finally(() => {
      resyncs.delete(id);
    });
    resyncs.set(id, promise);
  }

  private processGroupCallParticipantsUpdate(update: Update.updateGroupCallParticipants): void {
    if(update.call._ !== 'inputGroupCall') {
      this.log.warn('updateGroupCallParticipants: non-canonical call input');
      return;
    }

    const call = update.call;
    const currentVersion = this.participantVersions.get(call.id);
    if(this.isParticipantVersionOlder(call.id, update.version)) {
      this.log.warn('updateGroupCallParticipants: ignored stale version', {
        id: call.id,
        version: update.version,
        currentVersion
      });
      this.resyncParticipantsAfterDroppedUpdate(call.id);
      return;
    }

    if(currentVersion !== undefined && update.version > currentVersion + 1) {
      // A forward version gap means intermediate participant deltas were missed. tdlib reloads participants in this case too.
      this.resyncParticipantsAfterDroppedUpdate(call.id);
    }

    this.saveParticipantVersion(call.id, update.version);
    const groupCall = this.saveGroupCall(call);
    if(groupCall._ === 'groupCallDiscarded') return;
    if(groupCall._ === 'groupCall' && update.version > groupCall.version) {
      groupCall.version = update.version;
    }

    // * those who are not in the loaded part of the list leave too; the same update again has counted them already
    if(groupCall._ === 'groupCall' && (currentVersion === undefined || update.version > currentVersion)) {
      const cached = this.getCachedParticipants(call.id);
      const unknownLeft = update.participants.filter(({pFlags, peer}) => pFlags.left && !cached.has(getPeerId(peer))).length;
      if(unknownLeft && groupCall.participants_count > 0) {
        this.setParticipantsCount(call.id, Math.max(0, groupCall.participants_count - unknownLeft));
      }
    }

    this.saveApiParticipants(call.id, update.participants);
  }

  private prepareToSavingNextOffset(groupCallId: GroupCallId) {
    const nextOffsetsMap = this.nextOffsets;
    const generation = this.getParticipantFetchGeneration(groupCallId);

    const setNextOffset = (newNextOffset: string) => {
      if(this.isParticipantFetchGenerationCurrent(groupCallId, generation) &&
        nextOffsetsMap.get(groupCallId) === nextOffset) {
        nextOffsetsMap.set(groupCallId, newNextOffset);
      }
    };

    const nextOffset = nextOffsetsMap.get(groupCallId);
    return {
      generation,
      nextOffset,
      setNextOffset
    };
  }

  public saveApiParticipant(groupCallId: GroupCallId, participant: GroupCallParticipant) {
    const participants = this.getCachedParticipants(groupCallId);

    const peerId = getPeerId(participant.peer);

    // `self` marks only the row the account speaks with (its user, or the channel it joined as), never another user
    if(participant.pFlags.self && peerId.isUser() && peerId !== this.rootScope.myId) {
      this.log.warn('group call participant: another user\'s row marked as ours', {groupCallId, peerId});
      participant = {...participant, pFlags: {...participant.pFlags}};
      delete participant.pFlags.self;
    }

    const oldParticipant = participants.get(peerId);
    const hasLeft = participant.pFlags.left;
    if(!oldParticipant && hasLeft) {
      return;
    }

    if(!participant.pFlags.muted && !participant.pFlags.can_self_unmute) {
      participant.pFlags.can_self_unmute = true;
    }

    if(oldParticipant) {
      if(participant.pFlags.min) {
        keepPersonalFieldsFromCachedParticipant(oldParticipant, participant);
      }
      safeReplaceObject(oldParticipant, participant);
      participant = oldParticipant;
    } else {
      participants.set(peerId, participant);
    }
    this.participantRevisions.set(participant, (this.participantRevisions.get(participant) || 0) + 1);

    const groupCall = this.getGroupCall(groupCallId);
    if(groupCall?._ === 'groupCall') {
      let modified = false;
      if(hasLeft) {
        // clamped like tdesktop: polls carry no `just_joined`, so a `left` could drive the counter below zero
        if(groupCall.participants_count > 0) {
          --groupCall.participants_count;
          modified = true;
        }
      } else if(participant.pFlags.just_joined && !oldParticipant && !participant.pFlags.self) {
        ++groupCall.participants_count;
        modified = true;
      }

      if(modified) {
        this.rootScope.dispatchEvent('group_call_update', groupCall);
      }
    }
    if(hasLeft) {
      participants.delete(peerId);
    } else {
      this.pendingInvites.remove(groupCallId, peerId);
    }

    this.rootScope.dispatchEvent('group_call_participant', {
      groupCallId,
      participant
    });
  }

  public saveApiParticipants(groupCallId: GroupCallId, apiParticipants: GroupCallParticipant[]) {
    if((apiParticipants as any).saved) return;
    (apiParticipants as any).saved = true;
    apiParticipants.forEach((p) => this.saveApiParticipant(groupCallId, p));
  }

  public async editParticipant(groupCallId: GroupCallId, participant: GroupCallParticipant, options: Partial<{
    muted: boolean,
    volume: number,
    raiseHand: boolean,
    videoStopped: boolean,
    videoPaused: boolean,
    presentationPaused: boolean
  }>, optimistic = true) {
    if(optimistic) this.saveApiParticipant(groupCallId, participant);

    const participantPeerId = getPeerId(participant.peer);
    const cachedParticipant = optimistic ? undefined : this.getCachedParticipants(groupCallId).get(participantPeerId);
    const cachedParticipantRevision = cachedParticipant && this.participantRevisions.get(cachedParticipant);
    // Our own row is addressed as whoever we joined as: a channel when we speak as one
    const peerId = participant.pFlags.self && (!participantPeerId || participantPeerId.isUser()) ?
      NULL_PEER_ID :
      participantPeerId;
    const updates = await this.apiManager.invokeApiSingle('phone.editGroupCallParticipant', {
      call: this.getGroupCallInput(groupCallId),
      participant: this.getJoinAsInputPeer(peerId),
      muted: options.muted,
      volume: options.volume,
      raise_hand: options.raiseHand,
      video_paused: options.videoPaused,
      video_stopped: options.videoStopped,
      presentation_paused: options.presentationPaused
    });

    if(!optimistic) {
      const currentParticipant = this.getCachedParticipants(groupCallId).get(participantPeerId);
      const cacheUnchanged = currentParticipant === cachedParticipant &&
        (!currentParticipant || this.participantRevisions.get(currentParticipant) === cachedParticipantRevision);
      if(cacheUnchanged) {
        try {
          this.saveApiParticipant(groupCallId, participant);
        } catch(err) {
          this.log.error('save accepted group call participant failed', err);
        }
      }
    }
    try {
      this.apiUpdatesManager.processUpdateMessage(updates);
    } catch(error) {
      // already accepted: rejecting would make the caller roll back capture
      this.log.error('edit group call participant update processing failed after RPC acceptance', error);
    }
  }

  public getGroupCall(id: GroupCallId) {
    return this.groupCalls.get(id);
  }

  private getJoinAsInputPeer(peerId?: PeerId): InputPeer {
    return !peerId || peerId === this.rootScope.myId ?
      this.appPeersManager.getInputPeerSelf() :
      this.appPeersManager.getInputPeerById(peerId);
  }

  public async getGroupCallJoinAs(peerId: PeerId): Promise<GroupCallJoinAsOptions> {
    const [result, chatFull] = await Promise.all([
      this.apiManager.invokeApiSingle('phone.getGroupCallJoinAs', {
        peer: this.appPeersManager.getInputPeerById(peerId)
      }),
      Promise.resolve(this.appProfileManager.getChatFull(peerId.toChatId())).catch((err): undefined => {
        this.log.warn('chat full for the default join-as failed', err);
        return undefined;
      })
    ]);

    this.appPeersManager.saveApiPeers(result);
    const peerIds = filterUnique(result.peers.map((peer) => getPeerId(peer)));
    const saved = (chatFull as ChatFull.chatFull | ChatFull.channelFull)?.groupcall_default_join_as;
    const savedPeerId = saved && peerIds.includes(getPeerId(saved)) ? getPeerId(saved) : undefined;
    const {myId} = this.rootScope;
    return {
      peerIds,
      savedPeerId,
      defaultPeerId: savedPeerId ?? (peerIds.includes(myId) ? myId : peerIds[0])
    };
  }

  public async saveDefaultGroupCallJoinAs(peerId: PeerId, joinAsPeerId: PeerId): Promise<void> {
    await this.apiManager.invokeApi('phone.saveDefaultGroupCallJoinAs', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      join_as: this.getJoinAsInputPeer(joinAsPeerId)
    });

    const chatFull = this.appProfileManager.getCachedFullChat(peerId.toChatId());
    if(chatFull && chatFull._ !== 'communityFull') {
      chatFull.groupcall_default_join_as = this.appPeersManager.getOutputPeer(joinAsPeerId);
    }
  }

  /** Built from the cached chat list, `call_not_empty` alone is the test (tdesktop ListController); walks the whole cached folder rather than tdesktop's pinned-plus-first-page seed. */
  public async getActiveGroupCalls(): Promise<ActiveGroupCallEntry[]> {
    const peerIds: PeerId[] = [];
    for(const dialog of this.dialogsStorage.getFolderDialogs(FOLDER_ID_ALL)) {
      const {peerId} = dialog;
      if(!peerId || peerId.isUser()) {
        continue;
      }

      const chat = this.appChatsManager.getChat(peerId.toChatId());
      if((chat as Chat.chat | Chat.channel)?.pFlags?.call_not_empty) {
        peerIds.push(peerId);
      }
    }

    // only the call itself carries `rtmp_stream`; a stream is watched, not joined
    return Promise.all(peerIds.map(async(peerId) => {
      let rtmp = false;
      try {
        const chatFull = await this.appProfileManager.getChatFull(peerId.toChatId());
        const input = (chatFull as ChatFull.channelFull)?.call as InputGroupCall.inputGroupCall;
        const call = input && await this.getGroupCallFull(input.id);
        rtmp = call?._ === 'groupCall' && !!call.pFlags.rtmp_stream;
      } catch(err) {
        this.log.warn('active call kind lookup failed', peerId, err);
      }

      return {peerId, rtmp};
    }));
  }

  private savePhoneGroupCall(result: PhoneGroupCall, nextOffsetMode: NextOffsetSaveMode): GroupCall {
    if(result.call._ === 'groupCall' &&
      this.isParticipantVersionOlder(result.call.id, result.call.version)) {
      if(result.participants?.length) {
        this.resyncParticipantsAfterDroppedUpdate(result.call.id);
      }
      const current = this.getGroupCall(result.call.id);
      return current && current._ !== 'inputGroupCall' ? current : result.call;
    }

    if(nextOffsetMode === 'replace' && result.call._ !== 'groupCallDiscarded') {
      this.invalidateParticipantFetches(result.call.id);
    }

    if(result.call._ === 'groupCall') {
      this.saveParticipantVersion(result.call.id, result.call.version);
    }

    this.appUsersManager.saveApiUsers(result.users);
    this.appChatsManager.saveApiChats(result.chats);

    // save the participants first: importing adjusts `just_joined` counters, the saveGroupCall after restores the server count
    if(result.call._ !== 'groupCallDiscarded') {
      this.saveApiParticipants(result.call.id, result.participants);
    }

    const call = this.saveGroupCall(result.call) as GroupCall;
    if(call._ === 'groupCallDiscarded') return call;

    if(nextOffsetMode === 'replace' ||
      (nextOffsetMode === 'initialize' && this.nextOffsets.get(call.id) === undefined)) {
      this.nextOffsets.set(call.id, result.participants_next_offset);
    }

    return call;
  }

  public async getGroupCallFull(id: GroupCallId, override?: boolean): Promise<GroupCall> {
    const call = this.getGroupCall(id);
    if(call && call._ !== 'inputGroupCall' && !(call._ === 'groupCall' && call.pFlags.min) && !override) {
      return call;
    }

    const generation = this.getParticipantFetchGeneration(id);
    const limit = this.getCachedParticipants(id).size ? 0 : GROUP_CALL_PARTICIPANTS_LOAD_LIMIT;
    return this.apiManager.invokeApiSingleProcess({
      method: 'phone.getGroupCall',
      params: {
        call: this.getGroupCallInput(id),
        limit
      },
      processResult: (groupCall) => {
        if(!this.isParticipantFetchGenerationCurrent(id, generation)) {
          const current = this.getGroupCall(id);
          return current && current._ !== 'inputGroupCall' ? current : groupCall.call;
        }

        return this.savePhoneGroupCall(
          groupCall,
          limit ? 'initialize' : 'skip'
        );
      },
      options: {cacheKey: JSON.stringify([id, generation, limit])}
    });
  }

  /** The call as the server has it now (a cached one may be over; tdesktop asks getFullChannel first); `id` narrows it. */
  public async getRunningGroupCall(chatId: ChatId, id?: GroupCallId): Promise<GroupCall.groupCall | undefined> {
    const chatFull = await this.appProfileManager.getChatFull(chatId, true);
    const input = (chatFull as ChatFull.channelFull | ChatFull.chatFull).call as InputGroupCall.inputGroupCall;
    if(input?._ !== 'inputGroupCall' || (id !== undefined && String(input.id) !== String(id))) {
      return;
    }

    const call = await this.getGroupCallFull(input.id);
    return call._ === 'groupCall' ? call : undefined;
  }

  /** The returned peers, call and rows enter the same caches as getGroupCallFull. */
  public async resolveConferenceCall(input: InputGroupCall): Promise<GroupCall> {
    return (await this.fetchConferenceCall(input, 0)).call;
  }

  /** The people come from the response, not the cache, which may hold rows of an earlier visit. */
  public async resolveConferenceCallPreview(input: InputGroupCall, limit = CONFERENCE_PREVIEW_PARTICIPANTS_LIMIT) {
    const {call, participants} = await this.fetchConferenceCall(input, limit);
    return {
      call,
      participantPeerIds: (participants || []).map((participant) => getPeerId(participant.peer))
    };
  }

  private async fetchConferenceCall(input: InputGroupCall, limit: number) {
    const result = await this.apiManager.invokeApi('phone.getGroupCall', {
      call: input,
      limit
    });

    return {
      call: this.savePhoneGroupCall(result, 'replace'),
      participants: result.participants
    };
  }

  /** A `min` call says nothing of the account's own place in it (the flags Android keeps), and any may leave out what has not changed. */
  private keepOwnCallFields(oldCall: GroupCall.groupCall, call: GroupCall.groupCall) {
    call.stream_dc_id ??= oldCall.stream_dc_id;
    if(!call.pFlags.min || oldCall.pFlags.min) return;

    const {can_change_join_muted, can_start_video, creator, can_change_messages_enabled, schedule_start_subscribed} = oldCall.pFlags;
    Object.assign(call.pFlags, {can_change_join_muted, can_start_video, creator, can_change_messages_enabled, schedule_start_subscribed, min: undefined});
    call.invite_link ??= oldCall.invite_link;
  }

  public saveGroupCall(call: MyGroupCall, peerId?: PeerId) {
    const oldCall = this.groupCalls.get(call.id);
    if(call._ === 'groupCall' && oldCall && this.isParticipantVersionOlder(call.id, call.version)) {
      return oldCall;
    }
    if(call._ === 'groupCall') {
      this.saveParticipantVersion(call.id, call.version);
    }
    if(call._ === 'groupCallDiscarded') {
      if(oldCall?._ !== 'groupCallDiscarded') this.invalidateParticipantFetches(call.id);
      if(peerId && !peerId.isUser()) this.appChatsManager.clearGroupCall(peerId.toChatId(), call.id);
    }
    if(call._ === 'groupCall' && oldCall?._ === 'groupCall') {
      this.keepOwnCallFields(oldCall, call);
    }
    const shouldUpdate = call._ !== 'inputGroupCall' && (!oldCall || oldCall._ !== 'groupCallDiscarded');
    if(oldCall) {
      if(shouldUpdate) {
        safeReplaceObject(oldCall, call);
      }

      call = oldCall;
    } else {
      this.groupCalls.set(call.id, call);
    }

    if(shouldUpdate) {
      this.rootScope.dispatchEvent('group_call_update', call as any);
    }

    return call;
  }

  public async createGroupCall(chatId: ChatId, scheduleDate?: number, title?: string, rtmp = false) {
    const updates = await this.apiManager.invokeApi('phone.createGroupCall', {
      peer: this.appPeersManager.getInputPeerById(chatId.toPeerId(true)),
      random_id: nextRandomUint(32),
      schedule_date: scheduleDate,
      title,
      rtmp_stream: rtmp
    });

    const input = getInputGroupCallFromUpdates(updates);
    try {
      if(!input) throw new Error('createGroupCall: no unique active group call in response');
      this.apiUpdatesManager.processUpdateMessage(updates);

      const update = getUpdatesList(updates).find((update): update is Update.updateGroupCall => {
        return update._ === 'updateGroupCall' &&
          update.call._ === 'groupCall' &&
          sameInputGroupCall(groupCallToInput(update.call), input);
      });
      if(!update) throw new Error('createGroupCall: accepted call update disappeared');
      return update.call;
    } catch(error) {
      if(input) {
        try {
          await this.discardGroupCall(input);
        } catch(rollbackError) {
          this.log.warn('createGroupCall: accepted call rollback failed', rollbackError);
        }
      }
      throw error;
    }
  }

  public getGroupCallInput(id: GroupCallId): InputGroupCall {
    const groupCall = this.getGroupCall(id);
    if(!groupCall) throw new Error(`Group call ${id} not found`);
    return groupCallToInput(groupCall as GroupCall.groupCall);
  }

  public async getGroupCallParticipants(id: GroupCallId) {
    const {generation, nextOffset, setNextOffset} = this.prepareToSavingNextOffset(id);

    if(nextOffset !== '') {
      await this.apiManager.invokeApiSingleProcess({
        method: 'phone.getGroupParticipants',
        params: {
          call: this.getGroupCallInput(id),
          ids: [],
          sources: [],
          offset: nextOffset || '',
          limit: GROUP_CALL_PARTICIPANTS_LOAD_LIMIT
        },
        processResult: (groupCallParticipants) => {
          if(!this.isParticipantFetchGenerationCurrent(id, generation)) {
            return;
          }
          if(this.isParticipantVersionOlder(id, groupCallParticipants.version)) {
            // may be the one initial page of a legacy join: discarding it leaves participants without a recv m-line
            this.resyncParticipantsAfterDroppedUpdate(id);
            return;
          }

          const newNextOffset = groupCallParticipants.count === groupCallParticipants.participants.length ? '' : groupCallParticipants.next_offset;

          this.saveParticipantVersion(id, groupCallParticipants.version);
          this.appChatsManager.saveApiChats(groupCallParticipants.chats);
          this.appUsersManager.saveApiUsers(groupCallParticipants.users);
          this.saveApiParticipants(id, groupCallParticipants.participants);

          setNextOffset(newNextOffset);
        },
        // a new main connection must never inherit the previous generation's raw response promise
        options: {cacheKey: JSON.stringify([id, generation, nextOffset || ''])}
      });
    }

    return {
      participants: this.getCachedParticipants(id),
      isEnd: this.nextOffsets.get(id) === ''
    };
  }

  /** Telegram transports SSRCs as signed int32, WebRTC exposes unsigned; the caller validates E2E membership before saving rows. */
  public async getGroupCallParticipantsBySources(
    id: GroupCallId,
    sources: number[]
  ): Promise<GroupCallParticipant[]> {
    const requestedSources = [...new Set(sources)]
    .filter((source) => Number.isSafeInteger(source) && source >= 0 && source <= 0xFFFFFFFF)
    .slice(0, GROUP_CALL_PARTICIPANTS_LOAD_LIMIT);
    if(!requestedSources.length) return [];

    const generation = this.getParticipantFetchGeneration(id);
    const result = await this.apiManager.invokeApi('phone.getGroupParticipants', {
      call: this.getGroupCallInput(id),
      ids: [],
      sources: requestedSources.map(toTelegramSource),
      offset: '',
      limit: GROUP_CALL_PARTICIPANTS_LOAD_LIMIT
    });
    if(!this.isParticipantFetchGenerationCurrent(id, generation)) {
      return [];
    }

    // a targeted slice: its version must neither advance the global cursor nor be rejected by it
    this.appChatsManager.saveApiChats(result.chats);
    this.appUsersManager.saveApiUsers(result.users);
    return result.participants;
  }

  /** `getGroupCallFull` short-circuits on a cached call, so the roster may still be empty: fetch explicitly then. */
  public async getGroupCallPreview(id: GroupCallId, limit: number) {
    const call = await this.getGroupCallFull(id);
    if(call._ !== 'groupCall') {
      return {call, peerIds: [] as PeerId[]};
    }

    let participants = this.getCachedParticipants(id);
    if(!participants.size) {
      ({participants} = await this.getGroupCallParticipants(id));
    }

    const peerIds: PeerId[] = [];
    for(const peerId of participants.keys()) {
      if(peerIds.length >= limit) break;
      peerIds.push(peerId);
    }

    return {call, peerIds};
  }

  /** Conferences get no reliable participant pushes: re-fetches the full list ignoring the cursor and marks absent cached participants `left`. Returns what the server listed (`ConferenceRosterSnapshot`); the roster is NOT the access list (`@lib/calls/e2e/conferenceMembership`). */
  public refreshConferenceParticipants(
    id: GroupCallId,
    options?: {includeSelf?: boolean, selfSource?: number}
  ): Promise<ConferenceRosterSnapshot | false> {
    const groupCall = this.getGroupCall(id);
    if(!groupCall || groupCall._ !== 'groupCall') {
      // nothing to fetch: answer `false` before any dedup so the instance watchdog re-hydrates
      return Promise.resolve(false);
    }

    const existing = this.conferenceRosterFetches.get(id);
    if(existing) {
      return existing;
    }

    const generation = this.getParticipantFetchGeneration(id);
    const promise = this.fetchWholeConferenceRoster(id, generation, options).finally(() => {
      if(this.conferenceRosterFetches.get(id) === promise) {
        this.conferenceRosterFetches.delete(id);
      }
    });
    this.conferenceRosterFetches.set(id, promise);
    return promise;
  }

  /** Walks to a short page: completeness is observed, not inferred from the server's `count` (an inflated count kept it "incomplete" and switched off chain reconciliation). */
  private async fetchWholeConferenceRoster(
    id: GroupCallId,
    generation: number,
    options?: {includeSelf?: boolean, selfSource?: number}
  ): Promise<ConferenceRosterSnapshot | false> {
    if(!this.isParticipantFetchGenerationCurrent(id, generation)) {
      return false;
    }

    const selfPeerId = this.rootScope.myId;
    // some snapshots omit pFlags.self: normalize only the row of our own peer id
    const normalizeParticipant = (participant: GroupCallParticipant): GroupCallParticipant => {
      if(getPeerId(participant.peer) !== selfPeerId || participant.pFlags.self) {
        return participant;
      }
      return {...participant, pFlags: {...participant.pFlags, self: true as const}};
    };
    // a dispatched self row runs the `source !== participant.source` kill switch that ends the call: skip a snapshot whose source differs from the live connection (ghost rows after a reload rejoin)
    const acceptParticipant = (participant: GroupCallParticipant): boolean => {
      if(getPeerId(participant.peer) !== selfPeerId) return true;
      if(!options?.includeSelf) return false;
      if(options.selfSource !== undefined && participant.source !== options.selfSource) {
        this.log.warn('conference roster: skipped stale self row', {
          id,
          snapshotSource: participant.source,
          liveSource: options.selfSource
        });
        return false;
      }
      return true;
    };

    const normalizedParticipants: GroupCallParticipant[] = [];
    let offset = '';
    let count = 0;
    let complete = false;
    // a version change between pages means the union never coexisted: refuse to call it complete (an "absent" participant is marked left and may be evicted via only_left)
    let version: number | undefined;
    let haveVersion = false;

    for(let page = 0; page < MAX_CONFERENCE_ROSTER_PAGES; ++page) {
      const groupCall = this.getGroupCall(id);
      if(!groupCall || groupCall._ !== 'groupCall') {
        return false;
      }

      const result = await this.apiManager.invokeApi('phone.getGroupParticipants', {
        call: this.getGroupCallInput(id),
        ids: [],
        sources: [],
        offset,
        limit: GROUP_CALL_PARTICIPANTS_LOAD_LIMIT
      });

      if(!this.isParticipantFetchGenerationCurrent(id, generation)) {
        return false;
      }
      if(this.isParticipantVersionOlder(id, result.version)) {
        return false;
      }
      this.saveParticipantVersion(id, result.version);

      this.appChatsManager.saveApiChats(result.chats);
      this.appUsersManager.saveApiUsers(result.users);
      const pageParticipants = result.participants.map(normalizeParticipant);
      normalizedParticipants.push(...pageParticipants);
      count = result.count;

      // pages apply as they arrive (the only delivery path for conference rows); only leave-reconciliation needs the complete union
      this.saveApiParticipants(id, pageParticipants.filter(acceptParticipant));

      if(!haveVersion) {
        // track "seen one" separately: a first page with undefined `version` must still latch the check
        haveVersion = true;
        version = result.version;
      } else if(result.version !== version) {
        break;
      }

      // a full page with an empty cursor ends the list too (a 100/200-member roster ends on a full page)
      if(result.participants.length < GROUP_CALL_PARTICIPANTS_LOAD_LIMIT || !result.next_offset) {
        complete = true;
        break;
      }

      // a repeated cursor cannot make progress: stop, not complete
      if(result.next_offset === offset) {
        break;
      }

      offset = result.next_offset;
    }

    const groupCall = this.getGroupCall(id);
    if(!this.isParticipantFetchGenerationCurrent(id, generation) ||
      !groupCall || groupCall._ !== 'groupCall') {
      return false;
    }

    if(!complete) {
      // an incomplete roster disables chain reconciliation, so a backend that never completes the walk switches the defence off: say it loudly
      this.log.warn('conference roster walk did not complete', {id, pages: MAX_CONFERENCE_ROSTER_PAGES, got: normalizedParticipants.length});
    }

    // `left` rows are not roster membership (the chain, not the SFU, is the access list): counting one hides whoever it names. A peer's LAST row decides, rows apply in order
    const lastRows = new Map<string, GroupCallParticipant>();
    for(const participant of normalizedParticipants) {
      const {peer} = participant;
      lastRows.set(peer._ === 'peerUser' ? `user${peer.user_id}` : `peer${getPeerId(peer)}`, participant);
    }
    const live = [...lastRows.values()].filter((p) => !p.pFlags.left);
    const freshPeerIds = new Set(live.map((p) => getPeerId(p.peer)));
    const freshUserIds = live
    .map((p) => (p.peer as Peer.peerUser).user_id)
    .filter((userId) => userId !== undefined)
    .map(String);

    // only safe on a complete roster: with a truncated one "absent" means "on a page we never got"
    if(complete) {
      this.dropAbsentParticipants(id, freshPeerIds);
    }

    this.setParticipantsCount(id, count);

    return {complete, userIds: freshUserIds};
  }

  private dropAbsentParticipants(id: GroupCallId, presentPeerIds: Set<PeerId>): void {
    // snapshot the entries first (saveApiParticipant mutates the map); identify ourselves by IDENTITY, not by the server's pFlags.self, or a row without it would make us synthesise a `left` for ourselves
    for(const [peerId, participant] of [...this.getCachedParticipants(id)]) {
      if(peerId === this.rootScope.myId || participant.pFlags.self || presentPeerIds.has(peerId)) {
        continue;
      }

      this.saveApiParticipant(id, {
        ...participant,
        pFlags: {...participant.pFlags, left: true}
      });
    }
  }

  // the server count is authoritative: polls carry no `just_joined`
  private setParticipantsCount(id: GroupCallId, count: number): void {
    const groupCall = this.getGroupCall(id);
    if(groupCall?._ === 'groupCall' && groupCall.participants_count !== count) {
      groupCall.participants_count = count;
      this.rootScope.dispatchEvent('group_call_update', groupCall);
    }
  }

  private processGroupCallTermination(call: InputGroupCall, updates: Updates): void {
    if(call._ === 'inputGroupCall') {
      this.invalidateParticipantFetches(call.id);
      // clear pagination/cache before processing: a malformed update must not leave stale participant state
      this.participants.delete(call.id);
    }
    try {
      this.apiUpdatesManager.processUpdateMessage(updates);
    } catch(error) {
      // the leave is committed server-side: callers must not retry it
      this.log.error('terminate group call update processing failed after RPC acceptance', error);
    }
  }

  public checkGroupCall(call: InputGroupCall, sources: number[]): Promise<number[]> {
    return this.apiManager.invokeApi('phone.checkGroupCall', {call, sources});
  }

  public async leaveGroupCall(call: InputGroupCall, source: number): Promise<void> {
    const updates = await this.apiManager.invokeApi('phone.leaveGroupCall', {call, source});
    this.processGroupCallTermination(call, updates);
  }

  public async discardGroupCall(call: InputGroupCall): Promise<void> {
    const updates = await this.apiManager.invokeApi('phone.discardGroupCall', {call});
    this.processGroupCallTermination(call, updates);
  }

  public hangUp(id: GroupCallId, discard: true | number) {
    const call = this.getGroupCallInput(id);
    if(discard === true) {
      return this.discardGroupCall(call);
    }
    return this.leaveGroupCall(call, discard);
  }

  public async createConferenceCall(
    params: DataJSON,
    options: MainGroupCallConnectionOptions
  ): Promise<ResolvedGroupCallConnection> {
    if(!options.e2ePublicKey || !options.e2eBlock) {
      throw new Error('createConferenceCall: missing conference key material');
    }

    const updates = await this.apiManager.invokeApi('phone.createConferenceCall', {
      muted: options.isMuted,
      video_stopped: !options.joinVideo,
      join: true,
      random_id: nextRandomUint(32),
      public_key: options.e2ePublicKey,
      block: options.e2eBlock,
      params
    });
    const acceptedCallInput = getInputGroupCallFromUpdates(updates);

    try {
      const connectionUpdate = this.getGroupCallConnectionUpdate(updates, 'createConferenceCall');
      if(!acceptedCallInput) {
        throw new Error('createConferenceCall: no unique active group call in response');
      }
      const groupCallUpdate = findResolvedGroupCallUpdate(updates, acceptedCallInput);
      if(!groupCallUpdate) {
        throw new Error('createConferenceCall: accepted group call update disappeared');
      }
      this.invalidateParticipantFetches(acceptedCallInput.id);
      return this.processAcceptedGroupCallConnection(
        updates,
        connectionUpdate,
        acceptedCallInput,
        groupCallUpdate,
        'createConferenceCall'
      );
    } catch(error) {
      if(acceptedCallInput) {
        try {
          await this.discardGroupCall(acceptedCallInput);
        } catch(rollbackError) {
          this.log.warn('createConferenceCall: accepted create rollback failed', rollbackError);
        }
      }
      throw error;
    }
  }

  public async joinGroupCall(
    groupCallId: GroupCallId,
    params: DataJSON,
    options: GroupCallConnectionInstance['options']
  ): Promise<ResolvedGroupCallConnection> {
    // conference invitees pass `inputGroupCallSlug` / `inputGroupCallInviteMessage`; the join response carries the real id and access_hash
    const groupCallInput = (options.type === 'main' && options.e2eCallInput) ?
      options.e2eCallInput :
      this.getGroupCallInput(groupCallId);
    let invalidatedParticipantFetchCallId: GroupCallId | undefined;
    if(options.type === 'main') {
      const expectedCallInput = groupCallInput._ === 'inputGroupCall' ?
        groupCallInput :
        options.e2eExpectedCallInput;
      if(expectedCallInput?._ === 'inputGroupCall') {
        // invalidate the previous connection before the rejoin RPC: an old page can resolve meanwhile
        this.invalidateParticipantFetches(expectedCallInput.id);
        invalidatedParticipantFetchCallId = expectedCallInput.id;
      }
    }
    let promise: Promise<Updates>;
    if(options.type === 'main') {
      const request: PhoneJoinGroupCall = {
        call: groupCallInput,
        join_as: this.getJoinAsInputPeer(options.joinAs),
        params,
        muted: options.isMuted,
        video_stopped: !options.joinVideo
      };

      if(options.inviteHash) request.invite_hash = options.inviteHash;

      // the server tells a conference join by the presence of both fields
      if(options.e2ePublicKey) request.public_key = options.e2ePublicKey;
      if(options.e2eBlock) request.block = options.e2eBlock;

      promise = this.apiManager.invokeApi('phone.joinGroupCall', request);
      this.log(`[api] joinGroupCall id=${groupCallId}`, request);
    } else {
      const request: PhoneJoinGroupCallPresentation = {
        call: groupCallInput,
        params
      };

      promise = this.apiManager.invokeApi('phone.joinGroupCallPresentation', request);
      this.log(`[api] joinGroupCallPresentation id=${groupCallId}`, request);
    }

    const updates = await promise;
    let acceptedCallInput = groupCallInput;
    try {
      const connectionUpdate = this.getGroupCallConnectionUpdate(updates, 'joinGroupCall');
      // slug/message requests keep their revocable authorization; only the supplied preview identity may be promoted
      const expectedCallInput = options.type === 'main' ? options.e2eExpectedCallInput : undefined;
      const groupCallUpdate = findResolvedGroupCallUpdate(updates, groupCallInput, expectedCallInput);
      if(groupCallInput._ !== 'inputGroupCall' && !groupCallUpdate) {
        throw new Error('joinGroupCall: accepted non-canonical call did not match its preview identity');
      }
      if(groupCallUpdate) acceptedCallInput = groupCallToInput(groupCallUpdate.call);

      if(options.type === 'main' && acceptedCallInput._ === 'inputGroupCall' &&
        (invalidatedParticipantFetchCallId === undefined ||
          String(invalidatedParticipantFetchCallId) !== String(acceptedCallInput.id))) {
        this.invalidateParticipantFetches(acceptedCallInput.id);
        invalidatedParticipantFetchCallId = acceptedCallInput.id;
      }

      return this.processAcceptedGroupCallConnection(
        updates,
        connectionUpdate,
        acceptedCallInput,
        groupCallUpdate,
        'joinGroupCall'
      );
    } catch(error) {
      // the RPC already mutated server state: compensate here, a thrown error loses custom fields through the worker proxy
      try {
        await this.rollbackAcceptedGroupCallJoin(acceptedCallInput, params, options.type);
      } catch(rollbackError) {
        this.log.warn('joinGroupCall: accepted join rollback failed', rollbackError);
      }
      throw error;
    }
  }

  private getGroupCallConnectionUpdate(
    updates: Updates,
    operation: 'createConferenceCall' | 'joinGroupCall'
  ): Update.updateGroupCallConnection {
    const connectionUpdates = getUpdatesList(updates).filter(
      (item): item is Update.updateGroupCallConnection => item._ === 'updateGroupCallConnection'
    );
    if(!connectionUpdates.length) {
      throw new Error(`${operation}: no updateGroupCallConnection in ${updates._}`);
    }
    if(connectionUpdates.length !== 1) {
      throw new Error(`${operation}: multiple updateGroupCallConnection entries in ${updates._}`);
    }
    return connectionUpdates[0];
  }

  private processAcceptedGroupCallConnection(
    updates: Updates,
    connectionUpdate: Update.updateGroupCallConnection,
    acceptedCallInput: InputGroupCall,
    groupCallUpdate: (Update.updateGroupCall & {call: GroupCall.groupCall}) | undefined,
    operation: 'createConferenceCall' | 'joinGroupCall'
  ): ResolvedGroupCallConnection {
    const updatesList = getUpdatesList(updates);
    const resolvedChainUpdates = updatesList.filter(
      (item): item is Update.updateGroupCallChainBlocks => {
        return item._ === 'updateGroupCallChainBlocks' && sameInputGroupCall(item.call, acceptedCallInput);
      }
    );
    const resolvedSubChains = new Set<number>();
    for(const chainUpdate of resolvedChainUpdates) {
      if(resolvedSubChains.has(chainUpdate.sub_chain_id)) {
        throw new Error(
          `${operation}: multiple matching updateGroupCallChainBlocks entries for subchain ${chainUpdate.sub_chain_id} in ${updates._}`
        );
      }
      resolvedSubChains.add(chainUpdate.sub_chain_id);
    }

    this.apiUpdatesManager.processUpdateMessage(updates);

    if(acceptedCallInput._ !== 'inputGroupCall') {
      throw new Error(`${operation}: accepted group call did not resolve a canonical identity`);
    }
    const cachedGroupCall = this.getGroupCall(acceptedCallInput.id);
    if(cachedGroupCall?._ !== 'groupCall') {
      throw new Error(`${operation}: accepted group call is not active after update processing`);
    }
    const resolvedCallInput = groupCallToInput(cachedGroupCall);

    const extended = connectionUpdate as ResolvedGroupCallConnection;
    // cloneable metadata for the controller's compensation if commit, SDP parsing or setRemoteDescription fails after return
    extended.acceptedCallInput = resolvedCallInput;
    if(groupCallUpdate) {
      // keep the native fetchLong form so it stays === the cache key
      extended.resolvedCallId = cachedGroupCall.id;
      extended.resolvedAccessHash = cachedGroupCall.access_hash;
      extended.resolvedGroupCall = cachedGroupCall;
    }
    if(resolvedChainUpdates.length) {
      extended.resolvedChainUpdates = resolvedChainUpdates;
    }
    return extended;
  }

  private async rollbackAcceptedGroupCallJoin(
    call: InputGroupCall,
    params: DataJSON,
    type: GroupCallConnectionType
  ): Promise<void> {
    if(type === 'presentation') {
      return this.leaveGroupCallPresentation(call);
    }
    await this.leaveGroupCall(call, getJoinSource(params));
  }

  public async leaveGroupCallPresentation(call: InputGroupCall): Promise<void> {
    let updates: Updates;
    try {
      updates = await this.apiManager.invokeApi('phone.leaveGroupCallPresentation', {call});
    } catch(error) {
      // the server has none of ours any more, which is what was asked for (as TDLib)
      if((error as ApiError)?.type === 'PARTICIPANT_PRESENTATION_MISSING') return;
      throw error;
    }

    try {
      this.apiUpdatesManager.processUpdateMessage(updates);
    } catch(error) {
      // the source is gone server-side: keep teardown successful
      this.log.error('leave group call presentation update processing failed after RPC acceptance', error);
    }
  }

  public async _fetchRtmpState(
    call: InputGroupCall.inputGroupCall,
    retry = 0,
    dcId?: DcId,
    migrations = 0
  ): Promise<GroupCallRtmpState> {
    const full = await this.getGroupCallFull(call.id);
    if(full._ === 'groupCallDiscarded') {
      throw new Error('Group call discarded');
    }

    dcId ??= full.stream_dc_id || await this.apiManager.getBaseDcId();

    try {
      const res = await this.apiManager.invokeApi('phone.getGroupCallStreamChannels', {call: groupCallToInput(full)}, {dcId});
      return {
        channels: res.channels,
        dcId,
        time: Date.now()
      };
    } catch(error) {
      assumeType<ApiError>(error);

      if(error.type?.indexOf('CALL_MIGRATE') === 0) {
        // bounded: a bare `CALL_MIGRATE_` or a DC naming itself again is a server fault, not a route to follow
        const match = error.type.match(/^CALL_MIGRATE_(\d+)$/);
        const migrateDcId = (match ? +match[1] : 0) as DcId;
        if(!migrateDcId || migrateDcId === dcId || migrations >= MAX_RTMP_STATE_MIGRATIONS) {
          throw error;
        }
        return this._fetchRtmpState(call, retry, migrateDcId, migrations + 1);
      }

      if(error.type === 'GROUPCALL_INVALID' && retry < 3) {
        // this sometimes happens for some reason. retry
        return this._fetchRtmpState(call, retry + 1);
      }

      throw error;
    }
  }

  /** The call is one the app has, by its id; what goes to the server is made from it, never the URL's object. */
  public fetchRtmpState(call: InputGroupCall.inputGroupCall, overwrite?: boolean) {
    const callId = call.id;
    const cached = this.cachedStreamChannels.get(callId);
    if(cached && !overwrite) {
      return cached;
    }

    const fetchPromise = this._fetchRtmpState(call);
    const promise = fetchPromise.finally(() => {
      setTimeout(() => {
        if(this.cachedStreamChannels.get(callId) === promise) {
          this.cachedStreamChannels.delete(callId);
        }
      }, 1000);
    });
    this.cachedStreamChannels.set(callId, promise);
    return promise;
  }

  public async fetchRtmpPart(location: InputFileLocation.inputGroupCallStream, dcId: number) {
    const result = await this.apiFileManager.requestFilePart({
      dcId,
      location: {...location, call: this.getGroupCallInput((location.call as InputGroupCall.inputGroupCall).id)},
      offset: 0,
      limit: 512 * 1024,
      priority: 32,
      floodMaxTimeout: 0
    });

    if(!result.bytes.length) {
      return;
    }

    return parseVideoStreamInfo(result.bytes);
  }

  public fetchRtmpUrl(peerId: PeerId, revoke = false) {
    return this.apiManager.invokeApi('phone.getGroupCallStreamRtmpUrl', {
      peer: this.appPeersManager.getInputPeerById(peerId),
      revoke
    });
  }

  public async startRecording(call: InputGroupCall, params: CallRecordParams) {
    const updates = await this.apiManager.invokeApi('phone.toggleGroupCallRecord', {
      start: true,
      call,
      video: params.recordVideo,
      // `video` and `video_portrait` share flags.2: orientation goes only with a video recording (tdesktop toggleRecording)
      video_portrait: params.recordVideo ? !params.videoHorizontal : undefined,
      title: params.name || undefined
    });

    this.apiUpdatesManager.processUpdateMessage(updates);
  }

  public async stopRecording(call: InputGroupCall) {
    const updates = await this.apiManager.invokeApi('phone.toggleGroupCallRecord', {
      start: false,
      call
    });

    this.apiUpdatesManager.processUpdateMessage(updates);
  }

  public async toggleGroupCallSettings(id: GroupCallId, options: {
    joinMuted?: boolean,
    resetInviteHash?: boolean,
    messagesEnabled?: boolean
  }) {
    const updates = await this.apiManager.invokeApi('phone.toggleGroupCallSettings', {
      call: this.getGroupCallInput(id),
      join_muted: options.joinMuted,
      reset_invite_hash: options.resetInviteHash,
      messages_enabled: options.messagesEnabled
    });

    this.apiUpdatesManager.processUpdateMessage(updates);
  }

  /** Link-only conference (no join flags, as tdesktop MakeConferenceCall): the creator is NOT a participant; unlike `createConferenceCall`, needs no E2E key material. */
  public async createConferenceCallLink(): Promise<{call: InputGroupCall.inputGroupCall, link: string}> {
    const updates = await this.apiManager.invokeApi('phone.createConferenceCall', {
      random_id: nextRandomUint(32)
    });

    const call = getInputGroupCallFromUpdates(updates);
    if(!call) {
      throw new Error('createConferenceCallLink: no unique active group call in response');
    }

    const link = getGroupCallInviteLinkFromUpdates(updates, call);
    if(!link) {
      throw new Error('createConferenceCallLink: call link not found');
    }

    this.apiUpdatesManager.processUpdateMessage(updates);

    return {call, link};
  }

  // An empty title restores the chat's name, as in tdesktop's `GroupCall::changeTitle`.
  public async editGroupCallTitle(id: GroupCallId, title: string): Promise<void> {
    const updates = await this.apiManager.invokeApi('phone.editGroupCallTitle', {
      call: this.getGroupCallInput(id),
      title
    });

    this.apiUpdatesManager.processUpdateMessage(updates);
  }

  /** A refused slice is not an error of the others. */
  public async inviteToGroupCall(id: GroupCallId, userIds: UserId[]): Promise<UserId[]> {
    const call = this.getGroupCallInput(id);
    // invited from the moment they are asked for, and still if their slice is refused (as tdesktop)
    for(const userId of userIds) {
      this.registerPendingInvite(id, userId.toPeerId(false), false);
    }

    const slices: UserId[][] = [];
    for(let i = 0; i < userIds.length; i += MAX_INVITES_PER_REQUEST) {
      slices.push(userIds.slice(i, i + MAX_INVITES_PER_REQUEST));
    }

    const invited = await Promise.all(slices.map(async(slice) => {
      let updates: Updates;
      try {
        updates = await this.apiManager.invokeApi('phone.inviteToGroupCall', {
          call,
          users: slice.map((userId) => this.appUsersManager.getUserInput(userId))
        });
      } catch(err) {
        this.log.warn('invite to group call failed', slice, err);
        return [];
      }

      this.apiUpdatesManager.processUpdateMessage(updates);
      return slice;
    }));

    return invited.flat();
  }

  public async exportGroupCallInvite(id: GroupCallId, canSelfUnmute?: boolean) {
    const result = await this.apiManager.invokeApiSingle('phone.exportGroupCallInvite', {
      call: this.getGroupCallInput(id),
      can_self_unmute: canSelfUnmute || undefined
    });

    return result.link;
  }

  public getPendingInvites(id: GroupCallId): GroupCallPendingInvitesSnapshot {
    return this.pendingInvites.snapshot(id);
  }

  public registerPendingInvite(id: GroupCallId, peerId: PeerId, calling: boolean, messageIds?: number[]) {
    if(this.participants.get(id)?.has(peerId)) {
      return;
    }

    this.pendingInvites.register(id, peerId, calling, messageIds);
  }

  /** Registered before the answer's updates are applied, so a join or edit among them settles the row after (tdesktop inviteToConference). */
  public registerConferenceInvite(call: InputGroupCall, userId: UserId, updates: Updates) {
    const peerId = userId.toPeerId(false);
    let callId: GroupCallId | undefined = call._ === 'inputGroupCall' ? call.id : undefined;
    const messageIds: number[] = [];
    for(const update of getUpdatesList(updates)) {
      if(update._ !== 'updateNewMessage') {
        continue;
      }

      const action = this.getOutgoingConferenceInviteAction(update.message, peerId);
      if(action && (callId === undefined || '' + action.call_id === '' + callId)) {
        callId ??= action.call_id;
        messageIds.push(update.message.id);
      }
    }

    if(callId !== undefined) {
      this.registerPendingInvite(callId, peerId, true, messageIds);
    }
  }

  public registerInvitedToGroupCall(action: MessageAction.messageActionInviteToGroupCall) {
    if(action.call?._ !== 'inputGroupCall') {
      return;
    }

    for(const userId of action.users) {
      this.registerPendingInvite(action.call.id, userId.toPeerId(false), false);
    }
  }

  /** Any edit of an outgoing invitation stops the calling (declined, missed or answered); also for messages not loaded. */
  public onConferenceInviteMessageEdit(message: Message) {
    const peerId = this.getOutgoingConferenceInvitePeerId(message);
    if(peerId) {
      this.pendingInvites.stopCallingByMessage(peerId, message.id);
    }
  }

  public onMessagesDeleted(messageIds: number[]) {
    this.pendingInvites.removeByMessages(messageIds);
  }

  public async stopCallingPendingInvite(id: GroupCallId, peerId: PeerId): Promise<void> {
    const entry = this.pendingInvites.get(id, peerId);
    if(!entry?.calling || !entry.outgoingMessageIds.length) {
      return;
    }

    this.pendingInvites.stopCalling(id, peerId);
    await Promise.all(entry.outgoingMessageIds.map((messageId) => {
      return this.appCallsManager.declineConferenceCallInvite(messageId);
    }));
  }

  public async discardPendingInvite(id: GroupCallId, peerId: PeerId): Promise<void> {
    const entry = this.pendingInvites.get(id, peerId);
    if(!entry?.outgoingMessageIds.length) {
      return;
    }

    this.pendingInvites.remove(id, peerId);
    await this.appMessagesManager.deleteMessages(peerId, entry.outgoingMessageIds, true);
  }

  private getOutgoingConferenceInviteAction(message: Message, peerId?: PeerId) {
    if(message?._ !== 'messageService' ||
      message.action?._ !== 'messageActionConferenceCall' ||
      !message.pFlags.out ||
      message.peer_id?._ !== 'peerUser' ||
      (peerId !== undefined && message.peer_id.user_id.toPeerId(false) !== peerId)) {
      return;
    }

    return message.action;
  }

  private getOutgoingConferenceInvitePeerId(message: Message): PeerId | undefined {
    if(!this.getOutgoingConferenceInviteAction(message)) {
      return;
    }

    return ((message as Message.messageService).peer_id as Peer.peerUser).user_id.toPeerId(false);
  }
}
