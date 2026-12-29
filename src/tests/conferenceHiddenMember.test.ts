// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

// Stub the e2e worker host so importing GroupCallInstance (→ groupCallsController
// → encryptWorkerHost → `?worker`) doesn't try to spawn a real Web Worker.
vi.mock('@lib/calls/e2e/encryptWorkerHost', () => {
  class EncryptWorkerHost {
    public async terminate(): Promise<void> {}
  }
  return {EncryptWorkerHost};
});

import GroupCallInstance from '@lib/calls/groupCallInstance';
import {AppGroupCallsManager, type ConferenceRosterSnapshot} from '@lib/appManagers/appGroupCallsManager';
import {
  conferenceUserIdToPeerId,
  findChainOnlyMembers,
  pruneGroupState
} from '@lib/calls/e2e/conferenceMembership';
import type {GroupParticipant, GroupState} from '@lib/calls/e2e/tlTypes';

const ALICE = BigInt(93001);
const CAROL = BigInt(93002);
const EVE = BigInt(93003);

const CALL_ID = '777' as any;
const FAKE_CALL = {_: 'groupCall', id: '777', access_hash: '888'} as any;

function participantFor(userId: bigint): GroupParticipant {
  return {
    userId,
    publicKey: new Uint8Array(32).fill(Number(userId % BigInt(251))),
    canAddUsers: true,
    canRemoveUsers: true,
    version: 0
  };
}

function groupStateOf(...userIds: bigint[]): GroupState {
  return {participants: userIds.map(participantFor), externalPermissions: 3};
}

function rosterOf(...userIds: bigint[]) {
  return userIds.map(String);
}

describe('findChainOnlyMembers', () => {
  it('flags an authenticated member the complete roster omits', () => {
    expect(findChainOnlyMembers({
      participants: groupStateOf(ALICE, CAROL, EVE).participants,
      rosterUserIds: rosterOf(ALICE, CAROL),
      selfUserId: ALICE
    })).toEqual([EVE]);
  });

  it('never flags ourselves — our own SFU row lags the chain on the invitee path', () => {
    expect(findChainOnlyMembers({
      participants: groupStateOf(ALICE, CAROL).participants,
      rosterUserIds: rosterOf(CAROL),
      selfUserId: ALICE
    })).toEqual([]);
  });

  it('flags nothing when the roster covers the chain', () => {
    expect(findChainOnlyMembers({
      participants: groupStateOf(ALICE, CAROL).participants,
      rosterUserIds: rosterOf(ALICE, CAROL),
      selfUserId: ALICE
    })).toEqual([]);
  });

  it('compares exact ids, so a hidden member cannot hide behind a rounding collision', () => {
    const hidden = BigInt('9007199254740993');
    const decoy = BigInt('9007199254740992');
    expect(conferenceUserIdToPeerId(hidden)).toBe(conferenceUserIdToPeerId(decoy));

    expect(findChainOnlyMembers({
      participants: [participantFor(ALICE), participantFor(hidden)],
      rosterUserIds: rosterOf(ALICE, decoy),
      selfUserId: ALICE
    })).toEqual([hidden]);
  });

  it('dedupes so a malformed group_state cannot produce a repeated removal', () => {
    expect(findChainOnlyMembers({
      participants: [participantFor(EVE), participantFor(EVE)],
      rosterUserIds: rosterOf(ALICE),
      selfUserId: ALICE
    })).toEqual([EVE]);
  });
});

describe('pruneGroupState', () => {
  it('drops only the stale identities and preserves external_permissions', () => {
    const pruned = pruneGroupState(groupStateOf(ALICE, CAROL, EVE), [EVE]);
    expect(pruned.participants.map(({userId}) => userId)).toEqual([ALICE, CAROL]);
    expect(pruned.externalPermissions).toBe(3);
  });
});

// Let a detached removal (see `pruneConferenceMembers`) reach its RPC before we
// assert it did NOT happen.
const flushPending = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeConference() {
  const buildRemoveParticipantsBlock = vi.fn(async() => ({
    block: new Uint8Array([0xb6, 0x3d, 0x9a, 0x63]),
    removedUserIds: [EVE]
  }));
  const deleteConferenceCallParticipants = vi.fn(async() => ({}));
  const refreshConferenceParticipants = vi.fn();
  const cachedParticipants = new Map<PeerId, any>();

  const managers: any = {
    appGroupCallsManager: {
      refreshConferenceParticipants,
      getCachedParticipants: vi.fn(async() => cachedParticipants),
      getGroupCallFull: vi.fn(async() => FAKE_CALL),
      saveGroupCall: vi.fn(async() => {})
    },
    appCallsManager: {deleteConferenceCallParticipants},
    apiUpdatesManager: {processUpdateMessage: () => {}}
  };

  const instance = new GroupCallInstance({id: CALL_ID, chatId: 0 as any, managers});
  (instance as any).connections = {
    main: {connection: {iceConnectionState: 'connected'}, streamManager: {stop: vi.fn()}}
  };
  (instance as any).groupCall = FAKE_CALL;
  (instance as any).e2e = {buildRemoveParticipantsBlock, terminate: vi.fn(async() => {})};
  (instance as any).selfUserId = ALICE;
  (instance as any).e2eStatus = {groupState: groupStateOf(ALICE, CAROL, EVE)};

  const reconcile = (rosterUserIds: string[]) =>
    (instance as any).reconcileConferenceMembership(rosterUserIds) as Promise<void>;

  const answerRoster = (snapshot: ConferenceRosterSnapshot) => {
    // The real roster walk publishes each participant row through manager events before returning its snapshot.
    refreshConferenceParticipants.mockImplementation(async() => {
      for(const userId of snapshot.userIds) {
        (instance as any).onRosterPeerChange(conferenceUserIdToPeerId(BigInt(userId)), true);
      }
      return snapshot;
    });
  };

  const expireGrace = () => {
    const staleSince: Map<string, number> = (instance as any).staleSince;
    staleSince.forEach((_, key) => staleSince.set(key, performance.now() - 10001));
  };

  return {
    instance,
    reconcile,
    answerRoster,
    expireGrace,
    cachedParticipants,
    buildRemoveParticipantsBlock,
    deleteConferenceCallParticipants,
    refreshConferenceParticipants
  };
}

describe('AppGroupCallsManager.refreshConferenceParticipants — roster snapshot', () => {
  function makeManager(pages?: any[]) {
    const queue = pages ?? [{
      participants: [
        {_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: ALICE.toString()}, pFlags: {self: true}, source: 1, date: 1},
        {_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: CAROL.toString()}, pFlags: {}, source: 2, date: 1}
      ],
      count: 2,
      next_offset: '',
      chats: [] as any[],
      users: [] as any[]
    }];

    let page = 0;
    const invokeApi = vi.fn(async(_method: string, _params: any) => {
      return queue[Math.min(page++, queue.length - 1)];
    });

    const manager = Object.create(AppGroupCallsManager.prototype) as AppGroupCallsManager;
    Object.assign(manager as any, {
      groupCalls: new Map([[CALL_ID, {_: 'groupCall', id: '777', access_hash: '888', participants_count: 2}]]),
      participants: new Map([[CALL_ID, new Map()]]),
      nextOffsets: new Map(),
      conferenceRosterFetches: new Map(),
      participantFetchGenerations: new Map(),
      participantVersions: new Map(),
      participantRevisions: new WeakMap(),
      appChatsManager: {saveApiChats: vi.fn()},
      appUsersManager: {saveApiUsers: vi.fn()},
      rootScope: {dispatchEvent: vi.fn(), myId: 4242 as PeerId},
      apiManager: {invokeApi},
      log: Object.assign(() => {}, {warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn()})
    });
    return {manager, invokeApi};
  }

  function fullPage(from: number, nextOffset: string) {
    return {
      participants: Array.from({length: 100}, (_, i) => ({
        _: 'groupCallParticipant',
        peer: {_: 'peerUser', user_id: String(from + i)},
        pFlags: {},
        source: i + 1,
        date: 1
      })),
      count: 10000,
      next_offset: nextOffset,
      version: 1,
      chats: [] as any[],
      users: [] as any[]
    };
  }

  it('resolves to what the server listed, so the tab can diff it against the chain', async() => {
    const {manager} = makeManager();

    await expect(manager.refreshConferenceParticipants(CALL_ID)).resolves.toEqual({
      complete: true,
      userIds: rosterOf(ALICE, CAROL)
    });
  });

  it('de-dupes concurrent walks so the pollers cannot stack requests', async() => {
    const {manager, invokeApi} = makeManager();

    const [a, b] = await Promise.all([
      manager.refreshConferenceParticipants(CALL_ID),
      manager.refreshConferenceParticipants(CALL_ID)
    ]);

    expect(a).toEqual(b);
    expect(invokeApi).toHaveBeenCalledTimes(1);
  });

  it('pages until a short page, so completeness is observed rather than claimed', async() => {
    const {manager, invokeApi} = makeManager([
      fullPage(90000, 'page2'),
      {
        participants: [{_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: CAROL.toString()}, pFlags: {}, source: 5, date: 1}],
        count: 10000,
        next_offset: '',
        version: 1,
        chats: [] as any[],
        users: [] as any[]
      }
    ]);

    const snapshot = await manager.refreshConferenceParticipants(CALL_ID) as any;
    expect(invokeApi).toHaveBeenCalledTimes(2);
    expect(snapshot.complete).toBe(true);
    expect(snapshot.userIds).toHaveLength(101);
  });

  it.each([
    [100, [fullPage(10000, '')]],
    [200, [fullPage(10000, 'page2'), fullPage(10100, '')]]
  ] as const)(
    'treats an exact %i-member roster with an empty final cursor as complete',
    async(expectedCount, pages) => {
      const {manager, invokeApi} = makeManager([...pages]);

      const snapshot = await manager.refreshConferenceParticipants(CALL_ID) as any;

      expect(snapshot.complete).toBe(true);
      expect(snapshot.userIds).toHaveLength(expectedCount);
      expect(invokeApi).toHaveBeenCalledTimes(expectedCount / 100);
    }
  );

  it('a full page with an inflated count cannot switch reconciliation off', async() => {
    const {manager} = makeManager([
      fullPage(90000, 'page2'),
      {
        participants: [] as any[],
        count: 999999,
        next_offset: '',
        version: 1,
        chats: [] as any[],
        users: [] as any[]
      }
    ]);

    const snapshot = await manager.refreshConferenceParticipants(CALL_ID) as any;
    expect(snapshot.complete).toBe(true);
  });

  it('refuses to claim completeness when the server never yields a short page', async() => {
    const pages = Array.from({length: 40}, (_, i) => fullPage(10000 + i * 100, 'p' + i));
    const {manager, invokeApi} = makeManager(pages);

    const snapshot = await manager.refreshConferenceParticipants(CALL_ID) as any;
    expect(snapshot.complete).toBe(false);
    expect(invokeApi.mock.calls.length).toBeLessThanOrEqual(20);
  });

  it('refuses to claim completeness when the roster changed mid-walk', async() => {
    const pageOne = fullPage(90000, 'page2');
    const pageTwo = {
      participants: [{_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: CAROL.toString()}, pFlags: {}, source: 5, date: 1}],
      count: 10000,
      next_offset: '',
      version: 2,
      chats: [] as any[],
      users: [] as any[]
    };
    const {manager} = makeManager([pageOne, pageTwo]);

    const snapshot = await manager.refreshConferenceParticipants(CALL_ID) as any;
    expect(snapshot.complete).toBe(false);
    expect((manager as any).participantVersions.get(CALL_ID)).toBe(2);
  });

  it('still applies each fetched page when the walk tears — SSRC delivery must not starve', async() => {
    const pageOne = fullPage(90000, 'page2');
    const pageTwo = {
      participants: [{_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: CAROL.toString()}, pFlags: {}, source: 5, date: 1}],
      count: 10000,
      next_offset: '',
      version: 2,
      chats: [] as any[],
      users: [] as any[]
    };
    const {manager} = makeManager([pageOne, pageTwo]);
    const dispatchEvent = (manager as any).rootScope.dispatchEvent as ReturnType<typeof vi.fn>;

    const snapshot = await manager.refreshConferenceParticipants(CALL_ID) as any;

    expect(snapshot.complete).toBe(false);
    const dispatchedRows = dispatchEvent.mock.calls.filter(([event]) => event === 'group_call_participant');
    expect(dispatchedRows.length).toBe(101);
    expect(dispatchedRows.some(([, payload]) => payload.participant.pFlags.left)).toBe(false);
  });

  it('drops a hydration self row whose source lags the live connection', async() => {
    const selfPeerId = 4242 as PeerId;
    const makeSelfRow = (source: number) => ({
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: String(selfPeerId)},
      pFlags: {},
      source,
      date: 1
    });
    const stale = makeManager([{
      participants: [makeSelfRow(111)],
      count: 1,
      next_offset: '',
      version: 1,
      chats: [] as any[],
      users: [] as any[]
    }]);
    await stale.manager.refreshConferenceParticipants(CALL_ID, {includeSelf: true, selfSource: 222});
    const staleDispatches = (stale.manager as any).rootScope.dispatchEvent.mock.calls
    .filter(([event]: [string]) => event === 'group_call_participant');
    expect(staleDispatches).toEqual([]);

    const fresh = makeManager([{
      participants: [makeSelfRow(222)],
      count: 1,
      next_offset: '',
      version: 1,
      chats: [] as any[],
      users: [] as any[]
    }]);
    await fresh.manager.refreshConferenceParticipants(CALL_ID, {includeSelf: true, selfSource: 222});
    const freshDispatches = (fresh.manager as any).rootScope.dispatchEvent.mock.calls
    .filter(([event]: [string]) => event === 'group_call_participant');
    expect(freshDispatches.length).toBe(1);
    expect(freshDispatches[0][1].participant.pFlags.self).toBe(true);
    expect(freshDispatches[0][1].participant.source).toBe(222);
  });

  it('heals a version-gated push drop with a bounded participants resync', async() => {
    const {manager, invokeApi} = makeManager([{
      participants: [{_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: CAROL.toString()}, pFlags: {}, source: 7, date: 1}],
      count: 1,
      next_offset: '',
      version: 6,
      chats: [] as any[],
      users: [] as any[]
    }]);
    (manager as any).participantVersions.set(CALL_ID, 5);

    (manager as any).processGroupCallParticipantsUpdate({
      _: 'updateGroupCallParticipants',
      call: {_: 'inputGroupCall', id: CALL_ID, access_hash: '888'},
      version: 4,
      participants: []
    });
    await (manager as any).participantsResyncs.get(CALL_ID);

    expect(invokeApi).toHaveBeenCalledWith('phone.getGroupParticipants', expect.objectContaining({offset: ''}));
    expect((manager as any).participantVersions.get(CALL_ID)).toBe(6);
    const dispatched = (manager as any).rootScope.dispatchEvent.mock.calls
    .filter(([event]: [string]) => event === 'group_call_participant');
    expect(dispatched.length).toBe(1);
    expect(dispatched[0][1].participant.source).toBe(7);
  });

  describe('who is in a video chat after missed updates', () => {
    const row = (id: bigint, pFlags = {}) => {
      return {_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: id.toString()}, pFlags, source: Number(id), date: 1} as any;
    };

    async function resync(count: number, {eve = {}, bySources = []}: {eve?: object, bySources?: any[]} = {}) {
      const page = {count, next_offset: 'next', version: 9, chats: [] as any[], users: [] as any[]};
      const listed = count > 100 ? [row(CAROL)] : [row(ALICE, {self: true}), row(CAROL)];
      const {manager, invokeApi} = makeManager([{...page, participants: listed}, {...page, participants: bySources}]);
      (manager as any).rootScope.myId = Number(ALICE);
      manager.saveApiParticipants(CALL_ID, [row(ALICE, {self: true}), row(CAROL), row(EVE, eve)]);
      (manager.getGroupCall(CALL_ID) as any).participants_count = count + 1;
      (manager as any).participantVersions.set(CALL_ID, 5);
      (manager as any).processGroupCallParticipantsUpdate({
        _: 'updateGroupCallParticipants',
        call: {_: 'inputGroupCall', id: CALL_ID, access_hash: '888'},
        version: 8,
        participants: []
      });
      await (manager as any).participantsResyncs.get(CALL_ID);
      return {
        present: [...manager.getCachedParticipants(CALL_ID).values()].map(({source}) => source),
        count: (manager.getGroupCall(CALL_ID) as any).participants_count,
        nextOffset: (manager as any).nextOffsets.get(CALL_ID),
        asked: invokeApi.mock.calls.map(([, {sources}]) => sources)
      };
    }

    it('drops the one who left meanwhile', async() => {
      expect(await resync(2)).toEqual({present: [Number(ALICE), Number(CAROL)], count: 2, nextOffset: '', asked: [[]]});
    });

    it('replaces a longer list with its first page and me, to go on from there', async() => {
      expect(await resync(300, {eve: {muted: true}})).toMatchObject({present: [Number(ALICE), Number(CAROL)], count: 300, nextOffset: 'next'});
    });

    it('keeps the one who may be heard further down a longer list, if still there', async() => {
      const sources = [CAROL, EVE].map((id) => Number(id) << 0);
      expect(await resync(300, {bySources: [row(EVE)]})).toMatchObject({present: [Number(ALICE), Number(CAROL), Number(EVE)], asked: [[], sources]});
      expect(await resync(300)).toMatchObject({present: [Number(ALICE), Number(CAROL)], asked: [[], sources]});
    });
  });

  it('does not resync a conference on a gated push — the roster walk owns healing there', async() => {
    const {manager, invokeApi} = makeManager();
    ((manager as any).groupCalls.get(CALL_ID) as any).pFlags = {conference: true};
    (manager as any).participantVersions.set(CALL_ID, 5);

    (manager as any).processGroupCallParticipantsUpdate({
      _: 'updateGroupCallParticipants',
      call: {_: 'inputGroupCall', id: CALL_ID, access_hash: '888'},
      version: 4,
      participants: []
    });

    expect((manager as any).participantsResyncs?.size ?? 0).toBe(0);
    expect(invokeApi).not.toHaveBeenCalled();
  });

  it('never evicts the user from their own call, even without pFlags.self', async() => {
    const {manager} = makeManager([{
      participants: [
        {_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: CAROL.toString()}, pFlags: {}, source: 2, date: 1}
      ],
      count: 1,
      next_offset: '',
      version: 1,
      chats: [] as any[],
      users: [] as any[]
    }]);

    const cached: Map<PeerId, any> = (manager as any).participants.get(CALL_ID);
    const selfPeerId = (manager as any).rootScope.myId;
    cached.set(selfPeerId, {
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: String(selfPeerId)},
      pFlags: {},
      source: 1,
      date: 1
    });

    const saveApiParticipant = vi.spyOn(manager as any, 'saveApiParticipant');
    await manager.refreshConferenceParticipants(CALL_ID);

    const selfLeft = saveApiParticipant.mock.calls.some(([, p]: any[]) =>
      String((p.peer as any).user_id) === String(selfPeerId) && p.pFlags?.left
    );
    expect(selfLeft).toBe(false);
  });

  it('counts a peer by its last row: a listing a later `left` row takes back is not presence', async() => {
    const row = (userId: bigint, pFlags: Record<string, true> = {}) =>
      ({_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: userId.toString()}, pFlags, source: Number(userId % BigInt(1000)), date: 1});
    const {manager} = makeManager([{
      participants: [row(ALICE, {self: true}), row(CAROL), row(EVE), row(EVE), row(EVE, {left: true})],
      count: 2,
      next_offset: '',
      chats: [] as any[],
      users: [] as any[]
    }]);

    const snapshot = await manager.refreshConferenceParticipants(CALL_ID) as any;
    expect(snapshot.complete).toBe(true);
    expect(snapshot.userIds).toEqual(rosterOf(ALICE, CAROL));
    expect(manager.getCachedParticipants(CALL_ID).has(conferenceUserIdToPeerId(EVE))).toBe(false);
  });

  it('does not count a `left` row as roster presence', async() => {
    const {manager} = makeManager([{
      participants: [
        {_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: ALICE.toString()}, pFlags: {self: true}, source: 1, date: 1},
        {_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: CAROL.toString()}, pFlags: {left: true}, source: 2, date: 1}
      ],
      count: 2,
      next_offset: '',
      chats: [] as any[],
      users: [] as any[]
    }]);

    const snapshot = await manager.refreshConferenceParticipants(CALL_ID) as any;
    expect(snapshot.complete).toBe(true);
    expect(snapshot.userIds).toEqual(rosterOf(ALICE));
    expect(snapshot.userIds).not.toContain(CAROL.toString());
  });
});

describe('GroupCallInstance — chain-only conference members', () => {
  beforeEach(() => {
    // jsdom has no real <audio>.play(); the constructor's fixSafariAudio calls it.
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });

  it('surfaces a member the roster withholds — immediately, before any removal', async() => {
    const {instance, reconcile, deleteConferenceCallParticipants} = makeConference();
    const seen: Array<{current: PeerId[], previous: PeerId[]}> = [];
    instance.addEventListener('membersWithAccess', (change) => seen.push(change));

    await reconcile(rosterOf(ALICE, CAROL));

    const evePeerId = conferenceUserIdToPeerId(EVE);
    expect(instance.memberWithAccessPeerIds).toEqual([evePeerId]);
    expect(instance.isMemberWithAccess(evePeerId)).toBe(true);
    expect(seen).toEqual([{current: [evePeerId], previous: [], reassert: false}]);
    await expect(instance.getParticipantByPeerId(evePeerId)).resolves.toMatchObject({
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: EVE.toString()},
      source: 0
    });
    expect(deleteConferenceCallParticipants).not.toHaveBeenCalled();
  });

  it('removes with only_left and rekeys to the survivors once the grace window passes', async() => {
    const {reconcile, expireGrace, buildRemoveParticipantsBlock, deleteConferenceCallParticipants} = makeConference();

    await reconcile(rosterOf(ALICE, CAROL));
    expireGrace();
    await reconcile(rosterOf(ALICE, CAROL));
    // The removal runs detached from the roster poller, so let it settle.
    await vi.waitFor(() => expect(deleteConferenceCallParticipants).toHaveBeenCalled());

    expect(buildRemoveParticipantsBlock).toHaveBeenCalledWith({userIds: [EVE]});
    expect(deleteConferenceCallParticipants).toHaveBeenCalledWith({
      call: {_: 'inputGroupCall', id: '777', access_hash: '888'},
      ids: [EVE.toString()],
      block: new Uint8Array([0xb6, 0x3d, 0x9a, 0x63]),
      onlyLeft: true
    });
  });

  it('uses monotonic time for the removal grace when the wall clock moves backward', async() => {
    const wallClock = vi.spyOn(Date, 'now').mockReturnValue(2_000_000_000_000);
    const monotonicClock = vi.spyOn(performance, 'now').mockReturnValue(50_000);
    try {
      const {reconcile, deleteConferenceCallParticipants} = makeConference();

      await reconcile(rosterOf(ALICE, CAROL));
      wallClock.mockReturnValue(1_000_000_000_000);
      monotonicClock.mockReturnValue(60_001);
      await reconcile(rosterOf(ALICE, CAROL));

      await vi.waitFor(() => expect(deleteConferenceCallParticipants).toHaveBeenCalledTimes(1));
    } finally {
      wallClock.mockRestore();
      monotonicClock.mockRestore();
    }
  });

  it('does not remove a chain member the SFU has simply not listed yet', async() => {
    const {reconcile, deleteConferenceCallParticipants} = makeConference();

    await reconcile(rosterOf(ALICE, CAROL));
    await reconcile(rosterOf(ALICE, CAROL));
    await reconcile(rosterOf(ALICE, CAROL));
    await flushPending();

    expect(deleteConferenceCallParticipants).not.toHaveBeenCalled();
  });

  it('does not burn a block when the identity is already off the chain', async() => {
    const {instance, buildRemoveParticipantsBlock, deleteConferenceCallParticipants} = makeConference();
    buildRemoveParticipantsBlock.mockResolvedValueOnce(undefined as any);

    await (instance as any).pruneConferenceMembers([EVE]);

    expect(buildRemoveParticipantsBlock).toHaveBeenCalledWith({userIds: [EVE]});
    expect(deleteConferenceCallParticipants).not.toHaveBeenCalled();
  });

  it('restarts the window when the member shows up on the roster again', async() => {
    const {instance, reconcile, expireGrace, deleteConferenceCallParticipants} = makeConference();

    await reconcile(rosterOf(ALICE, CAROL));
    expireGrace();
    await reconcile(rosterOf(ALICE, CAROL, EVE));
    await flushPending();

    expect(instance.memberWithAccessPeerIds).toEqual([]);
    expect((instance as any).staleSince.size).toBe(0);
    expect(deleteConferenceCallParticipants).not.toHaveBeenCalled();
  });

  it('removes nobody off a truncated roster, and shows only whom no row accounts for', async() => {
    const {instance, answerRoster, deleteConferenceCallParticipants} = makeConference();
    answerRoster({complete: false, userIds: rosterOf(ALICE, CAROL)});

    await (instance as any).refreshConferenceParticipants();

    expect(instance.memberWithAccessPeerIds).toEqual([conferenceUserIdToPeerId(EVE)]);
    expect(deleteConferenceCallParticipants).not.toHaveBeenCalled();
    expect((instance as any).lastParticipantsRefreshAt).toBeGreaterThan(0);
  });

  it('reconciles off a complete roster returned by the poller', async() => {
    const {instance, answerRoster} = makeConference();
    answerRoster({complete: true, userIds: rosterOf(ALICE, CAROL)});

    await (instance as any).refreshConferenceParticipants();

    expect(instance.memberWithAccessPeerIds).toEqual([conferenceUserIdToPeerId(EVE)]);
  });

  it('keeps the identity visible and reports a bug when removal keeps being refused', async() => {
    const {instance, deleteConferenceCallParticipants} = makeConference();
    const logError = vi.spyOn((instance as any).log, 'error');
    deleteConferenceCallParticipants.mockRejectedValue({type: 'GROUPCALL_INVALID'});

    (instance as any).publishMembersWithAccess([EVE]);
    for(let attempt = 0; attempt < 3; ++attempt) {
      await (instance as any).pruneConferenceMembers([EVE]);
    }

    expect(instance.memberWithAccessPeerIds).toEqual([conferenceUserIdToPeerId(EVE)]);
    expect(logError).toHaveBeenCalledWith(
      'CONFERENCE BUG —',
      expect.stringMatching(/still hold the call key/i),
      expect.objectContaining({reason: expect.stringMatching(/still hold the call key/i)})
    );
  });

  it('treats a chain race as benign and retries rather than reporting', async() => {
    const {instance, deleteConferenceCallParticipants} = makeConference();
    const logError = vi.spyOn((instance as any).log, 'error');
    deleteConferenceCallParticipants.mockRejectedValue({type: 'CONF_WRITE_CHAIN_INVALID'});

    await (instance as any).pruneConferenceMembers([EVE]);

    expect(logError).not.toHaveBeenCalled();
    expect((instance as any).consecutivePruneFailures).toBe(1);
  });

  it('reconciles at join time, before the media connection exists', async() => {
    const {instance, reconcile, answerRoster} = makeConference();
    (instance as any).connections = {};
    answerRoster({complete: true, userIds: rosterOf(ALICE, CAROL)});

    await expect((instance as any).refreshConferenceParticipants()).resolves.toBeUndefined();
    expect(instance.memberWithAccessPeerIds).toEqual([conferenceUserIdToPeerId(EVE)]);

    await reconcile(rosterOf(ALICE, CAROL));
    expect(instance.memberWithAccessPeerIds).toEqual([conferenceUserIdToPeerId(EVE)]);
  });

  it('reports rather than silently merging two members that share one displayed peer', async() => {
    const {instance, reconcile} = makeConference();
    const logError = vi.spyOn((instance as any).log, 'error');
    const hidden = BigInt('9007199254740993');
    const decoy = BigInt('9007199254740992');
    (instance as any).e2eStatus = {groupState: groupStateOf(ALICE, hidden, decoy)};

    await reconcile(rosterOf(ALICE));

    expect(instance.memberWithAccessPeerIds).toHaveLength(1);
    expect(logError).toHaveBeenCalledWith(
      'CONFERENCE BUG —',
      expect.stringMatching(/share one displayed peer/i),
      expect.objectContaining({reason: expect.stringMatching(/share one displayed peer/i)})
    );
  });

  it('leaves rather than spinning when the server disowns the call', async() => {
    const {instance} = makeConference();
    const hangUp = vi.spyOn(instance, 'hangUp').mockImplementation(async() => {});
    const err = {type: 'GROUPCALL_INVALID'};

    for(let i = 0; i < 7; ++i) (instance as any).noteConferenceApiResult(err);
    expect(hangUp).not.toHaveBeenCalled();

    (instance as any).noteConferenceApiResult(err);
    expect(hangUp).toHaveBeenCalledTimes(1);
  });

  it('does not leave on ordinary transient failures', async() => {
    const {instance} = makeConference();
    const hangUp = vi.spyOn(instance, 'hangUp').mockImplementation(async() => {});

    for(let i = 0; i < 40; ++i) {
      (instance as any).noteConferenceApiResult({type: 'TIMEOUT'});
    }

    expect(hangUp).not.toHaveBeenCalled();
  });

  it('a single good answer clears the streak', async() => {
    const {instance} = makeConference();
    const hangUp = vi.spyOn(instance, 'hangUp').mockImplementation(async() => {});
    const err = {type: 'GROUPCALL_INVALID'};

    for(let i = 0; i < 7; ++i) (instance as any).noteConferenceApiResult(err);
    (instance as any).noteConferenceApiResult();
    for(let i = 0; i < 7; ++i) (instance as any).noteConferenceApiResult(err);

    expect(hangUp).not.toHaveBeenCalled();
  });

  it('shows and removes a key holder whose row the server takes back after every listing', async() => {
    const {instance, answerRoster, expireGrace, deleteConferenceCallParticipants} = makeConference();
    const evePeerId = conferenceUserIdToPeerId(EVE);
    const eveLeft = {_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: EVE.toString()}, pFlags: {left: true}, source: 0, date: 1} as any;
    answerRoster({complete: true, userIds: rosterOf(ALICE, CAROL, EVE)});

    await (instance as any).refreshConferenceParticipants();
    expect(instance.memberWithAccessPeerIds).toEqual([]);

    instance.onParticipantUpdate(eveLeft);
    expect(instance.memberWithAccessPeerIds).toEqual([evePeerId]);

    for(let poll = 0; poll < 2; ++poll) {
      await (instance as any).refreshConferenceParticipants();
      expect(instance.memberWithAccessPeerIds).toEqual([]);
      instance.onParticipantUpdate(eveLeft);
      expect(instance.memberWithAccessPeerIds).toEqual([evePeerId]);
      expireGrace();
    }

    await vi.waitFor(() => expect(deleteConferenceCallParticipants).toHaveBeenCalledWith(
      expect.objectContaining({ids: [EVE.toString()], onlyLeft: true})
    ));
  });

  it('lets a live row stand for a member the removal still counts', async() => {
    const {instance, reconcile} = makeConference();
    await reconcile(rosterOf(ALICE, CAROL));
    expect(instance.memberWithAccessPeerIds).toEqual([conferenceUserIdToPeerId(EVE)]);

    (instance as any).onRosterPeerChange(conferenceUserIdToPeerId(EVE), true, EVE.toString());

    expect(instance.memberWithAccessPeerIds).toEqual([]);
    expect((instance as any).staleSince.has(EVE.toString())).toBe(true);
  });

  it('counts the member whose row went by its exact id', async() => {
    const {instance} = makeConference();
    const [low, high] = [BigInt('9007199254740992'), BigInt('9007199254740993')];
    (instance as any).e2eStatus = {groupState: groupStateOf(ALICE, low, high)};
    const peerId = conferenceUserIdToPeerId(high);
    (instance as any).onRosterPeerChange(peerId, true, high.toString());

    instance.onParticipantUpdate({_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: high.toString()}, pFlags: {left: true}, source: 0, date: 1} as any);

    expect([...(instance as any).leftSinceRoster]).toEqual([high.toString()]);
  });

  it('shows a key holder no row accounts for once the roster stops coming back', async() => {
    const {instance, refreshConferenceParticipants, deleteConferenceCallParticipants} = makeConference();
    refreshConferenceParticipants.mockReturnValue(new Promise(() => {}));
    (instance as any).onRosterPeerChange(conferenceUserIdToPeerId(CAROL), true);
    const now = vi.spyOn(performance, 'now').mockReturnValue(100_000);
    try {
      (instance as any).lastParticipantsRefreshAt = (instance as any).lastChainPollAt = 100_000;
      void (instance as any).refreshConferenceParticipants();
      (instance as any).e2eWatchdogTick();
      expect(instance.memberWithAccessPeerIds).toEqual([]);

      now.mockReturnValue(100_000 + 15_000);
      (instance as any).e2eWatchdogTick();
      expect(instance.memberWithAccessPeerIds).toEqual([conferenceUserIdToPeerId(EVE)]);
      expect(deleteConferenceCallParticipants).not.toHaveBeenCalled();
    } finally {
      now.mockRestore();
      (instance as any).stopE2eChainPolling();
    }
  });

  it('stops the media the moment it asks for a rejoin', async() => {
    const {instance, refreshConferenceParticipants} = makeConference();
    const terminate = (instance as any).e2e.terminate as ReturnType<typeof vi.fn>;
    const recovery = vi.fn();
    instance.addEventListener('conferenceRecoveryRequired', recovery);
    refreshConferenceParticipants.mockRejectedValue({type: 'GROUPCALL_FORBIDDEN'});

    await (instance as any).refreshConferenceParticipants();

    expect(recovery).toHaveBeenCalledWith('roster-forbidden');
    expect(terminate).toHaveBeenCalledTimes(1);
  });

  it('drops the chain-only set when the call is torn down', async() => {
    const {instance, reconcile} = makeConference();
    await reconcile(rosterOf(ALICE, CAROL));
    expect(instance.memberWithAccessPeerIds).toHaveLength(1);

    instance.cleanup();

    expect(instance.memberWithAccessPeerIds).toEqual([]);
    expect((instance as any).staleSince.size).toBe(0);
  });
});

describe('GroupCallInstance — chain ids the roster cannot represent as a user', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  });

  it('never keys a row by NULL_PEER_ID — that row would resolve to ourselves', async() => {
    const {instance, reconcile} = makeConference();
    (instance as any).e2eStatus = {groupState: groupStateOf(ALICE, CAROL, BigInt(0))};
    (instance as any).participant = {
      _: 'groupCallParticipant', peer: {_: 'peerUser', user_id: ALICE.toString()}, pFlags: {self: true}, source: 1, date: 1
    };
    const report = vi.spyOn(instance as any, 'reportConferenceBug');
    const seen: Array<{current: PeerId[], previous: PeerId[]}> = [];
    instance.addEventListener('membersWithAccess', (change) => seen.push(change));

    await reconcile(rosterOf(ALICE, CAROL));

    expect(instance.memberWithAccessPeerIds).toEqual([]);
    expect(instance.isMemberWithAccess(0 as PeerId)).toBe(false);
    expect(seen).toEqual([]);
    expect(report).toHaveBeenCalledWith(expect.stringContaining('cannot be shown as a user'), expect.objectContaining({peerId: 0}));
    await expect(instance.getParticipantByPeerId(0 as PeerId)).resolves.toMatchObject({pFlags: {self: true}});
  });

  it('never keys a row by a chat id', async() => {
    const {instance, reconcile} = makeConference();
    (instance as any).e2eStatus = {groupState: groupStateOf(ALICE, CAROL, BigInt(-5))};
    const report = vi.spyOn(instance as any, 'reportConferenceBug');

    await reconcile(rosterOf(ALICE, CAROL));

    expect(instance.memberWithAccessPeerIds).toEqual([]);
    expect(report).toHaveBeenCalledWith(expect.stringContaining('cannot be shown as a user'), expect.objectContaining({peerId: -5}));
  });

  it('still removes such an identity with only_left — refusing the row must not skip the rekey', async() => {
    const {instance, reconcile, expireGrace, buildRemoveParticipantsBlock, deleteConferenceCallParticipants} = makeConference();
    (instance as any).e2eStatus = {groupState: groupStateOf(ALICE, CAROL, BigInt(0))};
    buildRemoveParticipantsBlock.mockResolvedValue({block: new Uint8Array([1]), removedUserIds: [BigInt(0)]});

    await reconcile(rosterOf(ALICE, CAROL));
    expireGrace();
    await reconcile(rosterOf(ALICE, CAROL));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(buildRemoveParticipantsBlock).toHaveBeenCalledWith({userIds: [BigInt(0)]});
    expect(deleteConferenceCallParticipants).toHaveBeenCalledTimes(1);
    expect(deleteConferenceCallParticipants).toHaveBeenCalledWith(expect.objectContaining({ids: ['0'], onlyLeft: true}));
  });
});
