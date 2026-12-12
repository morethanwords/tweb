/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import getRms from '@helpers/audio/getRms';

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
    const {analyser} = this;
    if(typeof analyser?.getFloatTimeDomainData !== 'function') return 0;
    const samples = this.samples ??= new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(samples);
    return getRms(samples);
  }

  public disconnect() {
    try {
      this.source?.disconnect();
      this.analyser?.disconnect();
    } catch{}
  }
}
