/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import getRms from '@helpers/audio/getRms';
import getSamplesPeak from '@helpers/voiceRecorder/samplesPeak';

export default class StreamRmsAnalyser {
  private source: MediaStreamAudioSourceNode;
  private analyser: AnalyserNode;
  private samples: Float32Array<ArrayBuffer>;

  constructor(context: AudioContext, stream: MediaStream, fftSize: number) {
    try {
      this.source = context.createMediaStreamSource(stream);
      this.analyser = context.createAnalyser();
      this.analyser.fftSize = fftSize;
      this.source.connect(this.analyser);
    } catch(err) {
      this.disconnect();
      throw err;
    }
  }

  public getRms() {
    const samples = this.read();
    return samples ? getRms(samples) : 0;
  }

  public getPeak() {
    const samples = this.read();
    return samples ? getSamplesPeak(samples) : 0;
  }

  private read() {
    const {analyser} = this;
    if(typeof analyser?.getFloatTimeDomainData !== 'function') return;
    const samples = this.samples ??= new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return samples;
  }

  public disconnect() {
    try {
      this.source?.disconnect();
      this.analyser?.disconnect();
    } catch{}
  }
}
