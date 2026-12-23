import {DataJSON} from '@layer';
import {JoinGroupCallJsonPayload} from '@appManagers/appGroupCallsManager';
import SDP from '@lib/calls/sdp';
import {Ssrc} from '@lib/calls/types';
import parseMediaSectionInfo from '@lib/calls/helpers/parseMediaSectionInfo';

export default function processMediaSection(sdp: SDP, media: SDP['media'][0]) {
  const sectionInfo = parseMediaSectionInfo(sdp, media);

  const mediaType: Exclude<typeof media['mediaType'], 'application'> = media.mediaType as any;
  const entry: Ssrc = {
    source: sectionInfo.source,
    sourceGroups: sectionInfo.sourceGroups,
    type: mediaType
  };

  // We are the DTLS server (`passive`) and the SFU the client: Chrome as DTLS client against this SFU hangs the handshake at
  // `connecting` since ~M124 (no SRTP keys, no media). Same as tdesktop/libtgcalls, for voice chats and conferences.
  sectionInfo.fingerprint.setup = 'passive';
  const payload: JoinGroupCallJsonPayload = {
    'fingerprints': [sectionInfo.fingerprint],
    'pwd': sectionInfo.pwd,
    'ssrc': sectionInfo.source,
    'ssrc-groups': sectionInfo.sourceGroups || [],
    'ufrag': sectionInfo.ufrag
  };
  const paramsDataJson = JSON.stringify(payload);

  const params: DataJSON = {
    _: 'dataJSON',
    data: paramsDataJson
  };

  return {
    params,
    source: sectionInfo.source,
    media,
    sourceGroups: sectionInfo.sourceGroups,
    entry
  };
}
