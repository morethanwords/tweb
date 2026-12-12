import forEachReverse from '@helpers/array/forEachReverse';
import copy from '@helpers/object/copy';
import {ConferenceEntry} from '@lib/calls/localConferenceDescription';
import {parseSdp, addSimulcast} from '@lib/calls/sdp/utils';
import {generateMediaFirstLine, SDPBuilder} from '@lib/calls/sdpBuilder';
import {UpdateGroupCallConnectionData} from '@lib/calls/types';
import parseMediaSectionInfo from '@lib/calls/helpers/parseMediaSectionInfo';

export default function fixLocalOffer(options: {
  offer: RTCSessionDescriptionInit,
  data: UpdateGroupCallConnectionData,
  simulcastLayers?: number
}) {
  const {offer, data} = options;
  const sdp = parseSdp(offer.sdp);
  let hasMunged = false;

  hasMunged = addSimulcast(sdp, options.simulcastLayers ?? 3) || hasMunged;

  forEachReverse(sdp.media, (section, idx, arr) => {
    if(section.isSending) {
      return;
    }

    if(section.mediaType === 'application') {
      return;
    }

    const mediaLine = section.mediaLine;
    const mediaLineParts = mediaLine.mediaLineParts;
    const mediaCodecIds = mediaLineParts.ids;
    const localMLine = mediaLine.toString();

    const codec = data[section.mediaType];
    // Pre-added recvonly transceivers leave extra m-lines the server's join response has no codec mapping for: skip them.
    if(!codec) {
      return;
    }
    const payloadTypes = codec['payload-types'];

    const codecIds = payloadTypes.map((payload) => '' + payload.id);
    const correctMLine = generateMediaFirstLine(section.mediaType, undefined, codecIds);

    if(localMLine !== correctMLine) {
      const sectionInfo = parseMediaSectionInfo(sdp, section);

      const newData = {...data};
      newData.transport = copy(newData.transport);
      newData.transport.ufrag = sectionInfo.ufrag;
      newData.transport.pwd = sectionInfo.pwd;
      newData.transport.fingerprints = [sectionInfo.fingerprint];
      newData.transport.candidates = [];

      const entry = new ConferenceEntry(sectionInfo.mid, mediaLineParts.type);
      entry.setPort(mediaLineParts.port);
      sectionInfo.source && entry.setSource(sectionInfo.sourceGroups || sectionInfo.source);
      entry.setDirection(section.direction);

      const newSdp = new SDPBuilder().addSsrcEntry(entry, newData).finalize();

      const newChannel = parseSdp(newSdp).media[0];
      arr[idx] = newChannel;

      hasMunged = true;
    }
  });

  if(hasMunged) {
    const mungedSdp = sdp.toString();
    offer.sdp = mungedSdp;
  }

  return {offer, sdp};
}
