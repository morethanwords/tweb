/**
 * What the calls read of an Opus packet's header (RFC 6716, section 3.1)
 * without decoding it.
 */
import {OPUS_MAX_PACKET_SAMPLES} from '@lib/calls/opusDred/opusCodec';

// Samples per frame at 48 kHz for each of the 32 configurations of the TOC
// byte: SILK 10/20/40/60 ms ×3 bandwidths, hybrid 10/20 ms ×2, CELT 2.5/5/10/20 ms ×4.
const FRAME_SAMPLES = [
  480, 960, 1920, 2880, 480, 960, 1920, 2880, 480, 960, 1920, 2880,
  480, 960, 480, 960,
  120, 240, 480, 960, 120, 240, 480, 960, 120, 240, 480, 960, 120, 240, 480, 960
];

/** The packet's duration in samples at 48 kHz; 0 for one that is not a valid Opus packet. */
export function getOpusPacketSamples(packet: Uint8Array) {
  if(!packet.length) {
    return 0;
  }

  const toc = packet[0];
  let frames: number;
  switch(toc & 3) {
    case 0: frames = 1; break;
    case 1:
    case 2: frames = 2; break;
    default:
      if(packet.length < 2) return 0;
      frames = packet[1] & 0x3f;
  }

  const samples = frames * FRAME_SAMPLES[toc >> 3];
  // RFC 6716: never more than 120 ms in a packet.
  return frames && samples <= OPUS_MAX_PACKET_SAMPLES ? samples : 0;
}

/**
 * Whether the packet can carry extensions such as DRED: only a packet of
 * several frames (code 3) with padding has the room for them.
 */
export function mayOpusPacketCarryExtensions(packet: Uint8Array) {
  return packet.length > 2 && (packet[0] & 3) === 3 && (packet[1] & 0x40) !== 0;
}
