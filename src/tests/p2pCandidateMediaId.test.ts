/*
 * A remote ICE candidate of a 1-on-1 call reaches the connection even when the
 * peer does not say which media section it is for. Native peers (tgcalls
 * InstanceV2Impl sendCandidate) send the candidate line alone. The connection
 * is max-bundle, so every section rides the transport of the first bundled one,
 * and a candidate for that section is a candidate for all of them.
 */
import {describe, expect, it, vi} from 'vitest';

vi.mock('@stores/appSettings', () => ({appSettings: {callDevices: {}}}));

import {tryAddCandidate} from '@lib/calls/p2P/utils';
import {P2PSsrcEntry, SDPBuilder} from '@lib/calls/sdpBuilder';
import {P2P_MIDS, REMOTE_SETUP} from '@/tests/helpers/p2pSdp';

const CANDIDATE = 'candidate:842163049 1 udp 1677729535 203.0.113.7 46154 typ srflx raddr 0.0.0.0 rport 0 generation 0';

function entry(isVideo: boolean, mid: string, ssrc: number): P2PSsrcEntry {
  return {
    isVideo,
    isPresentation: false,
    isMain: true,
    userId: '1',
    endpoint: `remote-${mid}`,
    mid,
    sourceGroups: [{sources: [ssrc]}]
  };
}

// The remote description as the call builds it from the peer's offer.
function remoteSdp(entries: P2PSsrcEntry[]) {
  return SDPBuilder.fromP2p({
    setup: REMOTE_SETUP,
    mids: P2P_MIDS,
    isAnswer: false,
    entries,
    audioPayloadTypes: [{id: 111, name: 'opus', clockrate: 48000, channels: 2}],
    audioExtensions: [],
    videoPayloadTypes: [{id: 96, name: 'VP8', clockrate: 90000}],
    videoExtensions: [],
    shouldKeepRemoteReceiveSection: () => false
  });
}

function makeConnection(sdp: string) {
  const addIceCandidate = vi.fn(async(_candidate: RTCIceCandidateInit) => {});
  const connection = {
    remoteDescription: {type: 'answer', sdp},
    addIceCandidate
  } as unknown as RTCPeerConnection;
  return {connection, addIceCandidate};
}

const log = Object.assign(vi.fn(), {warn: vi.fn(), error: vi.fn()}) as any;

describe('a remote ICE candidate without a media id', () => {
  it('goes to the first bundled section of a call with audio and video', async() => {
    const {connection, addIceCandidate} = makeConnection(remoteSdp([entry(false, P2P_MIDS.audio, 11), entry(true, P2P_MIDS.video, 22)]));

    await tryAddCandidate(log, connection, {sdpString: CANDIDATE});

    expect(addIceCandidate).toHaveBeenCalledTimes(1);
    expect(addIceCandidate.mock.calls[0][0]).toMatchObject({candidate: CANDIDATE, sdpMid: P2P_MIDS.audio});
  });

  it('goes to the only media section of a voice call, as before', async() => {
    const {connection, addIceCandidate} = makeConnection(remoteSdp([entry(false, P2P_MIDS.audio, 11)]));

    await tryAddCandidate(log, connection, {sdpString: CANDIDATE});

    expect(addIceCandidate).toHaveBeenCalledTimes(1);
    expect(addIceCandidate.mock.calls[0][0]).toMatchObject({candidate: CANDIDATE, sdpMLineIndex: 0});
  });

  it('keeps the media id the peer named', async() => {
    const {connection, addIceCandidate} = makeConnection(remoteSdp([entry(false, P2P_MIDS.audio, 11), entry(true, P2P_MIDS.video, 22)]));

    await tryAddCandidate(log, connection, {sdpString: CANDIDATE, sdpMid: P2P_MIDS.video});

    expect(addIceCandidate.mock.calls[0][0]).toMatchObject({sdpMid: P2P_MIDS.video});
  });
});
