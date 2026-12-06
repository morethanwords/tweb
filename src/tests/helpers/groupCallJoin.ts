import {vi} from 'vitest';
import GroupCallConnectionInstance from '@lib/calls/groupCallConnectionInstance';
import makeSpyLogger from '@/tests/helpers/spyLogger';

/** The microphone's source the join announces (what processMediaSection makes of our audio section) */
export const JOIN_AUDIO_SOURCE = 777;

/** What processMediaSection gives for our microphone's section of the offer the join is read from */
export function mainAudioChannel() {
  return {
    entry: {type: 'audio'},
    media: {mediaType: 'audio'},
    source: JOIN_AUDIO_SOURCE,
    sourceGroups: undefined as undefined,
    params: {_: 'dataJSON', data: '{}'}
  };
}

/** fixLocalOffer leaving the offer as it is: our microphone's section alone */
export function localOfferWithAudio({offer}: {offer: RTCSessionDescriptionInit}) {
  return {
    offer,
    sdp: {media: [{mediaType: 'audio', isSending: true, mid: '0'}], bundle: [] as string[]}
  };
}

/**
 * The main connection of a voice chat about to join, on `connection`: phone.joinGroupCall answers with
 * `rawAnswer` (the server's connection data, as JSON). The test mocks processMediaSection, filterServerCodecs
 * and fixLocalOffer itself (mainAudioChannel, localOfferWithAudio).
 */
export function makeJoiningGroupCall<T extends object = {}>(connection: RTCPeerConnection, rawAnswer: string, groupCallExtra?: T) {
  const joinGroupCall = vi.fn(async() => ({
    _: 'updateGroupCallConnection',
    pFlags: {},
    params: {_: 'dataJSON', data: rawAnswer}
  }));
  const groupCall = {
    id: '700',
    groupCall: {_: 'groupCall', id: '700', access_hash: '701'},
    connections: {main: {description: {audio: undefined as unknown}}},
    toInputGroupCall: () => ({_: 'inputGroupCall', id: '700', access_hash: '701'}),
    ...groupCallExtra
  } as typeof groupCallExtra & {
    id: string,
    groupCall: object,
    connections: {main: {description: {audio: unknown}}},
    toInputGroupCall: () => object
  };
  const instance = new GroupCallConnectionInstance({
    connection,
    streamManager: {} as any,
    log: Object.assign(makeSpyLogger(), {info: vi.fn()}),
    groupCall: groupCall as any,
    type: 'main',
    options: {type: 'main', isMuted: true, joinVideo: false},
    managers: {appGroupCallsManager: {joinGroupCall}} as any
  });

  return {groupCall, instance, joinGroupCall};
}
