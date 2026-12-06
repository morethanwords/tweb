import type {P2PMediaMids, P2PSdpOptions} from '@lib/calls/sdpBuilder';
import type {CallSignalingData} from '@lib/calls/types';

/** The peer's InitialSetup in a 1-on-1 call: its ICE credentials and DTLS fingerprint */
export const REMOTE_SETUP: CallSignalingData.initialSetup = {
  '@type': 'InitialSetup',
  ufrag: 'remote',
  pwd: 'remotepassword',
  renomination: false,
  fingerprints: [{hash: 'sha-256', fingerprint: 'CC:DD', setup: 'active'}]
};

/** The mids of a 1-on-1 call's sections, as the call numbers them */
export const P2P_MIDS: P2PMediaMids = {audio: '0', video: '1', presentation: '2', data: '3'};

/** What SDPBuilder.fromP2p takes for an offer of no media but the data section, under the setup given */
export function setupOnlyP2pSdpOptions(setup: unknown): P2PSdpOptions {
  return {
    setup: setup as P2PSdpOptions['setup'],
    mids: P2P_MIDS,
    isAnswer: false,
    entries: [],
    audioPayloadTypes: [],
    audioExtensions: [],
    videoPayloadTypes: [],
    videoExtensions: [],
    shouldKeepRemoteReceiveSection: () => false
  };
}
