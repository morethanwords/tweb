/*
 * Our own participant row in a legacy (SFU) group call.
 *
 * - A `left` self row (the server or an admin removed us) was ignored: the call
 *   only ended once ICE timed out 15-30 s later, and an unmuted microphone kept
 *   feeding our SFU slot meanwhile while the popup still showed "unmuted". Now
 *   it asks the controller to rejoin (tdesktop applySelfUpdate), and fails
 *   closed — microphone cut, call left — when nothing can rejoin it.
 * - An admin lifting our forced mute produced no cue at all — we stay muted
 *   (correct), but nothing told the user the microphone button worked again.
 */
import {afterEach, describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const cue = vi.hoisted(() => ({notifyAllowedToSpeak: vi.fn()}));
vi.mock('@components/groupCall/allowedToSpeakCue', () => ({default: cue.notifyAllowedToSpeak}));

import GroupCallInstance from '@lib/calls/groupCallInstance';
import rootScope from '@lib/rootScope';
import {NULL_PEER_ID} from '@appManagers/constants';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';

class FakeTrack extends EventTarget {
  public readonly kind = 'audio';
  public enabled = true;
  public muted = false;
  public readyState: MediaStreamTrackState = 'live';
}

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

describe('GroupCallInstance self participant row', () => {
  const instances: GroupCallInstance[] = [];

  afterEach(() => {
    for(const instance of instances.splice(0)) instance.cleanup();
    cue.notifyAllowedToSpeak.mockClear();
    vi.restoreAllMocks();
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

    // A repeated row must not start a second leave.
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
    // We stay muted until the user unmutes — the cue is the only signal.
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

  // A conference takes our row only from a roster that already carries this connection's source, a
  // poll after the join: until then the list shows a stand-in, which is nobody's participant.
  it('keeps us on the list with a stand-in until the server lists us, and hands it to nothing else', async() => {
    const myId = rootScope.myId;
    rootScope.myId = (42 as UserId).toPeerId(false);
    try {
      const {instance, audioTrack} = makeInstance();
      instances.push(instance);
      const cached = new Map<PeerId, unknown>();
      (instance as any).managers.appGroupCallsManager.getCachedParticipants = vi.fn(async() => cached);

      // what capture says: a microphone that sends is not shown muted, nor one that does not open
      const standIn = await instance.getParticipantRow(rootScope.myId);
      expect(standIn).toMatchObject({pFlags: {self: true}, source: 0});
      expect(standIn.pFlags.muted).toBeUndefined();
      expect(instance.isMicrophoneMuted).toBe(false);
      audioTrack.enabled = false;
      const muted = await instance.getParticipantRow(rootScope.myId);
      expect(muted.pFlags.muted).toBe(true);
      expect(instance.isMicrophoneMuted).toBe(true);
      // and it keeps its place in the list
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

  // recoverConference holds a conference on the screen while its replacement joins (as tdesktop keeps a
  // call while it rejoins): connecting, its media gone, a press on the microphone or the camera changing
  // what the rejoin brings back. Leaving it ends the rejoin; the replacement coming in closes it.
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

      // rows wait for the replacement, which takes them from the cache
      instance.onParticipantUpdate({...selfRow({}), peer: {_: 'peerUser', user_id: '7'}, pFlags: {}, source: 70});
      expect((instance as any).participantsSsrcs.has((7 as UserId).toPeerId(false))).toBe(false);
    });

    // a microphone being swapped when the call is held would capture again on a call whose media are gone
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

    // an admin mute's teardown retrying on the transport that is gone would end up leaving the call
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

    // the last row said we may not speak: the microphone button raises a hand there, and a press while
    // reconnecting must not turn into an unmute
    it('does not unmute what the last row did not let speak', async() => {
      const {instance} = makeInstance();
      instances.push(instance);
      (instance as any).e2e = {terminate: vi.fn(async() => {})};
      instance.onParticipantUpdate(selfRow({muted: true}));
      instance.holdForConferenceRejoin({onEnd: vi.fn(), onMediaChange: vi.fn()});

      await instance.toggleMuted();
      expect(instance.conferenceRejoinMedia).toEqual({muted: true, video: false});
    });

    // answers to requests of the call before it was held: the replacement judges the call now
    it('does not leave over answers to the requests of its stopped checks', async() => {
      const {instance, onEnd} = heldConference();
      for(let i = 0; i < 20; ++i) (instance as any).noteConferenceApiResult({type: 'GROUPCALL_INVALID'});
      await Promise.resolve();
      expect(onEnd).not.toHaveBeenCalled();
    });

    // the first teardown after the hold is the rejoin's own; the server ending the call is another one
    it('ends the rejoin when the server ends the call', async() => {
      const {instance, onEnd} = heldConference();
      await instance.hangUp(false, false, true);
      expect(onEnd).not.toHaveBeenCalled();

      await instance.hangUp(false, false, true);
      expect(onEnd).toHaveBeenCalledTimes(1);
      expect(instance.state).toBe(GROUP_CALL_STATE.CLOSED);
    });

    // what the replacement captured with: a press that differs asks for the join again, once
    it('asks for the join again when a press differs from what was captured', async() => {
      const {instance, onMediaChange} = heldConference();
      await instance.hangUp(false, false, true);
      instance.noteRejoinCapture({muted: false, video: false});
      expect(onMediaChange).not.toHaveBeenCalled();

      await instance.toggleMuted();
      expect(onMediaChange).toHaveBeenCalledTimes(1);
      await instance.toggleMuted();
      expect(onMediaChange).toHaveBeenCalledTimes(1);

      // pressed between reading what to capture and the capture itself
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

  // A `left` row about our peer that is not about this connection drops the cached row and nothing
  // else: a conference we are in still lists us. Only our own source going `left` takes us off.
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

      // a video chat lists what the server lists
      const videoChat = make(false);
      expect(await videoChat.instance.getParticipantRow(rootScope.myId)).toBeUndefined();
    } finally {
      rootScope.myId = myId;
    }
  });
});
