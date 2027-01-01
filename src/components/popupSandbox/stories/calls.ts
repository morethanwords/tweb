import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import apiManagerProxy from '@lib/apiManagerProxy';
import CALL_STATE from '@lib/calls/callState';
import type {AvailableReaction, Document, GroupCall, GroupCallParticipant, GroupCallParticipantVideo, MessageEntity, TextWithEntities} from '@layer';
import type {GroupCallChatMessage} from '@appManagers/appGroupCallMessagesManager';
import type {GroupCallId} from '@appManagers/appGroupCallsManager';
import type {GroupCallPendingInvitesSnapshot} from '@lib/calls/pendingInvites';
import {NULL_PEER_ID} from '@appManagers/constants';
import {defineScreenshotStories, defineStories, PopupStory} from '../registry';
import type {PopupStoryContext} from '../context';
import {animatedStickerDocument, videoChatUsers} from '../fixtures';
import availableReactionToReaction from '@appManagers/utils/reactions/availableReactionToReaction';
import lottieLoader, {LottieAssetName} from '@lib/lottie/lottieLoader';
import waitForElement, {storyGuard, waitForMenu} from '../waitForElement';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

const FINGERPRINT: [string, string, string, string] = ['🐶', '🌴', '🎩', '🍎'];

function sandboxStreams(withVideo: boolean) {
  const audioContext = new AudioContext();
  const audio = audioContext.createMediaStreamDestination().stream;
  const streams: {ownAudio: MediaStream, video?: MediaStream, ownVideo?: MediaStream} = {ownAudio: audio};

  const camera = withVideo && sandboxCanvasStream(640, 480, 30, (context, frame) => {
    const {width, height} = context.canvas;
    const shift = (frame * 4) % width;
    const gradient = context.createLinearGradient(shift - width, 0, shift, height);
    gradient.addColorStop(0, '#3e917a');
    gradient.addColorStop(0.5, '#53a4d1');
    gradient.addColorStop(1, '#a667d5');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
  });
  if(camera) {
    streams.video = streams.ownVideo = camera.stream;
  }

  return {
    streams,
    dispose: () => {
      camera && camera.dispose();
      audio.getTracks().forEach((track) => track.stop());
      audioContext.close();
    }
  };
}

// The call panel mounts a video tile only after it decodes frames. A static stream leaves the fixture in its avatar layout.
function sandboxCanvasStream(
  width: number,
  height: number,
  fps: number,
  draw: (context: CanvasRenderingContext2D, frame: number) => void
) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');

  let frame = 0;
  const paint = () => {
    if(context) draw(context, frame++);
  };
  paint();
  const interval = window.setInterval(paint, 1000 / fps);
  const stream = canvas.captureStream(fps);
  return {
    stream,
    dispose: () => {
      clearInterval(interval);
      stream.getTracks().forEach((track) => track.stop());
    }
  };
}

const sandboxGroupCall: GroupCall.groupCall = {
  _: 'groupCall',
  pFlags: {can_change_join_muted: true},
  id: '1',
  access_hash: '1',
  participants_count: 3,
  title: 'Sandbox video chat',
  unmuted_video_limit: 4,
  version: 1
};

type GroupCallStoryOptions = {
  videos?: number,
  selfVideo?: boolean,
  presentation?: boolean,
  conference?: 'verified' | 'syncing',
  pendingInvites?: boolean,
  rejoining?: true | 'unlisted',
  messages?: true,
  participantMenu?: 'admin' | 'member',
  noTitle?: boolean,
  noChat?: boolean,
  selfHand?: 'lowered' | 'raised',
  participantStates?: boolean,
  pinVideo?: boolean,
  menuTarget?: 'self' | 'pending' | 'forceMuted' | 'mutedForMe'
};

const sandboxMessagesGroupCall: GroupCall.groupCall = {
  ...sandboxGroupCall,
  pFlags: {can_change_join_muted: true, messages_enabled: true, can_change_messages_enabled: true}
};

const REACTION_ANIMATIONS: Record<DocId, LottieAssetName> = {'9311': 'Diamond', '9312': 'StarReactionEffect1'};
const reactionDocument = (id: DocId): Document.document => ({...animatedStickerDocument, id, access_hash: id});
const sandboxReactions = ['👍', '❤', '🔥', '🎉', '😁', '😱', '😢', '🙏'].map((reaction): AvailableReaction => ({
  _: 'availableReaction',
  pFlags: {},
  reaction,
  title: reaction,
  static_icon: reactionDocument('9311'),
  appear_animation: reactionDocument('9311'),
  select_animation: reactionDocument('9311'),
  activate_animation: reactionDocument('9311'),
  effect_animation: reactionDocument('9312'),
  around_animation: reactionDocument('9312'),
  center_icon: reactionDocument('9311')
}));

const sandboxReactionManagers = {
  appReactionsManager: {
    getAvailableReactionsByMessage: () => ({
      type: 'chatReactionsAll' as const,
      reactions: sandboxReactions.map(availableReactionToReaction)
    }),
    getRecentReactions: () => []
  },
  apiFileManager: {
    downloadMedia: ({media}: {media: Document.document}) => {
      return fetch(lottieLoader.makeAssetUrl(REACTION_ANIMATIONS[media.id] ?? 'Diamond')).then((response) => response.blob());
    }
  }
};

function sandboxCallMessages(ctx: PopupStoryContext) {
  const date = Math.floor(Date.now() / 1000);
  const plain = (text: string, entities: MessageEntity[] = []) => ({_: 'textWithEntities' as const, text, entities});
  const messages: GroupCallChatMessage[] = ([
    {key: 1, fromId: ctx.peer('private'), date, text: plain('Can everyone hear me?')},
    {key: 2, fromId: ctx.peer('bot'), date, text: plain('Loud and clear, and here is a longer one that has to wrap onto a second line of the panel 👍', [
      {_: 'messageEntityBold', offset: 0, length: 14},
      {_: 'messageEntitySpoiler', offset: 28, length: 12}
    ])},
    {key: 3, fromId: ctx.peer('private'), date, text: plain('שלום לכולם')},
    {key: 4, fromId: ctx.peer('self'), date, text: plain('This one did not go through'), failed: true}
  ] as GroupCallChatMessage[]).map((message) => ({...message, encrypted: true}));

  const changed = () => rootScope.dispatchEvent('group_call_messages', {callId: sandboxGroupCall.id});
  return {
    getMessages: () => messages.slice(),
    sendMessage: async(_callId: GroupCallId, text: TextWithEntities) => {
      const message: GroupCallChatMessage = {
        key: messages.length + 1,
        fromId: ctx.peer('self'),
        date,
        text,
        encrypted: true,
        pending: true
      };
      messages.push(message);
      changed();
      await pause(500);
      messages[messages.indexOf(message)] = {...message, pending: undefined};
      changed();
      await pause(3000);
      messages.pop();
      changed();
    }
  };
}

function sandboxNoPendingInvites(groupCallId: GroupCallId): GroupCallPendingInvitesSnapshot {
  return {groupCallId, revision: 0, invites: []};
}

function sandboxPendingInvites(): GroupCallPendingInvitesSnapshot {
  const [calling, invited] = videoChatUsers.slice(-2).map((user) => user.id.toPeerId(false));
  return {
    groupCallId: sandboxGroupCall.id,
    revision: 1,
    invites: [
      {peerId: calling, calling: true, outgoingMessageIds: [1]},
      {peerId: invited, calling: false, outgoingMessageIds: [2]}
    ]
  };
}

type GroupCallRosterRow = {
  peerId: PeerId,
  self?: boolean,
  muted?: boolean,
  cannotSelfUnmute?: boolean,
  mutedByYou?: boolean,
  raiseHand?: boolean,
  speaking?: boolean,
  video?: 'landscape' | 'portrait',
  presentation?: boolean
};

let roster: ReturnType<typeof groupCallRoster>;

const VIDEO_SOURCE_BASE = 1000;
const PRESENTATION_SOURCE_BASE = 2000;

function makeParticipantVideo(source: number): GroupCallParticipantVideo {
  return {
    _: 'groupCallParticipantVideo',
    pFlags: {},
    endpoint: 'sandbox-' + source,
    source_groups: [{_: 'groupCallParticipantVideoSourceGroup', semantics: 'SIM', sources: [source]}]
  };
}

function groupCallRoster(ctx: PopupStoryContext, options: GroupCallStoryOptions = {}) {
  const {videos = 0} = options;
  const extraStates: GroupCallRosterRow[] = options.participantStates ? [
    {peerId: videoChatUsers[0].id.toPeerId(false), muted: true, mutedByYou: true},
    {peerId: videoChatUsers[1].id.toPeerId(false), speaking: true},
    {peerId: videoChatUsers[2].id.toPeerId(false), muted: true, cannotSelfUnmute: true, raiseHand: true}
  ] : [];
  const rows: GroupCallRosterRow[] = [
    {
      peerId: ctx.peer('self'),
      self: true,
      muted: true,
      cannotSelfUnmute: !!options.selfHand,
      raiseHand: options.selfHand === 'raised',
      video: options.selfVideo ? 'landscape' : undefined
    },
    {peerId: ctx.peer('private'), video: videos > 0 ? 'landscape' : undefined, presentation: options.presentation},
    ...extraStates,
    ...videoChatUsers.slice(extraStates.length, Math.max(extraStates.length, videos - 1)).map((user, index): GroupCallRosterRow => ({
      peerId: user.id.toPeerId(false),
      muted: index % 2 === 0,
      video: index % 3 === 1 ? 'portrait' : 'landscape'
    })),
    {peerId: ctx.peer('bot'), muted: true}
  ];

  const participants = rows.map((row, index): GroupCallParticipant.groupCallParticipant => ({
    _: 'groupCallParticipant',
    pFlags: {
      ...(row.cannotSelfUnmute ? {} : {can_self_unmute: true}),
      ...(row.self ? {self: true} : {}),
      ...(row.muted ? {muted: true} : {}),
      ...(row.mutedByYou ? {muted_by_you: true} : {})
    },
    ...(row.raiseHand ? {raise_hand_rating: '1'} : {}),
    peer: {_: 'peerUser', user_id: row.peerId.toUserId()},
    date: index,
    source: index + 1,
    ...(row.video ? {video: makeParticipantVideo(VIDEO_SOURCE_BASE + index)} : {}),
    ...(row.presentation ? {presentation: makeParticipantVideo(PRESENTATION_SOURCE_BASE + index)} : {})
  }));

  return {
    rows,
    participants,
    self: participants[0],
    // The roster mutates the participants Map in place, so every cache lookup during one story must return the same Map.
    cached: new Map(rows.map((row, index) => [row.peerId, participants[index]]))
  };
}

function sandboxVideo(label: string, hue: number, width: number, height: number) {
  const camera = sandboxCanvasStream(width, height, 15, (context, frame) => {
    const shift = (frame * 3) % 360;
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, `hsl(${hue + shift / 6}, 55%, 42%)`);
    gradient.addColorStop(1, `hsl(${hue + 60 + shift / 6}, 60%, 28%)`);
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    context.fillStyle = 'rgba(255, 255, 255, .85)';
    context.font = `bold ${Math.round(Math.min(width, height) / 8)}px sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillText(label, width / 2, height / 2);
  });

  const video = document.createElement('video');
  video.autoplay = video.muted = true;
  video.setAttribute('playsinline', 'true');
  video.srcObject = camera.stream;

  return {video, dispose: camera.dispose};
}

type CallStoryOptions = {
  peerId: PeerId,
  state: CALL_STATE,
  isOutgoing?: boolean,
  duration?: number,
  fingerprint?: boolean | 'pending',
  media?: 'none' | 'audio' | 'video',
  signalBars?: number,
  remoteLowBattery?: boolean,
  conferenceSupported?: boolean
};

async function createCall(peerId: PeerId, isOutgoing?: boolean) {
  const {default: CallInstance} = await import('@lib/calls/callInstance');
  return new CallInstance({
    isOutgoing: !!isOutgoing,
    interlocutorUserId: peerId.toUserId(),
    managers: bindManagersToSession(rootScope.managers)
  });
}

async function openCall(options: CallStoryOptions) {
  const [instance, {default: showCallPopup}] = await Promise.all([
    createCall(options.peerId, options.isOutgoing),
    import('@components/call')
  ]);

  const media = options.media && options.media !== 'none' ? sandboxStreams(options.media === 'video') : undefined;

  const seed = instance as any;
  if(options.fingerprint === 'pending') seed.getEmojisFingerprintPromise = new Promise(() => {});
  else if(options.fingerprint) seed.emojisFingerprint = FINGERPRINT;
  if(media) seed.p2p = {streams: media.streams};
  if(options.conferenceSupported) seed.call = {_: 'phoneCall', pFlags: {conference_supported: true}};
  if(options.duration) instance.connectedAt = performance.now() - options.duration * 1000;
  instance.signalBars = options.signalBars;

  if(options.media === 'video' || options.remoteLowBattery) {
    instance.setMediaState({
      '@type': 'MediaState',
      type: 'output',
      muted: false,
      lowBattery: !!options.remoteLowBattery,
      screencastState: 'inactive',
      videoRotation: 0,
      videoState: options.media === 'video' ? 'active' : 'inactive'
    });
  }

  instance.overrideConnectionState(options.state);
  showCallPopup(instance);

  return () => {
    media?.dispose();
    instance.cleanup();
  };
}

export async function openJoinAs(ctx: PopupStoryContext, context: 'create' | 'join', isBroadcast: boolean) {
  const {pickGroupCallJoinAs} = await import('@components/groupCall/joinAs');
  const myId = ctx.peer('self');
  void pickGroupCallJoinAs({
    joinAs: {peerIds: [myId, ctx.peer('channel')], defaultPeerId: myId},
    selected: myId,
    context,
    isBroadcast,
    myId
  });
}

async function openParticipantMenu(peerId: PeerId) {
  const current = storyGuard();
  const row = await waitForElement(`.popup.active .group-call-participant[data-peer-id="${peerId}"]`, 100, 50);
  if(!row || !current()) return;
  const rect = row.getBoundingClientRect();
  // * near the row's inline start, as a user's right click would be: the menu opens to the other side in RTL
  const x = getComputedStyle(row).direction === 'rtl' ? rect.right - 20 : rect.left + 20;
  row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: x, clientY: rect.top + 10}));
  await waitForMenu();
}

export function groupCallStory(id: string, title: string, options: GroupCallStoryOptions = {}): Omit<PopupStory, 'group'> {
  const groupCall = options.messages ? sandboxMessagesGroupCall : sandboxGroupCall;
  const callData = {...groupCall, title: options.noTitle ? undefined : groupCall.title};
  return {
    id,
    fixtureOnly: true,
    title,
    managers: (ctx) => {
      roster = groupCallRoster(ctx, options);
      callData.participants_count = roster.participants.length;
      return {
        appGroupCallsManager: {
          getCachedParticipants: () => roster.cached,
          getGroupCallParticipants: () => ({participants: roster.participants, isEnd: true}),
          getGroupCall: () => callData,
          getGroupCallFull: () => callData,
          exportGroupCallInvite: () => 'https://t.me/call/sandbox-video-chat',
          getPendingInvites: options.pendingInvites ? sandboxPendingInvites : sandboxNoPendingInvites
        },
        ...(options.participantMenu && {
          appChatsManager: {hasRights: () => options.participantMenu === 'admin'}
        }),
        ...(options.messages && {appGroupCallMessagesManager: sandboxCallMessages(ctx), ...sandboxReactionManagers})
      };
    },
    open: async(ctx, onClose) => {
      const current = storyGuard();
      const [{default: GroupCallInstance}, {default: groupCallsController}, {default: showGroupCallPopup}] =
        await Promise.all([
          import('@lib/calls/groupCallInstance'),
          import('@lib/calls/groupCallsController'),
          import('@components/groupCall')
        ]);

      if(!current()) return;
      // over a signed-in app these are its own reactions
      const mirrors = apiManagerProxy['mirrors'], {availableReactions} = mirrors;
      if(options.messages) mirrors.availableReactions = sandboxReactions;
      const media = sandboxStreams(false);
      const instance = new GroupCallInstance({
        id: callData.id,
        chatId: options.noChat ? NULL_PEER_ID : ctx.peer('group').toChatId(),
        managers: bindManagersToSession(rootScope.managers),
        connections: {
          main: {
            connection: {iceConnectionState: 'connected'},
            streamManager: {
              inputStream: media.streams.ownAudio,
              hasInputTrackKind: (kind: string) => kind === 'audio',
              getInputAudioLevel: () => 0,
              stop: () => {}
            },
            description: {},
            sources: {audio: {source: 1}},
            closeConnectionAndStream: () => {}
          }
        } as any
      });
      instance.groupCall = callData;
      if(options.rejoining !== 'unlisted') instance.participant = roster.self;
      instance.joined = true;
      const speakingPeers = new Set(roster.rows.filter((row) => row.speaking).map((row) => row.peerId));
      if(speakingPeers.size) instance.isSpeaking = (peerId) => speakingPeers.has(peerId);
      if(options.conference) {
        instance.e2e = {terminate: async() => {}, setSsrcUsers: async() => {}} as any;
        if(options.conference === 'verified') {
          instance.e2eStatus = {verification: {emojiHash: Uint8Array.from({length: 32}, (_, i) => i * 37 + 11)}} as any;
        }
      }
      if(options.rejoining) {
        instance.holdForConferenceRejoin({onEnd: noop, onMediaChange: noop});
        if(instance.connections.main) {
          (instance.connections.main.connection as {iceConnectionState: string}).iceConnectionState = 'closed';
        }
      }
      instance.onParticipantUpdate = (participant) => instance.syncParticipantPins(participant);
      const onParticipant = ({groupCallId, participant}: {groupCallId: GroupCallId, participant: GroupCallParticipant}) => {
        if(groupCallId === instance.id) instance.syncParticipantPins(participant);
      };
      rootScope.addEventListener('group_call_participant', onParticipant);

      const elements: Map<string, HTMLMediaElement> = (instance as any).elements;
      const videos = roster.rows.flatMap((row, index) => {
        const peer = apiManagerProxy.getPeer(row.peerId);
        const name = (peer?._ === 'user' && peer.first_name) || '';
        const hue = (index * 47) % 360;
        const made: Array<ReturnType<typeof sandboxVideo>> = [];
        if(row.video) {
          const portrait = row.video === 'portrait';
          const video = sandboxVideo(name, hue, portrait ? 360 : 640, portrait ? 640 : 360);
          elements.set(row.self ? 'main' : '' + (VIDEO_SOURCE_BASE + index), video.video);
          made.push(video);
        }

        if(row.presentation) {
          const video = sandboxVideo(name + '\'s screen', hue + 180, 1280, 800);
          elements.set('' + (PRESENTATION_SOURCE_BASE + index), video.video);
          made.push(video);
        }

        return made;
      });

      roster.participants.forEach((participant) => {
        if(participant.presentation) instance.syncParticipantPins(participant);
      });
      if(options.pinVideo) {
        const videoIndex = roster.rows.findIndex((row) => row.video && !row.self);
        if(videoIndex !== -1) {
          instance.unpinAll();
          instance.pinSource(VIDEO_SOURCE_BASE + videoIndex);
        }
      }

      groupCallsController.setCurrentGroupCall(instance);
      onClose!(() => {
        mirrors.availableReactions = availableReactions;
        rootScope.removeEventListener('group_call_participant', onParticipant);
        if(groupCallsController.isCurrentGroupCall(instance)) groupCallsController.setCurrentGroupCall(undefined);
        instance.cleanup();
        videos.forEach((video) => video.dispose());
        media.dispose();
      });
      showGroupCallPopup();

      const menuPeerId = options.menuTarget === 'self' ? ctx.peer('self') :
        options.menuTarget === 'pending' ? sandboxPendingInvites().invites[0].peerId :
        options.menuTarget === 'forceMuted' ? roster.rows.find((row) => row.cannotSelfUnmute && !row.self)?.peerId :
        options.menuTarget === 'mutedForMe' ? roster.rows.find((row) => row.mutedByYou)?.peerId :
        (roster.rows.find((row) => row.presentation && !row.self) ?? roster.rows.find((row) => !row.self))?.peerId;
      if((options.participantMenu || options.menuTarget) && menuPeerId) await openParticipantMenu(menuPeerId);
    }
  };
}

async function bareGroupCall(ctx: PopupStoryContext, id: string) {
  const {default: GroupCallInstance} = await import('@lib/calls/groupCallInstance');
  const instance = new GroupCallInstance({
    id,
    chatId: ctx.peer('supergroup').toChatId(),
    managers: bindManagersToSession(rootScope.managers)
  });
  instance.groupCall = {...sandboxGroupCall, id};
  return instance;
}

export function inviteNonMembers(pickedCount: number, several: boolean) {
  return async(ctx: PopupStoryContext) => {
    const {confirmAddingNonMembers} = await import('@components/groupCall/pickVideoChatInvitees');
    void confirmAddingNonMembers({
      chatId: ctx.peer('group').toChatId(),
      pickedCount,
      nonMembers: several ? [ctx.peer('private'), ctx.peer('bot')] : [ctx.peer('private')],
      isLive: () => true,
      onAdd: async() => {}
    });
  };
}

defineStories('Calls', [
  {
    id: 'call/outgoingRequesting',
    title: 'Outgoing — requesting',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      isOutgoing: true,
      state: CALL_STATE.REQUESTING
    })
  },
  {
    id: 'call/outgoingRinging',
    title: 'Outgoing — ringing',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      isOutgoing: true,
      state: CALL_STATE.PENDING
    })
  },
  {
    id: 'call/incomingRinging',
    title: 'Incoming — ringing',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      state: CALL_STATE.PENDING
    })
  },
  {
    id: 'call/exchangingKeys',
    title: 'Exchanging keys',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      isOutgoing: true,
      state: CALL_STATE.EXCHANGING_KEYS
    })
  },
  {
    id: 'call/connecting',
    title: 'Connecting',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      isOutgoing: true,
      state: CALL_STATE.CONNECTING,
      fingerprint: true,
      media: 'audio'
    })
  },
  {
    id: 'call/active',
    title: 'In a call',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      isOutgoing: true,
      state: CALL_STATE.CONNECTED,
      duration: 125,
      fingerprint: true,
      media: 'audio',
      signalBars: 3,
      conferenceSupported: true
    })
  },
  {
    id: 'call/encryptionKey',
    title: 'Encryption key',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      isOutgoing: true,
      state: CALL_STATE.CONNECTED,
      duration: 42,
      fingerprint: true,
      media: 'audio',
      signalBars: 4
    })
  },
  {
    id: 'call/encryptionKeyPending',
    title: 'Encryption key — on its way',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      isOutgoing: true,
      state: CALL_STATE.CONNECTING,
      fingerprint: 'pending',
      media: 'audio'
    })
  },
  {
    id: 'call/activeWeakSignal',
    title: 'In a call — weak network',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      isOutgoing: true,
      state: CALL_STATE.CONNECTED,
      duration: 125,
      fingerprint: true,
      media: 'audio',
      signalBars: 0
    })
  },
  {
    id: 'call/activeRemoteLowBattery',
    title: 'In a call — their battery is low',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      isOutgoing: true,
      state: CALL_STATE.CONNECTED,
      duration: 125,
      fingerprint: true,
      media: 'audio',
      signalBars: 4,
      remoteLowBattery: true
    })
  },
  {
    id: 'call/activeVideo',
    title: 'In a video call',
    open: (ctx) => openCall({
      peerId: ctx.peer('private'),
      isOutgoing: true,
      state: CALL_STATE.CONNECTED,
      duration: 3725,
      fingerprint: true,
      media: 'video',
      signalBars: 4
    })
  },
  {
    id: 'call/conferenceInvite',
    title: 'Conference invitation — ringing',
    open: async(ctx) => {
      const [{default: ConferenceInviteInstance}, {default: showCallPopup}] = await Promise.all([
        import('@lib/calls/conferenceInviteInstance'),
        import('@components/call')
      ]);

      const instance = new ConferenceInviteInstance({
        interlocutorUserId: ctx.peer('private').toUserId(),
        msgId: ctx.mid('private'),
        conferenceId: '1',
        participants: [ctx.peer('private'), ctx.peer('bot'), ctx.peer('self')],
        onAccept: async() => {},
        onDecline: async() => {}
      });

      showCallPopup(instance);
    }
  },
  {
    id: 'call/conferenceJoin',
    title: 'Join a conference call',
    open: async(ctx) => {
      const {default: showConferenceJoinPopup} = await import('@components/call/conferenceJoinPopup');
      // It rejects when dismissed — that is its contract with the join flow, not an error here.
      showConferenceJoinPopup({
        inviterPeerId: ctx.peer('private'),
        participantPeerIds: [ctx.peer('private'), ctx.peer('bot')],
        participantsCount: 5
      }).catch(() => {});
    }
  },
  {
    id: 'call/conferenceOver',
    fixtureOnly: true,
    title: 'A conference that is over: a new one with its people',
    open: async(ctx) => {
      const {default: pickConferenceInvitees} = await import('@components/groupCall/pickConferenceInvitees');
      void pickConferenceInvitees({
        managers: rootScope.managers as any,
        accountNumber: getCurrentAccount(),
        excludePeerIds: [],
        occupiedSlots: 1,
        againPeerIds: videoChatUsers.slice(0, 2).map((user) => user.id.toPeerId())
      }).then((peerIds) => (window as any).conferenceOverPicked = peerIds);
    }
  },
  {
    id: 'call/link',
    fixtureOnly: true,
    title: 'Call link — just created',
    open: async() => {
      const {default: showCallLinkPopup} = await import('@components/call/callLinkPopup');
      showCallLinkPopup({link: 'https://t.me/call/sandbox-call-link', initial: true});
    }
  },
  {
    id: 'call/linkManage',
    fixtureOnly: true,
    title: 'Call link — can be revoked',
    open: async() => {
      const {default: showCallLinkPopup} = await import('@components/call/callLinkPopup');
      showCallLinkPopup({link: 'https://t.me/call/sandbox-call-link', callId: '1', canManage: true});
    }
  },
  {
    id: 'call/inviteLinkSpeaker',
    title: 'Video chat link — speaker or listener',
    open: async() => {
      const {default: showGroupCallInviteLinkBox} = await import('@components/call/inviteLinkBox');
      showGroupCallInviteLinkBox({
        listener: 'https://t.me/sandbox_chat?videochat=listener',
        speaker: 'https://t.me/sandbox_chat?videochat=speaker'
      });
    }
  }
]);

// Publishing a synthetic call fires the same busy signal that declines incoming conference invitations.
defineScreenshotStories('Calls', [
  groupCallStory('call/groupCall', 'Video chat'),
  groupCallStory('call/groupCallVideos', 'Video chat — five cameras', {videos: 4, selfVideo: true}),
  groupCallStory('call/groupCallCrowd', 'Video chat — nine cameras', {videos: 8, selfVideo: true}),
  groupCallStory('call/groupCallScreencast', 'Video chat — a pinned screencast', {videos: 2, presentation: true}),
  groupCallStory('call/groupCallMessages', 'Video chat — messages', {messages: true}),
  groupCallStory('call/groupCallMessagesVideos', 'Video chat — messages over five cameras', {videos: 4, selfVideo: true, messages: true}),
  groupCallStory('call/groupCall/participantMenu', 'Video chat — a member\'s menu, to an admin', {participantMenu: 'admin'}),
  groupCallStory('call/groupCall/participantMenuMember', 'Video chat — a member\'s menu, to a member', {participantMenu: 'member'}),
  groupCallStory('call/groupCallScreencast/participantMenu', 'Video chat — the menu of a member sharing the screen',
    {videos: 2, presentation: true, participantMenu: 'admin'}),
  groupCallStory('call/conference', 'Conference — the encryption key', {videos: 1, conference: 'verified'}),
  groupCallStory('call/conferenceMessages', 'Conference — messages', {videos: 1, conference: 'verified', messages: true}),
  groupCallStory('call/conferenceSyncing', 'Conference — agreeing on the key', {conference: 'syncing'}),
  groupCallStory('call/conferenceRejoining', 'Conference — rejoining after the connection was lost', {conference: 'verified', rejoining: true}),
  groupCallStory('call/conferenceRejoiningUnlisted', 'Conference — rejoining before it was listed', {conference: 'verified', rejoining: 'unlisted'}),
  groupCallStory('call/groupCallInvited', 'Video chat — calling and invited', {pendingInvites: true}),
  groupCallStory('call/conferenceInvited', 'Conference — calling and invited', {conference: 'verified', pendingInvites: true})
]);

defineStories('Calls', [
  {
    id: 'call/videoChatAddToGroup',
    title: 'Video chat invite — add a non-member to the group',
    open: inviteNonMembers(2, false)
  },
  {
    id: 'call/videoChatAddToGroupSome',
    title: 'Video chat invite — add some non-members to the group',
    open: inviteNonMembers(3, true)
  },
  {
    id: 'call/settings',
    title: 'In-call settings',
    open: async(ctx) => {
      const [instance, {default: showCallSettingsPopup}] = await Promise.all([
        createCall(ctx.peer('private'), true),
        import('@components/call/settingsPopup')
      ]);

      instance.overrideConnectionState(CALL_STATE.CONNECTED);

      showCallSettingsPopup({mode: 'p2p', instance});

      return () => instance.cleanup();
    }
  }
]);

defineScreenshotStories('Calls', [
  {
    id: 'call/groupCallSettings',
    fixtureOnly: true,
    title: 'Video chat settings — admin',
    managers: (ctx) => ({
      appGroupCallsManager: {
        getGroupCallJoinAs: () => ({peerIds: [ctx.peer('self'), ctx.peer('channel')], defaultPeerId: ctx.peer('self')}),
        getPendingInvites: sandboxNoPendingInvites,
        exportGroupCallInvite: (_id: GroupCallId, canSelfUnmute?: boolean) => canSelfUnmute ?
          'https://t.me/sandbox_supergroup?videochat=speaker' :
          'https://t.me/sandbox_supergroup?videochat=listener'
      },
      appChatsManager: {
        isBroadcast: () => false,
        getChat: (chatId: ChatId) => apiManagerProxy.getChat(chatId),
        hasRights: () => true
      },
      appProfileManager: {
        getCachedFullChat: () => ({
          _: 'channelFull',
          call: {_: 'inputGroupCall', id: 'sandbox-video-chat-settings', access_hash: 0},
          exported_invite: {_: 'chatInviteExported', link: 'https://t.me/+sandbox-invite', pFlags: {}}
        })
      }
    }),
    open: async(ctx) => {
      const [instance, {default: showCallSettingsPopup}, {default: groupCallsController}] = await Promise.all([
        bareGroupCall(ctx, 'sandbox-video-chat-settings'),
        import('@components/call/settingsPopup'),
        import('@lib/calls/groupCallsController')
      ]);

      groupCallsController.setCurrentGroupCall(instance);
      showCallSettingsPopup({mode: 'groupCall', instance, canManage: true});

      return () => {
        groupCallsController.setCurrentGroupCall(undefined);
        instance.cleanup();
      };
    }
  }
]);

defineStories('Calls', [
  {
    id: 'call/editGroupCallTitle',
    fixtureOnly: true,
    title: 'Edit video chat title',
    managers: () => ({appGroupCallsManager: {getPendingInvites: sandboxNoPendingInvites}}),
    open: async(ctx) => {
      const [instance, {default: editGroupCallTitle}] = await Promise.all([
        bareGroupCall(ctx, 'sandbox-video-chat-title'),
        import('@components/groupCall/editTitle')
      ]);

      void editGroupCallTitle({instance, isBroadcast: false, isAlive: () => true});

      return () => instance.cleanup();
    }
  },
  {
    id: 'call/joinAs',
    title: 'Join video chat as...',
    open: (ctx) => openJoinAs(ctx, 'join', false)
  },
  {
    id: 'call/joinFromLink',
    title: 'Join a video chat from a link',
    open: async(ctx) => {
      const {showGroupCallJoinConfirmation} = await import('@components/groupCall/joinAs');
      void showGroupCallJoinConfirmation({peerId: ctx.peer('supergroup'), isBroadcast: false});
    }
  },
  {
    id: 'call/joinTitledFromLink',
    title: 'Join a video chat with a title from a link',
    open: async(ctx) => {
      const {showGroupCallJoinConfirmation} = await import('@components/groupCall/joinAs');
      void showGroupCallJoinConfirmation({peerId: ctx.peer('supergroup'), isBroadcast: false, callTitle: 'Weekly sync 🗓'});
    }
  },
  {
    id: 'call/joinLiveStreamFromLink',
    title: 'Join a live stream from a link',
    open: async(ctx) => {
      const {showGroupCallJoinConfirmation} = await import('@components/groupCall/joinAs');
      void showGroupCallJoinConfirmation({peerId: ctx.peer('channel'), isBroadcast: true});
    }
  }
]);

if(import.meta.hot) import.meta.hot.accept();
