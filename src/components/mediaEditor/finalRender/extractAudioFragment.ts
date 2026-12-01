import noop from '@helpers/noop';

/**
 * The audio of the part of `blob` between `startTime` and `endTime` (seconds), decoded
 */
export default async function extractAudioFragment(blob: Blob, startTime: number, endTime: number) {
  const audioContext: AudioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
  try {
    const arrayBuffer = await blob.arrayBuffer();
    const fullAudioBuffer = await audioContext.decodeAudioData(arrayBuffer);

    const sampleRate = fullAudioBuffer.sampleRate;
    const startSample = Math.floor(startTime * sampleRate);
    const endSample = Math.floor(endTime * sampleRate);
    const frameCount = endSample - startSample;

    const numChannels = fullAudioBuffer.numberOfChannels;

    const fragmentBuffer = audioContext.createBuffer(numChannels, frameCount, sampleRate);

    for(let ch = 0; ch < numChannels; ch++) {
      const fullData = fullAudioBuffer.getChannelData(ch);
      fragmentBuffer.copyToChannel(fullData.subarray(startSample, endSample), ch);
    }

    return fragmentBuffer;
  } finally {
    // * it only decodes: left open, it would keep the audio device and its thread running for the tab's life
    audioContext.close().catch(noop);
  }
}
