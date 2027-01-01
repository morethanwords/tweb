// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => {
  type Listener = (...args: any[]) => unknown;
  const rootListeners = new Map<string, Set<Listener>>();
  const createdInstances: FakeCallInstance[] = [];

  class FakeCallInstance {
    public id: any;
    public call: any;
    public dh: any;
    public encryptionKey: Uint8Array | undefined;
    public isVerifyingPeerG_a = false;
    public protocol = {_: 'phoneCallProtocol'};
    public connectionState = 3;
    public sortIndex = 1;
    public isOutgoing: boolean;
    public interlocutorUserId: UserId;
    public connectedAt: number | undefined;
    public wasTryingToJoin = false;
    public discardReason: unknown;
    public isMuted = false;
    public isSharingVideo = false;
    public isSharingScreen = false;
    public duration = 0;
    public hangUpTimeoutReason: unknown;
    public phoneCalls: unknown[] = [];
    public hangUpCalls: unknown[][] = [];
    public closeOnHangUp = false;
    public confirmCall = vi.fn(async() => {});
    public joinCall = vi.fn();
    public failRequest = vi.fn();
    public hangUp = vi.fn(async(...args: unknown[]) => {
      this.hangUpCalls.push(args);
      if(this.closeOnHangUp) {
        this.discardReason = args[0];
        this.connectionState = 6;
        this.dispatch('state', this.connectionState);
      }
    });
    public setHangUpTimeout = vi.fn((timeout: number, reason: unknown) => {
      this.hangUpTimeoutReason = reason;
    });
    public clearHangUpTimeout = vi.fn();
    private inputPhoneCall: any;
    private listeners = new Map<string, Set<Listener>>();

    public managers: any;
    public accountNumber: number | undefined;
    public myId: PeerId | undefined;

    constructor(options: {isOutgoing: boolean, interlocutorUserId: UserId, managers?: any, accountNumber?: number, myId?: PeerId}) {
      this.managers = options.managers;
      this.accountNumber = options.accountNumber;
      this.myId = options.myId;
      this.isOutgoing = options.isOutgoing;
      this.interlocutorUserId = options.interlocutorUserId;
      createdInstances.push(this);
    }

    public addEventListener(name: string, listener: Listener): void {
      let listeners = this.listeners.get(name);
      if(!listeners) {
        listeners = new Set();
        this.listeners.set(name, listeners);
      }
      listeners.add(listener);
    }

    private dispatch(name: string, ...args: unknown[]): void {
      for(const listener of this.listeners.get(name) || []) {
        listener(...args);
      }
    }

    // Like the real instance: the input is taken from the states that have an access hash and
    // outlives the discarded one, which has none.
    public setPhoneCall(call: {id: string, access_hash?: string}): void {
      this.phoneCalls.push(call);
      this.call = call;
      if(call.access_hash) {
        this.inputPhoneCall = {_: 'inputPhoneCall', id: call.id, access_hash: call.access_hash};
      }

      const previousId = this.id;
      this.id = call.id;
      if(previousId !== this.id) {
        this.dispatch('id', this.id, previousId);
      }
    }

    public getInputPhoneCall() {
      return this.inputPhoneCall;
    }

    public overrideConnectionState(state?: number): void {
      if(state !== undefined) {
        this.connectionState = state;
      }
      this.dispatch('state', this.connectionState);
    }

    public onUpdatePhoneCallSignalingData(): void {}

    public get isClosing(): boolean {
      return this.connectionState === 5 || this.connectionState === 6;
    }
  }

  const sharedAsset = {load: vi.fn(), play: vi.fn(), playIfDifferent: vi.fn(), stop: vi.fn()};
  const waitingPlayers: Array<{assets: unknown, play: ReturnType<typeof vi.fn>, stop: ReturnType<typeof vi.fn>}> = [];
  class FakeAudioAssetPlayer {
    public play = vi.fn();
    public stop = vi.fn();
    constructor(public assets: unknown) {
      waitingPlayers.push(this);
    }
  }

  const groupCallsController = {groupCall: undefined as unknown, joinConference: vi.fn()};
  const rtmpCallsController = {currentCall: undefined as unknown};
  const rootScope = {
    myId: 77,
    addEventListener: vi.fn((name: string, listener: Listener) => {
      let listeners = rootListeners.get(name);
      if(!listeners) {
        listeners = new Set();
        rootListeners.set(name, listeners);
      }
      listeners.add(listener);
    }),
    dispatchEvent: vi.fn(async(name: string, ...args: unknown[]) => {
      await Promise.all(Array.from(rootListeners.get(name) || [], (listener) => listener(...args)));
    })
  };
  const invokeCrypto = vi.fn();
  const resolveConferenceCall = vi.fn();
  const showRateCallPopup = vi.fn();
  const toastNew = vi.fn();
  const log = Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn()});
  return {
    FakeAudioAssetPlayer,
    FakeCallInstance,
    createdInstances,
    groupCallsController,
    invokeCrypto,
    log,
    resolveConferenceCall,
    rootListeners,
    rootScope,
    rtmpCallsController,
    sharedAsset,
    showRateCallPopup,
    toastNew,
    waitingPlayers
  };
});

vi.mock('@components/call/getAudioAsset', () => ({
  default: () => mocks.sharedAsset,
  CALL_AUDIO_ASSETS: {incoming: 'call_incoming.mp3'}
}));
vi.mock('@components/popups/rateCall', () => ({default: mocks.showRateCallPopup}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@config/debug', () => ({default: false, MOUNT_CLASS_TO: undefined}));
vi.mock('@environment/callSupport', () => ({default: true}));
vi.mock('@environment/conferenceCallSupport', () => ({default: true}));
vi.mock('@helpers/audioAssetPlayer', () => ({default: mocks.FakeAudioAssetPlayer}));
vi.mock('@lib/apiManagerProxy', () => ({default: {invokeCrypto: mocks.invokeCrypto}}));
vi.mock('@lib/calls/callInstance', () => ({default: mocks.FakeCallInstance}));
vi.mock('@lib/calls/callTransitionCoordinator', () => ({
  default: {run: vi.fn((callback: () => Promise<void>) => callback())}
}));
vi.mock('@lib/calls/groupCallsController', () => ({default: mocks.groupCallsController}));
vi.mock('@lib/calls/rtmpCallsController', () => ({default: mocks.rtmpCallsController}));
vi.mock('@lib/logger', () => ({logger: () => mocks.log}));
vi.mock('@lib/rootScope', () => ({default: mocks.rootScope}));

import CALL_STATE from '@lib/calls/callState';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import {CallsController} from '@lib/calls/callsController';
import {CALL_RECEIVE_TIMEOUT, CALL_RING_TIMEOUT, CALL_WAITING_RING_VOLUME} from '@lib/calls/constants';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import deferred from '@/tests/helpers/deferred';

type FakeCall = InstanceType<typeof mocks.FakeCallInstance>;

const pagehideListeners: EventListenerOrEventListenerObject[] = [];
const originalAddEventListener = window.addEventListener.bind(window);

beforeEach(() => {
  mocks.rootListeners.clear();
  mocks.createdInstances.length = 0;
  mocks.waitingPlayers.length = 0;
  mocks.sharedAsset.load.mockClear();
  mocks.sharedAsset.play.mockClear();
  mocks.sharedAsset.playIfDifferent.mockClear();
  mocks.sharedAsset.stop.mockClear();
  mocks.groupCallsController.groupCall = undefined;
  mocks.groupCallsController.joinConference.mockReset();
  mocks.rtmpCallsController.currentCall = undefined;
  mocks.invokeCrypto.mockReset();
  mocks.resolveConferenceCall.mockReset();
  mocks.showRateCallPopup.mockReset();
  mocks.toastNew.mockReset();
  mocks.log.mockClear();
  mocks.log.warn.mockClear();
  mocks.log.error.mockClear();
  mocks.rootScope.dispatchEvent.mockClear();

  vi.spyOn(window, 'addEventListener').mockImplementation((type: string, listener: any, options?: any) => {
    if(type === 'pagehide') {
      pagehideListeners.push(listener);
    }
    return originalAddEventListener(type, listener, options);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  for(const listener of pagehideListeners.splice(0)) {
    window.removeEventListener('pagehide', listener);
  }
});

describe('CallsController call waiting and lifecycle tones', () => {
  function makeController() {
    const controller = new CallsController();
    const discardCall = vi.fn(async() => {});
    controller.construct({appCallsManager: {discardCall}} as any);
    return {controller, discardCall};
  }

  function makeInstance(controller: CallsController, options: {isOutgoing: boolean, id: string, sortIndex?: number}) {
    const instance = (controller as any).createCallInstance({
      isOutgoing: options.isOutgoing,
      interlocutorUserId: 123 as UserId
    }) as FakeCall;
    instance.sortIndex = options.sortIndex ?? 1;
    instance.setPhoneCall({id: options.id});
    return instance;
  }

  function makeConnectedCall(controller: CallsController) {
    const connected = makeInstance(controller, {isOutgoing: true, id: 'connected', sortIndex: 10});
    connected.connectedAt = 1;
    connected.duration = 42;
    connected.overrideConnectionState(CALL_STATE.CONNECTED);
    mocks.sharedAsset.play.mockClear();
    mocks.sharedAsset.stop.mockClear();
    return connected;
  }

  // Chromium loads no sound in a hidden tab that has played nothing yet: the first call there would not ring
  it('loads the ringtone before any call', () => {
    makeController();
    expect(mocks.sharedAsset.load).toHaveBeenCalledWith('incoming');
  });

  describe('call waiting', () => {
    it('rings a second incoming call quietly through its own player and stops when it closes', () => {
      const {controller} = makeController();
      const connected = makeConnectedCall(controller);

      const waiting = makeInstance(controller, {isOutgoing: false, id: 'waiting'});
      waiting.overrideConnectionState(CALL_STATE.PENDING);

      expect(controller.currentCall).toBe(connected);
      expect(mocks.waitingPlayers).toHaveLength(1);
      const [player] = mocks.waitingPlayers;
      expect(player.play).toHaveBeenCalledWith({name: 'incoming', loop: true, volume: CALL_WAITING_RING_VOLUME});
      expect(mocks.sharedAsset.play).not.toHaveBeenCalled();
      expect(mocks.sharedAsset.stop).not.toHaveBeenCalled();

      waiting.overrideConnectionState(CALL_STATE.CLOSED);
      expect(player.stop).toHaveBeenCalledTimes(1);
      expect(mocks.sharedAsset.play).not.toHaveBeenCalled();
    });

    it('stops the waiting ring once the waiting call is answered', () => {
      const {controller} = makeController();
      const connected = makeConnectedCall(controller);
      const waiting = makeInstance(controller, {isOutgoing: false, id: 'waiting'});
      waiting.overrideConnectionState(CALL_STATE.PENDING);
      const [player] = mocks.waitingPlayers;

      connected.overrideConnectionState(CALL_STATE.CLOSED);
      expect(player.stop).not.toHaveBeenCalled();

      waiting.overrideConnectionState(CALL_STATE.EXCHANGING_KEYS);
      expect(player.stop).toHaveBeenCalledTimes(1);
      expect(mocks.sharedAsset.playIfDifferent).toHaveBeenCalledWith({name: 'connect'});
    });

    it('rings an incoming call quietly while a group call or a live stream is up', () => {
      const {controller} = makeController();
      mocks.groupCallsController.groupCall = {state: GROUP_CALL_STATE.MUTED};

      const incoming = makeInstance(controller, {isOutgoing: false, id: 'incoming'});
      incoming.overrideConnectionState(CALL_STATE.PENDING);

      expect(mocks.sharedAsset.play).toHaveBeenCalledWith({name: 'incoming', loop: true, volume: CALL_WAITING_RING_VOLUME});
      expect(mocks.waitingPlayers).toHaveLength(0);
    });

    it('rings an incoming call at full volume when nothing else is up', () => {
      const {controller} = makeController();

      const incoming = makeInstance(controller, {isOutgoing: false, id: 'incoming'});
      incoming.overrideConnectionState(CALL_STATE.PENDING);

      expect(mocks.sharedAsset.play).toHaveBeenCalledWith({name: 'incoming', loop: true, volume: 1});
      expect(mocks.waitingPlayers).toHaveLength(0);
    });
  });

  describe('reconnect tone', () => {
    it('loops the reconnect tone when an established call loses its transport', () => {
      const {controller} = makeController();
      const connected = makeConnectedCall(controller);

      connected.overrideConnectionState(CALL_STATE.CONNECTING);

      expect(mocks.sharedAsset.playIfDifferent).toHaveBeenCalledWith({name: 'connecting', loop: true});
      expect(mocks.sharedAsset.play).not.toHaveBeenCalled();
    });

    it('reconnects audibly within the first second of the call', () => {
      const {controller} = makeController();
      const connected = makeConnectedCall(controller);
      connected.duration = 0;

      connected.overrideConnectionState(CALL_STATE.CONNECTING);

      expect(mocks.sharedAsset.playIfDifferent).toHaveBeenCalledWith({name: 'connecting', loop: true});
    });

    it('stays silent while a call that never connected is connecting', () => {
      const {controller} = makeController();
      const call = makeInstance(controller, {isOutgoing: true, id: 'fresh'});

      call.overrideConnectionState(CALL_STATE.CONNECTING);

      expect(mocks.sharedAsset.play).not.toHaveBeenCalled();
      expect(mocks.sharedAsset.playIfDifferent).not.toHaveBeenCalled();
    });
  });

  describe('on pagehide', () => {
    it('posts a best-effort discard for every call this tab owns', () => {
      const {controller, discardCall} = makeController();
      const connected = makeConnectedCall(controller);
      connected.isSharingVideo = true;
      const outgoing = makeInstance(controller, {isOutgoing: true, id: 'outgoing'});
      outgoing.overrideConnectionState(CALL_STATE.PENDING);
      const incoming = makeInstance(controller, {isOutgoing: false, id: 'incoming'});
      incoming.overrideConnectionState(CALL_STATE.PENDING);
      const closed = makeInstance(controller, {isOutgoing: true, id: 'closed'});
      closed.overrideConnectionState(CALL_STATE.CLOSED);

      window.dispatchEvent(new Event('pagehide'));

      expect(discardCall).toHaveBeenCalledTimes(2);
      expect(discardCall).toHaveBeenCalledWith('connected', 42, {_: 'phoneCallDiscardReasonHangup'}, true);
      expect(discardCall).toHaveBeenCalledWith('outgoing', 0, {_: 'phoneCallDiscardReasonMissed'}, false);
      expect(discardCall).not.toHaveBeenCalledWith('incoming', expect.anything(), expect.anything(), expect.anything());
      expect(connected.hangUp).not.toHaveBeenCalled();
      expect(incoming.hangUp).not.toHaveBeenCalled();
    });
  });
});

describe('CallsController incoming call guards and update gating', () => {
  const MY_ID = 77;
  const CALLER_ID = 5;
  const CALL_ID = 'call-1';

  function requested(over: Record<string, unknown> = {}) {
    return {
      _: 'phoneCallRequested',
      id: CALL_ID,
      access_hash: '1',
      admin_id: CALLER_ID,
      participant_id: MY_ID,
      date: Math.floor(Date.now() / 1000),
      g_a_hash: new Uint8Array(32),
      protocol: {_: 'phoneCallProtocol', library_versions: ['13.0.0']},
      pFlags: {},
      ...over
    };
  }

  function accepted(over: Record<string, unknown> = {}) {
    return {
      _: 'phoneCallAccepted',
      id: CALL_ID,
      g_b: new Uint8Array(256).fill(3),
      protocol: {_: 'phoneCallProtocol', library_versions: ['13.0.0']},
      pFlags: {},
      ...over
    };
  }

  function waiting(over: Record<string, unknown> = {}) {
    return {_: 'phoneCallWaiting', id: CALL_ID, access_hash: 'hash', ...over};
  }

  function callerDh() {
    return {a: new Uint8Array([2]), g_a: new Uint8Array([3]), g_a_hash: new Uint8Array(32), p: new Uint8Array([11])};
  }

  function makeController() {
    const controller = new CallsController();
    const managers = {
      appCallsManager: {
        computeKey: vi.fn(),
        discardCall: vi.fn(async() => {}),
        generateDh: vi.fn(async() => callerDh()),
        getCall: vi.fn(),
        receivedCall: vi.fn(async() => true),
        requestCall: vi.fn()
      },
      appProfileManager: {getProfile: vi.fn(async() => ({pFlags: {}}))}
    };
    controller.construct(managers as any);
    const incompatible = vi.fn();
    controller.addEventListener('incompatible', incompatible);
    return {controller, incompatible, managers};
  }

  function makeInstance(controller: CallsController, isOutgoing: boolean, id = CALL_ID) {
    const instance = (controller as any).createCallInstance({
      isOutgoing,
      interlocutorUserId: CALLER_ID as UserId
    }) as FakeCall;
    instance.setPhoneCall({id});
    return instance;
  }

  function dispatch(call: unknown) {
    return mocks.rootScope.dispatchEvent('call_update', call);
  }

  describe('update gating', () => {
    it('ignores phoneCallAccepted for an incoming call', async() => {
      const {controller} = makeController();
      const instance = makeInstance(controller, false);
      instance.dh = {g_a_hash: new Uint8Array(32), b: new Uint8Array([2]), p: new Uint8Array([11])};
      const before = instance.call;

      await dispatch(accepted());

      expect(instance.confirmCall).not.toHaveBeenCalled();
      expect(instance.hangUp).not.toHaveBeenCalled();
      expect(instance.call).toBe(before);
      expect(mocks.log.warn).toHaveBeenCalled();
      expect(mocks.log.error).not.toHaveBeenCalled();
    });

    it('ignores phoneCallAccepted before the caller holds its exponent', async() => {
      const {controller} = makeController();
      const instance = makeInstance(controller, true);

      await dispatch(accepted());

      expect(instance.confirmCall).not.toHaveBeenCalled();
      expect(instance.hangUp).not.toHaveBeenCalled();
    });

    it('takes the callee\'s acceptance only once phone.requestCall is answered', async() => {
      const {controller, managers} = makeController();
      const request = deferred<any>();
      managers.appCallsManager.requestCall.mockReturnValue(request.promise);

      const start = controller.startCallInternal(CALLER_ID as UserId, false);
      await vi.waitFor(() => expect(managers.appCallsManager.requestCall).toHaveBeenCalledTimes(1));
      const instance = mocks.createdInstances[0];

      await dispatch(accepted({id: instance.id}));
      expect(instance.confirmCall).not.toHaveBeenCalled();

      request.resolve(waiting());
      await start;
      expect(instance.id).toBe(CALL_ID);

      await dispatch(accepted());
      expect(instance.confirmCall).toHaveBeenCalledTimes(1);
    });

    it('starts ringback only when the first device acknowledges the call', async() => {
      const {controller, managers} = makeController();
      managers.appCallsManager.requestCall.mockResolvedValue(waiting());

      await controller.startCallInternal(CALLER_ID as UserId, false);
      const instance = mocks.createdInstances[0];
      expect(instance.setHangUpTimeout.mock.calls).toEqual([[CALL_RECEIVE_TIMEOUT, 'phoneCallDiscardReasonMissed']]);

      await dispatch(waiting());
      expect(instance.setHangUpTimeout).toHaveBeenCalledTimes(1);
      expect(mocks.sharedAsset.play).not.toHaveBeenCalled();
      expect(instance.connectionState).toBe(CALL_STATE.REQUESTING);

      await dispatch(waiting({receive_date: 1}));
      expect(instance.connectionState).toBe(CALL_STATE.PENDING);
      expect(mocks.sharedAsset.play).toHaveBeenCalledWith(expect.objectContaining({name: 'outgoing', loop: true}));
      expect(instance.setHangUpTimeout).toHaveBeenLastCalledWith(CALL_RING_TIMEOUT, 'phoneCallDiscardReasonMissed');

      // * another device of the callee's gets it too: the ring time is not started over
      await dispatch(waiting({receive_date: 2}));
      expect(mocks.sharedAsset.play).toHaveBeenCalledTimes(1);
      expect(instance.setHangUpTimeout).toHaveBeenCalledTimes(2);
    });

    it('gives a call the server already says is ringing the whole ring time', async() => {
      const {controller, managers} = makeController();
      managers.appCallsManager.requestCall.mockResolvedValue(waiting({receive_date: 1}));

      await controller.startCallInternal(CALLER_ID as UserId, false);
      expect(mocks.createdInstances[0].setHangUpTimeout.mock.calls).toEqual([[CALL_RING_TIMEOUT, 'phoneCallDiscardReasonMissed']]);
      expect(mocks.sharedAsset.play).toHaveBeenCalledWith(expect.objectContaining({name: 'outgoing', loop: true}));
    });

    it('ends a call that could not be requested as a failed one', async() => {
      const {controller, managers} = makeController();
      const refusal = {type: 'USER_PRIVACY_RESTRICTED'};
      managers.appCallsManager.requestCall.mockRejectedValueOnce(refusal);

      await controller.startCallInternal(CALLER_ID as UserId, false);
      expect(mocks.createdInstances[0].failRequest.mock.calls).toEqual([['request call', refusal]]);
    });

    it('confirms an accepted outgoing call', async() => {
      const {controller, incompatible} = makeController();
      const instance = makeInstance(controller, true);
      instance.dh = callerDh();

      const call = accepted();
      await dispatch(call);

      expect(instance.call).toBe(call);
      expect(instance.confirmCall).toHaveBeenCalledTimes(1);
      expect(incompatible).not.toHaveBeenCalled();
    });

    it('ends the call when the callee speaks no protocol version this client does', async() => {
      const {controller, incompatible} = makeController();
      const instance = makeInstance(controller, true);
      instance.dh = callerDh();

      await dispatch(accepted({protocol: {_: 'phoneCallProtocol', library_versions: ['2.4.4', '12.0.0']}}));

      expect(instance.confirmCall).not.toHaveBeenCalled();
      expect(instance.hangUp).toHaveBeenCalledWith('phoneCallDiscardReasonDisconnect');
      expect(incompatible).toHaveBeenCalledWith(CALLER_ID);
    });

    it('ignores phoneCall for an incoming call that has not been accepted', async() => {
      const {controller, managers} = makeController();
      const instance = makeInstance(controller, false);

      await dispatch({_: 'phoneCall', id: CALL_ID, g_a_or_b: new Uint8Array(256), key_fingerprint: 1});

      expect(managers.appCallsManager.computeKey).not.toHaveBeenCalled();
      expect(instance.hangUp).not.toHaveBeenCalled();
      expect(instance.joinCall).not.toHaveBeenCalled();
      expect(mocks.log.warn).toHaveBeenCalled();
      expect(mocks.log.error).not.toHaveBeenCalled();
    });

    it('only records phoneCall for the caller, who already holds the key', async() => {
      const {controller, managers} = makeController();
      const instance = makeInstance(controller, true);
      instance.dh = callerDh();
      instance.encryptionKey = new Uint8Array(256);

      const call = {_: 'phoneCall', id: CALL_ID, g_a_or_b: new Uint8Array(256), key_fingerprint: 1};
      await dispatch(call);

      expect(instance.call).toBe(call);
      expect(managers.appCallsManager.computeKey).not.toHaveBeenCalled();
      expect(instance.hangUp).not.toHaveBeenCalled();
    });
  });

  describe('incoming request', () => {
    it('rings, acknowledges the request and times out as missed', async() => {
      const {managers} = makeController();

      await dispatch(requested());

      expect(mocks.createdInstances).toHaveLength(1);
      const instance = mocks.createdInstances[0];
      expect(instance.isOutgoing).toBe(false);
      expect(instance.interlocutorUserId).toBe(CALLER_ID);
      expect(instance.connectionState).toBe(CALL_STATE.PENDING);
      expect(managers.appCallsManager.receivedCall).toHaveBeenCalledWith(CALL_ID);
      expect(instance.setHangUpTimeout.mock.calls).toEqual([[CALL_RING_TIMEOUT, expect.any(Function)]]);
      expect((instance.hangUpTimeoutReason as () => string)()).toBe('phoneCallDiscardReasonMissed');
    });

    it('times out as busy while another call is still up', async() => {
      const {controller} = makeController();
      const connected = makeInstance(controller, true, 'other');
      connected.sortIndex = 10;
      connected.overrideConnectionState(CALL_STATE.CONNECTED);

      await dispatch(requested());

      const instance = mocks.createdInstances[1];
      expect(controller.currentCall).toBe(connected);
      expect((instance.hangUpTimeoutReason as () => string)()).toBe('phoneCallDiscardReasonBusy');

      connected.overrideConnectionState(CALL_STATE.CLOSED);
      expect((instance.hangUpTimeoutReason as () => string)()).toBe('phoneCallDiscardReasonMissed');
    });

    it('is busy, never ringing, while something that rang first holds the device', async() => {
      const {controller, managers} = makeController();
      let invitationRings = true;
      controller.addEventListener('isRingingElsewhere', () => invitationRings);

      await dispatch(requested({pFlags: {video: true}}));

      expect(mocks.createdInstances).toHaveLength(0);
      expect(managers.appCallsManager.receivedCall).not.toHaveBeenCalled();
      expect(managers.appCallsManager.discardCall).toHaveBeenCalledWith(CALL_ID, 0, {_: 'phoneCallDiscardReasonBusy'}, true);

      invitationRings = false;
      await dispatch(requested({id: 'call-2'}));
      expect(mocks.createdInstances).toHaveLength(1);
    });

    it('ignores a request addressed to another account or coming from this one', async() => {
      const {controller, managers} = makeController();

      await dispatch(requested({participant_id: 78}));
      await dispatch(requested({admin_id: MY_ID}));

      expect(mocks.createdInstances).toHaveLength(0);
      expect(managers.appCallsManager.receivedCall).not.toHaveBeenCalled();
      expect(managers.appCallsManager.discardCall).not.toHaveBeenCalled();
      expect(mocks.log.warn).toHaveBeenCalledTimes(2);
      expect(controller.currentCall).toBeUndefined();
    });

    it('ignores a request that is too old to still be ringing', async() => {
      const {managers} = makeController();

      await dispatch(requested({date: Math.floor((Date.now() - CALL_RING_TIMEOUT) / 1000) - 10}));

      expect(mocks.createdInstances).toHaveLength(0);
      expect(managers.appCallsManager.receivedCall).not.toHaveBeenCalled();
      expect(managers.appCallsManager.discardCall).not.toHaveBeenCalled();
    });

    it('ends a request from a caller that speaks no protocol version this client does', async() => {
      const {incompatible, managers} = makeController();

      await dispatch(requested({
        pFlags: {video: true},
        protocol: {_: 'phoneCallProtocol', library_versions: ['2.4.4', '12.0.0']}
      }));

      expect(mocks.createdInstances).toHaveLength(0);
      expect(managers.appCallsManager.receivedCall).not.toHaveBeenCalled();
      expect(managers.appCallsManager.discardCall).toHaveBeenCalledWith(
        CALL_ID,
        0,
        {_: 'phoneCallDiscardReasonDisconnect'},
        true
      );
      expect(incompatible).toHaveBeenCalledWith(CALLER_ID);
    });

    it('does not ring twice for a redelivered request', async() => {
      const {managers} = makeController();

      await dispatch(requested());
      await dispatch(requested());

      expect(mocks.createdInstances).toHaveLength(1);
      expect(managers.appCallsManager.receivedCall).toHaveBeenCalledTimes(1);
    });
  });

  describe('ringRequestedCall', () => {
    it('rings a request the manager still holds', async() => {
      const {controller, managers} = makeController();
      const call = requested();
      managers.appCallsManager.getCall.mockResolvedValue(call);

      await controller.ringRequestedCall(CALL_ID);

      expect(mocks.rootScope.dispatchEvent).toHaveBeenCalledWith('call_update', call);
      expect(mocks.createdInstances).toHaveLength(1);
    });

    it('does nothing for a call that is gone, no longer pending, or already ringing here', async() => {
      const {controller, managers} = makeController();

      managers.appCallsManager.getCall.mockResolvedValue(undefined);
      await controller.ringRequestedCall(CALL_ID);

      managers.appCallsManager.getCall.mockResolvedValue({_: 'phoneCall', id: CALL_ID});
      await controller.ringRequestedCall(CALL_ID);

      makeInstance(controller, false);
      managers.appCallsManager.getCall.mockResolvedValue(requested());
      await controller.ringRequestedCall(CALL_ID);

      expect(mocks.rootScope.dispatchEvent).not.toHaveBeenCalled();
      expect(mocks.createdInstances).toHaveLength(1);
    });
  });
});

describe('CallsController incoming key fingerprint check', () => {
  const G_A_HASH = new Uint8Array(32).fill(7);
  const G_A = new Uint8Array(256).fill(9);
  const KEY = new Uint8Array(256).fill(4);
  const FINGERPRINT = 4503599627370495;

  function makeIncomingCall(id: string, computedFingerprint: string) {
    const controller = new CallsController();
    const computeKey = vi.fn(async() => ({key: KEY, key_fingerprint: computedFingerprint}));
    controller.construct({appCallsManager: {computeKey}} as any);
    const instance = (controller as any).createCallInstance({
      isOutgoing: false,
      interlocutorUserId: 123 as UserId
    }) as FakeCall;
    instance.setPhoneCall({id});
    instance.dh = {g_a_hash: G_A_HASH, b: new Uint8Array([2]), p: new Uint8Array([11])};
    return {computeKey, instance};
  }

  function dispatchPhoneCall(id: string) {
    return mocks.rootScope.dispatchEvent('call_update', {
      _: 'phoneCall',
      id,
      g_a_or_b: G_A,
      key_fingerprint: FINGERPRINT
    });
  }

  beforeEach(() => {
    mocks.invokeCrypto.mockResolvedValue(G_A_HASH);
  });

  it('accepts a numeric server fingerprint that matches the computed one', async() => {
    const {computeKey, instance} = makeIncomingCall('incoming-match', String(FINGERPRINT));

    await dispatchPhoneCall('incoming-match');

    expect(computeKey).toHaveBeenCalledWith(G_A, instance.dh.b, instance.dh.p);
    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(instance.joinCall).toHaveBeenCalledTimes(1);
    expect(instance.encryptionKey).toBe(KEY);
    expect(instance.dh.g_a).toBe(G_A);
  });

  it('still hangs up when the fingerprints differ', async() => {
    const {instance} = makeIncomingCall('incoming-mismatch', String(FINGERPRINT + 1));

    await dispatchPhoneCall('incoming-mismatch');

    expect(instance.joinCall).not.toHaveBeenCalled();
    expect(instance.hangUp).toHaveBeenCalledWith('phoneCallDiscardReasonDisconnect');
    expect(instance.encryptionKey).toBeUndefined();
    expect(instance.dh.g_a).toBeUndefined();
  });

  it('never hands the private exponent to the error log', async() => {
    const {computeKey, instance} = makeIncomingCall('incoming-secrets', String(FINGERPRINT + 1));
    await dispatchPhoneCall('incoming-secrets');

    computeKey.mockRejectedValueOnce(new Error('bad g_a'));
    const {instance: failing} = makeIncomingCall('incoming-secrets-2', String(FINGERPRINT));
    failing.dh = instance.dh;
    (failing as any).managers = undefined;
    await dispatchPhoneCall('incoming-secrets-2');

    expect(mocks.log.error).toHaveBeenCalled();
    for(const args of mocks.log.error.mock.calls) {
      for(const arg of args) {
        expect(arg).not.toBe(instance.dh);
        expect(arg).not.toBe(instance.dh.b);
        expect(arg).not.toBe(G_A);
        if(arg && typeof arg === 'object') {
          expect(Object.values(arg)).not.toContain(instance.dh.b);
        }
      }
    }
  });
});

describe('CallsController call rating', () => {
  const CALL_ID = 'p2p-call';
  const ACCESS_HASH = 'p2p-access-hash';
  const INPUT_PHONE_CALL = {_: 'inputPhoneCall', id: CALL_ID, access_hash: ACCESS_HASH};

  function createCall(options: {connected: boolean}) {
    const controller = new CallsController();
    controller.construct({
      appGroupCallsManager: {resolveConferenceCall: mocks.resolveConferenceCall}
    } as any);

    const instance = (controller as any).createCallInstance({
      isOutgoing: true,
      interlocutorUserId: 123 as UserId
    }) as FakeCall;
    instance.duration = 42;
    instance.closeOnHangUp = true;
    instance.setPhoneCall({id: CALL_ID, access_hash: ACCESS_HASH});

    if(options.connected) {
      instance.connectedAt = 1;
      instance.overrideConnectionState(CALL_STATE.CONNECTED);
    } else {
      instance.overrideConnectionState(CALL_STATE.EXCHANGING_KEYS);
    }

    return {controller, instance};
  }

  function dispatchDiscarded(pFlags: {need_rating?: true, video?: true}, reason: object = {_: 'phoneCallDiscardReasonHangup'}) {
    return mocks.rootScope.dispatchEvent('call_update', {
      _: 'phoneCallDiscarded',
      pFlags,
      id: CALL_ID,
      reason,
      duration: 42
    });
  }

  async function settle() {
    await vi.advanceTimersByTimeAsync(1000);
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('asks to rate a connected call the other side ended', async() => {
    const {instance} = createCall({connected: true});

    await dispatchDiscarded({need_rating: true});
    expect(instance.hangUpCalls).toEqual([[{_: 'phoneCallDiscardReasonHangup'}, true]]);
    expect(mocks.showRateCallPopup).not.toHaveBeenCalled();

    await settle();
    expect(mocks.showRateCallPopup).toHaveBeenCalledTimes(1);
    expect(mocks.showRateCallPopup).toHaveBeenCalledWith({call: INPUT_PHONE_CALL, isVideo: false, managers: instance.managers});
  });

  it('takes a call with the same user from another account for another call', () => {
    const {controller, instance} = createCall({connected: true});
    const accountNumber = instance.accountNumber as ActiveAccountNumber;
    const otherAccount: ActiveAccountNumber = accountNumber === 1 ? 2 : 1;

    expect(controller.getCallByUserId(123 as UserId, accountNumber)).toBe(instance);
    expect(controller.getCallByUserId(123 as UserId, otherAccount)).toBeUndefined();
  });

  it('finds a call it hung up itself when the server’s discarded update comes back', async() => {
    const {controller, instance} = createCall({connected: true});

    await instance.hangUp('phoneCallDiscardReasonHangup');
    expect(controller.getCallByUserId(123 as UserId)).toBeUndefined();

    await dispatchDiscarded({need_rating: true, video: true});
    await settle();

    expect(mocks.showRateCallPopup).toHaveBeenCalledTimes(1);
    expect(mocks.showRateCallPopup).toHaveBeenCalledWith({call: INPUT_PHONE_CALL, isVideo: true, managers: instance.managers});
  });

  it('does not ask about a call that never connected', async() => {
    createCall({connected: false});
    await dispatchDiscarded({need_rating: true});

    const {instance} = createCall({connected: false});
    await instance.hangUp('phoneCallDiscardReasonHangup');
    await dispatchDiscarded({need_rating: true});

    await settle();
    expect(mocks.showRateCallPopup).not.toHaveBeenCalled();
  });

  it('does not ask unless the server does', async() => {
    createCall({connected: true});
    await dispatchDiscarded({});
    await settle();

    expect(mocks.showRateCallPopup).not.toHaveBeenCalled();
  });

  it('asks once however often the flag repeats', async() => {
    const {instance} = createCall({connected: true});
    await instance.hangUp('phoneCallDiscardReasonHangup');

    await dispatchDiscarded({need_rating: true});
    await dispatchDiscarded({need_rating: true});
    instance.overrideConnectionState(CALL_STATE.CLOSED);
    await dispatchDiscarded({need_rating: true});
    await settle();

    expect(mocks.showRateCallPopup).toHaveBeenCalledTimes(1);
  });

  it('does not treat a handoff to a conference as a call to rate', async() => {
    createCall({connected: true});
    mocks.resolveConferenceCall.mockResolvedValue({_: 'groupCall', id: 'conference', access_hash: 'hash'});

    await dispatchDiscarded({need_rating: true}, {
      _: 'phoneCallDiscardReasonMigrateConferenceCall',
      slug: 'conference-slug'
    });
    await settle();

    expect(mocks.groupCallsController.joinConference).toHaveBeenCalledTimes(1);
    expect(mocks.showRateCallPopup).not.toHaveBeenCalled();
  });

  it('stops waiting for the discarded update after a while', async() => {
    const {instance} = createCall({connected: true});
    await instance.hangUp('phoneCallDiscardReasonHangup');

    await vi.advanceTimersByTimeAsync(61e3);
    await dispatchDiscarded({need_rating: true});
    await settle();

    expect(mocks.showRateCallPopup).not.toHaveBeenCalled();
  });
});
