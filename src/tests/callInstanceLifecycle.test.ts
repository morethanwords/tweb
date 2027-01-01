// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {gunzipSync} from 'fflate';

const mocks = vi.hoisted(() => ({
  appSettings: {callDevices: {speakerId: ''}},
  getStream: vi.fn(),
  getCallStream: vi.fn(),
  invokeCrypto: vi.fn(),
  tryAddCandidate: vi.fn(async(..._args: unknown[]) => {})
}));

vi.mock('@helpers/dom/safePlay', () => ({default: vi.fn()}));
vi.mock('@lib/calls/helpers/getAudioConstraints', () => ({
  default: (deviceId?: string) => ({deviceId})
}));
vi.mock('@lib/calls/helpers/getStream', () => ({default: mocks.getStream}));
vi.mock('@lib/calls/helpers/getCallStream', () => ({default: mocks.getCallStream}));
vi.mock('@lib/calls/p2P/utils', async(importOriginal) => {
  const actual = await importOriginal<typeof import('@lib/calls/p2P/utils')>();
  return {...actual, tryAddCandidate: mocks.tryAddCandidate};
});
vi.mock('@lib/calls/helpers/getStreamCached', () => ({default: () => vi.fn()}));
vi.mock('@lib/calls/helpers/stopTrack', () => ({
  default: (track: {stop: () => void}) => track.stop()
}));
vi.mock('@lib/calls/localConferenceDescription', () => ({default: class LocalConferenceDescription {}}));
vi.mock('@lib/calls/streamManager', () => ({default: class StreamManager {
  public stop() {}
}}));
vi.mock('@lib/calls/callsController', () => ({default: {dispatchEvent: vi.fn()}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {invokeCrypto: mocks.invokeCrypto}}));
vi.mock('@stores/appSettings', () => ({appSettings: mocks.appSettings}));
vi.mock('@lib/calls/p2P/lowBattery', () => ({default: () => () => {}}));
vi.mock('@lib/calls/p2P/fallbackMedia', () => ({
  silence: () => fakeStream('audio'),
  black: () => fakeStream('video')
}));

import {PhoneCall} from '@layer';
import CallInstance from '@lib/calls/callInstance';
import callsController from '@lib/calls/callsController';
import CALL_STATE from '@lib/calls/callState';
import {
  P2P_MAX_PENDING_CANDIDATES,
  P2P_MAX_REMOTE_CANDIDATES,
  P2P_REMOTE_CANDIDATES_PERIOD,
  P2P_SIGNALING_MAX_INFLATED_BYTES,
  P2P_SIGNALING_MAX_QUEUED_PACKETS
} from '@lib/calls/constants';
import P2PCallStats from '@lib/calls/p2P/callStats';
import {
  P2P_CALLEE_RESTART_DELAY_MS,
  P2P_ICE_RESTART_RETRY_MS,
  P2P_NEVER_CONNECTED_FAILURE_TIMEOUT_MS
} from '@lib/calls/p2P/connectionRecovery';
import {SDPBuilder} from '@lib/calls/sdpBuilder';
import {P2PMessage} from '@lib/calls/types';
import makeCallInstance from '@/tests/helpers/callInstance';
import {makeSender, makeStream} from '@/tests/helpers/callMedia';
import deferred from '@/tests/helpers/deferred';
import {REMOTE_SETUP} from '@/tests/helpers/p2pSdp';

function fakeTrack(kind: 'audio' | 'video', enabled = false) {
  return {
    kind,
    enabled,
    readyState: 'live',
    id: `${kind}-${Math.random()}`,
    stop: vi.fn(),
    getSettings: () => ({}),
    onended: null as unknown
  };
}

function fakeStream(kind: 'audio' | 'video', enabled = false) {
  return makeStream(fakeTrack(kind, enabled));
}

describe('a 1-on-1 call whose device cannot be opened as it starts', () => {
  function fakeTransceiver(track: unknown) {
    const sender = Object.assign(makeSender(track as MediaStreamTrack), {
      getParameters: () => ({encodings: [{}]}),
      setParameters: vi.fn(async() => {})
    });
    return {
      mid: null as string | null,
      direction: 'sendrecv',
      currentDirection: null as string | null,
      sender,
      receiver: {track: fakeTrack('audio')}
    };
  }

  class FakePeerConnection {
    public iceConnectionState = 'new';
    public connectionState = 'new';
    public signalingState = 'stable';
    public localDescription: unknown = null;
    public remoteDescription: unknown = null;
    public addTransceiver = vi.fn((track: unknown) => fakeTransceiver(track));
    public createDataChannel = vi.fn(() => ({
      readyState: 'connecting',
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      close: vi.fn()
    }));
    public getTransceivers = vi.fn(() => [] as unknown[]);
    public getSenders = vi.fn(() => [] as unknown[]);
    public getStats = vi.fn(async() => new Map());
    public addEventListener = vi.fn();
    public removeEventListener = vi.fn();
    public close = vi.fn();
  }

  function makeIncomingCall() {
    const {instance} = makeCallInstance({isOutgoing: false, video: true});
    const hangUp = vi.spyOn(instance, 'hangUp');
    return {instance, hangUp};
  }

  beforeEach(() => {
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
    vi.stubGlobal('MediaStream', class {});
    vi.stubGlobal('AudioContext', class {
      public close = vi.fn(async() => {});
    });
    mocks.getCallStream.mockReset().mockImplementation(async() => fakeStream('audio', true));
    mocks.getStream.mockReset().mockImplementation(async() => fakeStream('video', true));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('goes on without the camera of a video call', async() => {
    mocks.getStream.mockRejectedValue(new DOMException('Requested device not found', 'NotFoundError'));
    const {instance, hangUp} = makeIncomingCall();
    const onStartMediaError = vi.fn();
    instance.addEventListener('startMediaError', onStartMediaError);

    await expect((instance as any).joinPhoneCall([], true, true)).resolves.toBeUndefined();

    expect(onStartMediaError.mock.calls).toEqual([['video']]);

    expect(mocks.getStream).toHaveBeenCalledTimes(1);
    expect(hangUp).not.toHaveBeenCalled();
    expect((instance as any).p2p.isStarting).toBe(false);
    expect(instance.isSharingVideo).toBe(false);
    expect(instance.isMuted).toBe(false);
  });

  it('goes on without the microphone it may not open', async() => {
    mocks.getCallStream.mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
    const {instance, hangUp} = makeIncomingCall();
    const onStartMediaError = vi.fn();
    instance.addEventListener('startMediaError', onStartMediaError);

    await expect((instance as any).joinPhoneCall([], false, true)).resolves.toBeUndefined();

    expect(onStartMediaError.mock.calls).toEqual([['audio']]);
    expect(hangUp).not.toHaveBeenCalled();
    expect((instance as any).p2p.isStarting).toBe(false);
    expect(instance.isMuted).toBe(true);
  });

  it('starts with the microphone as its button was left while the call rang', async() => {
    const {instance} = makeIncomingCall();
    const onMuted = vi.fn();
    instance.addEventListener('muted', onMuted);
    expect(instance.isMuted).toBe(false);
    await instance.toggleMuted();
    expect(instance.isMuted).toBe(true);
    expect(onMuted.mock.calls).toEqual([[true]]);

    await (instance as any).joinPhoneCall([], false, true);
    expect(mocks.getCallStream).not.toHaveBeenCalled();
    expect(instance.isMuted).toBe(true);

    await instance.toggleMuted();
    expect(mocks.getCallStream).toHaveBeenCalledOnce();
    expect(instance.isMuted).toBe(false);
  });

  it.each([true, false])('keeps the camera off when switched off while ringing (outgoing = %s)', async(isOutgoing) => {
    const {instance} = makeCallInstance({isOutgoing, video: true});
    instance.overrideConnectionState(CALL_STATE.PENDING);
    const connectedCall = instance.call as PhoneCall.phoneCall;
    instance.setPhoneCall(isOutgoing ?
      {...connectedCall, _: 'phoneCallWaiting', receive_date: 1} :
      {...connectedCall, _: 'phoneCallRequested', g_a_hash: new Uint8Array(32)});
    const changed = vi.fn();
    instance.addEventListener('mediaState', changed);
    expect.soft(instance.isSharingVideo).toBe(true);
    await instance.toggleVideoSharing();
    expect(changed).toHaveBeenCalledWith(expect.objectContaining({type: 'input', videoState: 'inactive'}));
    expect(instance.isSharingVideo).toBe(false);

    instance.setPhoneCall(connectedCall);
    vi.spyOn(instance as any, 'sendOffer').mockResolvedValue(undefined);
    await (instance as any).joinPhoneCall([], true, true);
    expect(mocks.getStream).not.toHaveBeenCalled();
    expect(instance.isSharingVideo).toBe(false);
    expect(instance.isMuted).toBe(false);
    await instance.hangUp();
  });

  it('keeps a voice call audio-only when the camera button is pressed while ringing', async() => {
    const {instance} = makeCallInstance({isOutgoing: false});
    instance.overrideConnectionState(CALL_STATE.PENDING);
    await instance.toggleVideoSharing();
    expect(instance.isSharingVideo).toBe(false);
    await (instance as any).joinPhoneCall([], false, true);
    expect(mocks.getStream).not.toHaveBeenCalled();
    await instance.hangUp();
  });

  it('lets the camera be turned back on before answer without opening it early', async() => {
    const {instance} = makeIncomingCall();
    await instance.toggleVideoSharing();
    await instance.toggleVideoSharing();
    expect(instance.isSharingVideo).toBe(true);
    expect(mocks.getStream).not.toHaveBeenCalled();
    await (instance as any).joinPhoneCall([], true, true);
    expect(mocks.getStream).toHaveBeenCalledOnce();
    expect(instance.isSharingVideo).toBe(true);
    await instance.hangUp();
  });

  it('is muted by a press made while its microphone is still opening', async() => {
    let captured!: (stream: unknown) => void;
    mocks.getCallStream.mockImplementationOnce(() => new Promise((resolve) => captured = resolve));
    const {instance} = makeIncomingCall();
    const joining = (instance as any).joinPhoneCall([], false, true);
    await vi.waitFor(() => expect(captured).toBeDefined());
    expect(instance.isMuted).toBe(false);
    await instance.toggleMuted();
    expect(instance.isMuted).toBe(true);

    const microphone = fakeStream('audio', true);
    captured(microphone);
    await joining;
    expect(mocks.getCallStream).toHaveBeenCalledOnce();
    expect(microphone.getTracks()[0].enabled).toBe(false);
    expect(instance.isMuted).toBe(true);
  });

  it('opens the microphone when it was muted and unmuted again while the call rang', async() => {
    const {instance} = makeIncomingCall();
    await instance.toggleMuted();
    await instance.toggleMuted();
    expect(instance.isMuted).toBe(false);
    await (instance as any).joinPhoneCall([], false, true);
    expect(mocks.getCallStream).toHaveBeenCalledOnce();
    expect(instance.isMuted).toBe(false);
  });

  async function joinWithoutMicrophoneAndBindSharedAudio() {
    mocks.getCallStream.mockRejectedValueOnce(new DOMException('Permission denied', 'NotAllowedError'));
    const {instance} = makeIncomingCall();
    await (instance as any).joinPhoneCall([], false, true);
    const p2p = (instance as any).p2p;

    const shared = fakeTransceiver(null);
    shared.mid = (instance as any).getMediaMids().audio;
    p2p.connection.getTransceivers.mockReturnValue([shared]);
    await (instance as any).bindLocalAudioToSharedRemoteOffer();
    expect(p2p.senders.audio).toBe(shared.sender);
    return {instance, p2p, shared};
  }

  it('announces the placeholder of the microphone it began without, after the caller\'s offer', async() => {
    const {instance} = await joinWithoutMicrophoneAndBindSharedAudio();

    expect((instance as any).shouldSendLocalOfferAfterRemoteAnswer()).toBe(true);
  });

  it('puts a microphone that opens after the caller\'s offer came on the shared section\'s sender', async() => {
    let captured!: (stream: unknown) => void;
    mocks.getCallStream.mockImplementationOnce(() => new Promise((resolve) => captured = resolve));
    const {instance} = makeIncomingCall();
    const joining = (instance as any).joinPhoneCall([], false, true);
    await vi.waitFor(() => expect(captured).toBeDefined());
    const p2p = (instance as any).p2p;

    const shared = fakeTransceiver(null);
    shared.mid = (instance as any).getMediaMids().audio;
    p2p.connection.getTransceivers.mockReturnValue([shared]);
    await (instance as any).bindLocalAudioToSharedRemoteOffer();
    expect(p2p.senders.audio).toBe(shared.sender);

    const microphone = fakeStream('audio', true);
    captured(microphone);
    await joining;

    expect(shared.sender.track).toBe(microphone.getTracks()[0]);
    expect(instance.isMuted).toBe(false);
  });

  it('puts a microphone that opens while the caller\'s offer moves the audio on the shared section\'s sender', async() => {
    let captured!: (stream: unknown) => void;
    mocks.getCallStream.mockImplementationOnce(() => new Promise((resolve) => captured = resolve));
    const {instance} = makeIncomingCall();
    const joining = (instance as any).joinPhoneCall([], false, true);
    await vi.waitFor(() => expect(captured).toBeDefined());
    const p2p = (instance as any).p2p;

    const shared = fakeTransceiver(null);
    shared.mid = (instance as any).getMediaMids().audio;
    let letGo!: () => void;
    let replacements = new Promise<void>((resolve) => letGo = resolve);
    shared.sender.replaceTrack = vi.fn((track: MediaStreamTrack) => replacements = replacements.then(() => {
      shared.sender.track = track;
    }));
    p2p.connection.getTransceivers.mockReturnValue([shared]);
    const binding = (instance as any).bindLocalAudioToSharedRemoteOffer();

    const microphone = fakeStream('audio', true);
    captured(microphone);
    await new Promise((resolve) => setTimeout(resolve));
    letGo();
    await binding;
    await joining;

    expect(p2p.senders.audio).toBe(shared.sender);
    expect(shared.sender.track).toBe(microphone.getTracks()[0]);
    expect(instance.isMuted).toBe(false);
  });

  it('lets the microphone opened later reach the peer of a call that began without it', async() => {
    const {instance, p2p, shared} = await joinWithoutMicrophoneAndBindSharedAudio();

    await (instance as any).toggleStream('audio', true);

    expect(shared.sender.replaceTrack).toHaveBeenLastCalledWith(p2p.streams.ownAudio.getTracks()[0]);
    expect(instance.isMuted).toBe(false);
  });

  describe('a device button pressed while the call is still opening the device', () => {
    function deferCaptures(kind: 'audio' | 'video') {
      const captures: ReturnType<typeof deferred<unknown>>[] = [];
      const getDeviceStream = kind === 'audio' ? mocks.getCallStream : mocks.getStream;
      getDeviceStream.mockImplementation(() => {
        const capture = deferred<unknown>();
        captures.push(capture);
        return capture.promise;
      });
      const openAll = () => captures.map((capture) => {
        const track = fakeTrack(kind, true);
        capture.resolve(makeStream(track));
        return track;
      });
      return {captures, openAll};
    }

    const areStopped = (tracks: ReturnType<typeof fakeTrack>[]) => tracks.map((track) => track.stop.mock.calls.length > 0);

    it('opens one microphone: a press while the call opens it mutes it before a sound leaves', async() => {
      const {captures, openAll} = deferCaptures('audio');
      const {instance} = makeIncomingCall();
      const joining = (instance as any).joinPhoneCall([], false, true);
      await vi.waitFor(() => expect(captures).toHaveLength(1));
      expect(instance.isMuted).toBe(false);

      const pressing = instance.toggleMuted();
      expect(instance.isMuted).toBe(true);
      const microphones = openAll();
      await Promise.all([joining, pressing]);
      expect(captures).toHaveLength(1);
      expect(instance.isMuted).toBe(true);
      expect(microphones.some((track) => track.enabled)).toBe(false);

      await instance.hangUp('phoneCallDiscardReasonHangup');
      expect(areStopped(microphones)).toEqual([true]);
    });

    it('opens one microphone for two presses in a call begun muted, stopped with the call', async() => {
      const {captures, openAll} = deferCaptures('audio');
      const {instance} = makeIncomingCall();
      await instance.toggleMuted();
      await (instance as any).joinPhoneCall([], false, true);
      expect(captures).toHaveLength(0);
      expect(instance.isMuted).toBe(true);

      const pressing = [instance.toggleMuted(), instance.toggleMuted()];
      expect(captures).toHaveLength(1);
      const microphones = openAll();
      await Promise.all(pressing);
      expect(instance.isMuted).toBe(false);

      await instance.hangUp('phoneCallDiscardReasonHangup');
      expect(areStopped(microphones)).toEqual([true]);
    });

    it('keeps the camera off when switched off while the microphone permission is pending', async() => {
      const {captures, openAll} = deferCaptures('audio');
      const {instance} = makeIncomingCall();
      const joining = (instance as any).joinPhoneCall([], true, true);
      await vi.waitFor(() => expect(captures).toHaveLength(1));
      expect.soft(instance.isSharingVideo).toBe(true);
      expect(instance.getVideoElement('input')).toBeUndefined();
      await instance.setInputVideoDeviceId('camera');
      expect(mocks.getStream).not.toHaveBeenCalled();

      await instance.toggleVideoSharing();
      openAll();
      await joining;
      expect(mocks.getStream).not.toHaveBeenCalled();
      expect(instance.isSharingVideo).toBe(false);
      await instance.hangUp();
    });

    it('opens one camera, sent once and stopped with the call', async() => {
      const {captures, openAll} = deferCaptures('video');
      const {instance} = makeIncomingCall();
      const joining = (instance as any).joinPhoneCall([], true, true);
      await vi.waitFor(() => expect(captures).toHaveLength(1));
      const {connection} = (instance as any).p2p;

      const pressing = instance.toggleVideoSharing();
      const cameras = openAll();
      await Promise.all([joining, pressing]);
      expect(instance.isSharingVideo).toBe(true);
      const sent = connection.addTransceiver.mock.calls.filter(([track]: [{kind: string}]) => track.kind === 'video');
      expect(sent).toHaveLength(1);

      await instance.hangUp('phoneCallDiscardReasonHangup');
      expect(areStopped(cameras)).toEqual([true]);
    });

    it.each([true, false])('offers a late camera once the callee audio is acknowledged (ack first = %s)', async(ackFirst) => {
      const {captures, openAll} = deferCaptures('video');
      const {instance} = makeIncomingCall();
      const sent = vi.spyOn(instance, 'sendCallSignalingData').mockResolvedValue(undefined);
      const call = instance as any;
      const joining = call.joinPhoneCall([], true, true);
      await vi.waitFor(() => expect(captures).toHaveLength(1));

      const {connection} = call.p2p;
      const sdp = [
        'v=0', 'm=audio 9 UDP/TLS/RTP/SAVPF 111', 'a=mid:0', 'a=sendrecv', 'a=rtpmap:111 opus/48000/2',
        'a=ice-ufrag:local', 'a=ice-pwd:localpassword', 'a=fingerprint:sha-256 AA:BB', 'a=setup:active',
        'a=ssrc:1111 cname:local', 'm=video 9 UDP/TLS/RTP/SAVPF 96', 'a=mid:3333', 'a=recvonly',
        'a=rtpmap:96 VP8/90000', ''
      ].join('\r\n');
      connection.createAnswer = async() => ({type: 'answer', sdp});
      connection.createOffer = async() => ({
        type: 'offer',
        sdp: sdp + 'm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=mid:1\r\na=sendrecv\r\na=rtpmap:96 VP8/90000\r\na=ssrc:4444 cname:local\r\n'
      });
      connection.setRemoteDescription = async(description: RTCSessionDescriptionInit) => connection.remoteDescription = description;
      connection.setLocalDescription = async(description: RTCSessionDescriptionInit) => connection.localDescription = description;
      const audio = {type: 'audio', ssrc: '2222', payloadTypes: [{id: 111, name: 'opus', clockrate: 48000, channels: 2}]};
      const video = {type: 'video', ssrc: '3333', payloadTypes: [{id: 96, name: 'VP8', clockrate: 90000}]};
      const offer = {'@type': 'NegotiateChannels', exchangeId: '51', contents: [audio, video]};
      await call.processSignalingMessage(REMOTE_SETUP);
      await call.processSignalingMessage(offer);
      const ack = sent.mock.lastCall![0];
      expect(ack).toMatchObject({'@type': 'NegotiateChannels', contents: [{type: 'audio'}]});
      if(ackFirst) await call.processSignalingMessage(ack);
      openAll();
      await joining;
      expect(instance.isSharingVideo).toBe(true);
      if(!ackFirst) {
        expect(sent.mock.lastCall![0]).toBe(ack);
        await call.processSignalingMessage(ack);
      }

      const offers = sent.mock.calls.flatMap(([message]) =>
        message['@type'] === 'NegotiateChannels' && message.exchangeId !== offer.exchangeId ?
          [message.contents.map((content) => content.type)] : []);
      expect(offers).toEqual([['audio'], ['audio', 'video']]);
      await instance.hangUp();
    });

    it('says the microphone was refused, and asks for it again on the next press', async() => {
      const {captures, openAll} = deferCaptures('audio');
      const {instance, hangUp} = makeIncomingCall();
      const joining = (instance as any).joinPhoneCall([], false, true);
      await vi.waitFor(() => expect(captures).toHaveLength(1));

      const refusal = new DOMException('Permission denied', 'NotAllowedError');
      captures[0].reject(refusal);
      await joining;
      expect(hangUp).not.toHaveBeenCalled();
      expect(instance.isMuted).toBe(true);

      const pressing = instance.toggleMuted();
      expect(captures).toHaveLength(2);
      captures[1].reject(refusal);
      await expect(pressing).rejects.toBe(refusal);

      const retrying = instance.toggleMuted();
      expect(captures).toHaveLength(3);
      openAll();
      await retrying;
      expect(instance.isMuted).toBe(false);
    });

    it('stops a microphone that opens only after the call has ended', async() => {
      const {captures, openAll} = deferCaptures('audio');
      const {instance} = makeIncomingCall();
      const joining = (instance as any).joinPhoneCall([], false, true);
      await vi.waitFor(() => expect(captures).toHaveLength(1));

      const pressing = instance.toggleMuted();
      await instance.hangUp('phoneCallDiscardReasonHangup');
      const microphones = openAll();
      const results = await Promise.allSettled([joining, pressing]);

      expect(results.map(({status}) => status)).toEqual(['rejected', 'fulfilled']);
      expect(areStopped(microphones)).toEqual([true]);
    });
  });
});

describe('CallInstance P2P recovery', () => {
  function offerSdp(ufrag: string) {
    return [
      'v=0',
      'o=- 1 2 IN IP4 127.0.0.1',
      's=-',
      't=0 0',
      'a=group:BUNDLE 0 3',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'c=IN IP4 0.0.0.0',
      `a=ice-ufrag:${ufrag}`,
      'a=ice-pwd:localpassword',
      'a=ice-options:trickle',
      'a=fingerprint:sha-256 AA:BB',
      'a=setup:actpass',
      'a=mid:0',
      'a=sendrecv',
      'a=rtcp-mux',
      'a=rtpmap:111 opus/48000/2',
      'a=fmtp:111 minptime=10;useinbandfec=1',
      'a=ssrc:1111 cname:local',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'c=IN IP4 0.0.0.0',
      `a=ice-ufrag:${ufrag}`,
      'a=ice-pwd:localpassword',
      'a=fingerprint:sha-256 AA:BB',
      'a=setup:actpass',
      'a=mid:3',
      'a=sctp-port:5000',
      ''
    ].join('\r\n');
  }

  function makeConnection(over: Record<string, unknown> = {}) {
    let ufrag = 'local1';
    const connection: any = {
      iceConnectionState: 'new',
      connectionState: 'new',
      signalingState: 'stable',
      localDescription: null as unknown,
      remoteDescription: null as unknown,
      restartIce: vi.fn(() => {
        ufrag = ufrag === 'local1' ? 'local2' : ufrag + '+';
      }),
      createOffer: vi.fn(async() => ({type: 'offer', sdp: offerSdp(ufrag)})),
      createAnswer: vi.fn(async() => ({type: 'answer', sdp: offerSdp(ufrag)})),
      setLocalDescription: vi.fn(async(description: RTCSessionDescriptionInit) => {
        if(description.type === 'rollback') {
          connection.signalingState = 'stable';
          connection.localDescription = null;
          return;
        }

        connection.localDescription = description;
        connection.signalingState = description.type === 'offer' ? 'have-local-offer' : 'stable';
      }),
      setRemoteDescription: vi.fn(async(description: RTCSessionDescriptionInit) => {
        connection.remoteDescription = description;
        connection.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
      }),
      getTransceivers: vi.fn((): unknown[] => []),
      addTransceiver: vi.fn((kind: string, init: RTCRtpTransceiverInit) => ({
        mid: null as string | null,
        direction: init?.direction,
        receiver: {track: {kind}},
        sender: {track: null as MediaStreamTrack | null}
      })),
      getStats: vi.fn(async() => new Map()),
      close: vi.fn(),
      ...over
    };
    return connection;
  }

  const remoteSetup = {
    '@type': 'InitialSetup' as const,
    ufrag: 'remote1',
    pwd: 'remotepassword',
    renomination: false,
    fingerprints: [{hash: 'sha-256', fingerprint: 'CC:DD', setup: 'active'}]
  };

  // Every engine a test starts listens on `window`; stopped after each test.
  const recoveries: {stop: () => void}[] = [];

  function makeCall(options: {isOutgoing: boolean, p2p?: Record<string, unknown>}) {
    const {instance, discardCall, log} = makeCallInstance({isOutgoing: options.isOutgoing});
    const sent: P2PMessage[] = [];
    (instance as any).sendCallSignalingData = vi.fn(async(message: P2PMessage) => {
      sent.push(message);
    });

    const connection = makeConnection();
    const noTrack: MediaStreamTrack | null = null;
    const silenceTrack = {kind: 'audio', enabled: false, stop: vi.fn()};
    const silenceStream = {getTracks: () => [silenceTrack], getAudioTracks: () => [silenceTrack]};
    const p2p: any = {
      connection,
      audio: {srcObject: null},
      audioContext: {close: vi.fn(async() => {})},
      handledRemoteExchangeIds: new Set<string>(),
      appliedRemoteExchangeIds: new Set<string>(),
      supersededLocalExchangeIds: new Set<string>(),
      pendingCandidates: [] as unknown[],
      silence: silenceStream,
      streams: {ownAudio: silenceStream},
      transceivers: {audio: {mid: '0', sender: {track: noTrack}, receiver: {track: noTrack}}},
      senders: {audio: {track: noTrack}},
      remoteMediaState: {
        isBatteryLow: false,
        screencastState: 'inactive',
        videoState: 'inactive',
        videoRotation: 0,
        isMuted: true
      },
      exchangeId: 100,
      ...options.p2p
    };
    (instance as any).p2p = p2p;
    p2p.recovery = (instance as any).createP2pRecovery(connection);
    p2p.stats = (instance as any).createP2pStats(connection);
    p2p.recovery.start();
    recoveries.push(p2p.recovery, p2p.stats);

    const setIceState = (state: RTCIceConnectionState) => {
      connection.iceConnectionState = state;
      (instance as any).onIceConnectionStateChange(connection);
    };

    return {connection, discardCall, instance, log, p2p, sent, setIceState};
  }

  beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance']});
    vi.stubGlobal('MediaStream', class {});
    mocks.tryAddCandidate.mockClear();
  });

  afterEach(() => {
    recoveries.splice(0).forEach((recovery) => recovery.stop());
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('the restart', () => {
    it('restarts ICE from the caller when ICE fails, and sends a new InitialSetup with the offer', async() => {
      const {connection, instance, p2p, sent, setIceState} = makeCall({
        isOutgoing: true,
        p2p: {remoteSetup, lastLocalSetupKey: 'old'}
      });
      setIceState('connected');
      sent.length = 0;

      setIceState('failed');
      await vi.waitFor(() => expect(sent.map((message) => message['@type'])).toEqual(['InitialSetup', 'NegotiateChannels']));

      expect(connection.restartIce).toHaveBeenCalledTimes(1);
      expect((sent[0] as Extract<P2PMessage, {'@type': 'InitialSetup'}>).ufrag).toBe('local2');
      expect(p2p.pendingLocalExchangeId).toBe((sent[1] as Extract<P2PMessage, {'@type': 'NegotiateChannels'}>).exchangeId);
      expect(instance.connectionState).toBe(CALL_STATE.CONNECTED);
    });

    it('re-sends no InitialSetup for an offer whose credentials did not change', async() => {
      const {instance, sent} = makeCall({isOutgoing: true, p2p: {remoteSetup}});

      await (instance as any).sendOffer();
      (instance as any).p2p.connection.signalingState = 'stable';
      await (instance as any).sendOffer();

      expect(sent.map((message) => message['@type'])).toEqual(['InitialSetup', 'NegotiateChannels', 'NegotiateChannels']);
    });

    it('postpones a restart over an offer in flight and retries it', async() => {
      const {connection, p2p, setIceState} = makeCall({isOutgoing: true, p2p: {remoteSetup}});
      setIceState('connected');
      p2p.isMakingOffer = true;

      setIceState('failed');
      expect(connection.restartIce).not.toHaveBeenCalled();

      p2p.isMakingOffer = false;
      await vi.advanceTimersByTimeAsync(P2P_ICE_RESTART_RETRY_MS);
      expect(connection.restartIce).toHaveBeenCalledTimes(1);
    });

    it('lets the callee restart too when the caller does not', async() => {
      const {connection, setIceState} = makeCall({isOutgoing: false, p2p: {remoteSetup}});
      setIceState('connected');
      setIceState('failed');
      expect(connection.restartIce).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(P2P_CALLEE_RESTART_DELAY_MS);
      expect(connection.restartIce).toHaveBeenCalledTimes(1);
      expect(connection.createOffer).toHaveBeenCalledTimes(1);
    });

    it('restarts when the browser comes back online', async() => {
      const {connection, setIceState} = makeCall({isOutgoing: false, p2p: {remoteSetup}});
      setIceState('connected');

      window.dispatchEvent(new Event('online'));

      expect(connection.restartIce).toHaveBeenCalledTimes(1);
    });
  });

  describe('the peer restarts', () => {
    it('applies the peer\'s new credentials with its offer and drops its own pending restart', async() => {
      const fromP2p = vi.spyOn(SDPBuilder, 'fromP2p');
      const {connection, p2p, sent, setIceState, instance} = makeCall({
        isOutgoing: false,
        p2p: {remoteSetup, appliedRemoteUfrag: 'remote1'}
      });
      setIceState('connected');
      setIceState('failed');

      const restartedSetup = {...remoteSetup, ufrag: 'remote2', pwd: 'remotepassword2'};
      await (instance as any).processSignalingMessage(restartedSetup);
      await (instance as any).processSignalingMessage({
        '@type': 'NegotiateChannels',
        exchangeId: 'r1',
        contents: [{
          type: 'audio',
          ssrc: '2222',
          payloadTypes: [{id: 111, name: 'opus', clockrate: 48000, channels: 2}],
          rtpExtensions: []
        }]
      });

      expect(fromP2p).toHaveBeenCalledTimes(1);
      expect(fromP2p.mock.calls[0][0].setup.ufrag).toBe('remote2');
      expect(connection.setRemoteDescription).toHaveBeenCalledWith(expect.objectContaining({type: 'offer'}));
      expect(connection.setRemoteDescription.mock.calls[0][0].sdp).toContain('a=ice-ufrag:remote2');
      expect(p2p.appliedRemoteUfrag).toBe('remote2');
      expect(sent.map((message) => message['@type'])).toContain('NegotiateChannels');

      await vi.advanceTimersByTimeAsync(P2P_CALLEE_RESTART_DELAY_MS * 2);
      expect(connection.restartIce).not.toHaveBeenCalled();
    });

    it('takes an identical repeated InitialSetup as a no-op', async() => {
      const fromP2p = vi.spyOn(SDPBuilder, 'fromP2p');
      const {connection, instance, p2p} = makeCall({isOutgoing: true, p2p: {remoteSetup, appliedRemoteUfrag: 'remote1'}});

      await (instance as any).processSignalingMessage({...remoteSetup});

      expect(p2p.remoteSetup).toEqual(remoteSetup);
      expect(fromP2p).not.toHaveBeenCalled();
      expect(connection.setRemoteDescription).not.toHaveBeenCalled();
    });
  });

  describe('glare and superseded offers', () => {
    it('rolls the callee\'s offer back for the caller\'s, and ignores the late answer to it', async() => {
      vi.spyOn(SDPBuilder, 'fromP2p').mockReturnValue('v=0\r\n');
      const {connection, instance, p2p} = makeCall({isOutgoing: false, p2p: {remoteSetup}});
      await (instance as any).sendOffer();
      const ownExchangeId = p2p.pendingLocalExchangeId;
      expect(connection.signalingState).toBe('have-local-offer');

      const negotiation = (exchangeId: string) => ({
        '@type': 'NegotiateChannels',
        exchangeId,
        contents: [{
          type: 'audio',
          ssrc: '2222',
          payloadTypes: [{id: 111, name: 'opus', clockrate: 48000, channels: 2}],
          rtpExtensions: [] as unknown[]
        }]
      });
      await (instance as any).processSignalingMessage(negotiation('caller-offer'));

      expect(connection.setLocalDescription).toHaveBeenCalledWith({type: 'rollback'});
      expect(connection.setRemoteDescription).toHaveBeenCalledTimes(1);
      expect(p2p.supersededLocalExchangeIds.has(ownExchangeId)).toBe(true);

      await (instance as any).processSignalingMessage(negotiation(ownExchangeId));
      expect(connection.setRemoteDescription).toHaveBeenCalledTimes(1);
    });

    it('keeps the peer\'s candidates for a superseded offer while their credentials are current', async() => {
      const {instance, p2p} = makeCall({isOutgoing: true, p2p: {remoteSetup}});
      p2p.supersededLocalExchangeIds.add('old');
      p2p.connection.remoteDescription = {type: 'answer', sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=mid:0\r\na=ice-ufrag:remote1\r\n'};

      await (instance as any).processSignalingMessage({
        '@type': 'Candidates',
        exchangeId: 'old',
        ufrag: 'remote1',
        candidates: [{sdpString: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '0', sdpMLineIndex: 0}]
      });
      await (instance as any).processSignalingMessage({
        '@type': 'Candidates',
        exchangeId: 'old',
        ufrag: 'stale',
        candidates: [{sdpString: 'candidate:2 1 udp 1 1.2.3.4 6 typ host', sdpMid: '0', sdpMLineIndex: 0}]
      });

      expect(mocks.tryAddCandidate).toHaveBeenCalledTimes(1);
      expect(mocks.tryAddCandidate.mock.calls[0][2]).toMatchObject({sdpString: 'candidate:1 1 udp 1 1.2.3.4 5 typ host'});
      expect(p2p.pendingCandidates).toHaveLength(0);
    });
  });

  describe('giving up and cleaning up', () => {
    it('reports CONNECTING while recovering a call that never connected, and hangs up after 20 s', async() => {
      const {connection, discardCall, instance, setIceState} = makeCall({isOutgoing: true, p2p: {remoteSetup}});
      setIceState('checking');
      connection.connectionState = 'failed';
      (instance as any).onUpdate({'@type': 'updatePhoneCallConnectionState', connectionState: 'failed'});
      setIceState('failed');

      expect(instance.connectionState).toBe(CALL_STATE.CONNECTING);
      await vi.advanceTimersByTimeAsync(P2P_NEVER_CONNECTED_FAILURE_TIMEOUT_MS - 1);
      expect(discardCall).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(1);
      expect(discardCall).toHaveBeenCalledWith('call', 0, {_: 'phoneCallDiscardReasonDisconnect'}, false);
      expect(instance.connectionState).toBe(CALL_STATE.CLOSED);
    });

    it('leaves no listener or timer behind once the call ends', async() => {
      const {connection, instance, setIceState} = makeCall({isOutgoing: true, p2p: {remoteSetup}});
      setIceState('connected');
      setIceState('disconnected');
      (instance as any).p2p.stats.start();

      await instance.hangUp('phoneCallDiscardReasonHangup');
      expect((instance as any).p2p).toBeUndefined();
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(P2P_NEVER_CONNECTED_FAILURE_TIMEOUT_MS * 2);

      expect(connection.restartIce).not.toHaveBeenCalled();
      expect(connection.getStats).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });

    it('stops a real stats poller with the engine', async() => {
      const {connection, instance} = makeCall({isOutgoing: true});
      const stats = (instance as any).p2p.stats as P2PCallStats;
      stats.start();
      await vi.advanceTimersByTimeAsync(1000);
      expect(connection.getStats).toHaveBeenCalledTimes(1);

      (instance as any).stopPhoneCall();
      await vi.advanceTimersByTimeAsync(5000);
      expect(connection.getStats).toHaveBeenCalledTimes(1);
    });
  });
});

describe('CallInstance P2P telemetry', () => {
  const ENCRYPTION_KEY = new Uint8Array(256).fill(0xAB);

  function makeCall(appCallsManager: Record<string, unknown>) {
    const instance = new CallInstance({
      isOutgoing: true,
      interlocutorUserId: 123 as UserId,
      managers: {appCallsManager} as any
    });
    const log = Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn()});
    (instance as any).log = log;
    instance.encryptionKey = ENCRYPTION_KEY;
    return {instance, log};
  }

  function startEngine(instance: CallInstance) {
    const track = {kind: 'audio', enabled: true, stop: vi.fn()};
    const stream = {getTracks: () => [track], getAudioTracks: () => [track]};
    const connection = {
      iceConnectionState: 'connected',
      connectionState: 'connected',
      signalingState: 'stable',
      getStats: vi.fn(async() => new Map([
        ['T', {id: 'T', type: 'transport', selectedCandidatePairId: 'CP'}],
        ['CP', {id: 'CP', type: 'candidate-pair', localCandidateId: 'L', remoteCandidateId: 'R', availableOutgoingBitrate: 48000}],
        ['L', {id: 'L', type: 'local-candidate', candidateType: 'host', protocol: 'udp', address: '10.0.0.2', port: 5000}],
        ['R', {id: 'R', type: 'remote-candidate', candidateType: 'relay', protocol: 'udp', address: '198.51.100.9', port: 3478}]
      ])),
      close: vi.fn()
    };
    const dataChannel = {readyState: 'open', send: vi.fn(), close: vi.fn()};
    const p2p: any = {
      connection,
      dataChannel,
      audio: {srcObject: null},
      audioContext: {close: vi.fn(async() => {})},
      streams: {ownAudio: stream},
      silence: {getTracks: (): unknown[] => []},
      senders: {}
    };
    (instance as any).p2p = p2p;
    p2p.stats = (instance as any).createP2pStats(connection);
    p2p.stats.start();
    return {connection, dataChannel, p2p};
  }

  const phoneCall = (over: Record<string, unknown>) => ({
    _: 'phoneCall',
    id: '7',
    access_hash: '99',
    pFlags: {},
    ...over
  }) as unknown as PhoneCall;

  beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance']});
    vi.stubGlobal('MediaStream', class {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('keeps the priority of an outgoing call the same before and after delivery', () => {
    const {instance} = makeCall({});
    instance.setPhoneCall(phoneCall({_: 'phoneCallWaiting'}));
    instance.overrideConnectionState(CALL_STATE.REQUESTING);
    const waiting = instance.sortIndex;

    instance.setPhoneCall(phoneCall({_: 'phoneCallWaiting', receive_date: 1}));
    instance.overrideConnectionState(CALL_STATE.PENDING);
    expect(waiting).toBe(instance.sortIndex);
  });

  describe('call input for phone.* methods', () => {
    it('keeps the access hash the final phoneCallDiscarded no longer has', () => {
      const {instance} = makeCall({});
      instance.setPhoneCall(phoneCall({_: 'phoneCallWaiting', id: -1, access_hash: ''}));
      expect(instance.getInputPhoneCall()).toBeUndefined();

      instance.setPhoneCall(phoneCall({}));
      instance.setPhoneCall({_: 'phoneCallDiscarded', id: '7', pFlags: {}} as PhoneCall);

      expect(instance.getInputPhoneCall()).toEqual({_: 'inputPhoneCall', id: '7', access_hash: '99'});
    });
  });

  describe('signal bars', () => {
    it('are published as they change', async() => {
      const {instance} = makeCall({});
      const onBars = vi.fn();
      instance.addEventListener('signalBars', onBars);
      expect(instance.signalBars).toBeUndefined();
      startEngine(instance);
      (instance as any).onUpdate({'@type': 'updatePhoneCallConnectionState', 'connectionState': 'connected'});

      await vi.advanceTimersByTimeAsync(3000);

      expect(instance.signalBars).toBe(4);
      expect(onBars).toHaveBeenCalledTimes(1);
      expect(onBars).toHaveBeenCalledWith(4);
    });

    it('are dropped when the call stops being connected, so a reconnect shows no stale reading', async() => {
      const {instance} = makeCall({});
      startEngine(instance);
      const update = (connectionState: RTCPeerConnectionState) => (instance as any).onUpdate({
        '@type': 'updatePhoneCallConnectionState',
        connectionState
      });
      update('connected');
      await vi.advanceTimersByTimeAsync(3000);
      expect(instance.signalBars).toBe(4);

      update('disconnected');

      expect(instance.signalBars).toBeUndefined();

      await vi.advanceTimersByTimeAsync(3000);
      expect(instance.signalBars).toBeUndefined();
    });
  });

  describe('low battery', () => {
    it('goes out in the MediaState', () => {
      const {instance} = makeCall({});
      const {dataChannel} = startEngine(instance);
      (instance as any).isLowBattery = true;

      (instance as any).sendLocalMediaState();

      expect(JSON.parse(dataChannel.send.mock.calls[0][0])).toMatchObject({'@type': 'MediaState', 'lowBattery': true});
      expect(instance.getMediaState('input').lowBattery).toBe(true);
    });
  });

  describe('call debug log upload', () => {
    async function endConnectedCall(appCallsManager: Record<string, unknown>, byPeer = false) {
      const {instance, log} = makeCall({discardCall: vi.fn(async() => {}), ...appCallsManager});
      instance.setPhoneCall(phoneCall({}));
      startEngine(instance);
      (instance as any).p2pConnectionState = 'connected';
      instance.connectedAt = performance.now();
      await vi.advanceTimersByTimeAsync(2000);

      await instance.hangUp(byPeer ? {_: 'phoneCallDiscardReasonHangup'} : 'phoneCallDiscardReasonHangup', byPeer);
      await vi.advanceTimersByTimeAsync(0);
      return {instance, log};
    }

    it('sends the native stats log after a call that connected', async() => {
      const saveCallDebug = vi.fn(async() => true);
      const saveCallLog = vi.fn(async() => {});
      await endConnectedCall({saveCallDebug, saveCallLog});

      expect(saveCallDebug).toHaveBeenCalledTimes(1);
      const [input, json] = saveCallDebug.mock.calls[0] as unknown as [unknown, string];
      expect(input).toEqual({_: 'inputPhoneCall', id: '7', access_hash: '99'});
      const statsLog = JSON.parse(json);
      expect(statsLog.bitrate).toEqual([{b: 48}, {b: 48}]);
      expect(statsLog.network[0]).toEqual({c: 0, t: '0'});
      expect(statsLog.network.at(-1)).toMatchObject({local: 'p2p', remote: 'turn'});
      expect(saveCallLog).not.toHaveBeenCalled();
    });

    it('sends the gzipped full log when the server asks for it — with no key material', async() => {
      const saveCallDebug = vi.fn(async() => false);
      const saveCallLog = vi.fn(async(_input: unknown, _blob: Blob) => {});
      await endConnectedCall({saveCallDebug, saveCallLog}, true);

      await vi.waitFor(() => expect(saveCallLog).toHaveBeenCalledTimes(1));
      const [input, blob] = saveCallLog.mock.calls[0];
      expect(input).toEqual({_: 'inputPhoneCall', id: '7', access_hash: '99'});
      const text = new TextDecoder().decode(gunzipSync(new Uint8Array(await blob.arrayBuffer())));
      expect(text).toContain('events:');
      expect(text).toContain('hang up: phoneCallDiscardReasonHangup (by the peer)');
      expect(text).toContain('"bitrate":[{"b":48},{"b":48}]');
      expect(text.toLowerCase()).not.toContain('abababab');
    });

    it('never lets a failed upload fail the hang-up', async() => {
      const saveCallDebug = vi.fn(async() => {
        throw new Error('FLOOD_WAIT');
      });
      const {instance, log} = await endConnectedCall({saveCallDebug});

      expect(saveCallDebug).toHaveBeenCalled();
      expect((instance as any).p2p).toBeUndefined();
      expect(log.warn).toHaveBeenCalledWith('uploading the call debug log failed', expect.any(Error));
    });

    it('sends nothing for a call that never connected', async() => {
      const saveCallDebug = vi.fn(async() => true);
      const {instance} = makeCall({discardCall: vi.fn(async() => {}), saveCallDebug});
      instance.setPhoneCall(phoneCall({}));
      startEngine(instance);

      await instance.hangUp('phoneCallDiscardReasonHangup');
      await vi.advanceTimersByTimeAsync(0);

      expect(saveCallDebug).not.toHaveBeenCalled();
    });
  });
});

describe('CallInstance signaling guards', () => {
  function makeInstance(managers: Record<string, unknown> = {}) {
    const instance = new CallInstance({
      isOutgoing: false,
      interlocutorUserId: 123 as UserId,
      managers: managers as any
    });
    const log = Object.assign(vi.fn(), {error: vi.fn(), warn: vi.fn()});
    (instance as any).log = log;
    return {instance, log};
  }

  // The slice of engine state the signaling handlers read. The connection is a
  // stable one with no remote description yet, so candidates queue and a remote
  // offer is applied straight away.
  function makeP2p(over: Record<string, unknown> = {}): any {
    const noTrack: MediaStreamTrack | null = null;
    return {
      connection: {
        remoteDescription: null as unknown,
        localDescription: null as unknown,
        signalingState: 'stable',
        setRemoteDescription: vi.fn(async() => {}),
        setLocalDescription: vi.fn(async() => {}),
        createAnswer: vi.fn(async() => ({type: 'answer', sdp: ''})),
        getTransceivers: vi.fn(() => [])
      },
      handledRemoteExchangeIds: new Set<string>(),
      appliedRemoteExchangeIds: new Set<string>(),
      pendingCandidates: [] as unknown[],
      streams: {},
      transceivers: {audio: {sender: {track: noTrack}, receiver: {track: noTrack}}},
      senders: {audio: {track: noTrack}},
      remoteMediaState: {
        isBatteryLow: false,
        screencastState: 'inactive',
        videoState: 'inactive',
        videoRotation: 0,
        isMuted: true
      },
      exchangeId: 1,
      ...over
    };
  }

  const remoteSetup = {
    '@type': 'InitialSetup' as const,
    ufrag: 'abcd',
    pwd: 'secret',
    renomination: false,
    fingerprints: [{hash: 'sha-256', fingerprint: 'AA:BB', setup: 'active'}]
  };

  function negotiateChannels(codecName: string, exchangeId: unknown = '7') {
    return {
      '@type': 'NegotiateChannels',
      exchangeId,
      contents: [{
        type: 'audio',
        ssrc: '1234',
        payloadTypes: [{id: 111, name: codecName, clockrate: 48000, channels: 2}],
        rtpExtensions: [] as unknown[]
      }]
    };
  }

  function candidates(exchangeId: string, sdpString: string) {
    return {
      '@type': 'Candidates',
      exchangeId,
      candidates: [{sdpString, sdpMid: '0', sdpMLineIndex: 0}]
    };
  }

  describe('NegotiateChannels', () => {
    let fromP2p: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      fromP2p = vi.spyOn(SDPBuilder, 'fromP2p').mockReturnValue('v=0\r\n');
      fromP2p.mockClear();
      mocks.tryAddCandidate.mockClear();
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('builds the remote SDP from a well-formed negotiation', async() => {
      const {instance, log} = makeInstance({appCallsManager: {sendSignalingData: vi.fn(async() => {})}});
      (instance as any).encryptor = {encryptRawPacket: vi.fn(async() => ({bytes: new Uint8Array(1)}))};
      const p2p = makeP2p({remoteSetup});
      (instance as any).p2p = p2p;

      await (instance as any).processSignalingMessage(negotiateChannels('opus'));

      expect(fromP2p).toHaveBeenCalledTimes(1);
      expect(p2p.connection.setRemoteDescription).toHaveBeenCalledWith({type: 'offer', sdp: 'v=0\r\n'});
      expect(log.error).not.toHaveBeenCalled();
    });

    it('drops a negotiation whose codec name would end the SDP line early', async() => {
      const {instance, log} = makeInstance();
      const p2p = makeP2p({remoteSetup});
      (instance as any).p2p = p2p;

      await (instance as any).processSignalingMessage(negotiateChannels('opus\r\na=candidate:evil'));

      expect(fromP2p).not.toHaveBeenCalled();
      expect(p2p.connection.setRemoteDescription).not.toHaveBeenCalled();
      expect(p2p.pendingRemoteNegotiation).toBeUndefined();
      expect(log.error).toHaveBeenCalledWith(expect.stringContaining('NegotiateChannels'));
    });

    it('drops a negotiation whose exchange id is not a plain string', async() => {
      const {instance, log} = makeInstance();
      const p2p = makeP2p({remoteSetup});
      (instance as any).p2p = p2p;

      await (instance as any).processSignalingMessage(negotiateChannels('opus', 7));
      await (instance as any).processSignalingMessage(negotiateChannels('opus', 'x\r\ny'));

      expect(fromP2p).not.toHaveBeenCalled();
      expect(log.error).toHaveBeenCalledTimes(2);
    });

    it('drops a negotiation whose exchange id is longer than an id can be', async() => {
      const {instance, log} = makeInstance();
      const p2p = makeP2p({remoteSetup});
      (instance as any).p2p = p2p;

      await (instance as any).processSignalingMessage(negotiateChannels('opus', '7'.repeat(2000)));

      expect(fromP2p).not.toHaveBeenCalled();
      expect(p2p.handledRemoteExchangeIds.size).toBe(0);
      expect(log.error).toHaveBeenCalledTimes(1);
    });
  });

  describe('pending ICE candidates', () => {
    beforeEach(() => {
      mocks.tryAddCandidate.mockClear();
    });

    it('keeps only the newest candidates once the queue is full', async() => {
      const {instance, log} = makeInstance();
      const p2p = makeP2p();
      (instance as any).p2p = p2p;

      const total = P2P_MAX_PENDING_CANDIDATES + 40;
      for(let i = 0; i < total; ++i) {
        await (instance as any).processSignalingMessage(candidates('later', `candidate:${i}`));
      }

      expect(p2p.pendingCandidates).toHaveLength(P2P_MAX_PENDING_CANDIDATES);
      expect((p2p.pendingCandidates[0] as {sdpString: string}).sdpString).toBe('candidate:40');
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('ICE candidates'), expect.anything());
      expect(mocks.tryAddCandidate).not.toHaveBeenCalled();
    });

    it('keeps of a candidate only the fields the engine reads', async() => {
      const {instance, log} = makeInstance();
      const p2p = makeP2p();
      (instance as any).p2p = p2p;

      const message: any = candidates('later', 'candidate:1');
      message.ufrag = 'abcd';
      message.candidates[0].usernameFragment = 'abcd';
      message.candidates[0].padding = new Array(1000).fill({});
      await (instance as any).processSignalingMessage(message);

      expect(p2p.pendingCandidates).toEqual([{
        sdpString: 'candidate:1',
        sdpMid: '0',
        sdpMLineIndex: 0,
        usernameFragment: 'abcd',
        exchangeId: 'later',
        ufrag: 'abcd',
        appliedExchanges: 0
      }]);
      expect(log.error).not.toHaveBeenCalled();
    });

    it('takes the candidate of a client that sends null for what it does not have', async() => {
      const {instance, log} = makeInstance();
      const p2p = makeP2p();
      (instance as any).p2p = p2p;

      await (instance as any).processSignalingMessage({
        '@type': 'Candidates',
        'exchangeId': null,
        'ufrag': null,
        'candidates': [{sdpString: 'candidate:1', sdpMid: null, sdpMLineIndex: null, usernameFragment: null}]
      });

      expect(p2p.pendingCandidates).toHaveLength(1);
      expect(log.error).not.toHaveBeenCalled();
    });

    it.each([
      ['a candidate line too long to be one', (message: any) => message.candidates[0].sdpString = 'candidate:' + '1'.repeat(2000)],
      ['a candidate line that is not a string', (message: any) => message.candidates[0].sdpString = ['candidate:1']],
      ['a media id that is not a string', (message: any) => message.candidates[0].sdpMid = new Array(1000).fill({})],
      ['a media index that is not an integer', (message: any) => message.candidates[0].sdpMLineIndex = {}],
      ['a username fragment that is too long', (message: any) => message.candidates[0].usernameFragment = 'a'.repeat(2000)],
      ['an exchange id that is too long', (message: any) => message.exchangeId = '7'.repeat(2000)],
      ['a ufrag that is not a string', (message: any) => message.ufrag = {}],
      ['more candidates than the queue holds', (message: any) => {
        message.candidates = new Array(P2P_MAX_PENDING_CANDIDATES + 1).fill(message.candidates[0]);
      }],
      ['candidates that are not a list', (message: any) => message.candidates = {length: 1}]
    ])('drops a message with %s', async(_name, spoil) => {
      const {instance, log} = makeInstance();
      const p2p = makeP2p();
      (instance as any).p2p = p2p;

      const message: any = candidates('later', 'candidate:1');
      spoil(message);
      await (instance as any).processSignalingMessage(message);

      expect(p2p.pendingCandidates).toHaveLength(0);
      expect(log.error).toHaveBeenCalledWith(expect.stringContaining('Candidates'));
    });

    describe('given to the browser', () => {
      afterEach(() => {
        vi.useRealTimers();
      });

      it('are only so many for one set of the peer\'s credentials, and refilled only a while after they change', async() => {
        vi.useFakeTimers({toFake: ['performance']});
        const {instance, log} = makeInstance();
        const p2p = makeP2p({appliedRemoteUfrag: 'abcd'});
        p2p.connection.remoteDescription = {sdp: 'v=0\r\n'};
        (instance as any).p2p = p2p;

        let next = 0;
        const send = async(count: number) => {
          await (instance as any).processSignalingMessage({
            '@type': 'Candidates',
            'ufrag': p2p.appliedRemoteUfrag,
            'candidates': Array.from({length: count}, () => ({sdpString: `candidate:${next++}`, sdpMid: '0'}))
          });
        };

        const perPacket = P2P_MAX_REMOTE_CANDIDATES / 2 + 10;
        for(let i = 0; i < 4; ++i) {
          await send(perPacket);
        }

        expect(mocks.tryAddCandidate).toHaveBeenCalledTimes(P2P_MAX_REMOTE_CANDIDATES);
        expect(mocks.tryAddCandidate.mock.lastCall![2]).toMatchObject({sdpString: `candidate:${P2P_MAX_REMOTE_CANDIDATES - 1}`});
        expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('over the limit'), expect.anything());

        p2p.appliedRemoteUfrag = 'efgh';
        await send(10);
        expect(mocks.tryAddCandidate).toHaveBeenCalledTimes(P2P_MAX_REMOTE_CANDIDATES);

        vi.advanceTimersByTime(P2P_REMOTE_CANDIDATES_PERIOD);
        await send(10);
        expect(mocks.tryAddCandidate).toHaveBeenCalledTimes(P2P_MAX_REMOTE_CANDIDATES + 10);
      });

      it('counts the candidates given to the browser from the first one given, not from one that had to wait', async() => {
        vi.useFakeTimers({toFake: ['performance']});
        const {instance} = makeInstance();
        const p2p = makeP2p();
        (instance as any).p2p = p2p;
        let next = 0;
        const send = async(count: number) => {
          await (instance as any).processSignalingMessage({
            '@type': 'Candidates',
            'ufrag': 'abcd',
            'candidates': Array.from({length: count}, () => ({sdpString: `candidate:${next++}`, sdpMid: '0'}))
          });
        };

        await send(1);
        expect(mocks.tryAddCandidate).not.toHaveBeenCalled();
        vi.advanceTimersByTime(P2P_REMOTE_CANDIDATES_PERIOD / 2);
        p2p.connection.remoteDescription = {sdp: 'v=0\r\n'};
        p2p.appliedRemoteUfrag = 'abcd';
        await send(P2P_MAX_REMOTE_CANDIDATES);
        expect(mocks.tryAddCandidate).toHaveBeenCalledTimes(P2P_MAX_REMOTE_CANDIDATES);

        vi.advanceTimersByTime(P2P_REMOTE_CANDIDATES_PERIOD);
        await send(10);
        expect(mocks.tryAddCandidate).toHaveBeenCalledTimes(P2P_MAX_REMOTE_CANDIDATES);
      });
    });

    it('drops a queued candidate whose exchange was superseded', async() => {
      const {instance} = makeInstance();
      const p2p = makeP2p();
      p2p.connection.remoteDescription = {sdp: 'v=0\r\n'};
      (instance as any).p2p = p2p;

      await (instance as any).processSignalingMessage(candidates('old', 'candidate:old'));
      expect(p2p.pendingCandidates).toHaveLength(1);

      p2p.appliedRemoteExchangeIds.add('new');
      (p2p as any).appliedRemoteExchangeId = 'new';
      await (instance as any).processSignalingMessage(candidates('new', 'candidate:new'));

      expect(p2p.pendingCandidates).toHaveLength(0);
      expect(mocks.tryAddCandidate).toHaveBeenCalledTimes(1);
      expect(mocks.tryAddCandidate.mock.calls[0][2]).toMatchObject({sdpString: 'candidate:new'});
    });

    it('keeps a candidate that arrived ahead of its own exchange', async() => {
      const {instance} = makeInstance();
      const p2p = makeP2p();
      p2p.connection.remoteDescription = {sdp: 'v=0\r\n'};
      (instance as any).p2p = p2p;

      await (instance as any).processSignalingMessage(candidates('next', 'candidate:next'));
      expect(p2p.pendingCandidates).toHaveLength(1);

      p2p.appliedRemoteExchangeIds.add('next');
      await (instance as any).commitPendingIceCandidates();

      expect(p2p.pendingCandidates).toHaveLength(0);
      expect(mocks.tryAddCandidate).toHaveBeenCalledTimes(1);
    });
  });

  function expectRequestFailed(instance: CallInstance, refusal: unknown) {
    expect(vi.mocked(callsController.dispatchEvent).mock.calls).toEqual([['requestFailed', instance, refusal]]);
    expect(instance.connectionState).toBe(CALL_STATE.CLOSED);
  }

  describe('confirmCall', () => {
    function makeCaller() {
      const computeKey = vi.fn(async() => ({key: new Uint8Array(256).fill(4), key_fingerprint: '1'}));
      const confirmCall = vi.fn(async() => ({_: 'phoneCall', id: 'call', pFlags: {}}));
      const {instance, log} = makeInstance({appCallsManager: {computeKey, confirmCall}});
      Object.assign(instance, {
        isOutgoing: true,
        id: 'call',
        call: {_: 'phoneCallAccepted', id: 'call', g_b: new Uint8Array(256).fill(3), pFlags: {}},
        dh: {a: new Uint8Array([2]), g_a: new Uint8Array([3]), g_a_hash: new Uint8Array(32), p: new Uint8Array([11])},
        joinCall: vi.fn()
      });
      return {computeKey, confirmCall, instance, log};
    }

    it('runs the exchange once, however often phoneCallAccepted is delivered', async() => {
      const {computeKey, confirmCall, instance, log} = makeCaller();

      await instance.confirmCall();
      await instance.confirmCall();

      expect(computeKey).toHaveBeenCalledTimes(1);
      expect(confirmCall).toHaveBeenCalledTimes(1);
      expect(instance.joinCall).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('repeated'), 'call');
    });

    it('does not start a second exchange while the first is in flight', async() => {
      const {computeKey, instance} = makeCaller();
      instance.overrideConnectionState(CALL_STATE.EXCHANGING_KEYS);

      await instance.confirmCall();

      expect(computeKey).not.toHaveBeenCalled();
    });

    it('says why it failed, and ends the call', async() => {
      vi.mocked(callsController.dispatchEvent).mockClear();
      const {confirmCall, instance} = makeCaller();
      const refusal = {type: 'FLOOD_WAIT_300'};
      confirmCall.mockRejectedValue(refusal);

      await instance.confirmCall();

      expectRequestFailed(instance, refusal);
    });
  });

  describe('acceptCall', () => {
    async function answer() {
      const accepting = deferred<any>();
      const acceptCall = vi.fn(() => accepting.promise);
      const {instance} = makeInstance({
        appCallsManager: {
          acceptCall,
          discardCall: vi.fn(async() => {}),
          generateDh: vi.fn(async() => ({}))
        }
      });
      Object.assign(instance, {
        isOutgoing: false,
        id: 'call',
        call: {_: 'phoneCallRequested', id: 'call', g_a_hash: new Uint8Array(32), pFlags: {}}
      });
      vi.mocked(callsController.dispatchEvent).mockClear();
      const answered = instance.acceptCall();
      await vi.waitFor(() => expect(acceptCall).toHaveBeenCalledTimes(1));
      return {accepting, answered, instance};
    }

    it('says why it failed, and ends the call', async() => {
      const {accepting, answered, instance} = await answer();
      const refusal = {type: 'CALL_OCCUPY_FAILED'};
      accepting.reject(refusal);
      await answered;

      expectRequestFailed(instance, refusal);
    });

    it('says nothing of a call that ended before its request failed', async() => {
      const {accepting, answered, instance} = await answer();
      await instance.hangUp('phoneCallDiscardReasonHangup');
      accepting.reject({type: 'CALL_ALREADY_DECLINED'});
      await answered;

      expect(callsController.dispatchEvent).not.toHaveBeenCalled();
    });
  });

  describe('data channel signaling', () => {
    function attach() {
      const {instance, log} = makeInstance();
      const p2p = makeP2p();
      (instance as any).p2p = p2p;
      const channel: any = {};
      (instance as any).attachDataChannel(channel);
      const processed: string[] = [];
      const process = vi.spyOn(instance as any, 'processSignalingMessage').mockImplementation(async(message: any) => {
        processed.push(message.n);
      });
      const write = (n: unknown) => channel.onmessage({data: JSON.stringify({'@type': 'MediaState', n})});
      return {instance, log, channel, processed, process, write};
    }

    it('keeps only the newest messages written while an earlier one is processed, and processes them in order', async() => {
      const {log, processed, process, write} = attach();
      const slow = deferred<void>();
      process.mockImplementationOnce(async(message: any) => {
        processed.push(message.n);
        await slow.promise;
      });

      const total = 1 + P2P_SIGNALING_MAX_QUEUED_PACKETS + 36;
      for(let n = 0; n < total; ++n) {
        write(n);
      }

      expect(processed).toEqual([0]);
      slow.resolve();
      await vi.waitFor(() => expect(processed).toHaveLength(1 + P2P_SIGNALING_MAX_QUEUED_PACKETS));
      expect(processed.slice(0, 3)).toEqual([0, 37, 38]);
      expect(processed[processed.length - 1]).toBe(total - 1);
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('data channel messages'), expect.anything());
    });

    it('goes on after a message that cannot be read or processed', async() => {
      const {channel, processed, process, write} = attach();
      process.mockImplementationOnce(async() => {
        throw new Error('failed');
      });

      write('fails');
      channel.onmessage({data: '{not json'});
      write('next');

      await vi.waitFor(() => expect(processed).toEqual(['next']));
    });

    it('refuses a message longer than any signaling through the server may be', async() => {
      const {channel, log, process} = attach();

      channel.onmessage({data: JSON.stringify({'@type': 'MediaState', 'pad': 'x'.repeat(P2P_SIGNALING_MAX_INFLATED_BYTES)})});
      await Promise.resolve();

      expect(process).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('too long'), expect.anything());
    });
  });

  describe('signaling queue before the key', () => {
    it('keeps only the newest packets once the queue is full', () => {
      const {instance, log} = makeInstance();

      const total = P2P_SIGNALING_MAX_QUEUED_PACKETS + 36;
      for(let i = 0; i < total; ++i) {
        instance.onUpdatePhoneCallSignalingData(new Uint8Array([i]));
      }

      const queue = (instance as any).decryptQueue as Uint8Array[];
      expect(queue).toHaveLength(P2P_SIGNALING_MAX_QUEUED_PACKETS);
      expect(queue[0][0]).toBe(36);
      expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('signaling packets'), expect.anything());
    });
  });
});
