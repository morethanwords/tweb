import {OPUS_MAX_PACKET_SAMPLES} from '@lib/calls/opusDred/opusCodec';

const FRAME_SAMPLES = [
  480, 960, 1920, 2880, 480, 960, 1920, 2880, 480, 960, 1920, 2880,
  480, 960, 480, 960,
  120, 240, 480, 960, 120, 240, 480, 960, 120, 240, 480, 960, 120, 240, 480, 960
];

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
  return frames && samples <= OPUS_MAX_PACKET_SAMPLES ? samples : 0;
}

/** Only a packet of several frames (code 3) with padding has room for extensions such as DRED. */
export function mayOpusPacketCarryExtensions(packet: Uint8Array) {
  return packet.length > 2 && (packet[0] & 3) === 3 && (packet[1] & 0x40) !== 0;
}
