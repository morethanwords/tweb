import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  getTabs: vi.fn(() => [] as any[]),
  invokeVoid: vi.fn()
}));

vi.mock('@appManagers/appTabsManager', () => ({default: {getTabs: mocks.getTabs}}));
vi.mock('@lib/mainWorker/mainMessagePort', () => ({
  default: {getInstance: () => ({invokeVoid: mocks.invokeVoid})}
}));

import type {InputGroupCall, PhoneCall, Updates} from '@layer';
import {AppCallsManager} from '@appManagers/appCallsManager';
import {CALL_RING_TIMEOUT} from '@lib/calls/constants';
import isCallRequestTooOld from '@lib/calls/helpers/isCallRequestTooOld';
import {oneHourInSeconds} from '@lib/constants';
import {TimeManager} from '@lib/mtproto/timeManager';
import {makeCallsManager} from '@/tests/helpers/callsManagerStand';
import deferred from '@/tests/helpers/deferred';

describe('AppCallsManager.receivedCall', () => {
  const CALL_ID = '900';

  it('acknowledges the call the manager holds, by its id and access hash', async() => {
    const invokeApi = vi.fn(async() => true);
    const manager = new AppCallsManager();
    Object.assign(manager as any, {
      calls: new Map([[CALL_ID, {_: 'phoneCallRequested', id: CALL_ID, access_hash: 'hash'}]]),
      apiManager: {invokeApi},
      log: Object.assign(vi.fn(), {warn: vi.fn(), error: vi.fn()})
    });

    await expect(manager.receivedCall(CALL_ID)).resolves.toBe(true);

    expect(invokeApi).toHaveBeenCalledWith('phone.receivedCall', {
      peer: {_: 'inputPhoneCall', id: CALL_ID, access_hash: 'hash'}
    });
  });
});

it('keeps the word that the callee got the call when phone.requestCall is answered after it', () => {
  const {manager} = makeCallsManager({});
  const waiting = (over = {}) => ({_: 'phoneCallWaiting', id: '900', access_hash: 'hash', date: 1, pFlags: {}, ...over} as any as PhoneCall);

  manager.saveCall(waiting({receive_date: 2}));
  expect(manager.saveCall(waiting())).toMatchObject({receive_date: 2});
});

describe('an incoming call request', () => {
  const SERVER_NOW = 1_800_000_000;

  function makeManager(deviceAheadBy: number) {
    vi.useFakeTimers({now: (SERVER_NOW + deviceAheadBy) * 1000});
    const timeManager = new TimeManager();
    timeManager.applyServerTime(SERVER_NOW);
    return makeCallsManager({timeManager}).manager;
  }

  const request = (date: number) => ({_: 'phoneCallRequested', id: '900', access_hash: 'hash', date, pFlags: {}} as any as PhoneCall);

  beforeEach(() => {
    mocks.getTabs.mockReset().mockReturnValue([]);
    mocks.invokeVoid.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('made just now is not too old on a device whose clock is ahead', () => {
    const manager = makeManager(oneHourInSeconds);
    manager.saveCall(request(SERVER_NOW));
    expect(isCallRequestTooOld(manager.getCall('900') as PhoneCall.phoneCallRequested)).toBe(false);
  });

  it('made before the ring window is too old on a device whose clock is behind', () => {
    const manager = makeManager(-oneHourInSeconds);
    manager.saveCall(request(SERVER_NOW - CALL_RING_TIMEOUT / 1000 - 5));
    expect(isCallRequestTooOld(manager.getCall('900') as PhoneCall.phoneCallRequested)).toBe(true);
  });
});

describe('AppCallsManager call_update routing', () => {
  const ACCOUNT = 1;
  const CALL_ID = '900';

  // A factory: saveCall keeps the first object it sees for a call id and
  // safeReplaceObject mutates it in place on every later state.
  const requested = () => ({
    _: 'phoneCallRequested',
    id: CALL_ID,
    access_hash: '1',
    admin_id: '5',
    participant_id: '77',
    date: 1,
    pFlags: {}
  }) as any;

  const makeManager = () => makeCallsManager({accountNumber: ACCOUNT});

  const TABS = [
    {source: 'idle-tab', state: {accountNumber: ACCOUNT, idleStartTime: 1000}},
    {source: 'other-account', state: {accountNumber: 2, idleStartTime: 0}},
    {source: 'active-tab', state: {accountNumber: ACCOUNT, idleStartTime: 0}}
  ];

  beforeEach(() => {
    mocks.getTabs.mockReset();
    mocks.invokeVoid.mockReset();
  });

  it('rings exactly one tab: the least idle one of the account', () => {
    mocks.getTabs.mockReturnValue(TABS.map((tab) => ({...tab, state: {...tab.state}})));
    const {dispatchEvent, manager} = makeManager();

    manager.saveCall(requested());

    expect(mocks.invokeVoid).toHaveBeenCalledTimes(1);
    const [name, payload, target] = mocks.invokeVoid.mock.calls[0];
    expect(name).toBe('event');
    expect(payload).toMatchObject({name: 'call_update', accountNumber: ACCOUNT});
    expect(target).toBe('active-tab');
    expect(dispatchEvent).not.toHaveBeenCalled();
  });

  it('broadcasts every later state to all tabs of the account', () => {
    mocks.getTabs.mockReturnValue(TABS.map((tab) => ({...tab, state: {...tab.state}})));
    const {dispatchEvent, manager} = makeManager();
    manager.saveCall(requested());
    mocks.invokeVoid.mockClear();

    const later = [
      {_: 'phoneCallWaiting', id: CALL_ID},
      {_: 'phoneCallAccepted', id: CALL_ID},
      {_: 'phoneCall', id: CALL_ID},
      {_: 'phoneCallDiscarded', id: CALL_ID, reason: {_: 'phoneCallDiscardReasonHangup'}}
    ];
    for(const call of later) {
      manager.saveCall(call as any);
      expect(dispatchEvent).toHaveBeenLastCalledWith('call_update', expect.objectContaining({_: call._, id: CALL_ID}));
    }
    expect(dispatchEvent).toHaveBeenCalledTimes(later.length);
    expect(mocks.invokeVoid).not.toHaveBeenCalled();
    expect(manager.getCall(CALL_ID)).toBeUndefined();
  });

  it('falls back to a cross-account notification in one tab when no tab of the account is open', () => {
    mocks.getTabs.mockReturnValue([
      {source: 'idle-other', state: {accountNumber: 2, idleStartTime: 1000}},
      {source: 'other', state: {accountNumber: 2, idleStartTime: 0}}
    ]);
    const {dispatchEvent, manager} = makeManager();

    manager.saveCall({...requested(), pFlags: {video: true}});

    expect(mocks.invokeVoid).toHaveBeenCalledTimes(1);
    expect(mocks.invokeVoid).toHaveBeenCalledWith('callNotification', expect.objectContaining({
      callId: CALL_ID,
      accountNumber: ACCOUNT,
      video: true
    }), 'other');
    expect(dispatchEvent).not.toHaveBeenCalled();
  });
});

describe('the tab an incoming call rings in', () => {
  const makeTab = (source: string, idleStartTime: number, state: object = {}) => ({
    source,
    state: {id: 1, accountNumber: 1, idleStartTime, ...state}
  });

  const ringsIn = (...tabs: ReturnType<typeof makeTab>[]) => {
    mocks.getTabs.mockReset().mockReturnValue(tabs);
    mocks.invokeVoid.mockReset();
    makeCallsManager({accountNumber: 1}).manager.saveCall({_: 'phoneCallRequested', pFlags: {}, id: '900', admin_id: '5', date: 1} as any);
    expect(mocks.invokeVoid).toHaveBeenCalledOnce();
    const [name, , source] = mocks.invokeVoid.mock.calls[0];
    return [name, source];
  };

  it('is the one left last when none is in use', () => {
    expect(ringsIn(makeTab('morning', 1000), makeTab('minute ago', 2000))).toEqual(['event', 'minute ago']);
  });

  it('is the one left last among those of other accounts when none shows the account', () => {
    expect(ringsIn(
      makeTab('morning', 1000, {accountNumber: 2}),
      makeTab('minute ago', 2000, {accountNumber: 3})
    )).toEqual(['callNotification', 'minute ago']);
  });
});

describe('AppCallsManager conference mutation updates', () => {
  const CALL: InputGroupCall.inputGroupCall = {_: 'inputGroupCall', id: '700', access_hash: '701'};

  function makeUpdates(): Updates.updates {
    return {
      _: 'updates',
      updates: [],
      users: [],
      chats: [],
      date: 1,
      seq: 1
    };
  }

  function makeManager(updates: Updates) {
    const invokeApi = vi.fn(async() => updates);
    const processUpdateMessage = vi.fn();
    const log = Object.assign(vi.fn(), {
      warn: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      debug: vi.fn()
    });
    const manager = new AppCallsManager();
    Object.assign(manager as any, {
      apiManager: {invokeApi},
      apiUpdatesManager: {processUpdateMessage},
      appUsersManager: {getUserInput: vi.fn(() => ({_: 'inputUserSelf'}))},
      log
    });
    return {invokeApi, manager, processUpdateMessage};
  }

  const mutationCases: Array<{
    context: string,
    run: (manager: AppCallsManager) => Promise<unknown>
  }> = [{
    context: 'invite conference participant',
    run: (manager) => manager.inviteConferenceCallParticipant(CALL, 42 as UserId)
  }, {
    context: 'decline conference invite',
    run: (manager) => manager.declineConferenceCallInvite(77)
  }, {
    context: 'delete conference participants',
    run: (manager) => manager.deleteConferenceCallParticipants({
      call: CALL,
      ids: ['42'],
      block: new Uint8Array([1]),
      onlyLeft: true
    })
  }, {
    context: 'send conference broadcast',
    run: (manager) => manager.sendConferenceCallBroadcast(CALL, new Uint8Array([2]))
  }];

  it('discards the exact accepted P2P call when local response processing fails', async() => {
    const updates = makeUpdates();
    const phonePhoneCall = {
      _: 'phone.phoneCall',
      phone_call: {
        _: 'phoneCallWaiting',
        pFlags: {video: true},
        access_hash: 'accepted-hash',
        admin_id: '1',
        date: 1,
        id: 'accepted-call',
        participant_id: '2',
        protocol: {_: 'phoneCallProtocol', pFlags: {}, library_versions: [], max_layer: 1, min_layer: 1},
        receive_date: 1
      },
      users: []
    } as any;
    const {invokeApi, manager} = makeManager(phonePhoneCall);
    const processingError = new Error('save accepted call failed');
    (manager as any).appUsersManager = {getUserInput: vi.fn(() => ({_: 'inputUserSelf'}))};
    vi.spyOn(manager, 'savePhonePhoneCall').mockImplementation(() => {
      throw processingError;
    });
    invokeApi
    .mockResolvedValueOnce(phonePhoneCall)
    .mockResolvedValueOnce(updates);

    await expect(manager.requestCall(
      2 as UserId,
      phonePhoneCall.phone_call.protocol,
      new Uint8Array([1]),
      true
    )).rejects.toBe(processingError);

    expect(invokeApi).toHaveBeenNthCalledWith(2, 'phone.discardCall', {
      video: true,
      peer: {_: 'inputPhoneCall', id: 'accepted-call', access_hash: 'accepted-hash'},
      duration: 0,
      reason: {_: 'phoneCallDiscardReasonHangup'},
      connection_id: '0'
    });
  });

  it.each(mutationCases)(
    'keeps an accepted $context successful when local update processing fails',
    async({context, run}) => {
      const updates = makeUpdates();
      const rpc = deferred<Updates>();
      const {invokeApi, manager, processUpdateMessage} = makeManager(updates);
      const processingError = new Error(`${context} local processing failed`);
      invokeApi.mockReturnValueOnce(rpc.promise);
      processUpdateMessage.mockImplementation(() => {
        throw processingError;
      });

      const operation = run(manager);
      await vi.waitFor(() => expect(invokeApi).toHaveBeenCalledTimes(1));
      rpc.resolve(updates);

      await expect(operation).resolves.toBe(updates);
      expect(invokeApi).toHaveBeenCalledTimes(1);
      expect(processUpdateMessage).toHaveBeenCalledWith(updates);
      expect((manager as any).log.error).toHaveBeenCalledWith(
        `${context} update processing failed after RPC acceptance`,
        processingError
      );
    }
  );

  it.each(mutationCases)(
    'preserves a pre-accept $context RPC rejection',
    async({run}) => {
      const updates = makeUpdates();
      const {invokeApi, manager, processUpdateMessage} = makeManager(updates);
      const rpcError = new Error('RPC rejected before acceptance');
      invokeApi.mockRejectedValueOnce(rpcError);

      await expect(run(manager)).rejects.toBe(rpcError);

      expect(invokeApi).toHaveBeenCalledTimes(1);
      expect(processUpdateMessage).not.toHaveBeenCalled();
    }
  );

  it('preserves discardCall update-processing rejection', async() => {
    const updates = makeUpdates();
    const {manager, processUpdateMessage} = makeManager(updates);
    const processingError = new Error('discard local processing failed');
    const call = {
      _: 'phoneCallWaiting',
      pFlags: {},
      id: 'discard-call',
      access_hash: 'discard-hash'
    } as any;
    (manager as any).calls = new Map([[call.id, call]]);
    processUpdateMessage.mockImplementation(() => {
      throw processingError;
    });

    await expect(manager.discardCall(
      call.id,
      0,
      {_: 'phoneCallDiscardReasonHangup'}
    )).rejects.toBe(processingError);
  });

  it('processes deleteConferenceCallParticipants Updates before returning them', async() => {
    const updates = makeUpdates();
    const {invokeApi, manager, processUpdateMessage} = makeManager(updates);
    const block = new Uint8Array([1, 2, 3]);

    await expect(manager.deleteConferenceCallParticipants({
      call: CALL,
      ids: ['10', 20],
      block,
      onlyLeft: true,
      kick: false
    })).resolves.toBe(updates);

    expect(invokeApi).toHaveBeenCalledWith('phone.deleteConferenceCallParticipants', {
      only_left: true,
      kick: false,
      call: CALL,
      ids: ['10', 20],
      block
    });
    expect(processUpdateMessage).toHaveBeenCalledTimes(1);
    expect(processUpdateMessage).toHaveBeenCalledWith(updates);
  });

  it('processes sendConferenceCallBroadcast Updates before returning them', async() => {
    const updates = makeUpdates();
    const {invokeApi, manager, processUpdateMessage} = makeManager(updates);
    const block = new Uint8Array([4, 5, 6]);

    await expect(manager.sendConferenceCallBroadcast(CALL, block)).resolves.toBe(updates);

    expect(invokeApi).toHaveBeenCalledWith('phone.sendConferenceCallBroadcast', {call: CALL, block});
    expect(processUpdateMessage).toHaveBeenCalledTimes(1);
    expect(processUpdateMessage).toHaveBeenCalledWith(updates);
  });
});
