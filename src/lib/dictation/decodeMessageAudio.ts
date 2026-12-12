/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import opusDecodeController, {getReceivedOpusMaxSize} from '@lib/opusDecodeController';
import {TINYASR_SAMPLE_RATE} from '@lib/dictation/tinyasr/resampler';
import {OGG_CAPTURE_PATTERN} from '@helpers/voiceRecorder/oggOpusWriter';

function downmix(buffer: AudioBuffer) {
  const {numberOfChannels, length} = buffer;
  if(numberOfChannels === 1) return buffer.getChannelData(0).slice();
  const pcm = new Float32Array(length);
  for(let channel = 0; channel < numberOfChannels; ++channel) {
    const data = buffer.getChannelData(channel);
    for(let i = 0; i < length; ++i) pcm[i] += data[i];
  }

  for(let i = 0; i < length; ++i) pcm[i] /= numberOfChannels;
  return pcm;
}

async function decodeWithWebAudio(bytes: ArrayBuffer) {
  const context = new OfflineAudioContext(1, 1, TINYASR_SAMPLE_RATE);
  return downmix(await context.decodeAudioData(bytes));
}

const isOgg = (bytes: Uint8Array) => OGG_CAPTURE_PATTERN.every((byte, i) => bytes[i] === byte);

export default async function decodeMessageAudio(blob: Blob): Promise<Float32Array> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  try {
    // decodeAudioData detaches its input, so pass it a copy and keep the original bytes for the Opus fallback.
    return await decodeWithWebAudio(bytes.slice().buffer);
  } catch(err) {
    if(!isOgg(bytes)) throw err;
    const {bytes: wav} = await opusDecodeController.pushDecodeTask(bytes, false, getReceivedOpusMaxSize(bytes.length));
    return await decodeWithWebAudio(wav.slice().buffer);
  }
}
