import VoiceWaveformAnalyser from '@helpers/voiceWaveformAnalyser';

function analyse(samples: number[]) {
  const processor = {connect: () => {}, disconnect: () => {}, onaudioprocess: undefined as any};
  const context = {createScriptProcessor: () => processor, destination: {}};
  const analyser = new VoiceWaveformAnalyser({context, connect: () => {}, disconnect: () => {}} as unknown as AudioNode);
  processor.onaudioprocess({inputBuffer: {getChannelData: () => new Float32Array(samples)}});
  return unpack(analyser.finish());
}

/** 100 columns of 5 bits, the lowest bit first */
function unpack(bytes: Uint8Array) {
  return Array.from({length: 100}, (_, i) => {
    let value = 0;
    for(let bit = 0; bit < 5; ++bit) {
      const at = i * 5 + bit;
      value |= (bytes[at >> 3] >> (at & 7) & 1) << bit;
    }
    return value;
  });
}

// as iOS does (ManagedAudioRecorder.takeData): peak i of n goes to the column floor(i * 100 / n), which keeps the loudest of its peaks
test('the wave covers the whole message: what is loud at its end is loud at the end of the wave', () => {
  const wave = analyse([...new Array(100).fill(0), ...new Array(50).fill(1)]);
  expect(wave.slice(0, 66)).toEqual(new Array(66).fill(0));
  expect(wave.slice(66)).toEqual(new Array(34).fill(31));
});

test('a message of fewer peaks than columns is spread over them', () => {
  const wave = analyse(new Array(50).fill(1));
  expect(wave).toEqual(Array.from({length: 100}, (_, i) => i % 2 ? 0 : 31));
});
