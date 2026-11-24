import type {P2PMediaMids} from '@lib/calls/sdpBuilder';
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
