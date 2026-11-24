/*
 * A 1-on-1 call goes on when a device cannot be opened as it starts: the
 * camera of a video call that is not there, refused or busy, or the
 * microphone, leaves that stream off and the call up (Web A's joinPhoneCall
 * ignores media device failures). The call's own buttons turn it on again.
 */
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const mocks = vi.hoisted(() => ({
  appSettings: {callDevices: {speakerId: ''}},
  getStream: vi.fn(),
  getCallStream: vi.fn()
}));

vi.mock('@helpers/dom/safePlay', () => ({default: vi.fn()}));
vi.mock('@environment/webpSupport', () => ({default: true}));
vi.mock('@lib/calls/helpers/getStream', () => ({default: mocks.getStream}));
vi.mock('@lib/calls/helpers/getCallStream', () => ({default: mocks.getCallStream}));
vi.mock('@lib/calls/helpers/getStreamCached', () => ({default: () => vi.fn()}));
vi.mock('@lib/calls/helpers/stopTrack', () => ({
  default: (track: {stop: () => void}) => track.stop()
}));
vi.mock('@lib/calls/localConferenceDescription', () => ({default: class LocalConferenceDescription {}}));
vi.mock('@lib/calls/streamManager', () => ({default: class StreamManager {
  public stop() {}
}}));
vi.mock('@lib/calls/callsController', () => ({default: {dispatchEvent: vi.fn()}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {invokeCrypto: vi.fn()}}));
vi.mock('@stores/appSettings', () => ({appSettings: mocks.appSettings}));
vi.mock('@lib/calls/p2P/lowBattery', () => ({default: () => () => {}}));
vi.mock('@lib/calls/p2P/fallbackMedia', () => ({
  silence: () => fakeStream('audio'),
  black: () => fakeStream('video')
}));

import {makeSender, makeStream} from '@/tests/helpers/callMedia';
import makeCallInstance from '@/tests/helpers/callInstance';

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

function fakeTransceiver(track: unknown) {
  const sender = Object.assign(makeSender(track as MediaStreamTrack), {
    getParameters: () => ({encodings: [{}]}),
    setParameters: vi.fn(async() => {})
  });
  return {
    mid: null as string,
    direction: 'sendrecv',
    currentDirection: null as string,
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

describe('a 1-on-1 call whose device cannot be opened as it starts', () => {
  beforeEach(() => {
    vi.stubGlobal('RTCPeerConnection', FakePeerConnection);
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

    await expect((instance as any).joinPhoneCall([], true, true)).resolves.toBeUndefined();

    expect(mocks.getStream).toHaveBeenCalledTimes(1);
    expect(hangUp).not.toHaveBeenCalled();
    expect((instance as any).p2p.isStarting).toBe(false);
    expect(instance.isSharingVideo).toBe(false);
    expect(instance.isMuted).toBe(false);
  });

  it('goes on without the microphone it may not open', async() => {
    mocks.getCallStream.mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError'));
    const {instance, hangUp} = makeIncomingCall();

    await expect((instance as any).joinPhoneCall([], false, true)).resolves.toBeUndefined();

    expect(hangUp).not.toHaveBeenCalled();
    expect((instance as any).p2p.isStarting).toBe(false);
    expect(instance.isMuted).toBe(true);
  });

  // The caller's offer brings the audio section both sides share.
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
    let captured: (stream: unknown) => void;
    mocks.getCallStream.mockImplementationOnce(() => new Promise((resolve) => captured = resolve));
    const {instance} = makeIncomingCall();
    const joining = (instance as any).joinPhoneCall([], false, true);
    await vi.waitFor(() => expect(captured).toBeDefined());
    const p2p = (instance as any).p2p;

    // The caller's offer comes while the microphone opens.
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
    let captured: (stream: unknown) => void;
    mocks.getCallStream.mockImplementationOnce(() => new Promise((resolve) => captured = resolve));
    const {instance} = makeIncomingCall();
    const joining = (instance as any).joinPhoneCall([], false, true);
    await vi.waitFor(() => expect(captured).toBeDefined());
    const p2p = (instance as any).p2p;

    // * a sender's replacements run in order; the first one here, the placeholder's, waits until let go
    const shared = fakeTransceiver(null);
    shared.mid = (instance as any).getMediaMids().audio;
    let letGo: () => void;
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
});
