/*
 * libtgcalls audio frame trailer (GroupInstanceCustomImpl.cpp:1466-1525): official clients reject Opus frames without
 * it, so outbound audio MUST carry it before the e2e encryption, and inbound audio loses it after the decryption:
 *   plaintext = encodedFrameData || 0x01 || encodedAudioLevelAndSpeech   (bit 7 speech flag, bits 0..6 level in -dBov)
 * An older 1-byte trailer without the metadata byte is also received (`result[len-2] & 0x01` tells which). Video
 * frames get none.
 */

// Placeholder, since RTCEncodedAudioFrame does not expose the audio level: silence (-127 dBov) and no speech. 0 would read as the loudest a voice can be.
const AUDIO_LEVEL_BYTE = 0x7f;

export function appendAudioTrailer(plain: Uint8Array): Uint8Array {
  const out = new Uint8Array(plain.length + 2);
  out.set(plain, 0);
  out[plain.length] = 0x01;
  out[plain.length + 1] = AUDIO_LEVEL_BYTE;
  return out;
}

export function stripAudioTrailer(decrypted: Uint8Array): Uint8Array {
  if(decrypted.length < 1) return decrypted;
  if(decrypted.length >= 2 && (decrypted[decrypted.length - 2] & 0x01) !== 0) {
    return decrypted.subarray(0, decrypted.length - 2);
  }
  return decrypted.subarray(0, decrypted.length - 1);
}
