import {beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => {
  type Listener = (...args: any[]) => unknown;

  const rootListeners = new Map<string, Set<Listener>>();
  const createdInstances: FakeCallInstance[] = [];

  class FakeCallInstance {
    public id: any;
    public dh: any;
    public protocol = {_: 'phoneCallProtocol'};
    public connectedAt: number | undefined;
    public discardReason: unknown;
    public isMuted = true;
    public isSharingVideo = false;
    // * the screen it shares, none while it shares none
    public screenCaptureStream: MediaStream;
    public isOutgoing: boolean;
    public interlocutorUserId: UserId;
    public wasTryingToJoin = false;
    public sortIndex = 1;
    public connectionState = 1;
    public durationReads = 0;
    public hangUpCalls: unknown[][] = [];
    public stopPhoneCallCalls = 0;
    public confirmCall = vi.fn();
    public getEmojisFingerprint = vi.fn(() => ['unused']);
    // No access hash known: nothing here is rated (see callsControllerRating.test.ts).
    public getInputPhoneCall = vi.fn((): unknown => undefined);

    private listeners = new Map<string, Set<Listener>>();

    // the account the controller bound the call to: its managers and identity are the call's own
    public managers: any;
    public accountNumber: number;
    public myId: PeerId;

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

    public removeEventListener(name: string, listener: Listener): void {
      this.listeners.get(name)?.delete(listener);
    }

    public dispatch(name: string, ...args: unknown[]): void {
      for(const listener of this.listeners.get(name) || []) {
        listener(...args);
      }
    }

    public setPhoneCall(call: {id: string}): void {
      const previousId = this.id;
      this.id = call.id;
      if(previousId !== this.id) {
        this.dispatch('id', this.id, previousId);
      }
    }

    public overrideConnectionState(state?: number): void {
      if(state !== undefined) {
        this.connectionState = state;
      }
      this.dispatch('state', this.connectionState);
    }

    public setHangUpTimeout(): void {}
    public clearHangUpTimeout(): void {}
    public onUpdatePhoneCallSignalingData(): void {}

    public async hangUp(...args: unknown[]): Promise<void> {
      this.hangUpCalls.push(args);
      this.discardReason = args[0];
      this.connectionState = 6;
      this.dispatch('state', this.connectionState);
      ++this.stopPhoneCallCalls;
    }

    public get duration(): number {
      ++this.durationReads;
      return 42;
    }

    public get isClosing(): boolean {
      return this.connectionState === 5 || this.connectionState === 6;
    }
  }

  const audioAsset = {
    play: vi.fn(),
    playIfDifferent: vi.fn(),
    stop: vi.fn()
  };
  const joinConference = vi.fn();
  const startConference = vi.fn();
  const publishGroupCall = vi.fn();
  const isCurrentGroupCall = vi.fn((conference: {isClosing: boolean}) => !conference.isClosing);
  const runTransition = vi.fn((callback: () => Promise<void>) => callback());
  const resolveConferenceCall = vi.fn();
  const toastNew = vi.fn();
  const conferenceSupport = {value: true};
  const discardCall = vi.fn();
  const generateDh = vi.fn();
  const getProfile = vi.fn();
  const requestCall = vi.fn();
  const log = Object.assign(vi.fn(), {
    error: vi.fn(),
    warn: vi.fn()
  });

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
      const results = Array.from(rootListeners.get(name) || [], (listener) => listener(...args));
      await Promise.all(results);
    })
  };

  return {
    FakeCallInstance,
    audioAsset,
    conferenceSupport,
    createdInstances,
    discardCall,
    generateDh,
    getProfile,
    joinConference,
    startConference,
    publishGroupCall,
    isCurrentGroupCall,
    log,
    resolveConferenceCall,
    requestCall,
    runTransition,
    rootListeners,
    rootScope,
    toastNew
  };
});

vi.mock('@components/call/getAudioAsset', () => ({
  default: () => mocks.audioAsset
}));

vi.mock('@components/toast', () => ({
  toastNew: mocks.toastNew
}));

vi.mock('@config/debug', () => ({
  default: false,
  MOUNT_CLASS_TO: undefined
}));

vi.mock('@environment/callSupport', () => ({
  default: true
}));

vi.mock('@environment/conferenceCallSupport', () => ({
  get default() {
    return mocks.conferenceSupport.value;
  }
}));

vi.mock('@lib/apiManagerProxy', () => ({
  default: {invokeCrypto: vi.fn()}
}));

vi.mock('@lib/calls/callInstance', () => ({
  default: mocks.FakeCallInstance
}));

vi.mock('@lib/calls/callTransitionCoordinator', () => ({
  default: {run: mocks.runTransition}
}));

vi.mock('@lib/calls/groupCallsController', () => ({
  default: {
    joinConference: mocks.joinConference,
    startConference: mocks.startConference,
    publishGroupCall: mocks.publishGroupCall,
    isCurrentGroupCall: mocks.isCurrentGroupCall
  }
}));

vi.mock('@lib/calls/rtmpCallsController', () => ({
  default: {currentCall: undefined}
}));

vi.mock('@lib/logger', () => ({
  logger: () => mocks.log
}));

vi.mock('@lib/rootScope', () => ({
  default: mocks.rootScope
}));

import {takesCallEvent} from '@lib/calls/callAccount';
import CALL_STATE from '@lib/calls/callState';
import {CallsController} from '@lib/calls/callsController';
import createSerializedQueue from '@helpers/createSerializedQueue';
import deferred from './helpers/deferred';

// * a capture's track: a clone goes on when the original is stopped, and the browser's "Stop sharing" ends both
class FakeScreenTrack extends EventTarget {
  public kind = 'video';
  public enabled = true;
  public readyState: MediaStreamTrackState = 'live';
  public clones: FakeScreenTrack[] = [];
  public stop = vi.fn(() => {
    this.readyState = 'ended';
  });

  public clone() {
    const clone = new FakeScreenTrack();
    this.clones.push(clone);
    return clone;
  }

  public endBySource() {
    for(const track of [this, ...this.clones]) {
      track.readyState = 'ended';
      track.dispatchEvent(new Event('ended'));
    }
  }
}

class FakeMediaStream {
  constructor(private tracks: FakeScreenTrack[] = []) {}
  public getTracks() {
    return this.tracks;
  }

  public getVideoTracks() {
    return this.tracks;
  }
}

/** A screen being shared: the original track the call holds, in its stream. */
function shareScreen() {
  const track = new FakeScreenTrack();
  return {track, stream: new FakeMediaStream([track]) as unknown as MediaStream};
}


function createMigrationHarness(options: {
  connected: boolean,
  muted: boolean,
  video: boolean
}) {
  const controller = new CallsController();
  controller.construct({
    appGroupCallsManager: {
      resolveConferenceCall: mocks.resolveConferenceCall
    }
  } as any);

  const instance = (controller as any).createCallInstance({
    isOutgoing: true,
    interlocutorUserId: 123 as UserId
  }) as InstanceType<typeof mocks.FakeCallInstance>;
  instance.isMuted = options.muted;
  instance.isSharingVideo = options.video;
  instance.setPhoneCall({id: 'p2p-call'});

  if(options.connected) {
    instance.connectedAt = Date.now();
    instance.overrideConnectionState(CALL_STATE.CONNECTED);
  } else {
    instance.overrideConnectionState(CALL_STATE.EXCHANGING_KEYS);
  }

  mocks.audioAsset.play.mockClear();
  mocks.audioAsset.playIfDifferent.mockClear();
  mocks.audioAsset.stop.mockClear();

  return {controller, instance};
}

async function dispatchMigration(): Promise<void> {
  await mocks.rootScope.dispatchEvent('call_update', {
    _: 'phoneCallDiscarded',
    id: 'p2p-call',
    reason: {
      _: 'phoneCallDiscardReasonMigrateConferenceCall',
      slug: 'conference-slug'
    }
  });
}

beforeEach(() => {
  vi.stubGlobal('MediaStream', FakeMediaStream);
  mocks.rootListeners.clear();
  mocks.createdInstances.length = 0;
  vi.clearAllMocks();
  mocks.conferenceSupport.value = true;
  mocks.discardCall.mockResolvedValue(undefined);
  mocks.generateDh.mockResolvedValue({
    a: new Uint8Array([1]),
    g_a: new Uint8Array([2]),
    g_a_hash: new Uint8Array([3]),
    p: new Uint8Array([4])
  });
  mocks.getProfile.mockResolvedValue({pFlags: {video_calls_available: true}});
  mocks.resolveConferenceCall.mockResolvedValue({
    _: 'groupCall',
    id: 'conference-id',
    access_hash: 'conference-access-hash'
  });
  mocks.joinConference.mockResolvedValue(undefined);
});

describe('CallsController outgoing P2P transaction', () => {
  function createOutgoingHarness() {
    const controller = new CallsController();
    controller.construct({
      appCallsManager: {
        discardCall: mocks.discardCall,
        generateDh: mocks.generateDh,
        requestCall: mocks.requestCall
      },
      appProfileManager: {getProfile: mocks.getProfile}
    } as any);
    return controller;
  }

  it('holds startCallInternal through requestCall and compensates a late accepted call after close', async() => {
    const controller = createOutgoingHarness();
    const request = deferred<any>();
    const compensation = deferred<void>();
    mocks.requestCall.mockReturnValue(request.promise);
    mocks.discardCall.mockReturnValue(compensation.promise);

    let settled = false;
    const start = controller.startCallInternal(123 as UserId, true).then(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(mocks.requestCall).toHaveBeenCalledTimes(1));
    const instance = mocks.createdInstances[0];
    await instance.hangUp('phoneCallDiscardReasonHangup');

    expect(settled).toBe(false);
    request.resolve({
      _: 'phoneCallWaiting',
      id: 'accepted-call',
      access_hash: 'accepted-hash'
    });
    await vi.waitFor(() => expect(mocks.discardCall).toHaveBeenCalledWith(
      'accepted-call',
      0,
      {_: 'phoneCallDiscardReasonHangup'},
      true
    ));
    expect(settled).toBe(false);

    compensation.resolve();
    await start;
    expect(instance.connectionState).toBe(CALL_STATE.CLOSED);
    expect(instance.id).not.toBe('accepted-call');
  });

  it('does not issue requestCall when close wins during DH generation', async() => {
    const controller = createOutgoingHarness();
    const dh = deferred<any>();
    mocks.generateDh.mockReturnValue(dh.promise);

    const start = controller.startCallInternal(123 as UserId, false);
    await vi.waitFor(() => expect(mocks.createdInstances).toHaveLength(1));
    await mocks.createdInstances[0].hangUp('phoneCallDiscardReasonHangup');
    dh.resolve({
      a: new Uint8Array([1]),
      g_a: new Uint8Array([2]),
      g_a_hash: new Uint8Array([3]),
      p: new Uint8Array([4])
    });

    await start;
    expect(mocks.requestCall).not.toHaveBeenCalled();
  });

  it('places the call from the account it was asked from, not the one the tab shows by then', async() => {
    const controller = createOutgoingHarness();
    const requestCall = vi.fn().mockReturnValue(new Promise(() => {}));
    const asked = {
      accountNumber: 2,
      myId: 77 as PeerId,
      managers: {
        appCallsManager: {discardCall: mocks.discardCall, generateDh: mocks.generateDh, requestCall},
        appProfileManager: {getProfile: mocks.getProfile}
      } as any
    };

    void controller.startCallInternal(123 as UserId, false, asked as any);
    await vi.waitFor(() => expect(requestCall).toHaveBeenCalledTimes(1));
    expect(mocks.requestCall).not.toHaveBeenCalled();
    expect(mocks.createdInstances[0]).toMatchObject({accountNumber: 2, managers: asked.managers, myId: 77});
  });

  it('ignores an accepted update delivered before a closing caller-side guard resumes', async() => {
    const controller = createOutgoingHarness();
    const instance = (controller as any).createCallInstance({
      isOutgoing: true,
      interlocutorUserId: 123 as UserId
    }) as InstanceType<typeof mocks.FakeCallInstance>;
    instance.setPhoneCall({id: 'closing-call'});
    // Keep the instance mapped to model an update posted just before the close
    // state listener removes it, while the public lifecycle already reports a
    // closing state.
    instance.connectionState = CALL_STATE.CLOSING;

    await mocks.rootScope.dispatchEvent('call_update', {
      _: 'phoneCallAccepted',
      id: 'closing-call'
    });

    expect(instance.confirmCall).not.toHaveBeenCalled();
  });

  it('observes rejected call-update work and retries fail-closed cleanup', async() => {
    const controller = createOutgoingHarness();
    const instance = (controller as any).createCallInstance({
      isOutgoing: true,
      interlocutorUserId: 123 as UserId
    }) as InstanceType<typeof mocks.FakeCallInstance>;
    instance.setPhoneCall({id: 'discarded-call'});

    const error = new Error('first cleanup failed');
    const originalHangUp = instance.hangUp.bind(instance);
    const hangUp = vi.spyOn(instance, 'hangUp')
      .mockRejectedValueOnce(error)
      .mockImplementation(originalHangUp);
    const listener = Array.from(mocks.rootListeners.get('call_update')!)[0];
    const call = {
      _: 'phoneCallDiscarded',
      id: 'discarded-call',
      reason: {_: 'phoneCallDiscardReasonBusy'}
    };

    expect(listener(call)).toBeUndefined();

    await vi.waitFor(() => expect(hangUp).toHaveBeenCalledTimes(2));
    expect(hangUp).toHaveBeenNthCalledWith(1, call.reason, true);
    expect(hangUp).toHaveBeenNthCalledWith(2, call.reason, true);
    expect(mocks.log.error).toHaveBeenCalledWith('call update processing failed', error, call);
  });
});

describe('CallsController P2P to conference migration', () => {
  it.each([
    {connected: true, muted: false, video: true},
    {connected: false, muted: true, video: false}
  ])('hands off media intent without a CLOSED tone ($connected)', async(options) => {
    const {controller, instance} = createMigrationHarness(options);
    const migrationStates: string[] = [];
    controller.addEventListener('conferenceMigration', ({state}) => migrationStates.push(state));

    await dispatchMigration();

    expect(instance.hangUpCalls).toEqual([[undefined, true]]);
    expect(instance.stopPhoneCallCalls).toBe(1);
    expect(mocks.audioAsset.play).not.toHaveBeenCalled();
    expect(mocks.audioAsset.stop).toHaveBeenCalledTimes(1);
    expect(mocks.joinConference).toHaveBeenCalledWith({
      input: {
        _: 'inputGroupCallSlug',
        slug: 'conference-slug'
      },
      expectedCanonicalInput: {
        _: 'inputGroupCall',
        id: 'conference-id',
        access_hash: 'conference-access-hash'
      },
      selfUserId: BigInt(77),
      chatId: 0,
      muted: options.muted,
      joinVideo: options.video,
      // * the conference goes on on the P2P call's account
      account: {accountNumber: instance.accountNumber, managers: instance.managers, myId: 77},
      onPublished: expect.any(Function)
    });
    expect(instance.durationReads).toBe(0);
    expect(instance.getEmojisFingerprint).not.toHaveBeenCalled();
    expect(mocks.runTransition).toHaveBeenCalledTimes(1);
    expect((controller as any).migratedCallSnapshot).toBeUndefined();
    expect((controller as any).consumeMigratedCallSnapshot).toBeUndefined();
    expect(migrationStates).toEqual(['started', 'completed']);
  });

  it('uses the invalid-invite message when the migration slug is dead', async() => {
    const {controller} = createMigrationHarness({connected: true, muted: true, video: false});
    const migrationStates: string[] = [];
    controller.addEventListener('conferenceMigration', ({state}) => migrationStates.push(state));
    mocks.resolveConferenceCall.mockRejectedValue({type: 'INVITE_SLUG_INVALID'});

    await dispatchMigration();

    expect(mocks.joinConference).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'InviteExpired'});
    expect(mocks.audioAsset.play).not.toHaveBeenCalled();
    expect(migrationStates).toEqual(['started', 'failed']);
  });

  it('keeps the handoff state active while the conference join is pending', async() => {
    const {controller} = createMigrationHarness({connected: true, muted: false, video: true});
    const migrationStates: string[] = [];
    controller.addEventListener('conferenceMigration', ({state}) => migrationStates.push(state));
    let finishJoin!: () => void;
    mocks.joinConference.mockImplementation(() => new Promise<void>((resolve) => {
      finishJoin = resolve;
    }));

    const migration = dispatchMigration();
    await vi.waitFor(() => expect(migrationStates).toEqual(['started']));
    await vi.waitFor(() => expect(mocks.joinConference).toHaveBeenCalledTimes(1));

    finishJoin();
    await migration;
    expect(migrationStates).toEqual(['started', 'completed']);
  });

  it.each([
    {
      name: 'follows nothing once the user has left the call meanwhile',
      left: true,
      hangUps: [['phoneCallDiscardReasonHangup']],
      joins: 0,
      states: [] as string[]
    },
    {
      name: 'follows the call the user stayed in',
      left: false,
      hangUps: [[undefined, true]],
      joins: 1,
      states: ['started', 'completed']
    }
  ])('waiting its turn behind a transition that asks the user something, $name', async({left, hangUps, joins, states}) => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    const migrationStates: string[] = [];
    controller.addEventListener('conferenceMigration', ({state}) => migrationStates.push(state));
    const turn = deferred<void>();
    mocks.runTransition.mockImplementationOnce(async(callback) => {
      await turn.promise;
      return callback();
    });

    const migration = dispatchMigration();
    await vi.waitFor(() => expect(mocks.runTransition).toHaveBeenCalledTimes(1));
    if(left) {
      await instance.hangUp('phoneCallDiscardReasonHangup');
    }
    turn.resolve();
    await migration;
    await mocks.runTransition.mock.results[0].value;

    expect(instance.hangUpCalls).toEqual(hangUps);
    expect(mocks.joinConference).toHaveBeenCalledTimes(joins);
    expect(migrationStates).toEqual(states);
  });

  it('suppresses the normal CLOSED tone when migration is unsupported', async() => {
    mocks.conferenceSupport.value = false;
    const {instance} = createMigrationHarness({connected: true, muted: false, video: false});

    await dispatchMigration();

    expect(instance.hangUpCalls).toEqual([[
      {
        _: 'phoneCallDiscardReasonMigrateConferenceCall',
        slug: 'conference-slug'
      },
      true
    ]]);
    expect(mocks.audioAsset.play).not.toHaveBeenCalled();
    expect(mocks.audioAsset.stop).toHaveBeenCalledTimes(1);
    expect(mocks.joinConference).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'ConferenceCall.Unsupported'});
  });
});

describe('CallsController P2P to conference migration: the receiver', () => {
  it.each([
    {name: 'an incoming call still ringing', isOutgoing: false, state: CALL_STATE.PENDING},
    {name: 'an outgoing call not answered yet', isOutgoing: true, state: CALL_STATE.PENDING},
    {name: 'an outgoing call being requested', isOutgoing: true, state: CALL_STATE.REQUESTING}
  ])('only ends $name, joining nothing', async({isOutgoing, state}) => {
    const controller = new CallsController();
    controller.construct({
      appGroupCallsManager: {resolveConferenceCall: mocks.resolveConferenceCall}
    } as any);
    const instance = (controller as any).createCallInstance({
      isOutgoing,
      interlocutorUserId: 123 as UserId
    }) as InstanceType<typeof mocks.FakeCallInstance>;
    instance.setPhoneCall({id: 'p2p-call'});
    instance.overrideConnectionState(state);
    const migrationStates: string[] = [];
    controller.addEventListener('conferenceMigration', ({state}) => migrationStates.push(state));

    await dispatchMigration();

    expect(instance.hangUpCalls).toEqual([[
      {_: 'phoneCallDiscardReasonMigrateConferenceCall', slug: 'conference-slug'},
      true
    ]]);
    expect(mocks.resolveConferenceCall).not.toHaveBeenCalled();
    expect(mocks.joinConference).not.toHaveBeenCalled();
    expect(migrationStates).toEqual([]);
  });
});

describe('CallsController P2P to conference upgrade (Add People)', () => {
  const MIGRATE = 'phoneCallDiscardReasonMigrateConferenceCall';

  function createConference(link = 'https://t.me/call/new-slug') {
    const listeners = new Map<string, Set<(...args: any[]) => void>>();
    const conference = {
      id: 'conference-id',
      isClosing: false,
      groupCall: {_: 'groupCall', id: 'conference-id', invite_link: link, pFlags: {creator: true}},
      hangUp: vi.fn(async() => {}),
      streamManager: {},
      // * what its microphone's track is set to, the latest last
      trackMuted: [] as boolean[],
      setMuted: vi.fn((muted: boolean) => {
        conference.trackMuted.push(muted);
      }),
      get isMuted() {
        return conference.trackMuted[conference.trackMuted.length - 1] ?? false;
      },
      get isMicrophoneMuted() {
        return conference.isMuted;
      },
      isSharingVideo: false,
      isMediaRuntimeReady: false,
      participant: undefined as {pFlags: {muted?: true}},
      changeUserMuted: vi.fn(async() => {}),
      startVideoSharing: vi.fn(async() => {}),
      // * the screen it shares
      screenCaptureStream: undefined as MediaStream,
      startScreenSharing: vi.fn(async(stream: MediaStream) => {
        conference.screenCaptureStream = stream;
      }),
      registerHandoffPendingInvite: vi.fn((peerId: PeerId) => {
        conference.handoffPendingAtPublish = mocks.publishGroupCall.mock.calls.length;
        conference.handoffPendingPeerId = peerId;
      }),
      handoffPendingAtPublish: undefined as number,
      handoffPendingPeerId: undefined as PeerId,
      addEventListener: (name: string, listener: (...args: any[]) => void) => {
        if(!listeners.has(name)) listeners.set(name, new Set());
        listeners.get(name).add(listener);
      },
      removeEventListener: (name: string, listener: (...args: any[]) => void) => {
        listeners.get(name)?.delete(listener);
      },
      // * the user presses the conference's own microphone, camera or screen button
      press(kind: 'microphone' | 'camera' | 'screen', target: boolean) {
        listeners.get('userMediaAction')?.forEach((listener) => listener(kind, target));
      },
      // * the server lists us in it: what is set after the join can be set now
      becomeReady(participantMuted: boolean) {
        conference.isMediaRuntimeReady = true;
        conference.participant = {pFlags: participantMuted ? {muted: true} : {}};
        listeners.get('state')?.forEach((listener) => listener());
      },
      // * Leave pressed in it
      leave() {
        conference.isClosing = true;
        listeners.get('state')?.forEach((listener) => listener());
      }
    };
    return conference;
  }

  it.each([
    {muted: false, video: true},
    {muted: true, video: false}
  ])('starts the conference with the call\'s microphone, and no camera until it takes over (muted $muted, video $video)', async(options) => {
    const {controller, instance} = createMigrationHarness({connected: true, ...options});
    const conference = createConference();
    mocks.startConference.mockResolvedValue(conference);

    await controller.upgradeToConference(instance as any);

    expect(mocks.startConference).toHaveBeenCalledTimes(1);
    expect(mocks.startConference).toHaveBeenCalledWith({
      selfUserId: BigInt(77),
      chatId: 0,
      muted: options.muted,
      joinVideo: false,
      account: {accountNumber: instance.accountNumber, managers: instance.managers, myId: 77},
      // * made in the background: the 1-on-1 is the call shown until the conference takes over
      unpublished: true,
      signal: expect.any(AbortSignal)
    });
    expect(conference.isMuted).toBe(options.muted);

    // * the camera goes over with the call, once the conference can take it
    expect(conference.startVideoSharing).not.toHaveBeenCalled();
    conference.becomeReady(options.muted);
    expect(conference.startVideoSharing).toHaveBeenCalledTimes(options.video ? 1 : 0);
    expect(conference.changeUserMuted).not.toHaveBeenCalled();
  });

  it('cuts the hidden conference\'s microphone the moment the call is muted, before and after the start returns', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    const started = deferred<any>();
    mocks.startConference.mockReturnValue(started.promise);
    const exported = deferred<string>();
    instance.managers = {appGroupCallsManager: {exportGroupCallInvite: vi.fn(() => exported.promise)}};

    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(mocks.startConference).toHaveBeenCalledTimes(1));
    // * muted while the conference is being made: it is muted the moment the start returns
    instance.isMuted = true;
    instance.dispatch('muted', true);
    const conference = createConference(null);
    started.resolve(conference);
    await vi.waitFor(() => expect(conference.setMuted).toHaveBeenCalled());
    expect(conference.isMuted).toBe(true);

    // * opened again: the join announced it open
    instance.isMuted = false;
    instance.dispatch('muted', false);
    expect(conference.isMuted).toBe(false);
    // * and muted once more, at once
    instance.isMuted = true;
    instance.dispatch('mediaState', {type: 'input'});
    expect(conference.isMuted).toBe(true);

    exported.resolve('https://t.me/call/new-slug');
    await upgrade;
    // * after the commit the conference no longer follows the ended call, and has its last state
    instance.isMuted = false;
    instance.dispatch('muted', false);
    expect(conference.isMuted).toBe(true);
    expect(conference.changeUserMuted).not.toHaveBeenCalled();
    conference.becomeReady(false);
    // * the server, told "open" by the join, is told "muted" now
    expect(conference.changeUserMuted).toHaveBeenCalledWith(0, true);
  });

  it('opens no microphone the join announced muted until the conference takes over', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: true, video: false});
    const started = deferred<any>();
    mocks.startConference.mockReturnValue(started.promise);
    const conference = createConference();

    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(mocks.startConference).toHaveBeenCalledTimes(1));
    instance.isMuted = false;
    instance.dispatch('muted', false);
    started.resolve(conference);
    await upgrade;

    // * never opened before the server is asked to
    expect(conference.trackMuted.every(Boolean)).toBe(true);
    conference.becomeReady(true);
    expect(conference.changeUserMuted).toHaveBeenCalledWith(0, false);
  });

  it('lets the user\'s own press in the conference win over the call\'s state carried over after it', async() => {
    // * the join announced the microphone muted; the call was unmuted and had its camera on at the commit
    const {controller, instance} = createMigrationHarness({connected: true, muted: true, video: true});
    const started = deferred<any>();
    mocks.startConference.mockReturnValue(started.promise);
    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(mocks.startConference).toHaveBeenCalledTimes(1));
    instance.isMuted = false;
    instance.dispatch('muted', false);
    const conference = createConference();
    started.resolve(conference);
    await upgrade;

    // * the microphone pressed in the conference before it is ready: the camera still goes over
    conference.press('microphone', true);
    conference.becomeReady(true);
    expect(conference.changeUserMuted).not.toHaveBeenCalled();
    expect(conference.startVideoSharing).toHaveBeenCalledTimes(1);
  });

  it('starts no camera the user pressed in the conference before it was ready, and still carries the microphone', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: true, video: true});
    const started = deferred<any>();
    mocks.startConference.mockReturnValue(started.promise);
    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(mocks.startConference).toHaveBeenCalledTimes(1));
    instance.isMuted = false;
    instance.dispatch('muted', false);
    const conference = createConference();
    started.resolve(conference);
    await upgrade;

    conference.press('camera', true);
    conference.becomeReady(true);
    expect(conference.startVideoSharing).not.toHaveBeenCalled();
    expect(conference.changeUserMuted).toHaveBeenCalledWith(0, false);
  });

  it.each([
    {by: 'the user hanging up', close: (instance: InstanceType<typeof mocks.FakeCallInstance>) => instance.hangUp('phoneCallDiscardReasonHangup')},
    {by: 'the other side', close: () => mocks.rootScope.dispatchEvent('call_update', {
      _: 'phoneCallDiscarded',
      id: 'p2p-call',
      reason: {_: 'phoneCallDiscardReasonHangup'}
    })}
  ])('drops the hidden conference at once when the call is ended by $by while its link is pending', async({close}) => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    const conference = createConference(null);
    mocks.startConference.mockResolvedValue(conference);
    const exported = deferred<string>();
    instance.managers = {appGroupCallsManager: {exportGroupCallInvite: vi.fn(() => exported.promise)}};
    const migrationStates: string[] = [];
    controller.addEventListener('conferenceMigration', ({state}) => migrationStates.push(state));

    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(instance.managers.appGroupCallsManager.exportGroupCallInvite).toHaveBeenCalled());
    await close(instance);

    // * its capture goes with it at once, and the upgrade does not wait for the link
    expect(conference.hangUp).toHaveBeenCalledWith(true);
    await expect(upgrade).rejects.toThrow('CALL_ENDED');
    expect(conference.hangUp).toHaveBeenCalledTimes(1);
    expect(mocks.publishGroupCall).not.toHaveBeenCalled();
    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(migrationStates).toEqual([]);
    expect(instance.hangUpCalls.some(([reason]) => (reason as {_: string})?._ === MIGRATE)).toBe(false);

    exported.resolve('https://t.me/call/late-slug');
    await Promise.resolve();
    expect(conference.hangUp).toHaveBeenCalledTimes(1);
  });

  it('ends the 1-on-1 with the conference\'s slug only once the server took the conference', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    const started = deferred<any>();
    mocks.startConference.mockReturnValue(started.promise);
    const migrationStates: string[] = [];
    controller.addEventListener('conferenceMigration', ({state}) => {
      migrationStates.push(state);
      // * the conference is shown as the 1-on-1 is handed over to it, not before
      expect(mocks.publishGroupCall).toHaveBeenCalledTimes(state === 'started' ? 0 : 1);
    });

    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(mocks.startConference).toHaveBeenCalledTimes(1));
    expect(instance.hangUpCalls).toEqual([]);
    expect(instance.connectionState).toBe(CALL_STATE.CONNECTED);

    const conference = createConference('https://t.me/call/new-slug?x=1');
    started.resolve(conference);
    const result = await upgrade;

    expect(instance.hangUpCalls).toEqual([[{_: MIGRATE, slug: 'new-slug'}]]);
    expect(result).toEqual({conference, link: 'https://t.me/call/new-slug?x=1'});
    // * a handoff: no end tone, the conference is kept
    expect(mocks.audioAsset.play).not.toHaveBeenCalled();
    expect(conference.hangUp).not.toHaveBeenCalled();
    expect(mocks.publishGroupCall).toHaveBeenCalledWith(conference);
    expect(migrationStates).toEqual(['started', 'completed']);
  });

  it('shows the 1-on-1\'s other side as called into the conference before the conference is shown', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    const conference = createConference();
    mocks.startConference.mockResolvedValue(conference);

    await controller.upgradeToConference(instance as any);

    expect(conference.registerHandoffPendingInvite).toHaveBeenCalledTimes(1);
    expect(conference.handoffPendingPeerId).toBe((123).toPeerId(false));
    expect(conference.handoffPendingAtPublish).toBe(0);
    expect(mocks.publishGroupCall).toHaveBeenCalledWith(conference);
  });

  describe('both sides hand the call over at once', () => {
    function holdDiscard(instance: InstanceType<typeof mocks.FakeCallInstance>) {
      const rpc = Object.assign(deferred<void>(), {publishedAtHangUp: [] as unknown[][]});
      instance.hangUp = async(...args: unknown[]) => {
        if(!instance.hangUpCalls.length) {
          rpc.publishedAtHangUp.push(...mocks.publishGroupCall.mock.calls);
        }
        instance.hangUpCalls.push(args);
        if(instance.connectionState === CALL_STATE.CLOSED) return;
        instance.connectionState = CALL_STATE.CLOSED;
        instance.dispatch('state', instance.connectionState);
        if(args[0] && !args[1]) await rpc.promise;
      };
      return rpc;
    }

    function discarded(slug?: string) {
      return mocks.rootScope.dispatchEvent('call_update', {
        _: 'phoneCallDiscarded',
        id: 'p2p-call',
        reason: slug ? {_: MIGRATE, slug} : {_: 'phoneCallDiscardReasonHangup'}
      });
    }

    async function startUpgrade(video = false, screen?: MediaStream) {
      const harness = createMigrationHarness({connected: true, muted: false, video});
      harness.instance.screenCaptureStream = screen;
      const rpc = holdDiscard(harness.instance);
      const conference = createConference();
      mocks.startConference.mockResolvedValue(conference);
      const migrationStates: string[] = [];
      harness.controller.addEventListener('conferenceMigration', ({state}) => migrationStates.push(state));
      const superseded: unknown[] = [];
      harness.controller.addEventListener('conferenceSuperseded', ({conference}) => superseded.push(conference));
      const upgrade = harness.controller.upgradeToConference(harness.instance as any);
      await vi.waitFor(() => expect(harness.instance.hangUpCalls).toHaveLength(1));
      return {...harness, rpc, conference, upgrade, migrationStates, superseded};
    }

    function expectFollowedTheOtherSide(context: Awaited<ReturnType<typeof startUpgrade>>) {
      // * ours, shown since the 1-on-1 ended here, is left and theirs is joined with the call's microphone,
      // * as a migration replaces a call: nothing told about it
      expect(context.rpc.publishedAtHangUp).toEqual([[context.conference]]);
      expect(mocks.publishGroupCall).toHaveBeenCalledTimes(1);
      expect(context.conference.hangUp).toHaveBeenCalledWith(true);
      expect(context.conference.hangUp.mock.invocationCallOrder[0])
        .toBeLessThan(mocks.joinConference.mock.invocationCallOrder[0]);
      expect(mocks.toastNew).not.toHaveBeenCalled();
      expect(mocks.joinConference).toHaveBeenCalledTimes(1);
      expect(mocks.joinConference).toHaveBeenCalledWith(expect.objectContaining({
        input: {_: 'inputGroupCallSlug', slug: 'their-slug'},
        muted: false,
        joinVideo: false
      }));
      expect(context.migrationStates).toEqual(['started', 'completed']);
    }

    it('shows ours, with working controls, before the 1-on-1 ends here and while the discard\'s answer is pending', async() => {
      const context = await startUpgrade(true);
      // * the 1-on-1 was ended locally with ours already the call on screen
      expect(context.rpc.publishedAtHangUp).toEqual([[context.conference]]);
      expect(context.instance.connectionState).toBe(CALL_STATE.CLOSED);
      // * the call's camera goes over as soon as ours can take it, not after the answer
      context.conference.becomeReady(false);
      expect(context.conference.startVideoSharing).toHaveBeenCalledTimes(1);

      // * nobody is invited (the upgrade does not settle) until the discard has settled
      let settled = false;
      context.upgrade.then(() => settled = true, () => settled = true);
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(settled).toBe(false);
      expect(context.migrationStates).toEqual(['started']);

      context.rpc.resolve();
      await expect(context.upgrade).resolves.toEqual({conference: context.conference, link: 'https://t.me/call/new-slug'});
      expect(context.conference.hangUp).not.toHaveBeenCalled();
      expect(context.migrationStates).toEqual(['started', 'completed']);
    });

    it('follows the other side\'s handoff when the server took theirs first', async() => {
      const context = await startUpgrade();
      await discarded('their-slug');
      context.rpc.resolve();

      await expect(context.upgrade).rejects.toThrow('CALL_MIGRATED');
      expectFollowedTheOtherSide(context);
    });

    it('follows the other side\'s handoff when the server refused ours for it', async() => {
      const context = await startUpgrade();
      context.rpc.reject({type: 'CALL_ALREADY_DECLINED'});
      await Promise.resolve();
      await discarded('their-slug');

      await expect(context.upgrade).rejects.toThrow('CALL_MIGRATED');
      expectFollowedTheOtherSide(context);
    });

    it('follows nothing once the user has left ours while the discard\'s answer was pending', async() => {
      const context = await startUpgrade();
      // * Leave pressed in ours, shown since the 1-on-1 ended here
      context.conference.isClosing = true;
      await discarded('their-slug');
      context.rpc.resolve();

      await expect(context.upgrade).rejects.toThrow('CALL_MIGRATED');
      expect(mocks.joinConference).not.toHaveBeenCalled();
      expect(mocks.resolveConferenceCall).not.toHaveBeenCalled();
      expect(context.conference.hangUp).not.toHaveBeenCalled();
      expect(mocks.toastNew).not.toHaveBeenCalled();
      expect(context.superseded).toEqual([]);
      expect(context.migrationStates).toEqual(['started', 'failed']);
    });

    it('takes the microphone and camera into theirs as the user left them in ours, even before ours could take them', async() => {
      // * the call had its microphone open and its camera off at the commit
      const context = await startUpgrade();
      expect(context.conference.isMediaRuntimeReady).toBe(false);
      // * muted, and the camera turned on, in ours before its connection was up
      context.conference.press('microphone', true);
      context.conference.press('camera', true);
      await discarded('their-slug');
      context.rpc.resolve();

      await expect(context.upgrade).rejects.toThrow('CALL_MIGRATED');
      expect(mocks.joinConference).toHaveBeenCalledWith(expect.objectContaining({
        input: {_: 'inputGroupCallSlug', slug: 'their-slug'},
        muted: true,
        joinVideo: true
      }));
      expect(context.superseded).toEqual([context.conference]);
    });

    it('takes a second press in ours as the user\'s latest word', async() => {
      const context = await startUpgrade();
      // * muted, then opened again, before ours could take either
      context.conference.press('microphone', true);
      context.conference.press('microphone', false);
      await discarded('their-slug');
      context.rpc.resolve();

      await expect(context.upgrade).rejects.toThrow('CALL_MIGRATED');
      expect(mocks.joinConference).toHaveBeenCalledWith(expect.objectContaining({muted: false}));
    });

    it('takes a press repeated before it acted as the one state it asked for, not as a toggle', async() => {
      const context = await startUpgrade();
      // * "Mute" pressed twice while the label still offers it: both ask for muted
      context.conference.press('microphone', true);
      context.conference.press('microphone', true);
      await discarded('their-slug');
      context.rpc.resolve();

      await expect(context.upgrade).rejects.toThrow('CALL_MIGRATED');
      expect(mocks.joinConference).toHaveBeenCalledWith(expect.objectContaining({muted: true}));
    });

    it('keeps ours when the server\'s discard carries our slug', async() => {
      const context = await startUpgrade();
      await discarded('new-slug');
      // * a later word does not change the first
      await discarded('their-slug');
      context.rpc.resolve();

      await expect(context.upgrade).resolves.toEqual({conference: context.conference, link: 'https://t.me/call/new-slug'});
      expect(context.conference.hangUp).not.toHaveBeenCalled();
      expect(mocks.publishGroupCall).toHaveBeenCalledWith(context.conference);
      expect(mocks.joinConference).not.toHaveBeenCalled();
      expect(context.migrationStates).toEqual(['started', 'completed']);
    });

    it('keeps ours when the call simply ended as ours was refused', async() => {
      const context = await startUpgrade();
      context.rpc.reject({type: 'CALL_ALREADY_DECLINED'});
      await Promise.resolve();
      await discarded();

      await expect(context.upgrade).resolves.toEqual({conference: context.conference, link: 'https://t.me/call/new-slug'});
      expect(mocks.joinConference).not.toHaveBeenCalled();
    });

    describe('the screen the user shares goes on into theirs', () => {
      it('as ours had not taken it yet', async() => {
        const {track, stream} = shareScreen();
        const context = await startUpgrade(false, stream);
        const theirs = createConference('https://t.me/call/their-slug');
        mocks.joinConference.mockResolvedValue(theirs);
        await discarded('their-slug');
        context.rpc.resolve();

        await expect(context.upgrade).rejects.toThrow('CALL_MIGRATED');
        expect(context.conference.startScreenSharing).not.toHaveBeenCalled();
        theirs.becomeReady(false);
        expect(theirs.startScreenSharing).toHaveBeenCalledTimes(1);
        expect(theirs.startScreenSharing.mock.calls[0][0].getVideoTracks()).toEqual(track.clones);
        expect(track.clones[0].stop).not.toHaveBeenCalled();
      });

      it('as ours shares it by then', async() => {
        const {track, stream} = shareScreen();
        const context = await startUpgrade(false, stream);
        context.conference.becomeReady(false);
        expect(context.conference.startScreenSharing).toHaveBeenCalledTimes(1);
        const theirs = createConference('https://t.me/call/their-slug');
        mocks.joinConference.mockResolvedValue(theirs);
        await discarded('their-slug');
        context.rpc.resolve();

        await expect(context.upgrade).rejects.toThrow('CALL_MIGRATED');
        theirs.becomeReady(false);
        expect(theirs.startScreenSharing).toHaveBeenCalledTimes(1);
        // * taken from ours before it went: a clone of what it shared
        expect(theirs.startScreenSharing.mock.calls[0][0].getVideoTracks()).toEqual(track.clones[0].clones);
      });

      it('not once the user has stopped it in ours', async() => {
        const {track, stream} = shareScreen();
        const context = await startUpgrade(false, stream);
        context.conference.press('screen', false);
        const theirs = createConference('https://t.me/call/their-slug');
        mocks.joinConference.mockResolvedValue(theirs);
        await discarded('their-slug');
        context.rpc.resolve();

        await expect(context.upgrade).rejects.toThrow('CALL_MIGRATED');
        theirs.becomeReady(false);
        expect(theirs.startScreenSharing).not.toHaveBeenCalled();
        expect(track.clones[0].stop).toHaveBeenCalled();
      });
    });
  });

  describe('the screen the user shares in the 1-on-1', () => {
    async function upgradeSharing(stream?: MediaStream, ready = false) {
      const harness = createMigrationHarness({connected: true, muted: false, video: false});
      harness.instance.screenCaptureStream = stream;
      const conference = createConference();
      conference.isMediaRuntimeReady = ready;
      conference.participant = ready ? {pFlags: {}} : undefined;
      // * the 1-on-1's state each time the conference was asked to share a screen
      const callStateAtShare: number[] = [];
      conference.startScreenSharing.mockImplementation(async(shared: MediaStream) => {
        callStateAtShare.push(harness.instance.connectionState);
        conference.screenCaptureStream = shared;
      });
      mocks.startConference.mockResolvedValue(conference);
      await harness.controller.upgradeToConference(harness.instance as any);
      return {...harness, conference, callStateAtShare};
    }

    it('goes on in the conference from the moment it takes over, with the capture the browser gave', async() => {
      const {track, stream} = shareScreen();
      const getDisplayMedia = vi.fn();
      vi.stubGlobal('navigator', {mediaDevices: {getDisplayMedia}});
      const {conference, callStateAtShare} = await upgradeSharing(stream, true);

      expect(conference.startScreenSharing).toHaveBeenCalledTimes(1);
      expect(conference.startScreenSharing.mock.calls[0][0].getVideoTracks()).toEqual(track.clones);
      // * never while the 1-on-1 was the call
      expect(callStateAtShare).toEqual([CALL_STATE.CLOSED]);
      expect(getDisplayMedia).not.toHaveBeenCalled();
      expect(track.clones[0].stop).not.toHaveBeenCalled();
      expect(mocks.toastNew).not.toHaveBeenCalled();
    });

    it('waits until the server lists us in the conference', async() => {
      const {track, stream} = shareScreen();
      const {conference} = await upgradeSharing(stream);

      expect(conference.startScreenSharing).not.toHaveBeenCalled();
      conference.becomeReady(false);
      expect(conference.startScreenSharing).toHaveBeenCalledTimes(1);
      expect(conference.startScreenSharing.mock.calls[0][0].getVideoTracks()).toEqual(track.clones);
    });

    it('takes nothing when nothing is shared', async() => {
      const {conference} = await upgradeSharing(undefined);

      conference.becomeReady(false);
      expect(conference.startScreenSharing).not.toHaveBeenCalled();
    });

    it.each([
      {name: 'the user stops it in the conference', end: (context: any) => context.conference.press('screen', false)},
      {name: 'the browser\'s "Stop sharing" ends it', end: (_context: any, track: FakeScreenTrack) => track.endBySource()},
      {name: 'the user leaves the conference', end: (context: any) => context.conference.leave()}
    ])('is not taken, and its capture stops, when $name before the conference can take it', async({end}) => {
      const {track, stream} = shareScreen();
      const context = await upgradeSharing(stream);

      end(context, track);
      context.conference.becomeReady(false);
      expect(context.conference.startScreenSharing).not.toHaveBeenCalled();
      expect(track.clones[0].readyState).toBe('ended');
    });

    it('says it could not be shared when the conference\'s share fails, and the conference goes on', async() => {
      const {stream} = shareScreen();
      const context = await upgradeSharing(stream);
      context.conference.startScreenSharing.mockRejectedValue(new Error('presentation join failed'));

      context.conference.becomeReady(false);
      await vi.waitFor(() => expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'ConferenceCall.Media.ScreenError'}));
      expect(context.conference.hangUp).not.toHaveBeenCalled();
    });

    it('is not touched when the upgrade fails: the 1-on-1 goes on sharing it', async() => {
      const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
      const {track, stream} = shareScreen();
      instance.screenCaptureStream = stream;
      mocks.startConference.mockRejectedValue({type: 'GROUPCALL_CREATE_FAILED'});

      await expect(controller.upgradeToConference(instance as any)).rejects.toEqual({type: 'GROUPCALL_CREATE_FAILED'});
      expect(track.clones).toEqual([]);
      expect(track.stop).not.toHaveBeenCalled();
      expect(instance.connectionState).toBe(CALL_STATE.CONNECTED);
    });
  });

  describe('the screen the user shares goes on when the other side hands the call over', () => {
    it('into the conference joined', async() => {
      const {instance} = createMigrationHarness({connected: true, muted: false, video: false});
      const {track, stream} = shareScreen();
      instance.screenCaptureStream = stream;
      const theirs = createConference('https://t.me/call/conference-slug');
      mocks.joinConference.mockResolvedValue(theirs);

      await dispatchMigration();

      expect(theirs.startScreenSharing).not.toHaveBeenCalled();
      theirs.becomeReady(false);
      expect(theirs.startScreenSharing).toHaveBeenCalledTimes(1);
      expect(theirs.startScreenSharing.mock.calls[0][0].getVideoTracks()).toEqual(track.clones);
    });

    it('nowhere once the conference shown is left while its join stalls: its capture stops then', async() => {
      const {instance} = createMigrationHarness({connected: true, muted: false, video: false});
      const {track, stream} = shareScreen();
      instance.screenCaptureStream = stream;
      const theirs = createConference('https://t.me/call/conference-slug');
      // * the join publishes the conference, then never finishes negotiating
      mocks.joinConference.mockImplementation((opts: any) => {
        opts.onPublished(theirs);
        return new Promise(() => {});
      });

      void dispatchMigration();
      await vi.waitFor(() => expect(mocks.joinConference).toHaveBeenCalledTimes(1));

      expect(track.clones).toHaveLength(1);
      expect(track.clones[0].readyState).toBe('live');
      theirs.leave();
      expect(track.clones[0].readyState).toBe('ended');
      expect(theirs.startScreenSharing).not.toHaveBeenCalled();
    });

    it('nowhere when the join fails: its capture stops', async() => {
      const {instance} = createMigrationHarness({connected: true, muted: false, video: false});
      const {track, stream} = shareScreen();
      instance.screenCaptureStream = stream;
      mocks.joinConference.mockRejectedValue({type: 'GROUPCALL_JOIN_FAILED'});

      await dispatchMigration();

      expect(track.clones).toHaveLength(1);
      expect(track.clones[0].readyState).toBe('ended');
    });
  });

  it('keeps the 1-on-1\'s account held until the hand-off settles, then lets it go', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    instance.accountNumber = 1;
    const rpc = deferred<void>();
    instance.hangUp = async(...args: unknown[]) => {
      instance.hangUpCalls.push(args);
      instance.connectionState = CALL_STATE.CLOSED;
      instance.dispatch('state', instance.connectionState);
      await rpc.promise;
    };
    mocks.startConference.mockResolvedValue(createConference());

    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(instance.hangUpCalls).toHaveLength(1));
    // * a competing migration's discard is still taken from the call's account, not from the one the tab shows
    const discard = [{_: 'phoneCallDiscarded', id: 'p2p-call'}];
    expect(takesCallEvent('call_update', discard, 1)).toBe(true);
    expect(takesCallEvent('call_update', discard, 2)).toBe(false);

    rpc.resolve();
    await upgrade;
    expect(takesCallEvent('call_update', discard, 2)).toBeUndefined();
  });

  it('discards nothing and leaves the 1-on-1 going when the conference closed while its link was pending', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    const conference = createConference(null);
    mocks.startConference.mockResolvedValue(conference);
    const exported = deferred<string>();
    instance.managers = {appGroupCallsManager: {exportGroupCallInvite: vi.fn(() => exported.promise)}};

    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(instance.managers.appGroupCallsManager.exportGroupCallInvite).toHaveBeenCalled());
    conference.isClosing = true;
    exported.resolve('https://t.me/call/late-slug');

    await expect(upgrade).rejects.toThrow('CONFERENCE_CLOSED');
    expect(instance.hangUpCalls).toEqual([]);
    expect(mocks.publishGroupCall).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
  });

  it('leaves the 1-on-1 going when the conference cannot be started', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    mocks.startConference.mockRejectedValue({type: 'GROUPCALL_CREATE_FAILED'});
    const migrationStates: string[] = [];
    controller.addEventListener('conferenceMigration', ({state}) => migrationStates.push(state));

    await expect(controller.upgradeToConference(instance as any)).rejects.toEqual({type: 'GROUPCALL_CREATE_FAILED'});

    expect(instance.hangUpCalls).toEqual([]);
    expect(instance.connectionState).toBe(CALL_STATE.CONNECTED);
    expect(mocks.discardCall).not.toHaveBeenCalled();
    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
    expect(migrationStates).toEqual([]);

    // * and can be asked for again
    mocks.startConference.mockResolvedValue(createConference());
    await controller.upgradeToConference(instance as any);
    expect(mocks.startConference).toHaveBeenCalledTimes(2);
  });

  it('makes one conference of two presses', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: true, video: false});
    const started = deferred<any>();
    mocks.startConference.mockReturnValue(started.promise);

    const first = controller.upgradeToConference(instance as any);
    const second = controller.upgradeToConference(instance as any);
    started.resolve(createConference());

    expect(await second).toBe(await first);
    expect(mocks.startConference).toHaveBeenCalledTimes(1);
    expect(mocks.runTransition).toHaveBeenCalledTimes(1);
    expect(instance.hangUpCalls).toHaveLength(1);
  });

  it('starts nothing for a call that is not up yet', async() => {
    const {controller, instance} = createMigrationHarness({connected: false, muted: true, video: false});

    await expect(controller.upgradeToConference(instance as any)).rejects.toThrow('CALL_NOT_ESTABLISHED');
    expect(mocks.startConference).not.toHaveBeenCalled();
    expect(instance.hangUpCalls).toEqual([]);
  });

  it.each([
    {by: 'the user hanging up', close: (instance: InstanceType<typeof mocks.FakeCallInstance>) => instance.hangUp('phoneCallDiscardReasonHangup')},
    {by: 'the other side', close: () => mocks.rootScope.dispatchEvent('call_update', {
      _: 'phoneCallDiscarded',
      id: 'p2p-call',
      reason: {_: 'phoneCallDiscardReasonHangup'}
    })}
  ])('abandons the hidden start at once when the call is ended by $by while the conference is being made', async({close}) => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    const transitions = createSerializedQueue();
    mocks.runTransition.mockImplementation((callback: () => Promise<any>) => transitions.enqueue(callback));
    const started = deferred<any>();
    mocks.startConference.mockReturnValue(started.promise);
    const migrationStates: string[] = [];
    controller.addEventListener('conferenceMigration', ({state}) => migrationStates.push(state));

    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(mocks.startConference).toHaveBeenCalledTimes(1));
    const {signal} = mocks.startConference.mock.lastCall[0] as {signal: AbortSignal};
    expect(signal.aborted).toBe(false);
    await close(instance);

    // * the start is told to stop its capture there and then, and the upgrade does not wait for it
    expect(signal.aborted).toBe(true);
    await expect(upgrade).rejects.toThrow('CALL_ENDED');
    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.publishGroupCall).not.toHaveBeenCalled();
    expect(migrationStates).toEqual([]);
    expect(instance.hangUpCalls.some(([reason]) => (reason as {_: string})?._ === MIGRATE)).toBe(false);
    // * the next call transition goes ahead while the start is still pending
    await expect(transitions.enqueue(async() => 'next')).resolves.toBe('next');

    // * a conference the start makes all the same goes at once
    const conference = createConference();
    started.resolve(conference);
    await vi.waitFor(() => expect(conference.hangUp).toHaveBeenCalledWith(true));
    expect(conference.hangUp).toHaveBeenCalledTimes(1);
    expect(mocks.publishGroupCall).not.toHaveBeenCalled();
  });

  it('drops the new conference when the 1-on-1 ended while it was being made', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: true, video: false});
    const started = deferred<any>();
    mocks.startConference.mockReturnValue(started.promise);

    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(mocks.startConference).toHaveBeenCalledTimes(1));
    await instance.hangUp('phoneCallDiscardReasonHangup');
    const conference = createConference();
    started.resolve(conference);

    await expect(upgrade).rejects.toThrow('CALL_ENDED');
    expect(conference.hangUp).toHaveBeenCalledWith(true);
    // * never shown: the 1-on-1 stayed the call on screen throughout
    expect(mocks.publishGroupCall).not.toHaveBeenCalled();
    expect(instance.hangUpCalls).toEqual([['phoneCallDiscardReasonHangup']]);
  });

  it('ends silently as migrated when the start fails after the other side\'s migration was recorded', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    const transitions = createSerializedQueue();
    mocks.runTransition.mockImplementation((callback: () => Promise<any>) => transitions.enqueue(callback));
    const started = deferred<any>();
    mocks.startConference.mockReturnValue(started.promise);

    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(mocks.startConference).toHaveBeenCalledTimes(1));
    const migration = dispatchMigration();
    await Promise.resolve();

    started.reject({type: 'GROUPCALL_CREATE_FAILED'});

    await expect(upgrade).rejects.toThrow('CALL_MIGRATED');
    await migration;
    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.joinConference).toHaveBeenCalledTimes(1);
    expect(mocks.joinConference).toHaveBeenCalledWith(expect.objectContaining({
      input: {_: 'inputGroupCallSlug', slug: 'conference-slug'}
    }));
  });

  it('gives way to the other side\'s migration seen while the conference was being made', async() => {
    const {controller, instance} = createMigrationHarness({connected: true, muted: false, video: false});
    // the transitions run one after another, as the coordinator runs them
    const transitions = createSerializedQueue();
    mocks.runTransition.mockImplementation((callback: () => Promise<any>) => transitions.enqueue(callback));
    const started = deferred<any>();
    mocks.startConference.mockReturnValue(started.promise);
    const migrationStates: string[] = [];
    controller.addEventListener('conferenceMigration', ({state}) => migrationStates.push(state));

    const upgrade = controller.upgradeToConference(instance as any);
    await vi.waitFor(() => expect(mocks.startConference).toHaveBeenCalledTimes(1));
    const migration = dispatchMigration();
    await Promise.resolve();
    // * waits behind the upgrade
    expect(mocks.joinConference).not.toHaveBeenCalled();

    const conference = createConference();
    started.resolve(conference);

    // * ours is dropped, without a word: the other side's conference takes over
    await expect(upgrade).rejects.toThrow('CALL_MIGRATED');
    await migration;
    expect(conference.hangUp).toHaveBeenCalledWith(true);
    expect(mocks.publishGroupCall).not.toHaveBeenCalled();
    expect(mocks.toastNew).not.toHaveBeenCalled();
    // * the 1-on-1 is not ended with our slug: only the migration closes it
    expect(instance.hangUpCalls).toEqual([[undefined, true]]);
    expect(mocks.joinConference).toHaveBeenCalledTimes(1);
    expect(mocks.joinConference).toHaveBeenCalledWith(expect.objectContaining({
      input: {_: 'inputGroupCallSlug', slug: 'conference-slug'}
    }));
    expect(migrationStates).toEqual(['started', 'completed']);
  });
});
