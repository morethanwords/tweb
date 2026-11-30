import {P2P_DRED_MIN_BITRATE} from '@lib/calls/opusDred/dredSender';
import type {OpusDredSendUpdate} from '@lib/calls/opusDred/opusDredStages';
import {findSelectedCandidatePair} from '@lib/calls/p2P/callStats';

// WebRTC's bitrate allocator gives each stream its minimum and shares what is
// left alike, up to each one's maximum: with DRED the audio floats from 48 to
// 64 kbit/s (tgcalls' WebRTC-Audio-Allocation), beside video's minimum.
const VIDEO_MIN_BITRATE = 30000;

/** What a 1:1 call's adaptive DRED sender follows, out of the call's stats: the peer's loss, the estimate. */
export default function getP2PDredSendUpdate(report: RTCStatsReport, hasVideo: boolean): OpusDredSendUpdate {
  const update: OpusDredSendUpdate = {};
  report.forEach((stats: Record<string, any>) => {
    if(stats.type === 'remote-inbound-rtp' && stats.kind === 'audio' && typeof(stats.fractionLost) === 'number') {
      update.lossFraction = stats.fractionLost;
    }
  });

  const estimate = findSelectedCandidatePair(report)?.availableOutgoingBitrate;
  if(typeof(estimate) === 'number') {
    const rest = Math.max(0, estimate - P2P_DRED_MIN_BITRATE - (hasVideo ? VIDEO_MIN_BITRATE : 0));
    update.bitrate = P2P_DRED_MIN_BITRATE + (hasVideo ? rest / 2 : rest);
  }

  return update;
}
