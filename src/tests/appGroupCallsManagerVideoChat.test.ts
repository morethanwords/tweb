// @vitest-environment ./src/tests/domEnv.ts
import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

vi.mock('@components/groupCall/allowedToSpeakCue', () => ({default: vi.fn()}));
vi.mock('@helpers/dom/safePlay', () => ({default: vi.fn()}));

import {AppGroupCallsManager} from '@appManagers/appGroupCallsManager';
import {AppChatsManager} from '@appManagers/appChatsManager';
import {AppProfileManager} from '@appManagers/appProfileManager';
import {AppCallsManager} from '@appManagers/appCallsManager';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import {makeDeletingMessagesManager} from '@/tests/helpers/deletingMessagesManager';
import {holdCall, takesCallEvent} from '@lib/calls/callAccount';
import type {GroupCallPendingInvitesSnapshot} from '@lib/calls/pendingInvites';
import {makeLocalTranscriptionsStorages} from '@/tests/helpers/localTranscriptionsStorage';
import {ChatFull, DataJSON, GroupCall, GroupCallParticipant, InputGroupCall, Message, Update, Updates} from '@layer';

const CALL: GroupCall.groupCall = {
  _: 'groupCall',
  pFlags: {},
  id: '42',
  access_hash: '7',
  participants_count: 2,
  unmuted_video_limit: 0,
  version: 1
};
const INPUT_CALL: InputGroupCall.inputGroupCall = {_: 'inputGroupCall', id: '42', access_hash: '7'};
const MY_ID = (1000).toPeerId();
const CHANNEL_ID = (5000).toPeerId(true);
const CHAT_PEER_ID = (6000).toPeerId(true);

const EMPTY_UPDATES: Updates = {_: 'updates', updates: [], users: [], chats: [], date: 0, seq: 0};

function makeManager(options: {
  invokeApi?: (method: string, params: any) => any,
  chatFull?: ChatFull
} = {}) {
  const manager = new AppGroupCallsManager();
  const invokeApi = vi.fn(async(method: string, params: any) => options.invokeApi ? options.invokeApi(method, params) : EMPTY_UPDATES);
  const processUpdateMessage = vi.fn();
  const saveApiPeers = vi.fn();
  const cachedChatFull = options.chatFull;

  Object.assign(manager as any, {
    apiManager: {invokeApi, invokeApiSingle: invokeApi},
    apiUpdatesManager: {processUpdateMessage},
    appPeersManager: {
      getInputPeerSelf: () => ({_: 'inputPeerSelf'}),
      getInputPeerById: (peerId: PeerId) => ({_: 'inputPeer', peerId}),
      getOutputPeer: (peerId: PeerId) => peerId.isUser() ?
        {_: 'peerUser', user_id: peerId.toUserId()} :
        {_: 'peerChannel', channel_id: peerId.toChatId()},
      saveApiPeers
    },
    appUsersManager: {
      getUserInput: (userId: UserId) => ({_: 'inputUser', user_id: userId}),
      saveApiUsers: vi.fn()
    },
    appChatsManager: {saveApiChats: vi.fn()},
    appProfileManager: {
      getChatFull: vi.fn(() => cachedChatFull),
      getCachedFullChat: vi.fn(() => cachedChatFull)
    },
    rootScope: {myId: MY_ID, dispatchEvent: vi.fn()},
    groupCalls: new Map([[CALL.id, {...CALL}]]),
    participants: new Map(),
    nextOffsets: new Map(),
    participantFetchGenerations: new Map(),
    participantVersions: new Map(),
    conferenceRosterFetches: new Map(),
    participantsResyncs: new Map(),
    cachedStreamChannels: new Map(),
    log: Object.assign(() => {}, {warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn()})
  });

  return {manager, invokeApi, processUpdateMessage, saveApiPeers};
}

it('drops the live badge and active chat only when its own video chat ends', async() => {
  const {manager} = makeManager();
  const id = CHAT_PEER_ID.toChatId();
  const chat = {_: 'channel', id, pFlags: {megagroup: true, call_active: true, call_not_empty: true}};
  const full = {_: 'channelFull', call: {...INPUT_CALL, id: '43'}};
  const rootScope = {dispatchEvent: vi.fn()};
  const appProfileManager = new AppProfileManager();
  Object.assign(appProfileManager, {rootScope, chatsFull: {[id]: full}, getChatFull: () => full});
  const appChatsManager = new AppChatsManager();
  Object.assign(appChatsManager, {
    rootScope, appProfileManager, chats: {[id]: chat},
    mirrorChat: vi.fn(), peersStorage: {isPeerNeeded: () => false}
  });
  Object.assign(manager, {
    appChatsManager, appProfileManager, dialogsStorage: {getFolderDialogs: () => [{peerId: CHAT_PEER_ID}]}
  });

  manager.saveGroupCall(full.call, CHAT_PEER_ID);
  manager.saveGroupCall({...CALL, id: '43'}, CHAT_PEER_ID);
  const end = (callId: string) => manager.saveGroupCall({
    _: 'groupCallDiscarded', id: callId, access_hash: CALL.access_hash, duration: 60
  }, CHAT_PEER_ID);
  end('42');
  expect(full.call).toMatchObject({id: '43'});
  expect(await manager.getActiveGroupCalls()).toEqual([{peerId: CHAT_PEER_ID, rtmp: false}]);

  end('43');
  expect(await manager.getActiveGroupCalls()).toEqual([]);
  expect(chat.pFlags).toEqual({megagroup: true});
  expect(full.call).toBeUndefined();
  expect(rootScope.dispatchEvent).toHaveBeenCalledWith('chat_update', id);
});

describe('a participant who leaves', () => {
  const leave = (userId: number, version: number) => ({
    _: 'updateGroupCallParticipants',
    call: INPUT_CALL,
    participants: [{_: 'groupCallParticipant', pFlags: {left: true}, peer: {_: 'peerUser', user_id: userId}, date: 0, source: 1}],
    version
  } as Update.updateGroupCallParticipants);

  it('is counted off once, in the loaded list or not', () => {
    const manager = makeManager().manager as any;
    manager.participantVersions.set(CALL.id, 1);
    manager.groupCalls.get(CALL.id).participants_count = 150;
    manager.participants.set(CALL.id, new Map([[(20).toPeerId(), {
      _: 'groupCallParticipant', pFlags: {}, peer: {_: 'peerUser', user_id: 20}, date: 0, source: 2
    }]]));
    const count = () => manager.groupCalls.get(CALL.id).participants_count;

    manager.processGroupCallParticipantsUpdate(leave(30, 2));
    expect(count()).toBe(149);
    manager.processGroupCallParticipantsUpdate(leave(30, 2));
    expect(count()).toBe(149);
    manager.processGroupCallParticipantsUpdate(leave(20, 3));
    expect(count()).toBe(148);
  });
});

function channelFullWithDefault(peerId?: PeerId): ChatFull {
  return {
    _: 'channelFull',
    groupcall_default_join_as: peerId && (peerId.isUser() ?
      {_: 'peerUser', user_id: peerId.toUserId()} :
      {_: 'peerChannel', channel_id: peerId.toChatId()})
  } as ChatFull;
}

function joinAsPeers(peerIds: PeerId[]) {
  return {
    _: 'phone.joinAsPeers',
    peers: peerIds.map((peerId) => peerId.isUser() ?
      {_: 'peerUser', user_id: peerId.toUserId()} :
      {_: 'peerChannel', channel_id: peerId.toChatId()}),
    chats: [] as any[],
    users: [] as any[]
  };
}

describe('AppGroupCallsManager — video chat title', () => {
  it('edits the title of the cached call and applies the server\'s answer', async() => {
    const {manager, invokeApi, processUpdateMessage} = makeManager();

    await manager.editGroupCallTitle(CALL.id, 'Standup');

    expect(invokeApi).toHaveBeenCalledWith('phone.editGroupCallTitle', {call: INPUT_CALL, title: 'Standup'});
    expect(processUpdateMessage).toHaveBeenCalledWith(EMPTY_UPDATES);
  });

  it('passes an empty title through: that gives the call the chat\'s name back', async() => {
    const {manager, invokeApi} = makeManager();

    await manager.editGroupCallTitle(CALL.id, '');

    expect(invokeApi).toHaveBeenCalledWith('phone.editGroupCallTitle', {call: INPUT_CALL, title: ''});
  });
});

describe('AppGroupCallsManager — inviting members', () => {
  it('sends ten users a request and reports everyone the server took', async() => {
    const userIds = Array.from({length: 23}, (_, i) => 100 + i);
    const {manager, invokeApi, processUpdateMessage} = makeManager();

    const invited = await manager.inviteToGroupCall(CALL.id, userIds);

    expect(invokeApi).toHaveBeenCalledTimes(3);
    expect(invokeApi.mock.calls.map(([, params]) => params.users.length)).toEqual([10, 10, 3]);
    expect(invokeApi.mock.calls[0]).toEqual(['phone.inviteToGroupCall', {
      call: INPUT_CALL,
      users: userIds.slice(0, 10).map((userId) => ({_: 'inputUser', user_id: userId}))
    }]);
    expect(processUpdateMessage).toHaveBeenCalledTimes(3);
    expect(invited).toEqual(userIds);
  });

  it('keeps a refused slice from hiding the ones the server took', async() => {
    const userIds = Array.from({length: 12}, (_, i) => 100 + i);
    const {manager, processUpdateMessage} = makeManager({
      invokeApi: (_method, params) => {
        if(params.users.length === 2) throw {type: 'USER_NOT_PARTICIPANT'};
        return EMPTY_UPDATES;
      }
    });

    const invited = await manager.inviteToGroupCall(CALL.id, userIds);

    expect(invited).toEqual(userIds.slice(0, 10));
    expect(processUpdateMessage).toHaveBeenCalledTimes(1);
  });
});

describe('AppGroupCallsManager — join as', () => {
  it('lists who we can be and preselects the chat\'s saved choice', async() => {
    const {manager, invokeApi, saveApiPeers} = makeManager({
      chatFull: channelFullWithDefault(CHANNEL_ID),
      invokeApi: () => joinAsPeers([MY_ID, CHANNEL_ID])
    });

    const options = await manager.getGroupCallJoinAs(CHAT_PEER_ID);

    expect(invokeApi).toHaveBeenCalledWith('phone.getGroupCallJoinAs', {peer: {_: 'inputPeer', peerId: CHAT_PEER_ID}});
    expect(saveApiPeers).toHaveBeenCalled();
    expect(options).toEqual({peerIds: [MY_ID, CHANNEL_ID], savedPeerId: CHANNEL_ID, defaultPeerId: CHANNEL_ID});
  });

  it('falls back to the account when the saved choice is no longer offered', async() => {
    const {manager} = makeManager({
      chatFull: channelFullWithDefault((7000).toPeerId(true)),
      invokeApi: () => joinAsPeers([CHANNEL_ID, MY_ID])
    });

    expect(await manager.getGroupCallJoinAs(CHAT_PEER_ID)).toEqual({
      peerIds: [CHANNEL_ID, MY_ID],
      savedPeerId: undefined,
      defaultPeerId: MY_ID
    });
  });

  it('preselects the first peer when the account itself is not offered', async() => {
    const {manager} = makeManager({
      chatFull: channelFullWithDefault(),
      invokeApi: () => joinAsPeers([CHANNEL_ID, CHANNEL_ID])
    });

    expect(await manager.getGroupCallJoinAs(CHAT_PEER_ID)).toEqual({
      peerIds: [CHANNEL_ID],
      savedPeerId: undefined,
      defaultPeerId: CHANNEL_ID
    });
  });

  it('saves the default and makes the cached chat preselect it', async() => {
    const chatFull = channelFullWithDefault(MY_ID);
    const {manager, invokeApi} = makeManager({chatFull});

    await manager.saveDefaultGroupCallJoinAs(CHAT_PEER_ID, CHANNEL_ID);

    expect(invokeApi).toHaveBeenCalledWith('phone.saveDefaultGroupCallJoinAs', {
      peer: {_: 'inputPeer', peerId: CHAT_PEER_ID},
      join_as: {_: 'inputPeer', peerId: CHANNEL_ID}
    });
    expect((chatFull as ChatFull.channelFull).groupcall_default_join_as).toEqual({_: 'peerChannel', channel_id: CHANNEL_ID.toChatId()});
  });

  it('saves the account as inputPeerSelf', async() => {
    const {manager, invokeApi} = makeManager({chatFull: channelFullWithDefault(CHANNEL_ID)});

    await manager.saveDefaultGroupCallJoinAs(CHAT_PEER_ID, MY_ID);

    expect(invokeApi.mock.calls[0][1].join_as).toEqual({_: 'inputPeerSelf'});
  });

  async function getJoinRequests(...joins: Array<Parameters<ReturnType<typeof makeManager>['manager']['joinGroupCall']>[2]>) {
    const params: DataJSON = {_: 'dataJSON', data: '{"ssrc":1}'};
    const {manager, invokeApi} = makeManager({
      invokeApi: (method) => {
        if(method !== 'phone.joinGroupCall') return EMPTY_UPDATES;
        // only the request is under test: an answer without a connection is refused
        throw {type: 'TEST_STOP'};
      }
    });

    for(const options of joins) {
      await expect(manager.joinGroupCall(CALL.id, params, options)).rejects.toEqual({type: 'TEST_STOP'});
    }

    return invokeApi.mock.calls.filter(([method]) => method === 'phone.joinGroupCall').map(([, request]) => request);
  }

  it('joins as the channel it was asked to, and as the account otherwise', async() => {
    const requests = await getJoinRequests(
      {type: 'main', joinAs: CHANNEL_ID},
      {type: 'main'},
      {type: 'main', joinAs: MY_ID}
    );

    expect(requests.map((request) => request.join_as)).toEqual([
      {_: 'inputPeer', peerId: CHANNEL_ID},
      {_: 'inputPeerSelf'},
      {_: 'inputPeerSelf'}
    ]);
  });

  it('hands a link\'s speaker invite over with the join, and none without one', async() => {
    const requests = await getJoinRequests({type: 'main', inviteHash: 'speaker'}, {type: 'main'});

    expect(requests.map((request) => request.invite_hash)).toEqual(['speaker', undefined]);
    expect('invite_hash' in requests[1]).toBe(false);
  });

  it('edits our own row as the channel we joined as', async() => {
    const {manager, invokeApi} = makeManager();
    const asChannel: GroupCallParticipant = {
      _: 'groupCallParticipant',
      pFlags: {self: true, can_self_unmute: true},
      peer: {_: 'peerChannel', channel_id: CHANNEL_ID.toChatId()},
      source: 1,
      date: 1
    };
    const asAccount: GroupCallParticipant = {...asChannel, peer: {_: 'peerUser', user_id: MY_ID.toUserId()}};

    await manager.editParticipant(CALL.id, asChannel, {raiseHand: true}, false);
    await manager.editParticipant(CALL.id, asAccount, {muted: true}, false);

    const edits = invokeApi.mock.calls.filter(([method]) => method === 'phone.editGroupCallParticipant');
    expect(edits.map(([, request]) => request.participant)).toEqual([
      {_: 'inputPeer', peerId: CHANNEL_ID},
      {_: 'inputPeerSelf'}
    ]);
  });
});

describe('AppGroupCallsManager — the call a link points at', () => {
  const chatFullWithCall = (call?: object) => ({_: 'channelFull', call} as ChatFull);

  it('is the chat\'s running call, asked of the server afresh', async() => {
    const {manager} = makeManager({chatFull: chatFullWithCall(INPUT_CALL)});

    expect(await manager.getRunningGroupCall(CHAT_PEER_ID.toChatId(), '42')).toMatchObject({_: 'groupCall', id: '42'});
    expect(await manager.getRunningGroupCall(CHAT_PEER_ID.toChatId())).toMatchObject({_: 'groupCall', id: '42'});
    expect((manager as any).appProfileManager.getChatFull).toHaveBeenCalledWith(CHAT_PEER_ID.toChatId(), true);
  });

  it('is none when the chat runs no call, or another one', async() => {
    expect(await makeManager({chatFull: chatFullWithCall()}).manager.getRunningGroupCall(CHAT_PEER_ID.toChatId(), '42')).toBeUndefined();
    expect(await makeManager({chatFull: chatFullWithCall(INPUT_CALL)}).manager.getRunningGroupCall(CHAT_PEER_ID.toChatId(), '43')).toBeUndefined();
  });

  it('is none once the call is over', async() => {
    const {manager} = makeManager({chatFull: chatFullWithCall(INPUT_CALL)});
    (manager as any).groupCalls.set(CALL.id, {_: 'groupCallDiscarded', id: CALL.id, access_hash: CALL.access_hash, duration: 1});

    expect(await manager.getRunningGroupCall(CHAT_PEER_ID.toChatId(), '42')).toBeUndefined();
  });
});

describe('group call pending invitations', () => {
  const CALL_ID = '42';
  const PENDING_INPUT_CALL: InputGroupCall.inputGroupCall = {_: 'inputGroupCall', id: CALL_ID, access_hash: '7'};
  const PENDING_CALL: GroupCall.groupCall = {
    _: 'groupCall',
    pFlags: {},
    id: CALL_ID,
    access_hash: '7',
    participants_count: 1,
    unmuted_video_limit: 0,
    version: 1
  };
  const ALICE = 101 as UserId;
  const BOB = 102 as UserId;
  const INVITE_MESSAGE_ID = 555;

  function makeGroupCallsManager(invokeApi: (method: string, params: any) => any = () => ({_: 'updates', updates: []})) {
    const manager = new AppGroupCallsManager();
    const events: GroupCallPendingInvitesSnapshot[] = [];
    const calls = {
      invokeApi: vi.fn(async(method: string, params: any) => invokeApi(method, params)),
      processUpdateMessage: vi.fn(),
      declineConferenceCallInvite: vi.fn(async(): Promise<any> => undefined),
      deleteMessages: vi.fn(async(): Promise<any> => undefined)
    };
    Object.assign(manager as any, {
      apiManager: {invokeApi: calls.invokeApi},
      apiUpdatesManager: {processUpdateMessage: calls.processUpdateMessage},
      appUsersManager: {getUserInput: (userId: UserId) => ({_: 'inputUser', user_id: userId})},
      appCallsManager: {declineConferenceCallInvite: calls.declineConferenceCallInvite},
      appMessagesManager: {deleteMessages: calls.deleteMessages},
      rootScope: {
        myId: (1).toPeerId(),
        dispatchEvent: vi.fn((name: string, payload: any) => {
          if(name === 'group_call_pending_invites') events.push(payload);
        })
      },
      groupCalls: new Map([[CALL_ID, {...PENDING_CALL}]]),
      participants: new Map(),
      log: Object.assign(() => {}, {warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn()})
    });
    return {manager, events, calls};
  }

  function rows(manager: AppGroupCallsManager) {
    return manager.getPendingInvites(CALL_ID).invites;
  }

  function participant(userId: UserId, pFlags: GroupCallParticipant['pFlags'] = {}): GroupCallParticipant {
    return {
      _: 'groupCallParticipant',
      pFlags,
      peer: {_: 'peerUser', user_id: userId},
      date: 1,
      source: 1000 + +userId
    };
  }

  function inviteMessage(userId: UserId, id = INVITE_MESSAGE_ID, out = true): Message.messageService {
    return {
      _: 'messageService',
      pFlags: out ? {out: true} : {},
      id,
      peer_id: {_: 'peerUser', user_id: userId},
      date: 1,
      action: {_: 'messageActionConferenceCall', pFlags: {}, call_id: CALL_ID}
    } as Message.messageService;
  }

  function inviteUpdates(userId: UserId, extra: Update[] = []): Updates {
    return {
      _: 'updates',
      updates: [{_: 'updateNewMessage', message: inviteMessage(userId), pts: 1, pts_count: 1}, ...extra],
      users: [],
      chats: [],
      date: 1,
      seq: 0
    };
  }

  function makeCallsManager(groupCalls: AppGroupCallsManager, updates: Updates, onProcess?: (updates: Updates) => void) {
    const manager = new AppCallsManager();
    const order: string[] = [];
    Object.assign(manager as any, {
      apiManager: {invokeApi: vi.fn(async() => updates)},
      apiUpdatesManager: {
        processUpdateMessage: vi.fn((updates: Updates) => {
          order.push('process:' + JSON.stringify(rows(groupCalls).map(({peerId, calling}) => [peerId, calling])));
          onProcess?.(updates);
        })
      },
      appUsersManager: {getUserInput: (userId: UserId) => ({_: 'inputUser', user_id: userId})},
      appGroupCallsManager: groupCalls,
      log: Object.assign(() => {}, {warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn()})
    });
    return {manager, order};
  }

  describe('pending invitations of a legacy video chat', () => {
    it('registers every requested user as invited before the request, and keeps a refused slice', async() => {
      const seenAtRequest: Array<Array<[PeerId, boolean]>> = [];
      const {manager} = makeGroupCallsManager();
      (manager as any).apiManager.invokeApi = vi.fn(async() => {
        seenAtRequest.push(rows(manager).map(({peerId, calling}) => [peerId, calling]));
        throw {type: 'USER_PRIVACY_RESTRICTED'};
      });

      const invited = await manager.inviteToGroupCall(CALL_ID, [ALICE, BOB]);

      expect(invited).toEqual([]);
      expect(seenAtRequest).toEqual([[[ALICE.toPeerId(), false], [BOB.toPeerId(), false]]]);
      expect(rows(manager)).toEqual([
        {peerId: ALICE.toPeerId(), calling: false, outgoingMessageIds: []},
        {peerId: BOB.toPeerId(), calling: false, outgoingMessageIds: []}
      ]);
    });

    it('rebuilds invited users from the chat\'s "invited to the video chat" message, never someone in the call', () => {
      const {manager} = makeGroupCallsManager();
      manager.saveApiParticipant(CALL_ID, participant(BOB));

      manager.registerInvitedToGroupCall({_: 'messageActionInviteToGroupCall', call: PENDING_INPUT_CALL, users: [ALICE, BOB]});

      expect(rows(manager)).toEqual([{peerId: ALICE.toPeerId(), calling: false, outgoingMessageIds: []}]);
    });

    it('drops the row once the person joins, and keeps it when someone else does', () => {
      const {manager, events} = makeGroupCallsManager();
      manager.registerPendingInvite(CALL_ID, ALICE.toPeerId(), false);

      manager.saveApiParticipant(CALL_ID, participant(BOB));
      expect(rows(manager).map(({peerId}) => peerId)).toEqual([ALICE.toPeerId()]);

      manager.saveApiParticipant(CALL_ID, participant(ALICE, {just_joined: true}));
      expect(rows(manager)).toEqual([]);
      expect(events[events.length - 1]).toMatchObject({groupCallId: CALL_ID, invites: []});
    });
  });

  describe('pending invitations of a conference', () => {
    it('registers the accepted invitation as calling, with its message, before the answer\'s updates', async() => {
      const {manager: groupCalls} = makeGroupCallsManager();
      const {manager, order} = makeCallsManager(groupCalls, inviteUpdates(ALICE));

      await manager.inviteConferenceCallParticipant(PENDING_INPUT_CALL, ALICE);

      expect(order).toEqual([`process:[[${ALICE.toPeerId()},true]]`]);
      expect(rows(groupCalls)).toEqual([{peerId: ALICE.toPeerId(), calling: true, outgoingMessageIds: [INVITE_MESSAGE_ID]}]);
    });

    it('leaves no row when the person joins within the same updates', async() => {
      const {manager: groupCalls} = makeGroupCallsManager();
      const updates = inviteUpdates(ALICE);
      const {manager} = makeCallsManager(groupCalls, updates, () => {
        groupCalls.saveApiParticipant(CALL_ID, participant(ALICE, {just_joined: true}));
      });

      await manager.inviteConferenceCallParticipant(PENDING_INPUT_CALL, ALICE);

      expect(rows(groupCalls)).toEqual([]);
    });

    it('turns calling into invited on any edit of the outgoing invitation, though its chat is not loaded', () => {
      const {manager: groupCalls} = makeGroupCallsManager();
      groupCalls.registerConferenceInvite(PENDING_INPUT_CALL, ALICE, inviteUpdates(ALICE));

      const messages = new AppMessagesManager();
      Object.assign(messages as any, {
        appGroupCallsManager: groupCalls,
        appStoragesManager: makeLocalTranscriptionsStorages(),
        appMessagesIdsManager: new AppMessagesIdsManager(),
        appPeersManager: {
          getPeerId: () => ALICE.toPeerId(),
          isChannel: () => false,
          isForum: () => false,
          isBotforum: () => false
        }
      });
      const fixMentions = vi.spyOn(messages as any, 'fixDialogUnreadMentionsIfNoMessage').mockImplementation(() => {});
      vi.spyOn(messages as any, 'invalidateRichMessage').mockImplementation(() => {});
      vi.spyOn(messages as any, 'getHistoryMessagesStorage').mockImplementation(() => ({has: () => false}));

      const edited = inviteMessage(ALICE);
      (edited.action as any).pFlags = {missed: true};
      (messages as any).onUpdateEditMessage({_: 'updateEditMessage', message: edited, pts: 2, pts_count: 1});

      expect(fixMentions).toHaveBeenCalled();
      expect(rows(groupCalls)).toEqual([{peerId: ALICE.toPeerId(), calling: false, outgoingMessageIds: [INVITE_MESSAGE_ID]}]);
    });

    it('ignores an edit of an incoming invitation or of a message it does not track', () => {
      const {manager} = makeGroupCallsManager();
      manager.registerConferenceInvite(PENDING_INPUT_CALL, ALICE, inviteUpdates(ALICE));

      manager.onConferenceInviteMessageEdit(inviteMessage(ALICE, INVITE_MESSAGE_ID, false));
      manager.onConferenceInviteMessageEdit(inviteMessage(ALICE, INVITE_MESSAGE_ID + 1));
      manager.onConferenceInviteMessageEdit(inviteMessage(BOB));

      expect(rows(manager)[0].calling).toBe(true);
    });

    it('removes the row with its deleted invitation, though its chat is not loaded', () => {
      const {manager: groupCalls} = makeGroupCallsManager();
      groupCalls.registerConferenceInvite(PENDING_INPUT_CALL, ALICE, inviteUpdates(ALICE));
      groupCalls.registerPendingInvite(CALL_ID, BOB.toPeerId(), true, [INVITE_MESSAGE_ID + 1]);

      const {manager: messages} = makeDeletingMessagesManager({appGroupCallsManager: groupCalls});

      messages.onUpdateDeleteMessages({_: 'updateDeleteMessages', messages: [INVITE_MESSAGE_ID], pts: 3, pts_count: 1});

      expect(rows(groupCalls).map(({peerId}) => peerId)).toEqual([BOB.toPeerId()]);
    });

    it('stops calling by declining the tracked invitation, and keeps the row as invited', async() => {
      const {manager, calls} = makeGroupCallsManager();
      manager.registerConferenceInvite(PENDING_INPUT_CALL, ALICE, inviteUpdates(ALICE));

      await manager.stopCallingPendingInvite(CALL_ID, ALICE.toPeerId());

      expect(calls.declineConferenceCallInvite.mock.calls).toEqual([[INVITE_MESSAGE_ID]]);
      expect(rows(manager)).toEqual([{peerId: ALICE.toPeerId(), calling: false, outgoingMessageIds: [INVITE_MESSAGE_ID]}]);

      await manager.stopCallingPendingInvite(CALL_ID, ALICE.toPeerId());
      expect(calls.declineConferenceCallInvite).toHaveBeenCalledTimes(1);
    });

    it('discards an invitation by deleting its messages for both sides, and the row goes', async() => {
      const {manager, calls} = makeGroupCallsManager();
      manager.registerConferenceInvite(PENDING_INPUT_CALL, ALICE, inviteUpdates(ALICE));

      await manager.discardPendingInvite(CALL_ID, ALICE.toPeerId());

      expect(calls.deleteMessages.mock.calls).toEqual([[ALICE.toPeerId(), [INVITE_MESSAGE_ID], true]]);
      expect(calls.declineConferenceCallInvite).not.toHaveBeenCalled();
      expect(rows(manager)).toEqual([]);
    });

    it('neither stops nor discards a row with no invitation message (the 1-on-1\'s other side)', async() => {
      const {manager, calls} = makeGroupCallsManager();
      manager.registerPendingInvite(CALL_ID, ALICE.toPeerId(), true);

      await manager.stopCallingPendingInvite(CALL_ID, ALICE.toPeerId());
      await manager.discardPendingInvite(CALL_ID, ALICE.toPeerId());

      expect(calls.declineConferenceCallInvite).not.toHaveBeenCalled();
      expect(calls.deleteMessages).not.toHaveBeenCalled();
      expect(rows(manager)).toEqual([{peerId: ALICE.toPeerId(), calling: true, outgoingMessageIds: []}]);
    });
  });

  describe('a call\'s instance in the tab', () => {
    function makeInstance(conference: boolean, snapshot?: GroupCallPendingInvitesSnapshot) {
      const appGroupCallsManager = {
        getPendingInvites: vi.fn(async(_groupCallId: GroupCallPendingInvitesSnapshot['groupCallId']): Promise<GroupCallPendingInvitesSnapshot | undefined> =>
          snapshot ?? {groupCallId: CALL_ID, revision: 0, invites: []}),
        registerPendingInvite: vi.fn(async() => {}),
        stopCallingPendingInvite: vi.fn(async() => {}),
        discardPendingInvite: vi.fn(async() => {}),
        getCachedParticipants: vi.fn(async() => new Map())
      };
      const instance = new GroupCallInstance({
        id: CALL_ID,
        chatId: 0 as ChatId,
        managers: {appGroupCallsManager} as any
      });
      if(conference) instance.selfUserId = BigInt(1);
      const changes = vi.fn();
      instance.addEventListener('pendingInvites', changes);
      return {instance, appGroupCallsManager, changes};
    }

    it('sends a message as the one just picked, while our row still shows the one before', async() => {
      const {instance} = makeInstance(false);
      const sendMessage = vi.fn(async(..._args: any[]) => {});
      (instance.managers as any).appGroupCallMessagesManager = {sendMessage};
      const channelPeerId = (77 as ChatId).toPeerId(true);
      instance.participant = {_: 'groupCallParticipant', pFlags: {self: true}, peer: {_: 'peerUser', user_id: 5}, date: 1, source: 1};
      instance.joinAsPeerId = channelPeerId;
      const text = {_: 'textWithEntities' as const, text: 'hi', entities: [] as any[]};
      await instance.sendMessage(text);
      expect(sendMessage).toHaveBeenCalledWith(CALL_ID, text, channelPeerId);
    });

    it('shows what the store already has, in order, with the actions a conference allows', async() => {
      const {instance, changes} = makeInstance(true, {
        groupCallId: CALL_ID,
        revision: 5,
        invites: [
          {peerId: ALICE.toPeerId(), calling: true, outgoingMessageIds: [INVITE_MESSAGE_ID]},
          {peerId: BOB.toPeerId(), calling: false, outgoingMessageIds: [INVITE_MESSAGE_ID + 1]}
        ]
      });

      await vi.waitFor(() => expect(changes).toHaveBeenCalled());
      expect(instance.getPendingInvites()).toEqual([
        {peerId: ALICE.toPeerId(), calling: true, canStopCalling: true, canDiscard: true},
        {peerId: BOB.toPeerId(), calling: false, canStopCalling: false, canDiscard: true}
      ]);

      instance.applyPendingInvites({groupCallId: CALL_ID, revision: 4, invites: []});
      expect(instance.getPendingInvites()).toHaveLength(2);
    });

    it('leaves the rows as they are when the store answers with no snapshot', async() => {
      const {instance, appGroupCallsManager, changes} = makeInstance(true, {
        groupCallId: CALL_ID,
        revision: 1,
        invites: [{peerId: ALICE.toPeerId(), calling: true, outgoingMessageIds: [INVITE_MESSAGE_ID]}]
      });
      await vi.waitFor(() => expect(changes).toHaveBeenCalledTimes(1));

      expect(() => instance.applyPendingInvites(undefined as any)).not.toThrow();
      appGroupCallsManager.getPendingInvites.mockResolvedValue(undefined);
      instance.id = 'other-call';
      await vi.waitFor(() => expect(appGroupCallsManager.getPendingInvites).toHaveBeenCalledWith('other-call'));
      await Promise.resolve();
      expect(changes).toHaveBeenCalledTimes(1);
      expect(instance.getPendingInvites().map(({peerId}) => peerId)).toEqual([ALICE.toPeerId()]);
    });

    it('takes the canonical call\'s snapshot after a join by link, whatever revision the link\'s id had', async() => {
      const PENDING_ID = 'pending-conf-1';
      const {instance, appGroupCallsManager, changes} = makeInstance(true);
      appGroupCallsManager.getPendingInvites.mockImplementation(async(id) => id === PENDING_ID ?
        {groupCallId: PENDING_ID, revision: 7, invites: []} :
        {groupCallId: id, revision: 7, invites: [{peerId: ALICE.toPeerId(), calling: true, outgoingMessageIds: [INVITE_MESSAGE_ID]}]});
      instance.id = PENDING_ID;
      await vi.waitFor(() => expect(appGroupCallsManager.getPendingInvites).toHaveBeenCalledWith(PENDING_ID));
      await Promise.resolve();

      instance.id = CALL_ID;
      await vi.waitFor(() => expect(instance.getPendingInvites()).toEqual([
        {peerId: ALICE.toPeerId(), calling: true, canStopCalling: true, canDiscard: true}
      ]));
      expect(changes).toHaveBeenCalled();

      instance.applyPendingInvites({groupCallId: PENDING_ID, revision: 8, invites: []});
      expect(instance.getPendingInvites()).toHaveLength(1);
    });

    it('offers no action for a legacy video chat\'s rows', async() => {
      const {instance, changes} = makeInstance(false, {
        groupCallId: CALL_ID,
        revision: 1,
        invites: [{peerId: ALICE.toPeerId(), calling: false, outgoingMessageIds: []}]
      });

      await vi.waitFor(() => expect(changes).toHaveBeenCalled());
      expect(instance.getPendingInvites()).toEqual([
        {peerId: ALICE.toPeerId(), calling: false, canStopCalling: false, canDiscard: false}
      ]);
    });

    it('never shows a row of someone the roster lists', async() => {
      const {instance, changes} = makeInstance(true);
      await vi.waitFor(() => expect(instance.getPendingInvites()).toEqual([]));
      instance.applyPendingInvites({
        groupCallId: CALL_ID,
        revision: 2,
        invites: [{peerId: ALICE.toPeerId(), calling: true, outgoingMessageIds: [INVITE_MESSAGE_ID]}]
      });
      expect(changes).toHaveBeenCalledTimes(1);

      instance.connections.main = {description: {}} as any;
      vi.spyOn(instance as any, 'syncParticipantPins').mockImplementation(() => {});
      vi.spyOn(instance as any, 'updateParticipantPlayback').mockImplementation(() => {
        throw new Error('stop here');
      });
      expect(() => instance.onParticipantUpdate(participant(ALICE))).toThrow('stop here');

      expect(instance.getPendingInvites()).toEqual([]);
      expect(changes).toHaveBeenCalledTimes(2);
    });

    it('shows the 1-on-1\'s other side at once at a hand-off, and has the store register them', async() => {
      const {instance, appGroupCallsManager} = makeInstance(true);

      instance.registerHandoffPendingInvite(ALICE.toPeerId());

      expect(instance.getPendingInvites()).toEqual([
        {peerId: ALICE.toPeerId(), calling: true, canStopCalling: false, canDiscard: false}
      ]);
      await vi.waitFor(() => expect(appGroupCallsManager.registerPendingInvite).toHaveBeenCalledWith(CALL_ID, ALICE.toPeerId(), true));
    });

    it('sends stop calling and discard to the store for a conference only', async() => {
      const conference = makeInstance(true);
      await conference.instance.stopCallingInvite(ALICE.toPeerId());
      await conference.instance.discardInvite(BOB.toPeerId());
      expect(conference.appGroupCallsManager.stopCallingPendingInvite).toHaveBeenCalledWith(CALL_ID, ALICE.toPeerId());
      expect(conference.appGroupCallsManager.discardPendingInvite).toHaveBeenCalledWith(CALL_ID, BOB.toPeerId());

      const legacy = makeInstance(false);
      await legacy.instance.stopCallingInvite(ALICE.toPeerId());
      await legacy.instance.discardInvite(ALICE.toPeerId());
      expect(legacy.appGroupCallsManager.stopCallingPendingInvite).not.toHaveBeenCalled();
      expect(legacy.appGroupCallsManager.discardPendingInvite).not.toHaveBeenCalled();
    });
  });

  describe('the call\'s account', () => {
    it('takes the pending invitations of a call from its own account only, whichever the tab shows', () => {
      const hold = holdCall(2);
      hold.setId('9000');
      const args = [{groupCallId: '9000', revision: 1, invites: [] as unknown[]}];

      expect(takesCallEvent('group_call_pending_invites', args, 2)).toBe(true);
      expect(takesCallEvent('group_call_pending_invites', args, 1)).toBe(false);

      hold.release();
      expect(takesCallEvent('group_call_pending_invites', args, 1)).toBeUndefined();
    });
  });
});
