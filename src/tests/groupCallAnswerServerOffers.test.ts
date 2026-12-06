/*
 * Firefox answers a voice chat's server side instead of offering (ANSWER_SERVER_OFFERS): its own offer is only
 * read for the join, never applied, and every negotiation, the join's included, applies the server's side as an
 * offer and answers it — so Firefox is ICE-controlled from the start and receives under the server's codec
 * numbers. A participant's receiver comes from that offer and takes its entry and transforms there; the section
 * of a participant who left is taken by the next stream of its kind.
 */
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';

const joinMocks = vi.hoisted(() => ({
  processMediaSection: vi.fn(),
  filterServerCodecs: vi.fn(),
  fixLocalOffer: vi.fn()
}));

vi.mock('@lib/calls/answerServerOffers', () => ({default: true}));
vi.mock('@lib/calls/helpers/processMediaSection', () => ({default: joinMocks.processMediaSection}));
vi.mock('@lib/calls/helpers/filterServerCodecs', () => ({default: joinMocks.filterServerCodecs}));
vi.mock('@lib/calls/helpers/fixLocalOffer', () => ({default: joinMocks.fixLocalOffer}));

import '@helpers/peerIdPolyfill';
import {parseSdp} from '@lib/calls/sdp/utils';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import LocalConferenceDescription from '@lib/calls/localConferenceDescription';
import StreamManager from '@lib/calls/streamManager';
import settleOnClose from '@lib/calls/helpers/settleOnClose';
import mockConnectionData from '@/mock/webrtc/data';
import {localOfferWithAudio, mainAudioChannel, makeJoiningGroupCall} from '@/tests/helpers/groupCallJoin';

function makeCall() {
  const transceivers: any[] = [];
  const connection = {
    iceConnectionState: 'new',
    iceGatheringState: 'complete',
    signalingState: 'stable',
    connectionState: 'new',
    remoteDescription: null as RTCSessionDescriptionInit,
    createOffer: vi.fn(async() => ({type: 'offer' as const, sdp: 'v=0'})),
    createAnswer: vi.fn(async() => ({type: 'answer' as const, sdp: 'v=0 answer'})),
    setLocalDescription: vi.fn(async() => {}),
    setRemoteDescription: vi.fn(async(description: RTCSessionDescriptionInit) => {
      connection.remoteDescription = description;
    }),
    getTransceivers: () => transceivers
  } as any;

  const {groupCall, instance} = makeJoiningGroupCall(connection, JSON.stringify(mockConnectionData), {
    myId: 1,
    attachReceiveTransforms: vi.fn(),
    releaseRemovedEntries: vi.fn()
  });

  // Our microphone, sent on a transceiver addTrack made (its mid is the server offer's to give).
  const description = instance.createDescription();
  const audio = description.createEntry('audio');
  audio.setDirection('sendonly');
  audio.transceiver = {mid: null, sender: {}, receiver: {}} as any;
  transceivers.push(audio.transceiver);

  // A participant's microphone after the join: an entry without a receiver yet (onParticipantUpdate), whose
  // receiver the next offer makes.
  const addParticipant = (source: number) => {
    const entry = description.createEntry('audio');
    description.setEntrySource(entry, source);
    entry.setDirection('recvonly');
    connection.setRemoteDescription.mockImplementationOnce(async(offer: RTCSessionDescriptionInit) => {
      connection.remoteDescription = offer;
      transceivers.push({mid: entry.mid, sender: {}, receiver: {}});
    });
    return entry;
  };

  const lastOffer = () => {
    const calls = connection.setRemoteDescription.mock.calls;
    return calls[calls.length - 1][0] as RTCSessionDescriptionInit;
  };

  return {addParticipant, connection, groupCall, instance, lastOffer};
}

async function joined() {
  const call = makeCall();
  await call.instance.negotiate();
  call.connection.iceConnectionState = 'connected';
  return call;
}

describe('Firefox in a voice chat', () => {
  beforeEach(() => {
    joinMocks.processMediaSection.mockReset().mockReturnValue(mainAudioChannel());
    joinMocks.filterServerCodecs.mockReset();
    joinMocks.fixLocalOffer.mockReset().mockImplementation(localOfferWithAudio);
  });

  it('joins answering the server\'s offer, its own offer never applied', async() => {
    const {connection, instance, lastOffer} = makeCall();

    await instance.negotiate();

    expect(connection.setRemoteDescription).toHaveBeenCalledTimes(1);
    expect(lastOffer().type).toBe('offer');
    // The server receives our microphone.
    const [audio] = parseSdp(lastOffer().sdp).media;
    expect(audio.mediaType).toBe('audio');
    expect(audio.mid).toBe('0');
    expect(audio.direction).toBe('recvonly');

    expect(connection.createAnswer).toHaveBeenCalledTimes(1);
    expect(connection.setLocalDescription).toHaveBeenCalledTimes(1);
    expect(connection.setLocalDescription.mock.calls[0][0].type).toBe('answer');
  });

  it('gets a participant\'s stream through the server\'s offer and gives its receiver the transforms', async() => {
    const {addParticipant, connection, groupCall, instance, lastOffer} = await joined();
    const participant = addParticipant(4242);

    await instance.negotiate();

    expect(lastOffer().type).toBe('offer');
    const section = parseSdp(lastOffer().sdp).media.find((media) => media.mid === participant.mid);
    expect(section.direction).toBe('sendonly');
    expect(section.attributes.get('ssrc').lines.some((line) => line.startsWith('4242 '))).toBe(true);

    expect(participant.transceiver).toBe(connection.getTransceivers().find((transceiver: RTCRtpTransceiver) => transceiver.mid === participant.mid));
    expect(groupCall.attachReceiveTransforms).toHaveBeenCalledWith(participant);
    expect(connection.setLocalDescription).toHaveBeenLastCalledWith(expect.objectContaining({type: 'answer'}));
  });

  it('gives the section of a participant who left to the next stream of its kind', async() => {
    const {addParticipant, instance, lastOffer} = await joined();
    const left = addParticipant(4242);
    await instance.negotiate();

    left.setDirection('inactive');
    await instance.negotiate();
    const rejected = parseSdp(lastOffer().sdp).media;
    expect(rejected.find((media) => media.mid === left.mid).mediaLineParts.port).toBe('0');

    const next = addParticipant(5353);
    await instance.negotiate();
    const media = parseSdp(lastOffer().sdp).media;
    expect(media).toHaveLength(rejected.length);
    expect(media.findIndex((section) => section.mid === next.mid)).toBe(rejected.findIndex((section) => section.mid === left.mid));
  });
});

describe('a voice chat\'s roster in Firefox', () => {
  // Firefox makes no transceiver for a participant, so the browser never asks for these negotiations: the call asks
  // for them itself, and the controller, which negotiates on that, recovers the call when one fails.
  it('asks for the negotiation of every change, a participant leaving included', () => {
    const connection = {iceConnectionState: 'connected', dispatchEvent: vi.fn()};
    const main = {
      connection,
      description: new LocalConferenceDescription(connection as any),
      sources: {audio: {source: 1}},
      requestNegotiation: vi.fn(async() => {})
    };
    const instance = new GroupCallInstance({id: 'roster' as any, chatId: 0 as any, managers: {} as any});
    (instance as any).connections = {main};
    const participant = {_: 'groupCallParticipant', peer: {_: 'peerUser', user_id: '5'}, pFlags: {}, source: 4242, date: 1} as any;
    const negotiations = () => connection.dispatchEvent.mock.calls.filter(([event]) => event.type === 'negotiationneeded').length;

    instance.onParticipantUpdate(participant);
    expect(negotiations()).toBe(1);

    instance.onParticipantUpdate({...participant, pFlags: {left: true}});
    expect(main.description.getEntryBySource(4242).direction).toBe('inactive');
    expect(negotiations()).toBe(2);
    instance.cleanup();
  });
});

describe('a sender joined without a microphone in Firefox', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The silent track addTrack makes the sender with, the context behind it, and a manager with nothing to send.
  const joinWithoutMicrophone = (entry: object) => {
    const context = {close: vi.fn(async() => {}), stop: vi.fn()};
    vi.stubGlobal('AudioContext', class {
      public close = context.close;
      public createMediaStreamDestination() {
        return {stream: {getAudioTracks: () => [{kind: 'audio', stop: context.stop}]}};
      }
    });
    const connection = settleOnClose({close: vi.fn()} as unknown as RTCPeerConnection);
    const conference = {connection, findEntry: (): undefined => undefined, createEntry: () => entry};
    const manager = Object.assign(Object.create(StreamManager.prototype), {
      canCreateConferenceEntry: true,
      direction: 'sendonly',
      inputStream: {getTracks: (): MediaStreamTrack[] => []},
      locked: false,
      log: {error: vi.fn()},
      types: ['audio']
    }) as StreamManager;
    return {context, conference, manager};
  };

  it('lets go of the silent track it was to be made with when it cannot be made', async() => {
    const addTrackError = new Error('addTrack refused');
    const entry = {direction: 'sendonly', type: 'audio', createTransceiver: vi.fn(() => {
      throw addTrackError;
    })};
    const {context, conference, manager} = joinWithoutMicrophone(entry);

    await expect(manager.appendToConference(conference as any)).rejects.toBe(addTrackError);
    expect(entry.createTransceiver).toHaveBeenCalledWith(conference.connection, expect.anything(), expect.objectContaining({kind: 'audio'}));
    expect(context.stop).toHaveBeenCalled();
    expect(context.close).toHaveBeenCalled();
  });

  it('stops waiting for its sender, and lets go of the silent track, when the connection closes first', async() => {
    // Firefox never settles a replaceTrack that the connection's close overtakes.
    const sender = {track: {kind: 'audio'}, replaceTrack: vi.fn(() => new Promise<void>(() => {}))};
    const entry = {direction: 'sendonly', type: 'audio', createTransceiver: vi.fn(() => ({direction: 'sendonly', sender}))};
    const {context, conference, manager} = joinWithoutMicrophone(entry);

    const append = manager.appendToConference(conference as any);
    await Promise.resolve();
    expect(sender.replaceTrack).toHaveBeenCalledWith(undefined);
    conference.connection.close();

    await expect(append).resolves.toBeUndefined();
    expect(context.close).toHaveBeenCalled();
  });
});

describe('the server\'s connection data in Firefox', () => {
  it('keeps the server\'s header extensions, whatever numbers Firefox\'s own offer gave them', async() => {
    const {default: realFilterServerCodecs} = await vi.importActual<typeof import('@lib/calls/helpers/filterServerCodecs')>('@lib/calls/helpers/filterServerCodecs');
    const serverData = structuredClone(mockConnectionData);
    const extensions = serverData.video['rtp-hdrexts'].slice();
    // Firefox's offer numbers its extensions its own way: none of the server's under the server's number.
    const offer = parseSdp([
      'v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=-', 't=0 0',
      'm=video 9 UDP/TLS/RTP/SAVPF 120',
      'c=IN IP4 0.0.0.0',
      'a=mid:1',
      'a=sendonly',
      'a=extmap:14 urn:ietf:params:rtp-hdrext:toffset',
      'a=rtpmap:120 VP8/90000'
    ].join('\r\n') + '\r\n');

    realFilterServerCodecs(offer.media, serverData);
    expect(serverData.video['rtp-hdrexts']).toEqual(extensions);
  });
});
