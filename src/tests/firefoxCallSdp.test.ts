/*
 * What Firefox's SDP differs in, and what the calls do about it, as seen in live calls between Firefox and
 * Chrome: one DTLS role and fingerprint per transport, a section's codecs under the numbers that section
 * gives them, and the server's video codecs at a 90 kHz clock.
 */

import {describe, expect, it} from 'vitest';
import {parseInitialSetup, toSectionPayloadTypes} from '@lib/calls/p2P/utils';
import {parseSdpSections} from '@lib/calls/p2P/sdpCommon';
import {SDPBuilder} from '@lib/calls/sdpBuilder';
import StringFromLineBuilder from '@lib/calls/stringFromLineBuilder';
import filterServerCodecs from '@lib/calls/helpers/filterServerCodecs';
import {parseSdp} from '@lib/calls/sdp/utils';
import {PayloadType, UpdateGroupCallConnectionData} from '@lib/calls/types';
import {REMOTE_SETUP, setupOnlyP2pSdpOptions} from '@/tests/helpers/p2pSdp';
import data from '@/mock/webrtc/data';

const sdp = (...lines: string[]) => new StringFromLineBuilder().add(...lines).finalize();
const linesOf = (text: string, prefix: string) => text.split('\r\n').filter((line) => line.startsWith(prefix));
const SESSION = ['v=0', 'o=- 1 1 IN IP4 0.0.0.0', 's=-', 't=0 0'];

describe('a Firefox answer to a re-offer', () => {
  const section = (mid: string, setup: string, mediaLine: string, rtpmap: string, direction: string) => [
    mediaLine,
    'c=IN IP4 0.0.0.0',
    `a=mid:${mid}`,
    'a=ice-ufrag:ufrag',
    'a=ice-pwd:password',
    `a=setup:${setup}`,
    `a=${direction}`,
    rtpmap
  ];
  const addedVideo = (mid: string) => section(mid, 'active', 'm=video 9 UDP/TLS/RTP/SAVPF 120', 'a=rtpmap:120 VP8/90000', 'recvonly');

  // The fingerprint stands once, at the session level; the section the transport runs on keeps its role,
  // while the sections the offer added say `active`.
  const answer = sdp(
    ...SESSION,
    'a=fingerprint:sha-256 AA:BB:CC',
    'a=group:BUNDLE 0 1 2',
    ...section('0', 'passive', 'm=audio 9 UDP/TLS/RTP/SAVPF 109', 'a=rtpmap:109 opus/48000/2', 'sendrecv'),
    ...addedVideo('1'),
    ...addedVideo('2')
  );

  it('hands the peer one fingerprint with the role of the transport', () => {
    expect(parseInitialSetup(answer).fingerprints).toEqual([
      {hash: 'sha-256', setup: 'passive', fingerprint: 'AA:BB:CC'}
    ]);
  });
});

describe('a peer that lists a role per section', () => {
  it('gets one fingerprint and one role in each section, the first it lists', () => {
    const fingerprint = '11:22:33';
    const built = SDPBuilder.fromP2p(setupOnlyP2pSdpOptions({
      '@type': 'InitialSetup',
      ufrag: 'ufrag',
      pwd: 'password',
      renomination: false,
      fingerprints: [
        {hash: 'sha-256', fingerprint, setup: 'passive'},
        {hash: 'sha-256', fingerprint, setup: 'active'}
      ]
    }));

    expect(linesOf(built, 'a=fingerprint:')).toEqual([`a=fingerprint:sha-256 ${fingerprint}`]);
    expect(linesOf(built, 'a=setup:')).toEqual(['a=setup:passive']);
  });
});

describe('a section\'s codecs', () => {
  const sectionOf = (...lines: string[]) => parseSdpSections(sdp(
    ...SESSION,
    ...lines
  )).find((section) => section.kind !== 'session');

  // A section Firefox took from the peer's offer: the peer's numbers (VP8 96).
  const section = sectionOf(
    'm=video 9 UDP/TLS/RTP/SAVPF 96 97 98',
    'c=IN IP4 0.0.0.0',
    'a=mid:5',
    'a=rtpmap:96 VP8/90000',
    'a=rtpmap:97 rtx/90000',
    'a=fmtp:97 apt=96',
    'a=rtpmap:98 VP9/90000'
  );

  it('are written under the numbers the section gives them, a codec it lacks left out', () => {
    // The list in the numbers Firefox gives the sections it adds (VP8 120).
    const list: PayloadType[] = [
      {id: 120, name: 'VP8', clockrate: 90000},
      {id: 124, name: 'rtx', clockrate: 90000, parameters: {apt: 120}},
      {id: 121, name: 'VP9', clockrate: 90000},
      {id: 99, name: 'AV1', clockrate: 90000}
    ];

    expect(toSectionPayloadTypes(list, section)).toEqual([
      {id: 96, name: 'VP8', clockrate: 90000},
      {id: 97, name: 'rtx', clockrate: 90000, parameters: {apt: 96}},
      {id: 98, name: 'VP9', clockrate: 90000}
    ]);
  });

  it('stay as they are where the numbers agree', () => {
    const list: PayloadType[] = [
      {id: 96, name: 'VP8', clockrate: 90000},
      {id: 97, name: 'rtx', clockrate: 90000, parameters: {apt: 96}}
    ];

    expect(toSectionPayloadTypes(list, section)).toEqual(list);
  });

  it('never put two of one format on one number', () => {
    // Two H.264 of one profile in the list; the section has the second's number only.
    const h264 = {'profile-level-id': '42e01f', 'packetization-mode': '1'};
    const list: PayloadType[] = [
      {id: 102, name: 'H264', clockrate: 90000, parameters: h264, 'rtcp-fbs': [{type: 'nack'}]},
      {id: 104, name: 'H264', clockrate: 90000, parameters: h264}
    ];

    const mapped = toSectionPayloadTypes(list, sectionOf(
      'm=video 9 UDP/TLS/RTP/SAVPF 104',
      'c=IN IP4 0.0.0.0',
      'a=mid:5',
      'a=rtpmap:104 H264/90000',
      'a=fmtp:104 profile-level-id=42e01f;packetization-mode=1'
    ));

    expect(mapped).toEqual([{id: 104, name: 'H264', clockrate: 90000, parameters: h264}]);
  });
  it('leave none where the section has no codec in common', () => {
    expect(toSectionPayloadTypes([{id: 102, name: 'H264', clockrate: 90000}], section)).toEqual([]);
  });

  it('leave none where only FEC is in common', () => {
    const withRed = sectionOf(
      'm=video 9 UDP/TLS/RTP/SAVPF 96 122',
      'c=IN IP4 0.0.0.0',
      'a=mid:5',
      'a=rtpmap:96 VP8/90000',
      'a=rtpmap:122 red/90000'
    );

    expect(toSectionPayloadTypes([
      {id: 102, name: 'H264', clockrate: 90000},
      {id: 122, name: 'red', clockrate: 90000}
    ], withRed)).toEqual([]);
  });

  it('associate an RTX anew, whatever case its key is in', () => {
    const list: PayloadType[] = [
      {id: 120, name: 'VP8', clockrate: 90000},
      {id: 124, name: 'rtx', clockrate: 90000, parameters: {APT: 120}}
    ];

    expect(toSectionPayloadTypes(list, section)[1].parameters).toEqual({apt: 96});
  });

  it('reject their section in an answer when there is none in common', () => {
    const localOffer = parseSdpSections(sdp(
      ...SESSION,
      'a=group:BUNDLE 0 1',
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'c=IN IP4 0.0.0.0',
      'a=mid:0',
      'a=setup:actpass',
      'a=sendrecv',
      'a=rtpmap:111 opus/48000/2',
      'm=video 9 UDP/TLS/RTP/SAVPF 96',
      'c=IN IP4 0.0.0.0',
      'a=mid:1',
      'a=setup:actpass',
      'a=sendrecv',
      'a=rtpmap:96 VP8/90000'
    )).filter((section) => section.kind !== 'session');
    const entry = (mid: string, isVideo: boolean) => ({
      isVideo, isPresentation: false, isMain: true, userId: '1', endpoint: mid, mid, sourceGroups: [] as []
    });

    const answer = parseSdp(SDPBuilder.fromP2p({
      ...setupOnlyP2pSdpOptions(REMOTE_SETUP),
      isAnswer: true,
      entries: [entry('0', false), entry('1', true)],
      audioPayloadTypes: [{id: 111, name: 'opus', clockrate: 48000, channels: 2}],
      videoPayloadTypes: [{id: 102, name: 'H264', clockrate: 90000}],
      sectionOrder: localOffer,
      bundleMids: ['0', '1'],
      getSectionPayloadTypes: toSectionPayloadTypes
    }));

    const [audio, video] = answer.media;
    expect(audio.mediaLineParts.port).toBe('9');
    expect(video.mediaLineParts.port).toBe('0');
    expect(answer.bundle).toEqual(['0']);
  });
});

describe('a peer\'s stream kept by an answer', () => {
  it('goes on in the codecs it was negotiated in, not in those the peer took for ours', () => {
    // Our offer sends our camera on mid 1 and keeps receiving the peer's on mid 4, which comes in H.264.
    const localOffer = parseSdpSections(sdp(
      ...SESSION,
      'a=group:BUNDLE 1 4',
      'm=video 9 UDP/TLS/RTP/SAVPF 96 102',
      'c=IN IP4 0.0.0.0',
      'a=mid:1',
      'a=setup:actpass',
      'a=sendonly',
      'a=rtpmap:96 VP8/90000',
      'a=rtpmap:102 H264/90000',
      'm=video 9 UDP/TLS/RTP/SAVPF 96 102',
      'c=IN IP4 0.0.0.0',
      'a=mid:4',
      'a=setup:actpass',
      'a=recvonly',
      'a=rtpmap:96 VP8/90000',
      'a=rtpmap:102 H264/90000'
    )).filter((section) => section.kind !== 'session');

    const answer = parseSdp(SDPBuilder.fromP2p({
      ...setupOnlyP2pSdpOptions(REMOTE_SETUP),
      isAnswer: true,
      entries: [{isVideo: true, isPresentation: false, isMain: true, userId: '1', endpoint: '1', mid: '1', sourceGroups: []}],
      // The peer takes our camera in VP8.
      videoPayloadTypes: [{id: 96, name: 'VP8', clockrate: 90000}],
      sectionOrder: localOffer,
      bundleMids: ['1', '4'],
      shouldKeepRemoteReceiveSection: (section) => section.mid === '4',
      getEstablishedRemoteSources: (mid) => mid === '4' ? ['a=ssrc:333 cname:peer'] : undefined,
      getEstablishedRemotePayloadTypes: (mid) => mid === '4' ? [{id: 102, name: 'H264', clockrate: 90000}] : undefined,
      getSectionPayloadTypes: toSectionPayloadTypes
    }));

    const byMid = (mid: string) => answer.media.find((section) => section.mid === mid);
    expect(byMid('1').mediaLineParts.ids).toEqual(['96']);
    expect(byMid('4').mediaLineParts.port).toBe('9');
    expect(byMid('4').mediaLineParts.ids).toEqual(['102']);
    expect(byMid('4').direction).toBe('sendonly');
  });
});

describe('a peer\'s stream in an offer', () => {
  // The peer's camera, received on mid 1 under the numbers its section had (VP8 96).
  const established = (direction: string, ...sources: string[]) => parseSdpSections(sdp(
    ...SESSION,
    'a=group:BUNDLE 1',
    'm=video 9 UDP/TLS/RTP/SAVPF 96',
    'c=IN IP4 0.0.0.0',
    'a=mid:1',
    `a=${direction}`,
    'a=rtpmap:96 VP8/90000',
    ...sources
  )).filter((section) => section.kind !== 'session');
  // What the peer now offers there, its list in the numbers of its own section (VP8 120).
  const offeredVideo = (source: number, sectionOrder = established('sendonly', 'a=ssrc:111 cname:camera')) => parseSdp(SDPBuilder.fromP2p({
    ...setupOnlyP2pSdpOptions(REMOTE_SETUP),
    entries: [{
      isVideo: true, isPresentation: false, isMain: true, userId: '1', endpoint: '1', mid: '1',
      sourceGroups: [{sources: [source]}]
    }],
    videoPayloadTypes: [{id: 120, name: 'VP8', clockrate: 90000}],
    sectionOrder,
    getSectionPayloadTypes: toSectionPayloadTypes
  })).media.find((section) => section.mid === '1').mediaLineParts.ids;

  it('keeps the numbers of its section while it is the same stream', () => {
    expect(offeredVideo(111)).toEqual(['96']);
  });

  it('comes in its own numbers when it takes over another\'s section', () => {
    expect(offeredVideo(222)).toEqual(['120']);
  });

  it('comes in its own numbers into a section no stream is in any more', () => {
    // The camera was turned off; a screen shared now takes its section.
    expect(offeredVideo(222, established('inactive'))).toEqual(['120']);
  });
});

describe('a voice chat\'s server data', () => {
  it('gets a 90 kHz clock for every video codec', () => {
    const serverData: UpdateGroupCallConnectionData = structuredClone(data);
    const offer = parseSdp(sdp(
      ...SESSION,
      'a=group:BUNDLE 0',
      'm=video 9 UDP/TLS/RTP/SAVPF 96',
      'c=IN IP4 0.0.0.0',
      'a=mid:0',
      'a=sendonly',
      'a=rtpmap:96 VP8/90000'
    ));

    filterServerCodecs(offer.media, serverData);
    expect(serverData.video['payload-types'].map((payloadType) => payloadType.clockrate))
    .toEqual(serverData.video['payload-types'].map(() => 90000));
  });
});
