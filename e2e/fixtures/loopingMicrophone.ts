/**
 * A microphone for the calls' browser fixtures: `pcm` (mono, at `sampleRate`)
 * looped through WebAudio, as the track a call would capture.
 */
export default async function loopingMicrophone(pcm: Float32Array<ArrayBuffer>, sampleRate: number) {
  const context = new AudioContext({sampleRate});
  const buffer = context.createBuffer(1, pcm.length, sampleRate);
  buffer.copyToChannel(pcm, 0);
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  const destination = context.createMediaStreamDestination();
  source.connect(destination);
  source.start();
  await context.resume();
  return destination.stream.getAudioTracks()[0];
}
