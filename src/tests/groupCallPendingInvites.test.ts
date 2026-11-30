/*
 * Who a call has invited and is not in it yet ("invited" / "calling..."), as tdesktop keeps them
 * (data_session.cpp registerInvitedToCallUser, calls_instance.cpp's outgoing conference invitations): apart
 * from the participants, in the account's AppGroupCallsManager, handed to the call's instance in the tab.
 */
import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

vi.mock('@components/groupCall/allowedToSpeakCue', () => ({default: vi.fn()}));
vi.mock('@helpers/dom/safePlay', () => ({default: vi.fn()}));

import {AppGroupCallsManager} from '@appManagers/appGroupCallsManager';
import {AppCallsManager} from '@appManagers/appCallsManager';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import {makeDeletingMessagesManager} from '@/tests/helpers/deletingMessagesManager';
import {holdCall, takesCallEvent} from '@lib/calls/callAccount';
import type {GroupCallPendingInvitesSnapshot} from '@lib/calls/pendingInvites';
import type {GroupCall, GroupCallParticipant, InputGroupCall, Message, Update, Updates} from '@layer';

const CALL_ID = '42';
const INPUT_CALL: InputGroupCall.inputGroupCall = {_: 'inputGroupCall', id: CALL_ID, access_hash: '7'};
const CALL: GroupCall.groupCall = {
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
    groupCalls: new Map([[CALL_ID, {...CALL}]]),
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
    (manager as any).apiManager.invokeApi = vi.fn(async(method: string, params: any) => {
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

    manager.registerInvitedToGroupCall({_: 'messageActionInviteToGroupCall', call: INPUT_CALL, users: [ALICE, BOB]});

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

    await manager.inviteConferenceCallParticipant(INPUT_CALL, ALICE);

    expect(order).toEqual([`process:[[${ALICE.toPeerId()},true]]`]);
    expect(rows(groupCalls)).toEqual([{peerId: ALICE.toPeerId(), calling: true, outgoingMessageIds: [INVITE_MESSAGE_ID]}]);
  });

  it('leaves no row when the person joins within the same updates', async() => {
    const {manager: groupCalls} = makeGroupCallsManager();
    const updates = inviteUpdates(ALICE);
    const {manager} = makeCallsManager(groupCalls, updates, () => {
      groupCalls.saveApiParticipant(CALL_ID, participant(ALICE, {just_joined: true}));
    });

    await manager.inviteConferenceCallParticipant(INPUT_CALL, ALICE);

    expect(rows(groupCalls)).toEqual([]);
  });

  it('turns calling into invited on any edit of the outgoing invitation, though its chat is not loaded', () => {
    const {manager: groupCalls} = makeGroupCallsManager();
    groupCalls.registerConferenceInvite(INPUT_CALL, ALICE, inviteUpdates(ALICE));

    const messages = new AppMessagesManager();
    Object.assign(messages as any, {
      appGroupCallsManager: groupCalls,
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

    // * the uncached path was taken: no message_edit, and the row is invited still
    expect(fixMentions).toHaveBeenCalled();
    expect(rows(groupCalls)).toEqual([{peerId: ALICE.toPeerId(), calling: false, outgoingMessageIds: [INVITE_MESSAGE_ID]}]);
  });

  it('ignores an edit of an incoming invitation or of a message it does not track', () => {
    const {manager} = makeGroupCallsManager();
    manager.registerConferenceInvite(INPUT_CALL, ALICE, inviteUpdates(ALICE));

    manager.onConferenceInviteMessageEdit(inviteMessage(ALICE, INVITE_MESSAGE_ID, false));
    manager.onConferenceInviteMessageEdit(inviteMessage(ALICE, INVITE_MESSAGE_ID + 1));
    manager.onConferenceInviteMessageEdit(inviteMessage(BOB));

    expect(rows(manager)[0].calling).toBe(true);
  });

  it('removes the row with its deleted invitation, though its chat is not loaded', () => {
    const {manager: groupCalls} = makeGroupCallsManager();
    groupCalls.registerConferenceInvite(INPUT_CALL, ALICE, inviteUpdates(ALICE));
    groupCalls.registerPendingInvite(CALL_ID, BOB.toPeerId(), true, [INVITE_MESSAGE_ID + 1]);

    const {manager: messages} = makeDeletingMessagesManager({appGroupCallsManager: groupCalls});

    messages.onUpdateDeleteMessages({_: 'updateDeleteMessages', messages: [INVITE_MESSAGE_ID], pts: 3, pts_count: 1});

    expect(rows(groupCalls).map(({peerId}) => peerId)).toEqual([BOB.toPeerId()]);
  });

  it('stops calling by declining the tracked invitation, and keeps the row as invited', async() => {
    const {manager, calls} = makeGroupCallsManager();
    manager.registerConferenceInvite(INPUT_CALL, ALICE, inviteUpdates(ALICE));

    await manager.stopCallingPendingInvite(CALL_ID, ALICE.toPeerId());

    expect(calls.declineConferenceCallInvite.mock.calls).toEqual([[INVITE_MESSAGE_ID]]);
    expect(rows(manager)).toEqual([{peerId: ALICE.toPeerId(), calling: false, outgoingMessageIds: [INVITE_MESSAGE_ID]}]);

    // * invited only: nothing to stop
    await manager.stopCallingPendingInvite(CALL_ID, ALICE.toPeerId());
    expect(calls.declineConferenceCallInvite).toHaveBeenCalledTimes(1);
  });

  it('discards an invitation by deleting its messages for both sides, and the row goes', async() => {
    const {manager, calls} = makeGroupCallsManager();
    manager.registerConferenceInvite(INPUT_CALL, ALICE, inviteUpdates(ALICE));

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
      getPendingInvites: vi.fn(async(_groupCallId: GroupCallPendingInvitesSnapshot['groupCallId']): Promise<GroupCallPendingInvitesSnapshot> =>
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

    // * an older word of the store changes nothing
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

    expect(() => instance.applyPendingInvites(undefined)).not.toThrow();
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

    // * the join's answer names the canonical call: the store has not changed since, same revision
    instance.id = CALL_ID;
    await vi.waitFor(() => expect(instance.getPendingInvites()).toEqual([
      {peerId: ALICE.toPeerId(), calling: true, canStopCalling: true, canDiscard: true}
    ]));
    expect(changes).toHaveBeenCalled();

    // * the old id's late word is not this call's any more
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
    // * a call of its own: the instances above hold theirs on the account the tab shows
    const hold = holdCall(2);
    hold.setId('9000');
    const args = [{groupCallId: '9000', revision: 1, invites: [] as unknown[]}];

    expect(takesCallEvent('group_call_pending_invites', args, 2)).toBe(true);
    expect(takesCallEvent('group_call_pending_invites', args, 1)).toBe(false);

    hold.release();
    expect(takesCallEvent('group_call_pending_invites', args, 1)).toBeUndefined();
  });
});
