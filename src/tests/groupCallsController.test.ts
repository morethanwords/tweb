// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  createMainStreamManager: vi.fn(async() => ({stop: vi.fn()})),
  hosts: [] as any[],
  createKeyError: undefined as Error | undefined
}));

vi.mock('@components/groupCall/getAudioAsset', () => ({
  default: () => ({
    createAudio: vi.fn(),
    play: vi.fn(),
    stop: vi.fn(),
    playWithTimeout: vi.fn(),
    cancelDelayedPlay: vi.fn()
  })
}));

vi.mock('@components/toast', () => ({toastNew: vi.fn()}));

vi.mock('@environment/userAgent', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@environment/userAgent')>();
  return {...actual, IS_CHROMIUM: true};
});

// Replace the e2e worker with a no-op host so `new EncryptWorkerHost()` doesn't
// spawn a real Web Worker (which jsdom can't run).
vi.mock('@lib/calls/e2e/encryptWorkerHost', () => {
  class EncryptWorkerHost {
    public createKey = vi.fn(async() => {
      if(mocks.createKeyError) throw mocks.createKeyError;
      return new Uint8Array(32).fill(0x2b);
    });
    public createZeroBlock = vi.fn(async() => new Uint8Array([1]));
    public createSelfAddBlock = vi.fn(async() => new Uint8Array([2]));
    public prepareRejoinBlock = vi.fn(async() => new Uint8Array([3]));
    public commitRejoinBlock = vi.fn(async() => {});
    public init = vi.fn(async() => {});
    public terminate = vi.fn(async() => {});

    constructor() {
      mocks.hosts.push(this);
    }
  }
  return {EncryptWorkerHost};
});

vi.mock('@lib/calls/helpers/createMainStreamManager', () => ({
  default: mocks.createMainStreamManager
}));

import type {InputGroupCall, Updates} from '@layer';
import deferredPromise from '@helpers/cancellablePromise';
import {hasCallInTab} from '@lib/calls/callAccount';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import groupCallsController, {GroupCallsController} from '@lib/calls/groupCallsController';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import {toastNew} from '@components/toast';
import rootScope from '@lib/rootScope';

describe('GroupCallsController.joinConference — InputGroupCall type guard', () => {
  const SENTINEL_MESSAGE = '__guard_passed_sentinel__';
  const SELF_USER_ID = BigInt(1234);
  const EXPECTED_CALL: InputGroupCall.inputGroupCall = {
    _: 'inputGroupCall',
    id: '700',
    access_hash: '701'
  };

  function installManagers(opts: {
    chainBlocksImpl?: (input: InputGroupCall, sub: number, offset: number, limit: number) => Promise<unknown>;
    processUpdateMessageImpl?: (updates: unknown) => MaybePromise<void>;
  }) {
    const appCallsManagerMock = {
      getGroupCallChainBlocks: opts.chainBlocksImpl ?? (async() => {
        throw new Error(SENTINEL_MESSAGE);
      })
    };
    const apiUpdatesManagerMock = {
      processUpdateMessage: opts.processUpdateMessageImpl ?? (() => {})
    };

    Object.assign(groupCallsController as any, {
      managers: {
        appCallsManager: appCallsManagerMock,
        apiUpdatesManager: apiUpdatesManagerMock
      },
      log: Object.assign(() => {}, {warn: () => {}, error: () => {}, info: () => {}, debug: () => {}}),
      audioAsset: {
        createAudio: () => {},
        play: () => {},
        stop: () => {},
        playWithTimeout: () => {},
        cancelDelayedPlay: () => {}
      }
    });
  }

  function fetchLastConferenceBlock(...args: unknown[]) {
    const controller = groupCallsController as any;
    return controller.fetchLastConferenceBlock(controller.managers, ...args);
  }

  beforeEach(() => {
    mocks.hosts.length = 0;
    mocks.createKeyError = undefined;
    installManagers({});
  });

  it('accepts inputGroupCall(id, access_hash) — guard does not throw', async() => {
    const input: InputGroupCall = {_: 'inputGroupCall', id: '777', access_hash: '888'};
    await expect(
      groupCallsController.joinConference({input, selfUserId: SELF_USER_ID})
    ).rejects.toThrow(SENTINEL_MESSAGE);
  });

  it('accepts inputGroupCallSlug — guard does not throw', async() => {
    const input: InputGroupCall = {_: 'inputGroupCallSlug', slug: 'invite-link-slug'};
    await expect(
      groupCallsController.joinConference({
        input,
        expectedCanonicalInput: EXPECTED_CALL,
        selfUserId: SELF_USER_ID
      })
    ).rejects.toThrow(SENTINEL_MESSAGE);
  });

  it('accepts inputGroupCallInviteMessage — guard does not throw', async() => {
    const input: InputGroupCall = {_: 'inputGroupCallInviteMessage', msg_id: 555};
    await expect(
      groupCallsController.joinConference({
        input,
        expectedCanonicalInput: EXPECTED_CALL,
        selfUserId: SELF_USER_ID
      })
    ).rejects.toThrow(SENTINEL_MESSAGE);
  });

  it('rejects a non-canonical authorization without a preview identity', async() => {
    const input: InputGroupCall = {_: 'inputGroupCallSlug', slug: 'invite-link-slug'};
    await expect(
      groupCallsController.joinConference({input, selfUserId: SELF_USER_ID})
    ).rejects.toThrow(/requires an expected canonical identity/);
  });

  it('rejects any other tag with an informative error', async() => {
    const bogusInput = {_: 'inputGroupCallBogus', whatever: 1} as any;
    await expect(
      groupCallsController.joinConference({input: bogusInput, selfUserId: SELF_USER_ID})
    ).rejects.toThrow(/unsupported call ref kind/);

    await expect(
      groupCallsController.joinConference({input: bogusInput, selfUserId: SELF_USER_ID})
    ).rejects.toThrow(/inputGroupCallBogus/);
  });

  it('passes the input through to getGroupCallChainBlocks unchanged', async() => {
    const seen: InputGroupCall[] = [];
    installManagers({
      chainBlocksImpl: async(input: InputGroupCall) => {
        seen.push(input);
        throw new Error(SENTINEL_MESSAGE);
      }
    });

    const slugInput: InputGroupCall = {_: 'inputGroupCallSlug', slug: 'test-slug'};
    await expect(
      groupCallsController.joinConference({
        input: slugInput,
        expectedCanonicalInput: EXPECTED_CALL,
        selfUserId: SELF_USER_ID
      })
    ).rejects.toThrow(SENTINEL_MESSAGE);

    expect(seen.length).toBe(1);
    expect(seen[0]).toEqual(slugInput);
  });

  it('rejects a foreign chain update instead of treating it as the requested tip', async() => {
    const input: InputGroupCall = {_: 'inputGroupCall', id: '700', access_hash: '701'};
    installManagers({
      chainBlocksImpl: async() => ({
        _: 'updates',
        updates: [{
          _: 'updateGroupCallChainBlocks',
          call: {_: 'inputGroupCall', id: '999', access_hash: '1000'},
          sub_chain_id: 0,
          blocks: [new Uint8Array([1])],
          next_offset: 1
        }],
        users: [],
        chats: [],
        date: 0,
        seq: 0
      } satisfies Updates.updates)
    });

    await expect(fetchLastConferenceBlock(input))
    .rejects.toThrow(/matching block update/);
  });

  it('accepts one canonical resolution for a slug and validates its cursor', async() => {
    const input: InputGroupCall = {_: 'inputGroupCallSlug', slug: 'invite'};
    const canonical: InputGroupCall.inputGroupCall = {
      _: 'inputGroupCall',
      id: '700',
      access_hash: '701'
    };
    installManagers({
      chainBlocksImpl: async() => ({
        _: 'updatesCombined',
        updates: [
          {
            _: 'updateGroupCall',
            pFlags: {},
            call: {
              _: 'groupCall',
              pFlags: {conference: true},
              id: canonical.id,
              access_hash: canonical.access_hash,
              participants_count: 1,
              unmuted_video_limit: 0,
              version: 1
            }
          },
          {
            _: 'updateGroupCallChainBlocks',
            call: canonical,
            sub_chain_id: 0,
            blocks: [new Uint8Array([5])],
            next_offset: 3
          }
        ],
        users: [],
        chats: [],
        date: 0,
        seq_start: 0,
        seq: 0
      } satisfies Updates.updatesCombined)
    });

    await expect(fetchLastConferenceBlock(input, canonical)).resolves.toEqual({
      block: new Uint8Array([5]),
      nextOffset: 3
    });
  });

  it('waits for update processing before publishing the initial chain tip', async() => {
    let finishProcessing!: () => void;
    const processing = new Promise<void>((resolve) => {
      finishProcessing = resolve;
    });
    installManagers({
      processUpdateMessageImpl: () => processing,
      chainBlocksImpl: async() => ({
        _: 'updateShort',
        update: {
          _: 'updateGroupCallChainBlocks',
          call: EXPECTED_CALL,
          sub_chain_id: 0,
          blocks: [new Uint8Array([9])],
          next_offset: 1
        },
        date: 0
      } satisfies Updates.updateShort)
    });

    let settled = false;
    const result = fetchLastConferenceBlock(EXPECTED_CALL).then((value: unknown) => {
      settled = true;
      return value;
    });
    await Promise.resolve();
    expect(settled).toBe(false);

    finishProcessing();
    await expect(result).resolves.toEqual({
      block: new Uint8Array([9]),
      nextOffset: 1
    });
  });

  it('rejects a chain cursor smaller than the returned block batch', async() => {
    const input: InputGroupCall = {_: 'inputGroupCall', id: '700', access_hash: '701'};
    installManagers({
      chainBlocksImpl: async() => ({
        _: 'updates',
        updates: [{
          _: 'updateGroupCallChainBlocks',
          call: input,
          sub_chain_id: 0,
          blocks: [new Uint8Array([1]), new Uint8Array([2])],
          next_offset: 1
        }],
        users: [],
        chats: [],
        date: 0,
        seq: 0
      } satisfies Updates.updates)
    });

    await expect(fetchLastConferenceBlock(input))
    .rejects.toThrow(/invalid next_offset/);
  });

  it('observes initial legacy roster failure without rejecting an accepted join', async() => {
    let rejectRoster!: (reason: unknown) => void;
    const roster = new Promise<Map<PeerId, any>>((_resolve, reject) => {
      rejectRoster = reject;
    });
    const fakeCall = {
      connections: {main: {streamManager: {}}},
      onParticipantUpdate: vi.fn(),
      participants: roster,
      state: GROUP_CALL_STATE.MUTED
    };
    const join = vi.spyOn(groupCallsController as any, 'joinGroupCallInternal').mockResolvedValue(undefined);
    const warn = vi.fn();
    (groupCallsController as any).currentGroupCall = fakeCall;
    (groupCallsController as any).log.warn = warn;

    try {
      await expect(groupCallsController.joinGroupCall(1 as ChatId, 'call-id' as any, true, false))
      .resolves.toBeUndefined();
      const rosterError = new Error('initial roster proxy failed');
      rejectRoster(rosterError);
      await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(
        'initial group call participant hydration failed',
        rosterError
      ));
    } finally {
      join.mockRestore();
      (groupCallsController as any).currentGroupCall = undefined;
    }
  });
});

describe('GroupCallsController — leave on tab close', () => {
  const ACCEPTED: InputGroupCall = {_: 'inputGroupCall', id: '700', access_hash: '701'};
  const CACHED: InputGroupCall = {_: 'inputGroupCall', id: '800', access_hash: '801'};

  const appGroupCallsManager = {
    leaveGroupCall: vi.fn(async() => {}),
    discardGroupCall: vi.fn(async() => {})
  };
  let controller: GroupCallsController;

  // Reuse the controller because construct registers a pagehide listener that survives the test.
  beforeAll(() => {
    controller = new GroupCallsController();
    controller.construct({appGroupCallsManager} as any);
  });

  afterEach(() => {
    (controller as any).currentGroupCall = undefined;
    appGroupCallsManager.leaveGroupCall.mockClear();
    appGroupCallsManager.discardGroupCall.mockClear();
  });

  function instanceWith(main?: Record<string, unknown>, cachedInput: InputGroupCall | null = CACHED) {
    return {
      managers: {appGroupCallsManager},
      connections: main ? {main} : {},
      toInputGroupCall: vi.fn(() => cachedInput ?? undefined),
      hangUp: vi.fn(async() => {}),
      cleanup: vi.fn()
    };
  }

  function pagehide() {
    window.dispatchEvent(new Event('pagehide'));
  }

  it('posts one leave for the accepted call reference and our audio source', () => {
    const instance = instanceWith({acceptedCallInput: ACCEPTED, sources: {audio: {source: 777}}});
    (controller as any).currentGroupCall = instance;

    pagehide();

    expect(appGroupCallsManager.leaveGroupCall).toHaveBeenCalledTimes(1);
    expect(appGroupCallsManager.leaveGroupCall).toHaveBeenCalledWith(ACCEPTED, 777);
    expect(instance.hangUp).not.toHaveBeenCalled();
    expect(instance.cleanup).not.toHaveBeenCalled();
    expect(appGroupCallsManager.discardGroupCall).not.toHaveBeenCalled();
  });

  it('falls back to the cached call identity for a legacy voice chat', () => {
    (controller as any).currentGroupCall = instanceWith({sources: {audio: {source: 5}}});

    pagehide();

    expect(appGroupCallsManager.leaveGroupCall).toHaveBeenCalledWith(CACHED, 5);
  });

  it('sends source 0 while no audio source has been allocated', () => {
    (controller as any).currentGroupCall = instanceWith();

    pagehide();

    expect(appGroupCallsManager.leaveGroupCall).toHaveBeenCalledWith(CACHED, 0);
  });

  it('does nothing without a current call', () => {
    pagehide();

    expect(appGroupCallsManager.leaveGroupCall).not.toHaveBeenCalled();
  });

  it('does nothing for a call whose identity is not known yet', () => {
    (controller as any).currentGroupCall = instanceWith(undefined, null);

    pagehide();

    expect(appGroupCallsManager.leaveGroupCall).not.toHaveBeenCalled();
  });

  it('swallows a rejected leave — the page is going away either way', async() => {
    appGroupCallsManager.leaveGroupCall.mockRejectedValueOnce(new Error('GROUPCALL_JOIN_MISSING'));
    (controller as any).currentGroupCall = instanceWith({acceptedCallInput: ACCEPTED, sources: {}});

    pagehide();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(appGroupCallsManager.leaveGroupCall).toHaveBeenCalledTimes(1);
  });
});

describe('GroupCallsController — legacy rejoin and join-as', () => {
  const INPUT = {_: 'inputGroupCall' as const, id: '900', access_hash: '901'};

  class FakeConnection extends EventTarget {
    public connectionState: RTCPeerConnectionState = 'connected';
    public iceConnectionState: RTCIceConnectionState = 'connected';
    public close = vi.fn();

    public set(ice: RTCIceConnectionState, connection: RTCPeerConnectionState = ice === 'completed' ? 'connected' : ice as RTCPeerConnectionState) {
      this.iceConnectionState = ice;
      this.connectionState = connection;
      this.dispatchEvent(new Event('iceconnectionstatechange'));
      this.dispatchEvent(new Event('connectionstatechange'));
    }
  }

  function makeConnectionInstance(source: number, connection = new FakeConnection()) {
    const connectionInstance: any = {
      connection,
      streamManager: {id: 'capture'},
      sources: {audio: {source}},
      createPeerConnection: vi.fn(() => connection),
      createDescription: vi.fn(),
      createDataChannel: vi.fn(),
      appendStreamToConference: vi.fn(async() => {}),
      requestNegotiation: vi.fn(async() => {}),
      closeConnection: vi.fn(),
      closeConnectionAndStream: vi.fn()
    };
    return connectionInstance;
  }

  let lastManagers: any;

  function makeLegacyInstance() {
    const main = makeConnectionInstance(777);
    const created: any[] = [];
    const listeners = new Map<string, Array<(payload: any) => void>>();
    const instance: any = {
      managers: lastManagers,
      id: INPUT.id,
      chatId: 99,
      joined: true,
      isMuted: false,
      isSharingVideo: true,
      connections: {main},
      participants: Promise.resolve(new Map([
        [1, {pFlags: {self: true}}],
        [2, {pFlags: {}, source: 2}]
      ])),
      isClosing: false,
      isConference: false,
      get state() {
        return GROUP_CALL_STATE.CONNECTING;
      },
      toInputGroupCall: () => INPUT,
      hangUp: vi.fn(async() => {}),
      onParticipantUpdate: vi.fn(),
      onTrack: vi.fn(),
      reportMediaTransportStall: vi.fn(),
      beginMainRejoin: vi.fn(),
      finishMainRejoin: vi.fn(async() => {}),
      setupOpusDred: vi.fn(async() => {}),
      dispatchEvent: vi.fn(),
      addEventListener: vi.fn((event: string, listener: (payload: any) => void) => {
        listeners.set(event, [...(listeners.get(event) || []), listener]);
      }),
      removeEventListener: vi.fn((event: string, listener: (payload: any) => void) => {
        listeners.set(event, (listeners.get(event) || []).filter((l) => l !== listener));
      }),
      prepareMainConnectionRejoin: vi.fn(function(this: any) {
        return this.connections.main;
      }),
      createConnectionInstance: vi.fn(function(this: any, {options}: any) {
        const connectionInstance = makeConnectionInstance(1000 + created.length);
        connectionInstance.connection.set('new', 'new');
        connectionInstance.options = options;
        created.push(connectionInstance);
        this.connections.main = connectionInstance;
        return connectionInstance;
      })
    };
    return {instance, main, created, listeners};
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
      getGroupCallParticipants: vi.fn(async() => ({participants: [] as any[], isEnd: true})),
      checkGroupCall: vi.fn(async(): Promise<number[]> => [777])
    };
    const log = Object.assign(vi.fn(), {
      warn: vi.fn(),
      error: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
      bindPrefix: () => Object.assign(vi.fn(), {warn: vi.fn(), error: vi.fn()})
    });
    const controller = new GroupCallsController();
    lastManagers = {appGroupCallsManager};
    Object.assign(controller as any, {audioAsset, log, managers: lastManagers});
    return {controller, appGroupCallsManager, log, audioAsset};
  }

  async function flush() {
    for(let i = 0; i < 6; ++i) await Promise.resolve();
  }

  describe('legacy group call transport recovery', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('rebuilds the main connection in place when ICE fails, keeping the capture and the call', async() => {
      const {controller, appGroupCallsManager} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      instance.connections.presentation = {id: 'screen'};
      controller.setCurrentGroupCall(instance);
      (controller as any).startTransportLiveness(instance);

      main.connection.set('failed');
      await flush();

      expect(instance.hangUp).not.toHaveBeenCalled();
      expect(instance.prepareMainConnectionRejoin).toHaveBeenCalledTimes(1);
      expect(created).toHaveLength(1);
      const replacement = created[0];
      expect(instance.createConnectionInstance).toHaveBeenCalledWith(expect.objectContaining({
        streamManager: main.streamManager,
        options: expect.objectContaining({type: 'main', isMuted: false, joinVideo: true, rejoin: true})
      }));
      expect(main.closeConnection).toHaveBeenCalledTimes(1);
      expect(main.closeConnectionAndStream).not.toHaveBeenCalled();
      expect(replacement.requestNegotiation).toHaveBeenCalledTimes(1);

      await flush();
      expect(instance.onParticipantUpdate).toHaveBeenCalledTimes(1);
      expect(instance.onParticipantUpdate).toHaveBeenCalledWith({pFlags: {}, source: 2});
      expect(appGroupCallsManager.getGroupCallParticipants).toHaveBeenCalledWith(INPUT.id);
      expect(instance.beginMainRejoin).toHaveBeenCalledTimes(1);
      expect(instance.finishMainRejoin).toHaveBeenCalledWith(true);
      expect(instance.beginMainRejoin.mock.invocationCallOrder[0])
      .toBeLessThan(replacement.requestNegotiation.mock.invocationCallOrder[0]);
      expect(instance.finishMainRejoin.mock.invocationCallOrder[0])
      .toBeGreaterThan(replacement.requestNegotiation.mock.invocationCallOrder[0]);
      expect(instance.dispatchEvent).toHaveBeenCalledWith('state', GROUP_CALL_STATE.CONNECTING);
    });

    it('rejoins when the connection stays disconnected past the grace period, not before', async() => {
      const {controller} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      controller.setCurrentGroupCall(instance);
      (controller as any).startTransportLiveness(instance);

      main.connection.set('disconnected');
      await vi.advanceTimersByTimeAsync(9000);
      main.connection.set('connected');
      await vi.advanceTimersByTimeAsync(20000);
      expect(created).toHaveLength(0);

      main.connection.set('disconnected');
      await vi.advanceTimersByTimeAsync(10000);
      expect(created).toHaveLength(1);
      expect(instance.hangUp).not.toHaveBeenCalled();
    });

    it('asks the server whether it still knows our source while reconnecting, and rejoins when it does not', async() => {
      const {controller, appGroupCallsManager} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      controller.setCurrentGroupCall(instance);
      (controller as any).startTransportLiveness(instance);

      main.connection.set('disconnected');
      await vi.advanceTimersByTimeAsync(4000);
      expect(appGroupCallsManager.checkGroupCall).toHaveBeenCalledWith(INPUT, [777]);
      expect(created).toHaveLength(0);

      appGroupCallsManager.checkGroupCall.mockResolvedValueOnce([]);
      await vi.advanceTimersByTimeAsync(4000);
      expect(appGroupCallsManager.checkGroupCall).toHaveBeenCalledTimes(2);
      expect(created).toHaveLength(1);
    });

    it('treats a failed check as inconclusive and never checks a connection that was not connected yet', async() => {
      const {controller, appGroupCallsManager} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      main.connection.set('checking', 'connecting');
      controller.setCurrentGroupCall(instance);
      (controller as any).startTransportLiveness(instance);
      await vi.advanceTimersByTimeAsync(5000);
      expect(appGroupCallsManager.checkGroupCall).not.toHaveBeenCalled();

      main.connection.set('connected');
      appGroupCallsManager.checkGroupCall.mockRejectedValue(new Error('no method'));
      main.connection.set('disconnected');
      await vi.advanceTimersByTimeAsync(4000);
      expect(appGroupCallsManager.checkGroupCall).toHaveBeenCalledTimes(1);
      expect(created).toHaveLength(0);
    });

    it('gives up after the rejoin budget and leaves the call', async() => {
      const {controller, log} = makeController();
      const {instance, main} = makeLegacyInstance();
      instance.createConnectionInstance.mockImplementation(() => {
        throw new Error('join rejected');
      });
      controller.setCurrentGroupCall(instance);
      (controller as any).startTransportLiveness(instance);
      vi.mocked(toastNew).mockClear();

      main.connection.set('failed');
      await vi.advanceTimersByTimeAsync(10000);

      expect(instance.createConnectionInstance).toHaveBeenCalledTimes(3);
      expect(instance.hangUp).toHaveBeenCalledTimes(1);
      expect(log.error).toHaveBeenCalledWith('group call transport did not recover — leaving', expect.anything());
      expect(vi.mocked(toastNew).mock.calls).toEqual([[{langPackKey: 'Error.AnError'}]]);
    });

    it('resets the budget once a rebuilt transport connects', async() => {
      const {controller} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      controller.setCurrentGroupCall(instance);
      (controller as any).startTransportLiveness(instance);

      main.connection.set('failed');
      await flush();
      expect(created).toHaveLength(1);
      expect((controller as any).groupCallRejoinAttempts.get(instance)).toBe(1);

      created[0].connection.set('connected');
      expect((controller as any).groupCallRejoinAttempts.get(instance)).toBeUndefined();

      main.connection.set('failed');
      await flush();
      expect(created).toHaveLength(1);
      created[0].connection.set('failed');
      await flush();
      expect(created).toHaveLength(2);
      expect(instance.hangUp).not.toHaveBeenCalled();
    });

    it('runs one rejoin for overlapping failure signals', async() => {
      const {controller} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      let resolveNegotiation!: () => void;
      instance.createConnectionInstance.mockImplementationOnce(function(this: any, {options}: any) {
        const connectionInstance = makeConnectionInstance(2000);
        connectionInstance.connection.set('new', 'new');
        connectionInstance.options = options;
        connectionInstance.requestNegotiation = vi.fn(() => new Promise<void>((resolve) => resolveNegotiation = resolve));
        created.push(connectionInstance);
        this.connections.main = connectionInstance;
        return connectionInstance;
      });
      controller.setCurrentGroupCall(instance);
      (controller as any).startTransportLiveness(instance);

      main.connection.set('failed');
      await flush();
      void (controller as any).recoverGroupCall(instance, 'renegotiation-failed');
      await flush();
      expect(created).toHaveLength(1);
      resolveNegotiation();
      await flush();
      expect(created).toHaveLength(1);
    });

    it('routes a requested rejoin through the same deduplicated, budgeted path', async() => {
      const {controller} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      let resolveNegotiation!: () => void;
      instance.createConnectionInstance.mockImplementationOnce(function(this: any, {options}: any) {
        const connectionInstance = makeConnectionInstance(3000);
        connectionInstance.connection.set('new', 'new');
        connectionInstance.options = options;
        connectionInstance.requestNegotiation = vi.fn(() => new Promise<void>((resolve) => resolveNegotiation = resolve));
        created.push(connectionInstance);
        this.connections.main = connectionInstance;
        return connectionInstance;
      });
      controller.setCurrentGroupCall(instance);
      (controller as any).startTransportLiveness(instance);

      const requested = controller.joinGroupCall(99 as ChatId, INPUT.id as any, true, true);
      await flush();
      main.connection.set('failed');
      await flush();
      expect(created).toHaveLength(1);
      expect((controller as any).groupCallRejoinAttempts.get(instance)).toBe(1);

      resolveNegotiation();
      await expect(requested).resolves.toBeUndefined();
      expect(created).toHaveLength(1);
      await expect(controller.joinGroupCall(99 as ChatId, 'another-call' as any, true, true))
      .rejects.toThrow('No current group call to rejoin');
    });

    it('shows the call as connecting from the moment the old transport is swapped out', async() => {
      const {controller} = makeController();
      const {instance, main} = makeLegacyInstance();
      controller.setCurrentGroupCall(instance);
      let dispatchedAtSwap: unknown[] | undefined;
      instance.createConnectionInstance.mockImplementationOnce(function(this: any, {options}: any) {
        const connectionInstance = makeConnectionInstance(4000);
        connectionInstance.options = options;
        this.connections.main = connectionInstance;
        dispatchedAtSwap = instance.dispatchEvent.mock.calls.slice();
        return connectionInstance;
      });

      void controller.joinGroupCall(99 as ChatId, INPUT.id as any, true, true);
      await flush();

      expect(main.connection.iceConnectionState).toBe('connected');
      expect(dispatchedAtSwap).toEqual([]);
      expect(instance.dispatchEvent.mock.calls[0]).toEqual(['state', GROUP_CALL_STATE.CONNECTING]);
    });

    it('stops before the connect tone and the join when the call is hung up while connecting', async() => {
      const {controller, audioAsset} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      let resolveAppend!: () => void;
      instance.createConnectionInstance.mockImplementationOnce(function(this: any, {options}: any) {
        const connectionInstance = makeConnectionInstance(5000);
        connectionInstance.options = options;
        connectionInstance.appendStreamToConference = vi.fn(() => new Promise<void>((resolve) => resolveAppend = resolve));
        created.push(connectionInstance);
        this.connections.main = connectionInstance;
        return connectionInstance;
      });
      controller.setCurrentGroupCall(instance);
      (controller as any).startTransportLiveness(instance);

      main.connection.set('failed');
      await flush();
      expect(created).toHaveLength(1);
      audioAsset.playWithTimeout.mockClear();

      instance.isClosing = true;
      resolveAppend();
      await vi.advanceTimersByTimeAsync(10000);

      expect(audioAsset.playWithTimeout).not.toHaveBeenCalled();
      expect(created[0].requestNegotiation).not.toHaveBeenCalled();
      expect(created).toHaveLength(1);
    });

    it('rebuilds a conference asked to rejoin as a conference, never as a legacy call', async() => {
      const {controller} = makeController();
      const {instance} = makeLegacyInstance();
      instance.isConference = true;
      controller.setCurrentGroupCall(instance);
      const recoverConference = vi.spyOn(controller as any, 'recoverConference').mockResolvedValue(undefined);

      await controller.joinGroupCall(99 as ChatId, INPUT.id as any, true, true);

      expect(recoverConference).toHaveBeenCalledWith(instance, 'requested');
      expect(instance.prepareMainConnectionRejoin).not.toHaveBeenCalled();
    });

    it('drops its listeners once the connection it watched is replaced', async() => {
      const {controller} = makeController();
      const {instance, main, created, listeners} = makeLegacyInstance();
      const removed = vi.spyOn(main.connection, 'removeEventListener');
      controller.setCurrentGroupCall(instance);
      (controller as any).startTransportLiveness(instance);
      expect(listeners.get('state')).toHaveLength(1);

      main.connection.set('failed');
      await flush();
      expect(created).toHaveLength(1);

      expect(removed.mock.calls.map(([event]) => event).sort()).toEqual(['connectionstatechange', 'iceconnectionstatechange']);
      expect(listeners.get('state')).toHaveLength(1);
    });

    it('joins again as the channel picked in "Display me as...", once, keeping the capture', async() => {
      const {controller} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      instance.myId = 1;
      main.options = {type: 'main'};
      controller.setCurrentGroupCall(instance);
      const channel = (-5000).toPeerId();

      await controller.changeGroupCallJoinAs(instance, channel);

      expect(instance.joinAsPeerId).toBe(channel);
      expect(created).toHaveLength(1);
      expect(instance.createConnectionInstance).toHaveBeenCalledWith(expect.objectContaining({
        streamManager: main.streamManager,
        options: expect.objectContaining({type: 'main', joinAs: channel, joinVideo: true, rejoin: true})
      }));

      await controller.changeGroupCallJoinAs(instance, channel);
      expect(created).toHaveLength(1);

      await controller.changeGroupCallJoinAs(instance, 1 as PeerId);
      expect(instance.joinAsPeerId).toBeUndefined();
      expect(created).toHaveLength(2);
      expect(created[1].options.joinAs).toBeUndefined();
    });

    it('joins again with a link\'s speaker invite while an admin keeps us muted, and never otherwise', async() => {
      const {controller} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      main.options = {type: 'main'};
      controller.setCurrentGroupCall(instance);

      instance.participant = {pFlags: {muted: true, can_self_unmute: true}};
      await controller.rejoinWithInviteHash(instance, 'speaker');
      expect(created).toHaveLength(0);
      expect(instance.inviteHash).toBeUndefined();

      instance.participant = {pFlags: {muted: true}};
      await controller.rejoinWithInviteHash(instance, undefined as unknown as string);
      expect(created).toHaveLength(0);

      await controller.rejoinWithInviteHash(instance, 'speaker');
      expect(instance.inviteHash).toBe('speaker');
      expect(created).toHaveLength(1);
      expect(instance.createConnectionInstance).toHaveBeenCalledWith(expect.objectContaining({
        streamManager: main.streamManager,
        options: expect.objectContaining({type: 'main', inviteHash: 'speaker', rejoin: true})
      }));

      await controller.joinGroupCall(99 as ChatId, INPUT.id, false, true);
      expect(created).toHaveLength(2);
      expect(created[1].options.inviteHash).toBe('speaker');

      await controller.rejoinWithInviteHash(instance, 'speaker');
      expect(created).toHaveLength(3);
      expect(created[2].options.inviteHash).toBe('speaker');
    });

    it('asks nothing more of a link\'s speaker invite that a rejoin under way goes out with', async() => {
      const {controller} = makeController();
      const {instance, main, created} = makeLegacyInstance();
      main.options = {type: 'main'};
      instance.participant = {pFlags: {muted: true}};
      controller.setCurrentGroupCall(instance);

      const first = controller.rejoinWithInviteHash(instance, 'speaker');
      const second = controller.rejoinWithInviteHash(instance, 'speaker');
      await Promise.all([first, second]);

      expect(created).toHaveLength(1);
      expect(created[0].options.inviteHash).toBe('speaker');
    });

    it('never switches a conference away from the account', async() => {
      const {controller} = makeController();
      const {instance, created} = makeLegacyInstance();
      instance.isConference = true;
      controller.setCurrentGroupCall(instance);

      await expect(controller.changeGroupCallJoinAs(instance, (-5000).toPeerId())).rejects.toThrow();
      expect(created).toHaveLength(0);
      expect(instance.joinAsPeerId).toBeUndefined();
    });
  });

  describe('"Display me as..." picked while the first join is out', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    type FirstJoinInternals = {
      connectMainConnection: (
        instance: GroupCallInstance,
        streamManager: unknown,
        options: {beforeNegotiation?: () => void}
      ) => Promise<unknown>,
      reconnectMainConnection: (instance: GroupCallInstance) => Promise<void>,
      rejoinGroupCall: (instance: GroupCallInstance, reason: string) => Promise<void>,
      recoverGroupCall: (instance: GroupCallInstance, reason: string) => Promise<void>,
      joinGroupCallInternal: (
        chatId: ChatId,
        groupCallId: string,
        streamManager: unknown,
        muted: boolean,
        joinVideo: boolean,
        account: unknown,
        joinAs?: PeerId,
        inviteHash?: string
      ) => Promise<void>
    };

    async function startFirstJoin(
      onNegotiated?: (joining: GroupCallInstance, internals: FirstJoinInternals) => void,
      inviteHash?: string
    ) {
      const {controller} = makeController();
      Object.assign(lastManagers.appGroupCallsManager, {
        getGroupCallFull: vi.fn(async() => ({_: 'groupCall', id: INPUT.id})),
        getCachedParticipants: vi.fn(async() => new Map())
      });
      const internals = controller as unknown as FirstJoinInternals;
      const negotiated = deferredPromise<void>();
      vi.spyOn(internals, 'connectMainConnection').mockImplementation(async(joining, _streamManager, options) => {
        joining.connections.main = {
          options: {type: 'main', joinAs: joining.joinAsPeerId},
          closeConnectionAndStream: vi.fn()
        } as any;
        options.beforeNegotiation!();
        await negotiated;
        onNegotiated?.(joining, internals);
      });
      const reconnect = vi.spyOn(internals, 'reconnectMainConnection').mockResolvedValue(undefined);
      const rejoin = vi.spyOn(internals, 'rejoinGroupCall');
      const account = {accountNumber: 1, managers: lastManagers, myId: (1).toPeerId()};
      const joining = internals.joinGroupCallInternal(99 as ChatId, INPUT.id, {stop: vi.fn()}, true, false, account, undefined, inviteHash);
      await flush();
      const instance = controller.groupCall!;
      expect(instance).toBeInstanceOf(GroupCallInstance);
      return {controller, negotiated, reconnect, rejoin, joining, instance};
    }

    it('goes out with the speaker invite of the link it was joined by', async() => {
      const {negotiated, joining, instance} = await startFirstJoin(undefined, 'speaker');
      expect(instance.inviteHash).toBe('speaker');

      negotiated.resolve();
      await joining;
      instance.cleanup();
    });

    it('waits for the join to settle and then joins again as the pick', async() => {
      const {controller, negotiated, reconnect, rejoin, joining, instance} = await startFirstJoin();
      const channel = (-5000).toPeerId();

      const switching = controller.changeGroupCallJoinAs(instance, channel);
      await flush();
      expect(rejoin).not.toHaveBeenCalled();

      negotiated.resolve();
      await joining;
      await switching;
      expect(rejoin).toHaveBeenCalledTimes(1);
      expect(rejoin).toHaveBeenCalledWith(instance, 'join-as');
      expect(reconnect).toHaveBeenCalledTimes(1);
      expect(instance.joinAsPeerId).toBe(channel);

      instance.cleanup();
    });

    it('rejoins after it a transport that had failed by the time the join was answered', async() => {
      const {negotiated, reconnect, rejoin, joining, instance} = await startFirstJoin((joining, internals) => {
        void internals.recoverGroupCall(joining, 'ice-failed');
      });

      negotiated.resolve();
      await joining;

      expect(rejoin.mock.calls.map(([, reason]) => reason)).toEqual(['ice-failed', 'ice-failed']);
      expect(reconnect).toHaveBeenCalledTimes(1);
      await rejoin.mock.results[1].value;

      instance.cleanup();
    });

    it('asks for nothing once a join that failed has ended the call', async() => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
      const {controller, negotiated, rejoin, joining, instance} = await startFirstJoin();

      vi.mocked(toastNew).mockClear();
      const switching = controller.changeGroupCallJoinAs(instance, (-5000).toPeerId());
      negotiated.reject(new Error('GROUPCALL_INVALID'));
      await expect(joining).rejects.toThrow('GROUPCALL_INVALID');
      await switching;

      expect(rejoin).not.toHaveBeenCalled();
      expect(controller.groupCall).toBeNull();
      expect(vi.mocked(toastNew).mock.calls).toEqual([[{langPackKey: 'Error.AnError'}]]);
    });

    it('says nothing of a join that fails once the call is being left', async() => {
      vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
      const {negotiated, joining, instance} = await startFirstJoin();

      vi.mocked(toastNew).mockClear();
      vi.spyOn(instance, 'isClosing', 'get').mockReturnValue(true);
      negotiated.reject(new Error('GROUPCALL_INVALID'));
      await expect(joining).rejects.toThrow('GROUPCALL_INVALID');

      expect(toastNew).not.toHaveBeenCalled();
    });
  });

  describe('a video chat that never joined', () => {
    it('cleans up without a transport: its player leaves the page and the tab holds no call', () => {
      const instance = new GroupCallInstance({id: 'never-joined' as any, chatId: 99 as any, managers: {} as any});
      expect(document.querySelector('.call-player')).not.toBeNull();
      expect(hasCallInTab()).toBe(true);

      instance.cleanup();

      expect(document.querySelector('.call-player')).toBeNull();
      expect(hasCallInTab()).toBe(false);
    });
  });
});

describe('conference join paths — worker-owned signing key', () => {
  const INPUT: InputGroupCall = {_: 'inputGroupCall', id: '700', access_hash: '701'};
  const SELF_USER_ID = BigInt(42);
  const WORKER_PUBLIC_KEY = new Uint8Array(32).fill(0x2b);
  const EXPECTED_SELF = {
    userId: SELF_USER_ID,
    publicKey: WORKER_PUBLIC_KEY,
    canAddUsers: true,
    canRemoveUsers: true,
    version: 0
  };

  function makeController() {
    const controller = new GroupCallsController();
    Object.assign(controller as any, {
      log: Object.assign(vi.fn(), {warn: vi.fn(), error: vi.fn(), info: vi.fn(), debug: vi.fn(), bindPrefix: () => vi.fn()}),
      audioAsset: {createAudio: vi.fn(), play: vi.fn(), stop: vi.fn(), playWithTimeout: vi.fn(), cancelDelayedPlay: vi.fn()},
      managers: {}
    });
    return controller;
  }

  beforeEach(() => {
    mocks.hosts.length = 0;
    mocks.createKeyError = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('creates a conference with a key minted by the worker and no seed on this thread', async() => {
    const controller = makeController();
    const joined = {id: INPUT.id} as any;
    const common = vi.spyOn(controller as any, 'joinConferenceCommon').mockResolvedValue(joined);

    await expect(controller.startConference({selfUserId: SELF_USER_ID, muted: true})).resolves.toBe(joined);

    expect(mocks.hosts).toHaveLength(1);
    const [worker] = mocks.hosts;
    expect(worker.createKey).toHaveBeenCalledTimes(1);
    expect(worker.createZeroBlock).toHaveBeenCalledWith({
      groupState: {participants: [EXPECTED_SELF], externalPermissions: 3}
    });
    const commonArgs = common.mock.calls[0][0] as Record<string, unknown>;
    expect(commonArgs).toMatchObject({
      createConference: true,
      worker,
      publicKey: WORKER_PUBLIC_KEY,
      selfUserId: SELF_USER_ID,
      lastBlockServer: new Uint8Array([1])
    });
    expect(commonArgs).not.toHaveProperty('seed');
  });

  it('joins an existing conference with a seedless self-add on the fetched chain tip', async() => {
    const controller = makeController();
    vi.spyOn(controller as any, 'fetchLastConferenceBlock').mockResolvedValue({block: new Uint8Array([7]), nextOffset: 1});
    const joined = {id: INPUT.id} as any;
    const common = vi.spyOn(controller as any, 'joinConferenceCommon').mockResolvedValue(joined);

    await expect(controller.joinConference({input: INPUT, selfUserId: SELF_USER_ID})).resolves.toBe(joined);

    const [worker] = mocks.hosts;
    expect(worker.createKey).toHaveBeenCalledTimes(1);
    expect(worker.createSelfAddBlock).toHaveBeenCalledWith({
      previousBlockServer: new Uint8Array([7]),
      self: EXPECTED_SELF
    });
    expect(worker.createZeroBlock).not.toHaveBeenCalled();
    const commonArgs = common.mock.calls[0][0] as Record<string, unknown>;
    expect(commonArgs).toMatchObject({worker, publicKey: WORKER_PUBLIC_KEY, lastBlockServer: new Uint8Array([2])});
    expect(commonArgs).not.toHaveProperty('seed');
  });

  it('joins an empty chain with a seedless zero block', async() => {
    const controller = makeController();
    vi.spyOn(controller as any, 'fetchLastConferenceBlock').mockResolvedValue({block: undefined, nextOffset: 0});
    vi.spyOn(controller as any, 'joinConferenceCommon').mockResolvedValue({id: INPUT.id});

    await controller.joinConference({input: INPUT, selfUserId: SELF_USER_ID});

    const [worker] = mocks.hosts;
    expect(worker.createZeroBlock).toHaveBeenCalledWith({
      groupState: {participants: [EXPECTED_SELF], externalPermissions: 3}
    });
    expect(worker.createSelfAddBlock).not.toHaveBeenCalled();
  });

  it('tears the worker down when it cannot mint a key', async() => {
    const controller = makeController();
    const common = vi.spyOn(controller as any, 'joinConferenceCommon');
    mocks.createKeyError = new Error('worker crashed');

    await expect(controller.startConference({selfUserId: SELF_USER_ID})).rejects.toThrow('worker crashed');

    const [worker] = mocks.hosts;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
    expect(worker.createZeroBlock).not.toHaveBeenCalled();
    expect(common).not.toHaveBeenCalled();
  });
});
