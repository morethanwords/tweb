import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const callMocks = vi.hoisted(() => ({
  createMainStreamManager: vi.fn(),
  instances: [] as any[],
  negotiationError: undefined as unknown,
  // held open by a test, the negotiation waits for it
  negotiationGate: undefined as Promise<void> | undefined,
  // one negotiation each fails with these, in turn
  negotiationErrors: [] as unknown[],
  joinAccepted: false,
  acceptedCallInput: undefined as any,
  /** What recoverConference asks of the call it rejoins (GroupCallInstance.holdForConferenceRejoin). */
  conferenceRejoinStub: () => ({
    conferenceRejoinMedia: undefined as {muted: boolean, video: boolean} | undefined,
    rejoinCallbacks: undefined as {onEnd: () => void, onMediaChange: () => void} | undefined,
    holdForConferenceRejoin: vi.fn(function(this: any, callbacks: {onEnd: () => void, onMediaChange: () => void}) {
      this.rejoinCallbacks = callbacks;
      this.conferenceRejoinMedia = {muted: this.isMuted, video: this.isSharingVideo};
    }),
    noteRejoinCapture: vi.fn(),
    endConferenceRejoin: vi.fn(function(this: any) {
      this.conferenceRejoinMedia = undefined;
    })
  })
}));

vi.mock('@lib/calls/helpers/createMainStreamManager', () => ({
  default: callMocks.createMainStreamManager
}));

vi.mock('@environment/userAgent', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@environment/userAgent')>();
  return {...actual, IS_CHROMIUM: true};
});

vi.mock('@lib/calls/groupCallInstance', () => {
  class FakeGroupCallInstance {
    public id: string;
    public chatId: PeerId;
    public groupCall: any;
    public connections: Record<string, any> = {};
    public joined = false;
    public selfUserId: bigint;
    public isClosing = false;
    public isMuted = true;
    public isSharingVideo = false;
    public fixSafariAudio = vi.fn();
    public cleanup = vi.fn();
    public onTrack = vi.fn();
    public requestSelfParticipantHydration = vi.fn();
    public attachE2eSendTransform = vi.fn();
    // A call without Opus DRED: the controller asks before every main connection.
    public setupOpusDred = vi.fn(async() => {});
    public attachE2eRecvTransformLate = vi.fn();
    public hangUp = vi.fn(async() => {});
    public removeEventListener = vi.fn();
    public get isConference() {
      return this.selfUserId !== undefined;
    }
    private listeners = new Map<string, Array<(payload: any) => void>>();
    public addEventListener = vi.fn((event: string, listener: (payload: any) => void) => {
      const listeners = this.listeners.get(event) || [];
      listeners.push(listener);
      this.listeners.set(event, listeners);
    });
    public dispatchEvent = vi.fn((event: string, payload: any) => {
      for(const listener of this.listeners.get(event) || []) listener(payload);
    });

    public toInputGroupCall() {
      return this.groupCall?._ === 'groupCall' ? {
        _: 'inputGroupCall' as const,
        id: this.groupCall.id,
        access_hash: this.groupCall.access_hash
      } : undefined;
    }

    // the account the controller joined the call on: its managers and identity are the call's own
    public managers: any;
    public accountNumber: number;
    public myId: PeerId;

    // As the real getter: the manager's cached roster.
    public get participants() {
      return this.managers.appGroupCallsManager.getCachedParticipants(this.id);
    }

    constructor(options: {id: string, chatId: PeerId, managers: any, accountNumber?: number, myId?: PeerId}) {
      Object.assign(this, callMocks.conferenceRejoinStub());
      this.id = options.id;
      this.chatId = options.chatId;
      this.managers = options.managers;
      this.accountNumber = options.accountNumber;
      this.myId = options.myId;
      callMocks.instances.push(this);
    }

    public attachE2e(_worker: unknown, selfUserId: bigint) {
      this.selfUserId = selfUserId;
    }

    public onParticipantUpdate = vi.fn();

    public createConnectionInstance({streamManager}: {streamManager: {stop: () => void}}) {
      const connection = {
        iceConnectionState: 'new',
        connectionState: 'new',
        removeEventListener: vi.fn(),
        addEventListener: vi.fn(),
        close: vi.fn()
      };
      const connectionInstance: any = {
        connection,
        joinAccepted: callMocks.joinAccepted,
        acceptedCallInput: callMocks.acceptedCallInput,
        sources: {audio: {source: 777}},
        createPeerConnection: vi.fn(() => connection),
        createDescription: vi.fn(),
        createDataChannel: vi.fn(),
        appendStreamToConference: vi.fn(),
        negotiate: vi.fn(async() => {
          await callMocks.negotiationGate;
          if(callMocks.negotiationErrors.length) throw callMocks.negotiationErrors.shift();
          if(callMocks.negotiationError !== undefined) throw callMocks.negotiationError;
          if(callMocks.acceptedCallInput?._ === 'inputGroupCall') {
            this.id = callMocks.acceptedCallInput.id;
            this.groupCall = {
              _: 'groupCall',
              id: callMocks.acceptedCallInput.id,
              access_hash: callMocks.acceptedCallInput.access_hash
            };
          }
        }),
        closeConnectionAndStream: vi.fn((stopStream: boolean) => {
          connection.close();
          if(stopStream) streamManager.stop();
        })
      };
      connectionInstance.requestNegotiation = vi.fn(() => connectionInstance.negotiate());
      this.connections.main = connectionInstance;
      return connectionInstance;
    }
  }

  return {default: FakeGroupCallInstance};
});

import {GroupCallsController} from '@lib/calls/groupCallsController';
import rootScope from '@lib/rootScope';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import type {InputGroupCall} from '@layer';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import deferred from '@/tests/helpers/deferred';

const INPUT: Extract<InputGroupCall, {_: 'inputGroupCall'}> = {
  _: 'inputGroupCall',
  id: '700',
  access_hash: '701'
};
const SLUG_INPUT: Extract<InputGroupCall, {_: 'inputGroupCallSlug'}> = {
  _: 'inputGroupCallSlug',
  slug: 'conference'
};
const SELF_USER_ID = BigInt(42);

// * the managers of the controller made last: a call joined through it is that account's
let lastManagers: any;
function callAccount(managers = lastManagers) {
  return {accountNumber: getCurrentAccount(), managers, myId: rootScope.myId};
}

function makeController() {
  const audioAsset = {
    createAudio: vi.fn(),
    play: vi.fn(),
    stop: vi.fn(),
    playWithTimeout: vi.fn(),
    cancelDelayedPlay: vi.fn()
  };
  const appGroupCallsManager = {
    getGroupCallFull: vi.fn(async() => ({
      _: 'groupCall',
      pFlags: {conference: true},
      id: INPUT.id,
      access_hash: INPUT.access_hash
    })),
    getGroupCallParticipants: vi.fn(async() => []),
    getCachedParticipants: vi.fn(async() => new Map()),
    refreshConferenceParticipants: vi.fn(async() => ({complete: true, userIds: []})),
    hangUp: vi.fn(async() => {}),
    leaveGroupCall: vi.fn(async() => {}),
    discardGroupCall: vi.fn(async() => {})
  };
  const log = Object.assign(vi.fn(), {
    warn: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
    bindPrefix: () => vi.fn()
  });
  const managers = {
    appGroupCallsManager,
    apiUpdatesManager: {processUpdateMessage: vi.fn()}
  };
  const controller = new GroupCallsController();
  Object.assign(controller as any, {audioAsset, log, managers});
  lastManagers = managers;
  return {audioAsset, appGroupCallsManager, controller, log};
}

async function flushPromises() {
  await Promise.resolve();
  await Promise.resolve();
}

function makeLiveConferenceInstance(connection: any) {
  return {
    ...callAccount(),
    id: INPUT.id,
    chatId: 99 as PeerId,
    selfUserId: SELF_USER_ID,
    isConference: true,
    isClosing: false,
    joined: true,
    isMuted: true,
    isSharingVideo: false,
    connections: {main: {connection, sources: {audio: {source: 777}}}},
    toInputGroupCall: vi.fn(() => INPUT),
    removeEventListener: vi.fn(),
    addEventListener: vi.fn(),
    hangUp: vi.fn(async() => {}),
    ...callMocks.conferenceRejoinStub()
  } as any;
}

function makeMediaReadyConferenceInstance(connection: any, options: {
  muted?: boolean,
  remoteParticipant?: boolean,
  track?: Partial<MediaStreamTrack>
} = {}) {
  const instance = makeLiveConferenceInstance(connection);
  const track = {
    enabled: true,
    muted: false,
    readyState: 'live',
    ...options.track
  };
  instance.isMuted = options.muted ?? false;
  instance.streamManager = {
    inputStream: {getAudioTracks: () => [track]}
  };
  instance.description = {
    entries: options.remoteParticipant === false ? [] : [{type: 'audio', direction: 'recvonly'}]
  };
  return instance;
}

type AudioStatsOptions = {
  packetsSent: number,
  pairId: string,
  totalAudioEnergy: number,
  totalSamplesDuration: number,
  remoteInboundTimestamp?: number,
  includeMediaSource?: boolean,
  includeSelectedPair?: boolean
};

function makeAudioStatsReport(options: AudioStatsOptions) {
  const outbound = {
    id: 'outbound-audio',
    type: 'outbound-rtp',
    kind: 'audio',
    ssrc: 777,
    packetsSent: options.packetsSent,
    mediaSourceId: 'audio-source',
    transportId: 'audio-transport'
  };
  const stats: any[] = [
    outbound,
    {
      id: 'audio-transport',
      type: 'transport',
      selectedCandidatePairId: options.pairId
    }
  ];
  if(options.includeMediaSource !== false) {
    stats.push({
      id: outbound.mediaSourceId,
      type: 'media-source',
      totalAudioEnergy: options.totalAudioEnergy,
      totalSamplesDuration: options.totalSamplesDuration
    });
  }
  if(options.includeSelectedPair !== false) {
    stats.push({id: options.pairId, type: 'candidate-pair'});
  }
  if(options.remoteInboundTimestamp !== undefined) {
    stats.push({
      id: 'remote-inbound-audio',
      type: 'remote-inbound-rtp',
      localId: outbound.id,
      ssrc: outbound.ssrc,
      timestamp: options.remoteInboundTimestamp
    });
  }
  return {
    forEach: (callback: (stat: any) => void) => stats.forEach(callback)
  };
}

function makeProgressingAudioStats(sample: number, options: Partial<AudioStatsOptions> = {}) {
  return makeAudioStatsReport({
    packetsSent: sample * 10,
    pairId: sample === 0 ? 'wifi-pair' : 'vpn-pair',
    totalAudioEnergy: sample * .01,
    totalSamplesDuration: sample,
    remoteInboundTimestamp: 100,
    ...options
  });
}

async function advanceMediaSamples(count: number) {
  for(let i = 0; i < count; ++i) {
    await vi.advanceTimersByTimeAsync(5000);
    await flushPromises();
  }
}

async function joinConferenceFixture(
  controller: GroupCallsController,
  options: {
    input?: InputGroupCall,
    expectedCanonicalInput?: InputGroupCall.inputGroupCall,
    transitionGeneration?: number,
    outboundMediaRecoveryUsed?: boolean,
    unpublished?: boolean
  } = {}
) {
  const streamManager = {inputError: undefined as Error | undefined, stop: vi.fn()};
  const worker = {
    init: vi.fn(async() => {}),
    terminate: vi.fn(async() => {})
  };
  callMocks.createMainStreamManager.mockResolvedValue(streamManager);

  return (controller as any).joinConferenceCommon({
    account: callAccount(),
    input: options.input ?? INPUT,
    expectedCanonicalInput: options.expectedCanonicalInput,
    worker,
    publicKey: new Uint8Array(32),
    selfUserId: SELF_USER_ID,
    lastBlockServer: new Uint8Array([1]),
    chatId: 99 as PeerId,
    muted: true,
    joinVideo: false,
    transitionGeneration: options.transitionGeneration,
    outboundMediaRecoveryUsed: options.outboundMediaRecoveryUsed,
    unpublished: options.unpublished
  });
}

/** Sets the main connection's ICE state as the browser would, through the listener the controller installed. */
function iceStateListener(instance: any) {
  const connection = instance.connections.main.connection;
  const onIceState = connection.addEventListener.mock.calls
  .find(([event]: [string]) => event === 'iceconnectionstatechange')?.[1];
  if(!onIceState) throw new Error('ICE state listener was not installed');
  return (state: string) => {
    connection.iceConnectionState = state;
    onIceState();
  };
}

describe('GroupCallsController conference transactions', () => {
  beforeEach(() => {
    callMocks.instances.length = 0;
    callMocks.negotiationError = undefined;
    callMocks.negotiationGate = undefined;
    callMocks.negotiationErrors.length = 0;
    callMocks.joinAccepted = false;
    callMocks.acceptedCallInput = undefined;
    callMocks.createMainStreamManager.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('observes cleanup rejection after the server discards the group call', async() => {
    const {controller, log} = makeController();
    let groupCallUpdate: ((groupCall: any) => void) | undefined;
    vi.spyOn(rootScope, 'addEventListener').mockImplementation(((event: string, listener: any) => {
      if(event === 'group_call_update') groupCallUpdate = listener;
    }) as any);
    controller.construct((controller as any).managers);
    (controller as any).log = log;
    const cleanupError = new Error('presentation leave failed');
    const hangUp = vi.fn().mockRejectedValue(cleanupError);
    (controller as any).currentGroupCall = {id: 'discarded-call', hangUp};

    groupCallUpdate!({
      _: 'groupCallDiscarded',
      id: 'discarded-call',
      access_hash: 'discarded-hash',
      duration: 0
    });
    await flushPromises();

    expect(hangUp).toHaveBeenCalledWith(false, false, true);
    expect(log.error).toHaveBeenCalledWith(
      'cleanup after discarded group call failed',
      cleanupError
    );
  });

  it('rolls the complete stack back and preserves the original join error', async() => {
    const {audioAsset, controller} = makeController();
    const streamManager = {inputError: undefined as Error | undefined, stop: vi.fn()};
    const worker = {
      init: vi.fn(async() => {}),
      terminate: vi.fn(async() => {})
    };
    const joinError = Object.assign(new Error('GROUPCALL_INVALID'), {type: 'GROUPCALL_INVALID'});
    callMocks.createMainStreamManager.mockResolvedValue(streamManager);
    callMocks.negotiationError = joinError;

    const joining = (controller as any).joinConferenceCommon({
      account: callAccount(),
      input: INPUT,
      worker,
      publicKey: new Uint8Array(32),
      selfUserId: SELF_USER_ID,
      lastBlockServer: new Uint8Array([1]),
      muted: true,
      joinVideo: false
    });

    await expect(joining).rejects.toBe(joinError);

    const instance = callMocks.instances[0];
    const connectionInstance = instance.connections.main;
    expect(connectionInstance.closeConnectionAndStream).toHaveBeenCalledWith(true);
    expect(connectionInstance.connection.close).toHaveBeenCalledTimes(1);
    expect(streamManager.stop).toHaveBeenCalledTimes(1);
    expect(instance.cleanup).toHaveBeenCalledTimes(1);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(controller.groupCall).toBeNull();
    expect(audioAsset.playWithTimeout).toHaveBeenCalledTimes(1);
    expect(audioAsset.stop).toHaveBeenCalled();
    expect(audioAsset.cancelDelayedPlay).toHaveBeenCalled();
  });

  it('leaves exactly once when negotiation fails after the server accepted join', async() => {
    const {appGroupCallsManager, controller, log} = makeController();
    const streamManager = {inputError: undefined as Error | undefined, stop: vi.fn()};
    const worker = {
      init: vi.fn(async() => {}),
      terminate: vi.fn(async() => {})
    };
    const sdpError = new Error('setRemoteDescription failed');
    const leaveError = new Error('leave failed');
    callMocks.createMainStreamManager.mockResolvedValue(streamManager);
    callMocks.negotiationError = sdpError;
    callMocks.joinAccepted = true;
    appGroupCallsManager.leaveGroupCall.mockRejectedValue(leaveError);

    await expect((controller as any).joinConferenceCommon({
      account: callAccount(),
      input: INPUT,
      worker,
      publicKey: new Uint8Array(32),
      selfUserId: SELF_USER_ID,
      lastBlockServer: new Uint8Array([1]),
      muted: true,
      joinVideo: false
    })).rejects.toBe(sdpError);

    expect(appGroupCallsManager.leaveGroupCall).toHaveBeenCalledTimes(1);
    expect(appGroupCallsManager.leaveGroupCall).toHaveBeenCalledWith(INPUT, 777);
    expect(log.warn).toHaveBeenCalledWith('conference post-accept rollback failed', leaveError);
  });

  it('rolls a slug join back through the canonical identity retained at acceptance', async() => {
    const {appGroupCallsManager, controller} = makeController();
    const streamManager = {inputError: undefined as Error | undefined, stop: vi.fn()};
    const worker = {
      init: vi.fn(async() => {}),
      terminate: vi.fn(async() => {})
    };
    const sdpError = new Error('connection extraction failed');
    callMocks.createMainStreamManager.mockResolvedValue(streamManager);
    callMocks.negotiationError = sdpError;
    callMocks.joinAccepted = true;
    callMocks.acceptedCallInput = INPUT;

    await expect((controller as any).joinConferenceCommon({
      account: callAccount(),
      input: SLUG_INPUT,
      worker,
      publicKey: new Uint8Array(32),
      selfUserId: SELF_USER_ID,
      lastBlockServer: new Uint8Array([1]),
      muted: true,
      joinVideo: false
    })).rejects.toBe(sdpError);

    expect(appGroupCallsManager.leaveGroupCall).toHaveBeenCalledWith(INPUT, 777);
  });

  it('discards exactly once when an atomic create fails after acceptance', async() => {
    const {appGroupCallsManager, controller} = makeController();
    const streamManager = {inputError: undefined as Error | undefined, stop: vi.fn()};
    const worker = {
      init: vi.fn(async() => {}),
      terminate: vi.fn(async() => {})
    };
    const sdpError = new Error('create answer failed');
    callMocks.createMainStreamManager.mockResolvedValue(streamManager);
    callMocks.negotiationError = sdpError;
    callMocks.joinAccepted = true;
    callMocks.acceptedCallInput = INPUT;

    await expect((controller as any).joinConferenceCommon({
      account: callAccount(),
      createConference: true,
      worker,
      publicKey: new Uint8Array(32),
      selfUserId: SELF_USER_ID,
      lastBlockServer: new Uint8Array([1]),
      muted: true,
      joinVideo: false
    })).rejects.toBe(sdpError);

    expect(appGroupCallsManager.discardGroupCall).toHaveBeenCalledTimes(1);
    expect(appGroupCallsManager.discardGroupCall).toHaveBeenCalledWith(INPUT);
    expect(appGroupCallsManager.leaveGroupCall).not.toHaveBeenCalled();
  });

  it('stops an abandoned start\'s capture at once, and rolls the rest back when the start comes to its next step', async() => {
    const {appGroupCallsManager, controller} = makeController();
    const streamManager = {inputError: undefined as Error | undefined, stop: vi.fn()};
    let initDone: () => void;
    const worker = {
      init: vi.fn(() => new Promise<void>((resolve) => initDone = resolve)),
      terminate: vi.fn(async() => {})
    };
    let negotiated: () => void;
    callMocks.createMainStreamManager.mockResolvedValue(streamManager);
    callMocks.joinAccepted = true;
    callMocks.acceptedCallInput = INPUT;
    const abort = new AbortController();

    const joining = (controller as any).joinConferenceCommon({
      account: callAccount(),
      createConference: true,
      worker,
      publicKey: new Uint8Array(32),
      selfUserId: SELF_USER_ID,
      lastBlockServer: new Uint8Array([1]),
      muted: false,
      joinVideo: false,
      unpublished: true,
      signal: abort.signal
    });
    let settled = false;
    joining.then(() => settled = true, () => settled = true);

    await vi.waitFor(() => expect(worker.init).toHaveBeenCalled());
    const connectionInstance = callMocks.instances[0].connections.main;
    connectionInstance.negotiate = vi.fn(() => new Promise<void>((resolve) => negotiated = resolve));
    initDone();
    await vi.waitFor(() => expect(connectionInstance.negotiate).toHaveBeenCalled());

    abort.abort();
    // * the microphone goes the moment the start is abandoned, not when the join's round trip ends
    expect(streamManager.stop).toHaveBeenCalled();
    await flushPromises();
    expect(settled).toBe(false);

    negotiated();
    await expect(joining).rejects.toThrow();
    // * the server join it made goes as a failed one's does
    expect(appGroupCallsManager.discardGroupCall).toHaveBeenCalledTimes(1);
    expect(appGroupCallsManager.discardGroupCall).toHaveBeenCalledWith(INPUT);
    expect(callMocks.instances[0].cleanup).toHaveBeenCalledTimes(1);
    expect(worker.terminate).toHaveBeenCalled();
    expect((controller as any).currentGroupCall).toBeNull();
  });

  it('acquires no media for a start abandoned while its crypto was being made', async() => {
    const {appGroupCallsManager, controller} = makeController();
    const worker = {
      init: vi.fn(async() => {}),
      createZeroBlock: vi.fn(async() => new Uint8Array([1])),
      terminate: vi.fn(async() => {})
    };
    let cryptoDone: () => void;
    vi.spyOn(controller as any, 'createConferenceCrypto').mockImplementation(() => new Promise((resolve) => {
      cryptoDone = () => resolve({publicKey: new Uint8Array(32), selfParticipant: {}, worker});
    }));
    const abort = new AbortController();

    const starting = controller.startConference({
      account: callAccount(),
      selfUserId: SELF_USER_ID,
      chatId: 0 as PeerId,
      muted: false,
      joinVideo: false,
      unpublished: true,
      signal: abort.signal
    } as any);
    await vi.waitFor(() => expect(cryptoDone).toBeDefined());
    abort.abort();
    cryptoDone();

    await expect(starting).rejects.toThrow('Conference start was abandoned');
    // * no microphone (nor its prompt) after the start was given up on, and nothing joined
    expect(callMocks.createMainStreamManager).not.toHaveBeenCalled();
    expect(callMocks.instances).toHaveLength(0);
    expect(appGroupCallsManager.discardGroupCall).not.toHaveBeenCalled();
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });

  it('hydrates the worker without a seed — the signing key never exists on this thread', async() => {
    const {controller} = makeController();
    const streamManager = {inputError: undefined as Error | undefined, stop: vi.fn()};
    const worker = {
      init: vi.fn(async() => {}),
      terminate: vi.fn(async() => {})
    };
    const joinError = new Error('stop after init');
    callMocks.createMainStreamManager.mockResolvedValue(streamManager);
    callMocks.negotiationError = joinError;

    await expect((controller as any).joinConferenceCommon({
      account: callAccount(),
      input: INPUT,
      worker,
      publicKey: new Uint8Array(32),
      selfUserId: SELF_USER_ID,
      lastBlockServer: new Uint8Array([1]),
      muted: true,
      joinVideo: false
    })).rejects.toBe(joinError);

    expect(worker.init).toHaveBeenCalledTimes(1);
    // Exact shape: a `privateSeed` property, even an empty one, would not match.
    expect(worker.init).toHaveBeenCalledWith({userId: SELF_USER_ID, lastBlockServer: new Uint8Array([1])});
  });

  it('does not schedule joined-source probes while the transport stays connected', () => {
    const {controller} = makeController();
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout').mockReturnValue(1 as any);
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn()
    };
    const instance = makeLiveConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);

    expect(setTimeoutSpy).not.toHaveBeenCalled();
    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();
  });

  it('recovers once after route change and three active outbound samples without fresh RTCP', async() => {
    vi.useFakeTimers();
    const {controller, log} = makeController();
    let sample = 0;
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn(),
      getStats: vi.fn(async() => makeProgressingAudioStats(sample++))
    };
    const instance = makeMediaReadyConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await flushPromises();
    await advanceMediaSamples(4);

    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();

    await advanceMediaSamples(1);
    await flushPromises();

    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(joinSpy).toHaveBeenCalledWith({
      input: INPUT,
      selfUserId: SELF_USER_ID,
      chatId: 99,
      transitionGeneration: expect.any(Number),
      outboundMediaRecoveryUsed: true,
      replacing: instance,
      signal: expect.any(AbortSignal),
      account: {accountNumber: instance.accountNumber, managers: instance.managers, myId: instance.myId}
    });
    expect(log.warn).toHaveBeenCalledWith('rejoining conference', {
      reason: 'outbound-media-blackhole',
      id: INPUT.id
    });

    await advanceMediaSamples(12);
    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(joinSpy).toHaveBeenCalledTimes(1);
  });

  it('retains a candidate-pair change observed while muted and recovers after active unmuted samples', async() => {
    vi.useFakeTimers();
    const {controller} = makeController();
    let sample = 0;
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn(),
      getStats: vi.fn(async() => makeProgressingAudioStats(sample++))
    };
    const instance = makeMediaReadyConferenceInstance(connection, {muted: true});
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await flushPromises();
    await advanceMediaSamples(1);

    expect(connection.getStats).toHaveBeenCalledTimes(2);
    expect(joinSpy).not.toHaveBeenCalled();

    instance.isMuted = false;
    await advanceMediaSamples(4);
    await flushPromises();

    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(joinSpy.mock.calls[0][0]).toMatchObject({outboundMediaRecoveryUsed: true});
  });

  it('keeps the media probe armed after fresh RTCP and keeps transport recovery active', async() => {
    vi.useFakeTimers();
    const {controller, log} = makeController();
    const listeners: Record<string, () => void> = {};
    let sample = 0;
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn((event: string, listener: () => void) => {
        listeners[event] = listener;
      }),
      getStats: vi.fn(async() => {
        const currentSample = sample++;
        return makeProgressingAudioStats(currentSample, {
          remoteInboundTimestamp: currentSample < 3 ? 100 : 101
        });
      })
    };
    const instance = makeMediaReadyConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await flushPromises();
    await advanceMediaSamples(3);
    await advanceMediaSamples(12);

    // The acknowledged route only resets the probe's evidence — sampling keeps
    // running (cheaply) so a LATER route change is still detected.
    expect(connection.getStats).toHaveBeenCalledTimes(16);
    expect(joinSpy).not.toHaveBeenCalled();

    connection.connectionState = 'failed';
    listeners.connectionstatechange();
    await flushPromises();

    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(joinSpy.mock.calls[0][0]).not.toHaveProperty('outboundMediaRecoveryUsed');
    expect(log.warn).toHaveBeenCalledWith('rejoining conference', {
      reason: 'connection-failed',
      id: INPUT.id
    });
  });

  it('does not infer a blackhole before the selected candidate pair changes', async() => {
    vi.useFakeTimers();
    const {controller} = makeController();
    let sample = 0;
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn(),
      getStats: vi.fn(async() => makeProgressingAudioStats(sample++, {pairId: 'wifi-pair'}))
    };
    const instance = makeMediaReadyConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await flushPromises();
    await advanceMediaSamples(12);

    expect(connection.getStats).toHaveBeenCalledTimes(13);
    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();
  });

  it('does not recover when outbound packet count stops advancing', async() => {
    vi.useFakeTimers();
    const {controller} = makeController();
    let sample = 0;
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn(),
      getStats: vi.fn(async() => {
        const currentSample = sample++;
        return makeProgressingAudioStats(currentSample, {
          packetsSent: Math.min(currentSample, 1) * 10
        });
      })
    };
    const instance = makeMediaReadyConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await flushPromises();
    await advanceMediaSamples(12);

    expect(connection.getStats).toHaveBeenCalledTimes(13);
    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();
  });

  it('does not recover when post-route-change source energy stays below the RMS gate', async() => {
    vi.useFakeTimers();
    const {controller} = makeController();
    let sample = 0;
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn(),
      getStats: vi.fn(async() => {
        const currentSample = sample++;
        return makeProgressingAudioStats(currentSample, {
          totalAudioEnergy: currentSample * .00001
        });
      })
    };
    const instance = makeMediaReadyConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await flushPromises();
    await advanceMediaSamples(12);

    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['the linked media source', {includeMediaSource: false}],
    ['the selected candidate pair', {includeSelectedPair: false}]
  ])('does not recover when stats omit %s', async(_label, statsOverrides) => {
    vi.useFakeTimers();
    const {controller} = makeController();
    let sample = 0;
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn(),
      getStats: vi.fn(async() => makeProgressingAudioStats(sample++, statsOverrides))
    };
    const instance = makeMediaReadyConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await flushPromises();
    await advanceMediaSamples(12);

    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['solo', (instance: any) => {
      instance.description.entries = [];
    }],
    ['muted', (instance: any) => {
      instance.isMuted = true;
    }],
    ['with a dead local track', (instance: any) => {
      instance.streamManager.inputStream.getAudioTracks()[0].readyState = 'ended';
    }]
  ])('does not recover when the call is %s', async(_label, makeIneligible) => {
    vi.useFakeTimers();
    const {controller} = makeController();
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn(),
      getStats: vi.fn(async() => makeProgressingAudioStats(0))
    };
    const instance = makeMediaReadyConferenceInstance(connection);
    makeIneligible(instance);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await advanceMediaSamples(12);

    expect(connection.getStats).toHaveBeenCalledTimes(13);
    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();
  });

  it('keeps sampling safely after getStats rejects without inferring a blackhole', async() => {
    vi.useFakeTimers();
    const {controller, log} = makeController();
    const statsError = new Error('stats unavailable');
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn(),
      getStats: vi.fn().mockRejectedValue(statsError)
    };
    const instance = makeMediaReadyConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await flushPromises();
    await advanceMediaSamples(8);

    expect(connection.getStats).toHaveBeenCalledTimes(9);
    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith('conference media liveness sample failed', statsError);
  });

  it('ignores a stale getStats result after the watched instance is replaced', async() => {
    vi.useFakeTimers();
    const {controller} = makeController();
    let resolveStats: (report: ReturnType<typeof makeAudioStatsReport>) => void;
    const pendingStats = new Promise<ReturnType<typeof makeAudioStatsReport>>((resolve) => {
      resolveStats = resolve;
    });
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn(),
      getStats: vi.fn(() => pendingStats)
    };
    const instance = makeMediaReadyConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await flushPromises();
    expect(connection.getStats).toHaveBeenCalledTimes(1);

    controller.setCurrentGroupCall({...instance, id: 'replacement'} as any);
    resolveStats!(makeProgressingAudioStats(0));
    await flushPromises();
    await advanceMediaSamples(8);

    expect(connection.getStats).toHaveBeenCalledTimes(1);
    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();
  });

  it('keeps a latched replacement observe-only and re-arms recovery after a fresh ack', async() => {
    vi.useFakeTimers();
    const {controller} = makeController();
    let sample = 0;
    let pairId = 'pair-a';
    let remoteInboundTimestamp: number | undefined;
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn(),
      getStats: vi.fn(async() => makeProgressingAudioStats(sample++, {pairId, remoteInboundTimestamp}))
    };
    const instance = makeMediaReadyConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    (controller as any).outboundMediaRecoveryUsed.add(instance);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    await flushPromises();

    // Route change + active outbound + no RTCP — the full blackhole pattern —
    // must NOT chain a second automatic rejoin while the latch is held.
    await advanceMediaSamples(1);
    pairId = 'pair-b';
    await advanceMediaSamples(5);
    expect(joinSpy).not.toHaveBeenCalled();
    expect((controller as any).outboundMediaRecoveryUsed.has(instance)).toBe(true);

    // A fresh RTCP acknowledgement proves the rebuilt transport carries media
    // and releases the one-shot latch.
    remoteInboundTimestamp = 100;
    await advanceMediaSamples(1);
    expect((controller as any).outboundMediaRecoveryUsed.has(instance)).toBe(false);

    // A LATER route change that blackholes is detected and recovered again.
    remoteInboundTimestamp = undefined;
    await advanceMediaSamples(1);
    pairId = 'pair-c';
    await advanceMediaSamples(5);
    await flushPromises();

    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(joinSpy.mock.calls[0][0]).toMatchObject({outboundMediaRecoveryUsed: true});
  });

  it('recovers immediately when the peer connection fails', async() => {
    const {controller, log} = makeController();
    const listeners: Record<string, () => void> = {};
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn((event: string, listener: () => void) => {
        listeners[event] = listener;
      })
    };
    const instance = makeLiveConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    connection.connectionState = 'failed';
    listeners.connectionstatechange();

    await vi.waitFor(() => expect(joinSpy).toHaveBeenCalledTimes(1));
    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith('rejoining conference', {
      reason: 'connection-failed',
      id: INPUT.id
    });
  });

  it('routes a canonical conference recovery request into one controlled rejoin', async() => {
    const {controller} = makeController();
    const instance = await joinConferenceFixture(controller);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);

    instance.dispatchEvent('conferenceRecoveryRequired', 'chain-forbidden');
    instance.dispatchEvent('conferenceRecoveryRequired', 'chain-forbidden');

    await vi.waitFor(() => expect(joinSpy).toHaveBeenCalledTimes(1));
    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(instance.hangUp).toHaveBeenCalledWith(false, false, true);
    expect(joinSpy).toHaveBeenCalledWith({
      input: INPUT,
      selfUserId: SELF_USER_ID,
      chatId: 99,
      transitionGeneration: expect.any(Number),
      replacing: instance,
      signal: expect.any(AbortSignal),
      account: {accountNumber: instance.accountNumber, managers: instance.managers, myId: instance.myId}
    });
  });

  it('uses the canonical identity promoted by the accepted join during recovery', async() => {
    const {controller} = makeController();
    const promotedInput: InputGroupCall.inputGroupCall = {
      ...INPUT,
      access_hash: 'rotated-access-hash'
    };
    callMocks.acceptedCallInput = promotedInput;
    const instance = await joinConferenceFixture(controller);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);

    instance.dispatchEvent('conferenceRecoveryRequired', 'chain-forbidden');

    await vi.waitFor(() => expect(joinSpy).toHaveBeenCalledTimes(1));
    expect(instance.toInputGroupCall()).toEqual(promotedInput);
    expect(joinSpy).toHaveBeenCalledWith({
      input: promotedInput,
      selfUserId: SELF_USER_ID,
      chatId: 99,
      transitionGeneration: expect.any(Number),
      replacing: instance,
      signal: expect.any(AbortSignal),
      account: {accountNumber: instance.accountNumber, managers: instance.managers, myId: instance.myId}
    });
  });

  it('replays cached participant rows into a recovery replacement after publication', async() => {
    // Rows dispatched while `currentGroupCall` was null (the whole recovery
    // join) were saved into the manager cache but never routed to the new
    // instance — no recv transceivers, no e2e SSRC mappings until the next
    // complete poll. The replacement must replay the cache deterministically.
    const {controller, appGroupCallsManager} = makeController();
    const remoteRow = {
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: '555'},
      pFlags: {},
      source: 5,
      date: 1
    };
    const selfRow = {
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: '42'},
      pFlags: {self: true},
      source: 1,
      date: 1
    };
    (appGroupCallsManager as any).getCachedParticipants = vi.fn(async() => new Map([
      [555 as PeerId, remoteRow],
      [42 as PeerId, selfRow]
    ]));
    const generation = 3;
    (controller as any).conferenceTransitionGeneration = generation;

    const replacement = await joinConferenceFixture(controller, {transitionGeneration: generation});
    const updateSpy = replacement.onParticipantUpdate as ReturnType<typeof vi.fn>;
    await vi.waitFor(() => expect(updateSpy).toHaveBeenCalledWith(remoteRow));

    // Self is hydrated through its own guarded path, never replayed raw.
    expect(updateSpy).not.toHaveBeenCalledWith(selfRow);
  });

  it('marks a recovery replacement and suppresses its duplicate start chime', async() => {
    const {audioAsset, controller} = makeController();
    const generation = 4;
    const instanceEvents: Array<[any, boolean | undefined]> = [];
    controller.addEventListener('instance', (instance, isRecovery) => {
      instanceEvents.push([instance, isRecovery]);
    });
    (controller as any).conferenceTransitionGeneration = generation;

    const instance = await joinConferenceFixture(controller, {transitionGeneration: generation});
    const setIceState = iceStateListener(instance);

    expect(instanceEvents).toEqual([[instance, true]]);
    setIceState('connected');

    expect(audioAsset.play).not.toHaveBeenCalledWith({name: 'start'});
  });

  it('publishes only the recovery attempt whose negotiation committed', async() => {
    const {controller} = makeController();
    const generation = 5;
    const events: Array<[any, boolean | undefined]> = [];
    controller.addEventListener('instance', (instance, isRecovery) => {
      events.push([instance, isRecovery]);
    });
    (controller as any).conferenceTransitionGeneration = generation;
    const firstError = new Error('first recovery attempt failed');
    callMocks.negotiationError = firstError;

    await expect(joinConferenceFixture(controller, {transitionGeneration: generation}))
    .rejects.toBe(firstError);
    expect(events).toEqual([]);

    callMocks.negotiationError = undefined;
    const replacement = await joinConferenceFixture(controller, {transitionGeneration: generation});

    expect(events).toEqual([[replacement, true]]);
  });

  it('preserves slug authorization and its canonical identity during recovery', async() => {
    const {controller} = makeController();
    callMocks.acceptedCallInput = INPUT;
    const instance = await joinConferenceFixture(controller, {
      input: SLUG_INPUT,
      expectedCanonicalInput: INPUT
    });
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);

    instance.dispatchEvent('conferenceRecoveryRequired', 'membership-lost');

    await vi.waitFor(() => expect(joinSpy).toHaveBeenCalledTimes(1));
    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(joinSpy).toHaveBeenCalledWith({
      input: SLUG_INPUT,
      expectedCanonicalInput: INPUT,
      selfUserId: SELF_USER_ID,
      chatId: 99,
      transitionGeneration: expect.any(Number),
      replacing: instance,
      signal: expect.any(AbortSignal),
      account: {accountNumber: instance.accountNumber, managers: instance.managers, myId: instance.myId}
    });
  });

  // As Telegram Desktop keeps a call while it rejoins: the conference stays the call on the screen, as
  // connecting, for as long as the rejoin waits (the network may be gone for minutes), and leaving it there
  // ends the rejoin — nothing is captured when the network comes back.
  describe('a conference being rejoined', () => {
    async function rejoinWaitingForTheNetwork() {
      const fixture = makeController();
      const instance = await joinConferenceFixture(fixture.controller);
      callMocks.createMainStreamManager.mockClear();
      const worker = {
        createSelfAddBlock: vi.fn(async() => new Uint8Array([7])),
        init: vi.fn(async() => {}),
        terminate: vi.fn(async() => {})
      };
      vi.spyOn(fixture.controller as any, 'createConferenceCrypto').mockResolvedValue({
        publicKey: new Uint8Array(32),
        selfParticipant: {userId: SELF_USER_ID},
        worker
      });
      const chainHead = deferred<{block: Uint8Array, nextOffset: number}>();
      vi.spyOn(fixture.controller as any, 'fetchLastConferenceBlock').mockReturnValue(chainHead.promise);

      instance.dispatchEvent('conferenceRecoveryRequired', 'transport-failed');
      await vi.waitFor(() => expect((fixture.controller as any).fetchLastConferenceBlock).toHaveBeenCalled());
      const networkBack = async() => {
        chainHead.resolve({block: new Uint8Array([1]), nextOffset: 1});
        await (fixture.controller as any).conferenceRecovery?.promise;
      };
      return {...fixture, instance, worker, networkBack};
    }

    it('stays the call on the screen, and leaving it there ends the rejoin', async() => {
      const {controller, log, instance, worker, networkBack} = await rejoinWaitingForTheNetwork();
      expect(controller.groupCall).toBe(instance);
      expect(instance.hangUp).toHaveBeenCalledWith(false, false, true);

      // what its hangUp() does when it is left from the plate or the panel
      instance.rejoinCallbacks.onEnd();
      await networkBack();

      expect(callMocks.createMainStreamManager).not.toHaveBeenCalled();
      expect(worker.terminate).toHaveBeenCalled();
      expect(log.error).not.toHaveBeenCalled();
      expect(callMocks.instances).toHaveLength(1);
    });

    // The replacement has captured and its negotiation is under way (the network went again).
    async function rejoinNegotiating() {
      const fixture = await rejoinWaitingForTheNetwork();
      const gate = deferred();
      callMocks.negotiationGate = gate.promise;
      const capture = {inputError: undefined as Error | undefined, stop: vi.fn()};
      callMocks.createMainStreamManager.mockResolvedValue(capture);
      const joined = fixture.networkBack();
      await vi.waitFor(() => expect(callMocks.instances[1]?.connections.main?.negotiate).toHaveBeenCalled());
      return {...fixture, gate, capture, joined};
    }

    it('stops the replacement\'s capture at once when it is left mid-join', async() => {
      const {controller, instance, gate, capture, joined} = await rejoinNegotiating();

      instance.rejoinCallbacks.onEnd();
      expect(capture.stop).toHaveBeenCalled();

      gate.resolve();
      await joined;
      expect(controller.groupCall).not.toBe(callMocks.instances[1]);
    });

    it('joins again with a press that differs from what the replacement captured', async() => {
      const {controller, instance, gate, capture, joined} = await rejoinNegotiating();
      expect(callMocks.createMainStreamManager).toHaveBeenLastCalledWith(true, false);

      instance.conferenceRejoinMedia = {muted: true, video: true};
      instance.rejoinCallbacks.onMediaChange();
      expect(capture.stop).toHaveBeenCalled();

      gate.resolve();
      await joined;
      expect(callMocks.createMainStreamManager).toHaveBeenLastCalledWith(true, true);
      expect(controller.groupCall).toBe(callMocks.instances[callMocks.instances.length - 1]);
      expect(callMocks.instances.length).toBe(3);
    });

    it('joins again with a press even when the join it superseded fails on its own', async() => {
      const {controller, instance, gate, joined} = await rejoinNegotiating();
      callMocks.negotiationErrors.push(new Error('negotiation failed'));

      instance.conferenceRejoinMedia = {muted: true, video: true};
      instance.rejoinCallbacks.onMediaChange();
      gate.resolve();
      await joined;

      expect(callMocks.createMainStreamManager).toHaveBeenLastCalledWith(true, true);
      expect(controller.groupCall).toBe(callMocks.instances[callMocks.instances.length - 1]);
    });

    it('comes back with the microphone and the camera as they were left, in place of the call on the screen', async() => {
      const {controller, instance, networkBack} = await rejoinWaitingForTheNetwork();
      // pressed while it was connecting
      instance.conferenceRejoinMedia = {muted: false, video: true};
      const order: string[] = [];
      // closing a call that is no longer held does nothing (GroupCallInstance.endConferenceRejoin)
      instance.endConferenceRejoin.mockImplementation(() => {
        if(instance.conferenceRejoinMedia) order.push('closed');
        instance.conferenceRejoinMedia = undefined;
      });
      controller.addEventListener('instance', (published: any, isRecovery: boolean) => {
        order.push(published === instance ? 'same' : `published${isRecovery ? ' as recovery' : ''}`);
      });

      await networkBack();

      expect(callMocks.createMainStreamManager).toHaveBeenCalledWith(false, true);
      expect(order).toEqual(['closed', 'published as recovery']);
      expect(controller.groupCall).toBe(callMocks.instances[1]);
    });
  });

  it('defers a conference recovery request until the transition reservation releases', async() => {
    const {controller} = makeController();
    const instance = await joinConferenceFixture(controller);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    const release = await controller.reserveConferenceTransition();

    instance.dispatchEvent('conferenceRecoveryRequired', 'membership-lost');
    await flushPromises();

    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();

    release();
    release();

    await vi.waitFor(() => expect(joinSpy).toHaveBeenCalledTimes(1));
    expect(instance.hangUp).toHaveBeenCalledTimes(1);
  });

  it('defers recovery until the initial conference join transaction settles', async() => {
    const {controller} = makeController();
    let resolveInitialJoin: (instance: any) => void;
    const initialJoin = new Promise<any>((resolve) => {
      resolveInitialJoin = resolve;
    });
    const replacement = {id: INPUT.id} as any;
    const attempt = vi.spyOn(controller as any, 'joinConferenceAttempt')
    .mockReturnValueOnce(initialJoin)
    .mockResolvedValueOnce(replacement);
    const instance = makeLiveConferenceInstance({connectionState: 'connected'});

    const joining = controller.joinConference({input: INPUT, selfUserId: SELF_USER_ID});
    controller.setCurrentGroupCall(instance);
    await (controller as any).recoverConference(instance, 'membership-lost');
    await flushPromises();

    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(attempt).toHaveBeenCalledTimes(1);

    resolveInitialJoin!(instance);
    await expect(joining).resolves.toBe(instance);

    await vi.waitFor(() => expect(attempt).toHaveBeenCalledTimes(2));
    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(attempt.mock.calls[1][0]).toMatchObject({
      input: INPUT,
      selfUserId: SELF_USER_ID,
      transitionGeneration: expect.any(Number)
    });
  });

  // A rejoin's replacement becomes the current call only once its join settles; a rejoin it asks for
  // meanwhile (its media already stopped) runs then instead of being lost.
  it('keeps the rejoin a replacement asks for while it is still joining', async() => {
    const {controller} = makeController();
    const gate = deferred();
    callMocks.negotiationGate = gate.promise;
    const attempt = vi.spyOn(controller as any, 'joinConferenceAttempt')
    .mockImplementationOnce((opts: any) => joinConferenceFixture(controller, {transitionGeneration: opts.transitionGeneration}))
    .mockResolvedValueOnce({} as any);

    const joining = controller.joinConference({
      input: INPUT,
      selfUserId: SELF_USER_ID,
      transitionGeneration: (controller as any).conferenceTransitionGeneration
    });
    await vi.waitFor(() => expect(callMocks.instances).toHaveLength(1));
    const replacement = callMocks.instances[0];
    await vi.waitFor(() => expect(replacement.connections.main?.negotiate).toHaveBeenCalled());
    expect(controller.groupCall).not.toBe(replacement);

    replacement.dispatchEvent('conferenceRecoveryRequired', 'roster-forbidden');
    gate.resolve();
    await expect(joining).resolves.toBe(replacement);

    await vi.waitFor(() => expect(attempt).toHaveBeenCalledTimes(2));
    expect(replacement.hangUp).toHaveBeenCalledWith(false, false, true);
  });

  it.each(['replaced', 'closing'] as const)(
    'drops a deferred conference recovery when its instance is %s before release',
    async(staleState) => {
      const {controller} = makeController();
      const instance = await joinConferenceFixture(controller);
      const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
      const release = await controller.reserveConferenceTransition();

      instance.dispatchEvent('conferenceRecoveryRequired', 'membership-lost');
      if(staleState === 'replaced') {
        controller.setCurrentGroupCall({...instance, id: 'replacement'} as any);
      } else {
        instance.isClosing = true;
      }
      release();
      await flushPromises();

      expect(instance.hangUp).not.toHaveBeenCalled();
      expect(joinSpy).not.toHaveBeenCalled();
    }
  );

  it('drains a deferred conference recovery only after the final nested reservation releases', async() => {
    const {controller} = makeController();
    const instance = await joinConferenceFixture(controller);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    const releaseOuter = await controller.reserveConferenceTransition();
    const releaseInner = await controller.reserveConferenceTransition();

    instance.dispatchEvent('conferenceRecoveryRequired', 'membership-lost');
    releaseOuter();
    await flushPromises();

    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();

    releaseInner();
    await vi.waitFor(() => expect(joinSpy).toHaveBeenCalledTimes(1));
    expect(instance.hangUp).toHaveBeenCalledTimes(1);
  });

  it('recovers when ICE remains disconnected through the grace period', async() => {
    vi.useFakeTimers();
    const {controller, log} = makeController();
    const listeners: Record<string, () => void> = {};
    const connection = {
      connectionState: 'connected',
      iceConnectionState: 'connected',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn((event: string, listener: () => void) => {
        listeners[event] = listener;
      })
    };
    const instance = makeLiveConferenceInstance(connection);
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    connection.connectionState = 'disconnected';
    connection.iceConnectionState = 'disconnected';
    listeners.iceconnectionstatechange();

    await vi.advanceTimersByTimeAsync(9999);
    expect(joinSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await flushPromises();

    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith('rejoining conference', {
      reason: 'ice-disconnected',
      id: INPUT.id
    });
  });

  it('cancels an in-flight recovery before another call can start', async() => {
    const {controller} = makeController();
    let finishHangUp: () => void;
    const hangUpPending = new Promise<void>((resolve) => {
      finishHangUp = resolve;
    });
    const instance = {
      id: INPUT.id,
      chatId: 99 as PeerId,
      selfUserId: SELF_USER_ID,
      isClosing: false,
      isMuted: true,
      isSharingVideo: false,
      toInputGroupCall: vi.fn(() => INPUT),
      hangUp: vi.fn(() => hangUpPending),
      ...callMocks.conferenceRejoinStub()
    } as any;
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    const recovery = (controller as any).recoverConference(instance, 'test-race') as Promise<void>;
    await flushPromises();
    const reservation = controller.reserveConferenceTransition();
    finishHangUp!();

    const [, release] = await Promise.all([recovery, reservation]);
    release();

    expect(joinSpy).not.toHaveBeenCalled();
    expect(controller.groupCall).toBeNull();
  });

  it('blocks replacement recovery until the reserved transition releases', async() => {
    const {controller} = makeController();
    let finishHangUp: () => void;
    const hangUpPending = new Promise<void>((resolve) => {
      finishHangUp = resolve;
    });
    const recoveringInstance = {
      id: INPUT.id,
      chatId: 99 as PeerId,
      selfUserId: SELF_USER_ID,
      isClosing: false,
      isMuted: true,
      isSharingVideo: false,
      toInputGroupCall: vi.fn(() => INPUT),
      hangUp: vi.fn(() => hangUpPending),
      ...callMocks.conferenceRejoinStub()
    } as any;
    const replacementInstance = {
      ...recoveringInstance,
      id: '701',
      hangUp: vi.fn(async() => {})
    } as any;
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(recoveringInstance);

    const recovery = (controller as any).recoverConference(recoveringInstance, 'test-race') as Promise<void>;
    const reservation = controller.reserveConferenceTransition();
    finishHangUp!();
    const release = await reservation;
    await recovery;

    controller.setCurrentGroupCall(replacementInstance);
    await (controller as any).recoverConference(replacementInstance, 'during-transition');
    expect(replacementInstance.hangUp).not.toHaveBeenCalled();
    expect(joinSpy).not.toHaveBeenCalled();

    release();
    await (controller as any).recoverConference(replacementInstance, 'after-transition');
    expect(replacementInstance.hangUp).toHaveBeenCalledTimes(1);
    expect(joinSpy).toHaveBeenCalledTimes(1);
  });

  it('waits for provisional conference media cleanup before granting a reservation', async() => {
    const {controller} = makeController();
    const streamManager = {inputError: undefined as Error | undefined, stop: vi.fn()};
    let finishInit: () => void;
    const initPending = new Promise<void>((resolve) => {
      finishInit = resolve;
    });
    const worker = {
      init: vi.fn(() => initPending),
      terminate: vi.fn(async() => {})
    };
    callMocks.createMainStreamManager.mockResolvedValue(streamManager);
    const generation = 1;
    (controller as any).conferenceTransitionGeneration = generation;

    const joining = (controller as any).joinConferenceCommon({
      account: callAccount(),
      input: INPUT,
      worker,
      publicKey: new Uint8Array(32),
      selfUserId: SELF_USER_ID,
      lastBlockServer: new Uint8Array([1]),
      transitionGeneration: generation
    }) as Promise<unknown>;
    const recovery = joining.then(
      (): void => undefined,
      (): void => undefined
    );
    (controller as any).conferenceRecovery = {generation, promise: recovery};
    await vi.waitFor(() => expect(worker.init).toHaveBeenCalledTimes(1));

    let reservationGranted = false;
    const reservation = controller.reserveConferenceTransition().then((release) => {
      reservationGranted = true;
      return release;
    });
    await flushPromises();
    expect(reservationGranted).toBe(false);

    finishInit!();
    await expect(joining).rejects.toThrow('Conference recovery was superseded');
    const release = await reservation;
    const instance = callMocks.instances[0];
    expect(instance.connections.main.closeConnectionAndStream).toHaveBeenCalledWith(true);
    expect(instance.cleanup).toHaveBeenCalledTimes(1);
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    release();
  });

  it('keeps nested reservations active until the final idempotent release', async() => {
    const {controller} = makeController();
    const instance = {
      id: INPUT.id,
      chatId: 99 as PeerId,
      selfUserId: SELF_USER_ID,
      isClosing: false,
      isMuted: true,
      isSharingVideo: false,
      toInputGroupCall: vi.fn(() => INPUT),
      hangUp: vi.fn(async() => {}),
      ...callMocks.conferenceRejoinStub()
    } as any;
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    const releaseOuter = await controller.reserveConferenceTransition();
    const releaseInner = await controller.reserveConferenceTransition();
    releaseOuter();
    releaseOuter();

    await (controller as any).recoverConference(instance, 'nested-transition');
    expect(instance.hangUp).not.toHaveBeenCalled();

    releaseInner();
    await (controller as any).recoverConference(instance, 'released-transition');
    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(joinSpy).toHaveBeenCalledTimes(1);
  });

  it('recovers when ICE stays new and the initial transport timeout expires', async() => {
    const {controller} = makeController();
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout').mockReturnValue(1 as any);
    const connection = {
      connectionState: 'new',
      iceConnectionState: 'new',
      removeEventListener: vi.fn(),
      addEventListener: vi.fn()
    };
    const instance = makeLiveConferenceInstance(connection);
    instance.joined = false;
    const joinSpy = vi.spyOn(controller, 'joinConference').mockResolvedValue({} as any);
    controller.setCurrentGroupCall(instance);

    (controller as any).startTransportLiveness(instance);
    const transportTimeout = setTimeoutSpy.mock.calls.find(([, delay]) => delay === 10000)?.[0];
    if(typeof transportTimeout !== 'function') throw new Error('initial transport timeout was not scheduled');
    await transportTimeout();
    await flushPromises();
    await flushPromises();

    expect(instance.hangUp).toHaveBeenCalledTimes(1);
    expect(joinSpy).toHaveBeenCalledTimes(1);
  });

  it('retries SSRC_DUPLICATE as a fresh join attempt', async() => {
    const {controller} = makeController();
    const collision = {type: 'GROUPCALL_SSRC_DUPLICATE_MUCH'};
    const joined = {id: INPUT.id} as any;
    const attempt = vi.spyOn(controller as any, 'joinConferenceAttempt')
    .mockRejectedValueOnce(collision)
    .mockResolvedValueOnce(joined);

    await expect(controller.joinConference({input: INPUT, selfUserId: SELF_USER_ID})).resolves.toBe(joined);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('retries an Error-message membership race as a fresh join attempt', async() => {
    const {controller} = makeController();
    const membershipRace = new Error('NOT_PARTICIPANT: our public key is not in group_state');
    const joined = {id: INPUT.id} as any;
    const attempt = vi.spyOn(controller as any, 'joinConferenceAttempt')
    .mockRejectedValueOnce(membershipRace)
    .mockResolvedValueOnce(joined);

    await expect(controller.joinConference({input: INPUT, selfUserId: SELF_USER_ID})).resolves.toBe(joined);
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('limits Error-message membership retries to three fresh join attempts', async() => {
    const {controller} = makeController();
    const firstError = new Error('NOT_PARTICIPANT: first membership race');
    const secondError = new Error('NOT_PARTICIPANT: second membership race');
    const finalError = new Error('NOT_PARTICIPANT: final membership race');
    const attempt = vi.spyOn(controller as any, 'joinConferenceAttempt')
    .mockRejectedValueOnce(firstError)
    .mockRejectedValueOnce(secondError)
    .mockRejectedValueOnce(finalError);

    await expect(controller.joinConference({input: INPUT, selfUserId: SELF_USER_ID})).rejects.toBe(finalError);
    expect(attempt).toHaveBeenCalledTimes(3);
  });

  it('single-flights concurrent joins for the same conference', async() => {
    const {controller} = makeController();
    let resolveAttempt: (instance: any) => void;
    const attemptPromise = new Promise<any>((resolve) => {
      resolveAttempt = resolve;
    });
    const attempt = vi.spyOn(controller as any, 'joinConferenceAttempt').mockReturnValue(attemptPromise);

    const first = controller.joinConference({input: INPUT, selfUserId: SELF_USER_ID});
    const second = controller.joinConference({input: {...INPUT}, selfUserId: SELF_USER_ID});

    expect(second).toBe(first);
    expect(attempt).toHaveBeenCalledTimes(1);
    const joined = {id: INPUT.id} as any;
    resolveAttempt!(joined);
    await expect(first).resolves.toBe(joined);
    await expect(second).resolves.toBe(joined);
  });

  it('starts a fresh conference with one zero-block create transaction', async() => {
    const {appGroupCallsManager, controller} = makeController();
    const publicKey = new Uint8Array(32).fill(8);
    const zeroBlock = new Uint8Array([9]);
    const worker = {
      createZeroBlock: vi.fn(async() => zeroBlock),
      terminate: vi.fn(async() => {})
    };
    const selfParticipant = {
      userId: SELF_USER_ID,
      publicKey,
      canAddUsers: true,
      canRemoveUsers: true,
      version: 0
    };
    vi.spyOn(controller as any, 'createConferenceCrypto').mockResolvedValue({
      publicKey,
      selfParticipant,
      worker
    });
    const created = {id: INPUT.id} as any;
    const common = vi.spyOn(controller as any, 'joinConferenceCommon').mockResolvedValue(created);

    await expect(controller.startConference({
      selfUserId: SELF_USER_ID,
      muted: true,
      joinVideo: false
    })).resolves.toBe(created);

    expect(worker.createZeroBlock).toHaveBeenCalledWith({
      groupState: {participants: [selfParticipant], externalPermissions: 3}
    });
    expect(common).toHaveBeenCalledWith({
      createConference: true,
      worker,
      publicKey,
      selfUserId: SELF_USER_ID,
      lastBlockServer: zeroBlock,
      chatId: undefined,
      muted: true,
      joinVideo: false,
      // * started on the account the tab shows
      account: callAccount()
    });
    expect(appGroupCallsManager.getGroupCallFull).not.toHaveBeenCalled();
    expect(appGroupCallsManager.discardGroupCall).not.toHaveBeenCalled();
  });

  it('rebuilds a fresh conference stack after an SSRC collision', async() => {
    const {controller} = makeController();
    const collision = {type: 'GROUPCALL_SSRC_DUPLICATE_MUCH'};
    const joined = {id: INPUT.id} as any;
    const attempt = vi.spyOn(controller as any, 'startConferenceAttempt')
    .mockRejectedValueOnce(collision)
    .mockResolvedValueOnce(joined);

    await expect(controller.startConference({selfUserId: SELF_USER_ID})).resolves.toBe(joined);

    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('does not compensate an atomic create before its RPC is accepted', async() => {
    const {appGroupCallsManager, controller} = makeController();
    const worker = {
      createZeroBlock: vi.fn(async() => new Uint8Array([9])),
      terminate: vi.fn(async() => {})
    };
    vi.spyOn(controller as any, 'createConferenceCrypto').mockResolvedValue({
      publicKey: new Uint8Array(32),
      selfParticipant: {userId: SELF_USER_ID},
      worker
    });
    const createError = new Error('create rejected');
    vi.spyOn(controller as any, 'joinConferenceCommon').mockRejectedValue(createError);

    await expect(controller.startConference({selfUserId: SELF_USER_ID})).rejects.toBe(createError);

    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(appGroupCallsManager.discardGroupCall).not.toHaveBeenCalled();
    expect(appGroupCallsManager.leaveGroupCall).not.toHaveBeenCalled();
  });

  it('rejects a different concurrent join before creating another stack', async() => {
    const {controller} = makeController();
    let resolveAttempt: (instance: any) => void;
    const attemptPromise = new Promise<any>((resolve) => {
      resolveAttempt = resolve;
    });
    const attempt = vi.spyOn(controller as any, 'joinConferenceAttempt').mockReturnValue(attemptPromise);

    const first = controller.joinConference({input: INPUT, selfUserId: SELF_USER_ID});
    const different = controller.joinConference({
      input: {_: 'inputGroupCallSlug', slug: 'another-conference'},
      selfUserId: SELF_USER_ID
    });

    await expect(different).rejects.toThrow('CONFERENCE_JOIN_IN_PROGRESS');
    expect(attempt).toHaveBeenCalledTimes(1);
    resolveAttempt!({id: INPUT.id});
    await first;
  });
});

describe('GroupCallsController legacy join rollback', () => {
  beforeEach(() => {
    callMocks.instances.length = 0;
    callMocks.negotiationError = undefined;
    callMocks.negotiationGate = undefined;
    callMocks.negotiationErrors.length = 0;
    callMocks.joinAccepted = false;
    callMocks.acceptedCallInput = undefined;
    callMocks.createMainStreamManager.mockReset();
    // The legacy state listener announces the closed call to the chat list
    // through the (absent here) worker port.
    vi.spyOn(rootScope, 'dispatchEvent').mockImplementation((() => {}) as any);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // The microphone is captured before the join starts. Until the instance is
  // current there is no UI that could release it, so a failed join must undo
  // the capture itself — it used to stay live until a reload.
  it('releases the captured microphone when the call cannot even be fetched', async() => {
    const {appGroupCallsManager, controller} = makeController();
    const streamManager = {stop: vi.fn()};
    callMocks.createMainStreamManager.mockResolvedValue(streamManager);
    const fetchError = new Error('GROUPCALL_INVALID');
    appGroupCallsManager.getGroupCallFull.mockRejectedValueOnce(fetchError);

    await expect(controller.joinGroupCall(99 as ChatId, INPUT.id as any, true)).rejects.toBe(fetchError);

    expect(streamManager.stop).toHaveBeenCalledTimes(1);
    expect(callMocks.instances[0].cleanup).toHaveBeenCalledTimes(1);
    expect(controller.groupCall).toBeFalsy();
    expect(appGroupCallsManager.leaveGroupCall).not.toHaveBeenCalled();
  });

  it('tears the transport down and leaves once when negotiation fails after the server accepted the join', async() => {
    const {appGroupCallsManager, controller} = makeController();
    const streamManager = {stop: vi.fn()};
    callMocks.createMainStreamManager.mockResolvedValue(streamManager);
    const sdpError = new Error('setRemoteDescription failed');
    callMocks.negotiationError = sdpError;
    callMocks.joinAccepted = true;
    callMocks.acceptedCallInput = INPUT;

    await expect(controller.joinGroupCall(99 as ChatId, INPUT.id as any, true)).rejects.toBe(sdpError);

    const instance = callMocks.instances[0];
    const connectionInstance = instance.connections.main;
    expect(connectionInstance.closeConnectionAndStream).toHaveBeenCalledWith(true);
    expect(streamManager.stop).toHaveBeenCalledTimes(1);
    expect(instance.cleanup).toHaveBeenCalledTimes(1);
    expect(appGroupCallsManager.leaveGroupCall).toHaveBeenCalledTimes(1);
    expect(appGroupCallsManager.leaveGroupCall).toHaveBeenCalledWith(INPUT, 777);
    expect(controller.groupCall).toBeFalsy();
  });
});

describe('GroupCallsController: a conference made in the background', () => {
  it('is the current call but not shown until it is published, and only while it is current', () => {
    const {controller} = makeController();
    const events: Array<[any, boolean | undefined]> = [];
    controller.addEventListener('instance', (instance, isRecovery) => {
      events.push([instance, isRecovery]);
    });
    const background = {isClosing: false} as any;

    controller.setCurrentGroupCall(background, false, false);
    expect(controller.isCurrentGroupCall(background)).toBe(true);
    expect(controller.groupCall).toBeUndefined();
    expect(events).toEqual([]);

    controller.publishGroupCall(background);
    expect(controller.groupCall).toBe(background);
    expect(events).toEqual([[background, false]]);

    // * once is enough, and one that has been replaced is never shown
    controller.publishGroupCall(background);
    const replaced = {isClosing: false} as any;
    controller.setCurrentGroupCall(replaced, false, false);
    controller.setCurrentGroupCall(null);
    controller.publishGroupCall(replaced);
    expect(events).toEqual([[background, false]]);
  });

  beforeEach(() => {
    callMocks.instances.length = 0;
    callMocks.negotiationError = undefined;
    callMocks.negotiationGate = undefined;
    callMocks.negotiationErrors.length = 0;
    callMocks.joinAccepted = false;
    callMocks.acceptedCallInput = undefined;
    callMocks.createMainStreamManager.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('makes no sound until it is published, then the join chime once it has joined', async() => {
    const {audioAsset, controller} = makeController();
    const instance = await joinConferenceFixture(controller, {unpublished: true});
    const setIceState = iceStateListener(instance);

    // * the 1-on-1 it is to replace goes on meanwhile: no connecting tone, no join chime over it
    setIceState('checking');
    setIceState('connected');
    expect(audioAsset.playWithTimeout).not.toHaveBeenCalled();
    expect(audioAsset.play).not.toHaveBeenCalled();

    // * the switch: tdesktop's group_call_start, played once, for a call joined already
    controller.publishGroupCall(instance);
    expect(audioAsset.play.mock.calls).toEqual([[{name: 'start'}]]);

    // * from here on it is a conference like any other: it is heard reconnecting
    setIceState('disconnected');
    expect(audioAsset.playWithTimeout).toHaveBeenCalledTimes(1);
  });

  it('plays the join chime when it first connects after it was published', async() => {
    const {audioAsset, controller} = makeController();
    const instance = await joinConferenceFixture(controller, {unpublished: true});
    const setIceState = iceStateListener(instance);

    controller.publishGroupCall(instance);
    expect(audioAsset.play).not.toHaveBeenCalled();
    setIceState('connected');
    expect(audioAsset.play.mock.calls).toEqual([[{name: 'start'}]]);
  });

  it('goes without its end tone when dropped before it was published', async() => {
    const {audioAsset, controller} = makeController();
    const instance = await joinConferenceFixture(controller, {unpublished: true});
    iceStateListener(instance)('connected');

    instance.isClosing = true;
    instance.dispatchEvent('state', GROUP_CALL_STATE.CLOSED);

    expect(controller.isCurrentGroupCall(instance)).toBe(false);
    expect(audioAsset.play).not.toHaveBeenCalled();
  });
});
