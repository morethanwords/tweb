// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const cue = vi.hoisted(() => ({notifyAllowedToSpeak: vi.fn()}));
vi.mock('@components/groupCall/allowedToSpeakCue', () => ({default: cue.notifyAllowedToSpeak}));
vi.mock('@helpers/dom/safePlay', () => ({default: vi.fn()}));

import {NULL_PEER_ID} from '@appManagers/constants';
import {setAppWindow} from '@helpers/appWindow';
import {getOutputAudioElementKey} from '@lib/calls/callInstanceBase';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import SpeakingDetector, {SPEAKING_HOLD_MS, SPEAKING_POLL_INTERVAL_MS} from '@lib/calls/helpers/speakingDetector';
import LocalConferenceDescription from '@lib/calls/localConferenceDescription';
import rootScope from '@lib/rootScope';

class FakeTrack extends EventTarget {
  public enabled = true;
  public muted = false;
  public readyState: MediaStreamTrackState = 'live';

  constructor(public readonly kind: 'audio' | 'video' = 'audio') {
    super();
  }
}

const instances: GroupCallInstance[] = [];

afterEach(() => {
  setAppWindow(window);
  for(const instance of instances.splice(0)) {
    (instance as any).pinnedSources.length = 0;
    instance.cleanup();
  }
  cue.notifyAllowedToSpeak.mockClear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('GroupCallInstance pins', () => {
  const video = (source: number) => ({
    _: 'groupCallParticipantVideo',
    pFlags: {},
    endpoint: 'endpoint-' + source,
    source_groups: [{_: 'groupCallParticipantVideoSourceGroup', semantics: 'SIM', sources: [source, source + 1]}]
  });

  function row(userId: number, media: {video?: number, presentation?: number, left?: boolean, self?: boolean} = {}) {
    return {
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: '' + userId},
      pFlags: {
        can_self_unmute: true,
        ...(media.left ? {left: true} : {}),
        ...(media.self ? {self: true} : {})
      },
      source: userId,
      date: 1,
      ...(media.video ? {video: video(media.video)} : {}),
      ...(media.presentation ? {presentation: video(media.presentation)} : {})
    } as any;
  }

  const makeInstance = () => {
    const instance = new GroupCallInstance({id: 'pins' as any, chatId: 0 as any, managers: {} as any});
    instances.push(instance);
    return instance;
  };

  it('pins a screencast once and unpins it when the row stops carrying it', () => {
    const instance = makeInstance();
    instance.syncParticipantPins(row(7, {video: 100, presentation: 200}));
    expect(instance.pinnedSource).toBe(200);

    instance.pinSource(100);
    instance.syncParticipantPins(row(7, {video: 100, presentation: 200}));
    expect(instance.pinnedSource).toBe(100);

    instance.unpinAll();
    instance.pinSource(200);
    instance.syncParticipantPins(row(7, {video: 100}));
    expect(instance.pinnedSource).toBeUndefined();
  });

  it('unpins a camera that stops, and everything of a participant who leaves', () => {
    const instance = makeInstance();
    instance.syncParticipantPins(row(7, {video: 100}));
    instance.pinSource(100);
    instance.syncParticipantPins(row(7));
    expect(instance.pinnedSource).toBeUndefined();

    instance.syncParticipantPins(row(8, {video: 300, presentation: 400}));
    expect(instance.pinnedSource).toBe(400);
    instance.syncParticipantPins(row(8, {video: 300, presentation: 400, left: true}));
    expect(instance.pinnedSource).toBeUndefined();
  });

  it('does not pin a screencast again over the user\'s unpin when a stale row comes in between', () => {
    const instance = makeInstance();
    instance.syncParticipantPins(row(7, {presentation: 200}));
    instance.unpinAll();
    instance.syncParticipantPins(row(7));
    instance.syncParticipantPins(row(7, {presentation: 200}));
    expect(instance.pinnedSource).toBeUndefined();

    instance.syncParticipantPins(row(7, {presentation: 210}));
    expect(instance.pinnedSource).toBe(210);
  });

  it('pins our next screencast again: it always goes by the same name', () => {
    const instance = makeInstance();
    instance.syncParticipantPins(row(1, {presentation: 500, self: true}));
    instance.syncParticipantPins(row(1, {self: true}));
    instance.syncParticipantPins(row(1, {presentation: 501, self: true}));
    expect(instance.pinnedSource).toBe('presentation');
  });

  it('pins our own screencast by its connection, the way its tile is looked up', () => {
    const instance = makeInstance();
    instance.syncParticipantPins(row(1, {presentation: 500, self: true}));
    expect(instance.pinnedSource).toBe('presentation');

    instance.syncParticipantPins(row(1, {self: true}));
    expect(instance.pinnedSource).toBeUndefined();
  });

  it('leaves the pins of other participants alone', () => {
    const instance = makeInstance();
    instance.syncParticipantPins(row(7, {presentation: 200}));
    instance.syncParticipantPins(row(8, {video: 300}));
    instance.syncParticipantPins(row(8));
    expect(instance.pinnedSource).toBe(200);
  });
});

describe('GroupCallInstance self participant row', () => {
  function makeInstance() {
    const audioTrack = new FakeTrack();
    const managers: any = {
      appGroupCallsManager: {hangUp: vi.fn(async() => {})},
      appCallsManager: {},
      apiUpdatesManager: {processUpdateMessage: vi.fn()}
    };
    const main: any = {
      connection: {iceConnectionState: 'connected'},
      streamManager: {
        inputStream: {getAudioTracks: () => [audioTrack], getVideoTracks: (): unknown[] => []},
        hasInputTrackKind: vi.fn(() => false),
        stop: vi.fn()
      },
      description: {},
      sources: {audio: {source: 1}},
      closeConnectionAndStream: vi.fn()
    };
    const instance = new GroupCallInstance({id: 'self-row' as any, chatId: 0 as any, managers});
    (instance as any).connections = {main};
    instance.joined = true;
    const hangUp = vi.spyOn(instance, 'hangUp').mockResolvedValue(undefined);
    return {instance, audioTrack, main, hangUp};
  }

  function selfRow(pFlags: Record<string, true>) {
    return {
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: '42'},
      pFlags: {self: true, ...pFlags},
      source: 1,
      date: 1
    } as any;
  }

  it('stops the sound at once on a mute pressed before the server lists us, and tells the server once it does', async() => {
    const {instance, audioTrack} = makeInstance();
    instances.push(instance);
    const changeUserMuted = vi.spyOn(instance, 'changeUserMuted').mockResolvedValue(undefined);

    expect(audioTrack.enabled).toBe(true);
    await instance.toggleMuted();
    expect(audioTrack.enabled).toBe(false);
    expect(changeUserMuted).not.toHaveBeenCalled();

    instance.onParticipantUpdate(selfRow({can_self_unmute: true}));
    instance.onParticipantUpdate(selfRow({can_self_unmute: true}));
    expect(changeUserMuted).toHaveBeenCalledExactlyOnceWith(NULL_PEER_ID, true);
    expect(audioTrack.enabled).toBe(false);
  });

  it('gives the sound back on a second press before the server lists us, with nothing to tell the server', async() => {
    const {instance, audioTrack} = makeInstance();
    instances.push(instance);
    const changeUserMuted = vi.spyOn(instance, 'changeUserMuted').mockResolvedValue(undefined);

    await instance.toggleMuted();
    await instance.toggleMuted();
    expect(audioTrack.enabled).toBe(true);

    instance.onParticipantUpdate(selfRow({can_self_unmute: true}));
    expect(changeUserMuted).not.toHaveBeenCalled();
    expect(audioTrack.enabled).toBe(true);
  });

  it('asks the controller to rejoin when the server reports our source as left', () => {
    const {instance, audioTrack, hangUp} = makeInstance();
    instances.push(instance);
    const rejoin = vi.fn();
    instance.addEventListener('rejoinRequired', rejoin);
    instance.onParticipantUpdate(selfRow({can_self_unmute: true}));

    instance.onParticipantUpdate(selfRow({left: true, can_self_unmute: true}));

    expect(rejoin).toHaveBeenCalledWith('self-left');
    expect(hangUp).not.toHaveBeenCalled();
    expect(audioTrack.enabled).toBe(true);
  });

  it('cuts the microphone synchronously and leaves when nothing can rejoin it', () => {
    const {instance, audioTrack, hangUp} = makeInstance();
    instances.push(instance);
    instance.onParticipantUpdate(selfRow({can_self_unmute: true}));
    expect(audioTrack.enabled).toBe(true);

    instance.onParticipantUpdate(selfRow({left: true, can_self_unmute: true}));

    expect(audioTrack.enabled).toBe(false);
    expect(hangUp).toHaveBeenCalledTimes(1);

    instance.onParticipantUpdate(selfRow({left: true, can_self_unmute: true}));
    expect(hangUp).toHaveBeenCalledTimes(1);
  });

  it('ignores a self left row while our own leave is already closing the connection', () => {
    const {instance, main, hangUp} = makeInstance();
    instances.push(instance);
    main.connection.iceConnectionState = 'closed';

    instance.onParticipantUpdate(selfRow({left: true, can_self_unmute: true}));

    expect(hangUp).not.toHaveBeenCalled();
  });

  it('plays the allowed-to-speak cue exactly once when an admin lifts the forced mute', () => {
    const {instance, audioTrack} = makeInstance();
    instances.push(instance);

    instance.onParticipantUpdate(selfRow({muted: true}));
    expect(cue.notifyAllowedToSpeak).not.toHaveBeenCalled();
    expect(audioTrack.enabled).toBe(false);

    instance.onParticipantUpdate(selfRow({muted: true, can_self_unmute: true}));
    expect(cue.notifyAllowedToSpeak).toHaveBeenCalledTimes(1);
    expect(audioTrack.enabled).toBe(false);

    instance.onParticipantUpdate(selfRow({muted: true, can_self_unmute: true}));
    instance.onParticipantUpdate(selfRow({can_self_unmute: true}));
    expect(cue.notifyAllowedToSpeak).toHaveBeenCalledTimes(1);
  });

  it('does not cue for a first row that already allows speaking, nor before the call has joined', () => {
    const {instance} = makeInstance();
    instances.push(instance);
    instance.onParticipantUpdate(selfRow({muted: true, can_self_unmute: true}));
    expect(cue.notifyAllowedToSpeak).not.toHaveBeenCalled();

    const {instance: unjoined} = makeInstance();
    instances.push(unjoined);
    unjoined.joined = false;
    unjoined.onParticipantUpdate(selfRow({muted: true}));
    unjoined.onParticipantUpdate(selfRow({muted: true, can_self_unmute: true}));
    expect(cue.notifyAllowedToSpeak).not.toHaveBeenCalled();
  });

  it('keeps us on the list with a stand-in until the server lists us, and hands it to nothing else', async() => {
    const myId = rootScope.myId;
    rootScope.myId = (42 as UserId).toPeerId(false);
    try {
      const {instance, audioTrack} = makeInstance();
      instances.push(instance);
      const cached = new Map<PeerId, unknown>();
      (instance as any).managers.appGroupCallsManager.getCachedParticipants = vi.fn(async() => cached);

      const standIn = (await instance.getParticipantRow(rootScope.myId))!;
      expect(standIn).toMatchObject({pFlags: {self: true}, source: 0});
      expect(standIn.pFlags.muted).toBeUndefined();
      expect(instance.isMicrophoneMuted).toBe(false);
      expect(instance.state).toBe(GROUP_CALL_STATE.UNMUTED);
      audioTrack.enabled = false;
      const muted = (await instance.getParticipantRow(rootScope.myId))!;
      expect(muted.pFlags.muted).toBe(true);
      expect(instance.isMicrophoneMuted).toBe(true);
      expect(instance.state).toBe(GROUP_CALL_STATE.MUTED);
      expect(muted.date).toBe(standIn.date);
      expect(await instance.getParticipantRow((7 as UserId).toPeerId(false))).toBeUndefined();
      expect(await instance.getParticipantByPeerId(rootScope.myId)).toBeUndefined();
      expect(await instance.getParticipantByPeerId(NULL_PEER_ID)).toBeUndefined();
      expect(instance.participant).toBeUndefined();

      const row = selfRow({can_self_unmute: true});
      cached.set(rootScope.myId, row);
      instance.onParticipantUpdate(row);
      expect(await instance.getParticipantRow(rootScope.myId)).toBe(row);
    } finally {
      rootScope.myId = myId;
    }
  });

  describe('a conference held on the screen while it is rejoined', () => {
    function heldConference() {
      const fixture = makeInstance();
      instances.push(fixture.instance);
      fixture.hangUp.mockRestore();
      fixture.main.closeConnectionAndStream.mockImplementation(() => {
        fixture.main.connection.iceConnectionState = 'closed';
      });
      const terminate = vi.fn(async() => {});
      (fixture.instance as any).e2e = {terminate};
      fixture.instance.onParticipantUpdate(selfRow({can_self_unmute: true}));
      const onEnd = vi.fn();
      const onMediaChange = vi.fn();
      fixture.instance.holdForConferenceRejoin({onEnd, onMediaChange});
      return {...fixture, terminate, onEnd, onMediaChange};
    }

    it('stays connecting with its media gone, and takes a press as what comes back', async() => {
      const {instance, terminate, onEnd} = heldConference();
      await instance.hangUp(false, false, true);

      expect(instance.state).toBe(GROUP_CALL_STATE.CONNECTING);
      expect(instance.isClosing).toBe(false);
      expect(terminate).toHaveBeenCalledTimes(1);
      expect(onEnd).not.toHaveBeenCalled();
      expect(instance.conferenceRejoinMedia).toEqual({muted: false, video: false});

      const requestAudioSource = vi.spyOn(instance as any, 'requestAudioSource');
      await instance.toggleMuted();
      await instance.toggleVideoSharing();
      await instance.toggleScreenSharing();
      expect(requestAudioSource).not.toHaveBeenCalled();
      expect(instance.conferenceRejoinMedia).toEqual({muted: true, video: true});
      expect(instance.isMicrophoneMuted).toBe(true);
      expect(instance.isSharingVideo).toBe(true);
      expect(instance.isSharingScreen).toBe(false);

      instance.onParticipantUpdate({...selfRow({}), peer: {_: 'peerUser', user_id: '7'}, pFlags: {}, source: 70});
      expect((instance as any).participantsSsrcs.has((7 as UserId).toPeerId(false))).toBe(false);
    });

    it('stops a device swap that is under way', () => {
      const {instance} = makeInstance();
      instances.push(instance);
      (instance as any).e2e = {terminate: vi.fn(async() => {})};
      const pending = Object.assign(new FakeTrack(), {stop: vi.fn()});
      (instance as any).pendingInputAudioTracks.add(pending);
      const generation = (instance as any).mediaDeviceChangeGenerations.audio;

      instance.holdForConferenceRejoin({onEnd: vi.fn(), onMediaChange: vi.fn()});

      expect(pending.stop).toHaveBeenCalled();
      expect((instance as any).pendingInputAudioTracks.size).toBe(0);
      expect((instance as any).mediaDeviceChangeGenerations.audio).toBe(generation + 1);
    });

    it('drops an admin mute\'s teardown that is under way', async() => {
      vi.useFakeTimers();
      try {
        const {instance, hangUp} = makeInstance();
        instances.push(instance);
        (instance as any).e2e = {terminate: vi.fn(async() => {})};
        (instance as any).adminMediaBlocked = true;
        vi.spyOn(instance, 'stopScreenSharing').mockRejectedValue(new Error('no transport'));
        const teardown = (instance as any).enforceAdminMediaTeardown(true, false, (instance as any).adminMediaTeardownGeneration);

        instance.holdForConferenceRejoin({onEnd: vi.fn(), onMediaChange: vi.fn()});
        await vi.runAllTimersAsync();
        await teardown;

        expect(hangUp).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });

    it('does not unmute what the last row did not let speak', async() => {
      const {instance} = makeInstance();
      instances.push(instance);
      (instance as any).e2e = {terminate: vi.fn(async() => {})};
      instance.onParticipantUpdate(selfRow({muted: true}));
      instance.holdForConferenceRejoin({onEnd: vi.fn(), onMediaChange: vi.fn()});

      await instance.toggleMuted();
      expect(instance.conferenceRejoinMedia).toEqual({muted: true, video: false});
    });

    it('does not leave over answers to the requests of its stopped checks', async() => {
      const {instance, onEnd} = heldConference();
      for(let i = 0; i < 20; ++i) (instance as any).noteConferenceApiResult({type: 'GROUPCALL_INVALID'});
      await Promise.resolve();
      expect(onEnd).not.toHaveBeenCalled();
    });

    it('ends the rejoin when the server ends the call', async() => {
      const {instance, onEnd} = heldConference();
      await instance.hangUp(false, false, true);
      expect(onEnd).not.toHaveBeenCalled();

      await instance.hangUp(false, false, true);
      expect(onEnd).toHaveBeenCalledTimes(1);
      expect(instance.state).toBe(GROUP_CALL_STATE.CLOSED);
    });

    it('asks for the join again when a press differs from what was captured', async() => {
      const {instance, onMediaChange} = heldConference();
      await instance.hangUp(false, false, true);
      instance.noteRejoinCapture({muted: false, video: false});
      expect(onMediaChange).not.toHaveBeenCalled();

      await instance.toggleMuted();
      expect(onMediaChange).toHaveBeenCalledTimes(1);
      await instance.toggleMuted();
      expect(onMediaChange).toHaveBeenCalledTimes(1);

      instance.noteRejoinCapture({muted: true, video: false});
      expect(onMediaChange).toHaveBeenCalledTimes(2);
    });

    it('ends the rejoin when it is left, and closes when the replacement comes in', async() => {
      const left = heldConference();
      await left.instance.hangUp(false, false, true);
      await left.instance.hangUp();
      expect(left.onEnd).toHaveBeenCalledTimes(1);
      expect(left.instance.state).toBe(GROUP_CALL_STATE.CLOSED);
      expect(left.instance.conferenceRejoinMedia).toBeUndefined();

      const replaced = heldConference();
      await replaced.instance.hangUp(false, false, true);
      replaced.instance.endConferenceRejoin();
      expect(replaced.instance.state).toBe(GROUP_CALL_STATE.CLOSED);
      expect(replaced.onEnd).not.toHaveBeenCalled();
    });
  });

  it('keeps us on a conference\'s list when the cached row about us is gone', async() => {
    const myId = rootScope.myId;
    rootScope.myId = (42 as UserId).toPeerId(false);
    try {
      const make = (conference: boolean) => {
        const {instance} = makeInstance();
        instances.push(instance);
        (instance as any).managers.appGroupCallsManager.getCachedParticipants = vi.fn(async() => new Map());
        if(conference) instance.selfUserId = BigInt(42);
        const row = selfRow({can_self_unmute: true});
        instance.onParticipantUpdate(row);
        return {instance, row};
      };

      const conference = make(true);
      expect(await conference.instance.getParticipantRow(rootScope.myId)).toBe(conference.row);
      expect(await conference.instance.getParticipantRow((7 as UserId).toPeerId(false))).toBeUndefined();
      conference.instance.addEventListener('rejoinRequired', () => {});
      conference.instance.onParticipantUpdate(selfRow({left: true, can_self_unmute: true}));
      expect(await conference.instance.getParticipantRow(rootScope.myId)).toBeUndefined();

      const videoChat = make(false);
      expect(await videoChat.instance.getParticipantRow(rootScope.myId)).toBeUndefined();
    } finally {
      rootScope.myId = myId;
    }
  });
});

describe('GroupCallInstance speaking and participant playback', () => {
  type FakeSource = {source: number, audioLevel?: number, timestamp: number};

  function makeInstance() {
    const audioTrack = new FakeTrack();
    let inputLevel = 0;
    const receivers = new Map<number, {getSynchronizationSources: ReturnType<typeof vi.fn>}>();
    const levels = new Map<number, FakeSource[]>();
    const connection = {
      iceConnectionState: 'connected',
      addTransceiver: vi.fn((kind: string) => {
        const index = receivers.size;
        const receiver = {
          getSynchronizationSources: vi.fn((): FakeSource[] => levels.get(index) ?? [])
        };
        receivers.set(index, receiver);
        return {receiver, sender: {}, mid: null as string | null, direction: 'recvonly', kind};
      })
    };
    const description = new LocalConferenceDescription(connection as any);
    const managers: any = {
      appGroupCallsManager: {
        hangUp: vi.fn(async() => {}),
        getCachedParticipants: vi.fn(async() => new Map())
      },
      appCallsManager: {},
      apiUpdatesManager: {processUpdateMessage: vi.fn()}
    };
    const main: any = {
      connection,
      streamManager: {
        inputStream: {getAudioTracks: () => [audioTrack], getVideoTracks: (): unknown[] => []},
        hasInputTrackKind: vi.fn(() => true),
        getInputAudioLevel: vi.fn(() => inputLevel),
        addTrack: vi.fn(),
        stop: vi.fn()
      },
      description,
      sources: {audio: {source: 1}},
      requestNegotiation: vi.fn(async() => {}),
      scheduleRemoteVideoConstraintsUpdate: vi.fn(),
      closeConnectionAndStream: vi.fn(),
      closeConnection: vi.fn()
    };
    const instance = new GroupCallInstance({id: 'speaking' as any, chatId: 0 as any, managers});
    (instance as any).connections = {main};
    instance.joined = true;
    const hangUp = vi.spyOn(instance, 'hangUp').mockResolvedValue(undefined);
    const setRemoteLevel = (receiverIndex: number, audioLevel: number | undefined, ageMs = 0) => {
      levels.set(receiverIndex, [{
        source: 1000 + receiverIndex,
        audioLevel,
        get timestamp() {
          return performance.timeOrigin + performance.now() - ageMs;
        }
      }]);
    };
    return {
      instance,
      main,
      audioTrack,
      receivers,
      hangUp,
      setRemoteLevel,
      setInputLevel: (level: number) => inputLevel = level
    };
  }

  function remoteRow(userId: number, source: number, pFlags: Record<string, true> = {}, extra: Record<string, unknown> = {}) {
    return {
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: userId},
      pFlags: {can_self_unmute: true, ...pFlags},
      source,
      date: 1,
      ...extra
    } as any;
  }

  function selfRow(source: number, pFlags: Record<string, true> = {}) {
    return {
      _: 'groupCallParticipant',
      peer: {_: 'peerUser', user_id: 42},
      pFlags: {self: true, can_self_unmute: true, ...pFlags},
      source,
      date: 1
    } as any;
  }

  describe('SpeakingDetector', () => {
    it('marks a key on the first loud sample and releases it after the hold', () => {
      let now = 0;
      let level = 0;
      const onChange = vi.fn();
      const detector = new SpeakingDetector<string>({
        sample: () => [['a', level]],
        onChange,
        now: () => now
      });

      detector.tick();
      expect(onChange).not.toHaveBeenCalled();

      level = 0.2;
      detector.tick();
      expect(onChange).toHaveBeenLastCalledWith('a', true);
      expect(detector.isSpeaking('a')).toBe(true);

      level = 0;
      now += SPEAKING_HOLD_MS - 1;
      detector.tick();
      expect(onChange).toHaveBeenCalledTimes(1);

      now += 2;
      detector.tick();
      expect(onChange).toHaveBeenLastCalledWith('a', false);
      expect(detector.isSpeaking('a')).toBe(false);
    });

    it('survives a sampler that throws and reports everyone silent when stopped', () => {
      const onChange = vi.fn();
      let fail = false;
      const detector = new SpeakingDetector<string>({
        sample: () => {
          if(fail) throw new Error('teardown');
          return [['a', 1]];
        },
        onChange,
        now: () => 0
      });
      detector.tick();
      fail = true;
      expect(() => detector.tick()).not.toThrow();
      detector.stop();
      expect(onChange).toHaveBeenLastCalledWith('a', false);
    });
  });

  describe('GroupCallInstance speaking', () => {
    it('reports a remote participant speaking from the RTP audio level, not from the mute flag', async() => {
      vi.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance']});
      const {instance, setRemoteLevel} = makeInstance();
      instances.push(instance);
      instance.onParticipantUpdate(remoteRow(5, 500));
      const changes: Array<{peerId: PeerId, speaking: boolean}> = [];
      instance.addEventListener('speaking', (change) => changes.push(change));
      const release = instance.watchSpeaking();

      setRemoteLevel(0, 0.01);
      vi.advanceTimersByTime(SPEAKING_POLL_INTERVAL_MS * 3);
      expect(changes).toEqual([]);
      expect(instance.isSpeaking(5 as PeerId)).toBe(false);

      setRemoteLevel(0, 0.3);
      vi.advanceTimersByTime(SPEAKING_POLL_INTERVAL_MS);
      expect(changes).toEqual([{peerId: 5, speaking: true}]);
      expect(instance.isSpeaking(5 as PeerId)).toBe(true);

      setRemoteLevel(0, 0.3, 5000);
      vi.advanceTimersByTime(SPEAKING_HOLD_MS + SPEAKING_POLL_INTERVAL_MS * 2);
      expect(changes).toEqual([{peerId: 5, speaking: true}, {peerId: 5, speaking: false}]);
      release();
    });

    it('does not read the receivers of muted participants and stops polling when unwatched', () => {
      vi.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance']});
      const {instance, receivers} = makeInstance();
      instances.push(instance);
      instance.onParticipantUpdate(remoteRow(5, 500, {muted: true}));
      const receiver = receivers.get(0)!;

      vi.advanceTimersByTime(1000);
      expect(receiver.getSynchronizationSources).not.toHaveBeenCalled();

      const release = instance.watchSpeaking();
      vi.advanceTimersByTime(1000);
      expect(receiver.getSynchronizationSources).not.toHaveBeenCalled();

      instance.onParticipantUpdate(remoteRow(5, 500));
      vi.advanceTimersByTime(SPEAKING_POLL_INTERVAL_MS);
      expect(receiver.getSynchronizationSources).toHaveBeenCalled();

      release();
      receiver.getSynchronizationSources.mockClear();
      vi.advanceTimersByTime(1000);
      expect(receiver.getSynchronizationSources).not.toHaveBeenCalled();
    });

    it('reports our own speech from the microphone only while capture is open', () => {
      vi.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance']});
      const {instance, audioTrack, setInputLevel} = makeInstance();
      instances.push(instance);
      instance.onParticipantUpdate(selfRow(1));
      const release = instance.watchSpeaking();

      setInputLevel(0.4);
      vi.advanceTimersByTime(SPEAKING_POLL_INTERVAL_MS);
      expect(instance.isSpeaking(42 as PeerId)).toBe(true);

      audioTrack.enabled = false;
      vi.advanceTimersByTime(SPEAKING_HOLD_MS + SPEAKING_POLL_INTERVAL_MS * 2);
      expect(instance.isSpeaking(42 as PeerId)).toBe(false);
      release();
    });

    it('samples while the app window is visible, whatever the hidden tab behind a Document PiP says', () => {
      vi.useFakeTimers({toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance']});
      const {instance, setInputLevel} = makeInstance();
      instances.push(instance);
      instance.onParticipantUpdate(selfRow(1));
      const frame = document.createElement('iframe');
      document.body.append(frame);
      const pipWindow = frame.contentWindow!;
      vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
      vi.spyOn(pipWindow.document, 'hidden', 'get').mockReturnValue(false);
      setAppWindow(pipWindow);
      const release = instance.watchSpeaking();

      setInputLevel(0.4);
      vi.advanceTimersByTime(SPEAKING_POLL_INTERVAL_MS);
      expect(instance.isSpeaking(42 as PeerId)).toBe(true);
      release();
      frame.remove();
    });
  });

  describe('GroupCallInstance participant playback', () => {
    it('plays a participant at their per-viewer volume, clamped at 100%, and honours muted_by_you', async() => {
      const {instance} = makeInstance();
      instances.push(instance);
      instance.onParticipantUpdate(remoteRow(5, 500, {}, {volume: 5000}));
      const track = new FakeTrack();
      instance.tryAddTrack({
        stream: {id: 'stream500', getTracks: () => [track]} as any,
        track: track as any,
        type: 'output',
        source: '500'
      });
      const element = instance.getElement(getOutputAudioElementKey(500) as any) as HTMLAudioElement;
      expect(element.volume).toBeCloseTo(0.5);
      expect(element.muted).toBe(false);

      instance.onParticipantUpdate(remoteRow(5, 500, {muted_by_you: true}, {volume: 15000}));
      expect(element.volume).toBe(1);
      expect(element.muted).toBe(true);

      instance.onParticipantUpdate(remoteRow(5, 500));
      expect(element.volume).toBe(1);
      expect(element.muted).toBe(false);

      instance.onParticipantUpdate(remoteRow(5, 500, {min: true, volume_by_admin: true}, {volume: 2500}));
      expect(element.volume).toBeCloseTo(0.25);
    });

    it('frees a participant\'s audio element once their entry is removed, and all of them on a rejoin', () => {
      const {instance, main} = makeInstance();
      instances.push(instance);
      const addTrack = (userId: number, source: number) => {
        instance.onParticipantUpdate(remoteRow(userId, source));
        const entry = main.description.getEntryBySource(source);
        const track = new FakeTrack();
        entry.transceiver.receiver.track = track;
        instance.tryAddTrack({
          stream: {id: 'stream' + source, getTracks: () => [track]} as any,
          track: track as any,
          type: 'output',
          source: '' + source
        });
        return {entry, element: instance.getElement(getOutputAudioElementKey(source) as any) as HTMLAudioElement};
      };
      const first = addTrack(5, 500);
      const second = addTrack(6, 600);

      instance.onParticipantUpdate(remoteRow(5, 500, {left: true}));
      expect(first.entry.direction).toBe('inactive');
      instance.releaseRemovedEntries([first.entry]);
      expect(instance.getElement(getOutputAudioElementKey(500) as any)).toBeUndefined();
      expect(first.element.isConnected).toBe(false);
      expect(second.element.isConnected).toBe(true);

      instance.prepareMainConnectionRejoin();
      expect(instance.getElement(getOutputAudioElementKey(600) as any)).toBeUndefined();
      expect(second.element.isConnected).toBe(false);
    });

    it('frees the video element of a removed video entry too', () => {
      const {instance, main} = makeInstance();
      instances.push(instance);
      instance.onParticipantUpdate(remoteRow(7, 700, {}, {
        video: {
          _: 'groupCallParticipantVideo',
          pFlags: {},
          endpoint: 'endpoint7',
          source_groups: [{_: 'groupCallParticipantVideoSourceGroup', semantics: 'SIM', sources: [710]}]
        }
      }));
      const entry = main.description.getEntryBySource(710);
      expect(entry.type).toBe('video');
      const track = new FakeTrack('video');
      entry.transceiver.receiver.track = track;
      instance.tryAddTrack({
        stream: {id: 'stream710', getTracks: () => [track]} as any,
        track: track as any,
        type: 'output',
        source: '710'
      });
      expect(instance.getElement(710)).toBeDefined();

      instance.releaseRemovedEntries([entry]);
      expect(instance.getElement(710)).toBeUndefined();
    });
  });

  describe('GroupCallInstance self rows across a transport rejoin', () => {
    it('ignores rows of our previous connection and keeps the call', () => {
      const {instance, main, hangUp} = makeInstance();
      instances.push(instance);
      instance.onParticipantUpdate(selfRow(1));
      const current = instance.participant;

      const replaced = instance.prepareMainConnectionRejoin();
      expect(replaced).toBe(main);
      main.sources = {audio: {source: 2}};

      instance.onParticipantUpdate(selfRow(1));
      instance.onParticipantUpdate(selfRow(1, {left: true}));

      expect(hangUp).not.toHaveBeenCalled();
      expect(instance.participant).toBe(current);

      instance.onParticipantUpdate(selfRow(2));
      expect(instance.participant.source).toBe(2);
      expect(hangUp).not.toHaveBeenCalled();
    });

    it('still leaves when a source we never used shows up (joined from another device)', () => {
      const {instance, hangUp} = makeInstance();
      instances.push(instance);
      instance.onParticipantUpdate(selfRow(1));

      instance.onParticipantUpdate(selfRow(9));

      expect(hangUp).toHaveBeenCalledTimes(1);
    });
  });
});
