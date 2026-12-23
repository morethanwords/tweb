/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import PcmForwarder from '@lib/dictation/tinyasr/pcmForwarder';
import {PCM_CAPTURE_PROCESSOR, PageToWorklet, WorkletToPage} from '@lib/dictation/tinyasr/protocol';

class PcmCaptureProcessor extends AudioWorkletProcessor {
  private forwarder = new PcmForwarder(sampleRate, () => this.port.postMessage({type: 'backlog'} satisfies WorkletToPage));

  constructor() {
    super();
    this.port.onmessage = (event: MessageEvent<PageToWorklet>) => {
      const message = event.data;
      if(message.type === 'port') this.forwarder.setPort(message.port);
      else if(message.type === 'pause') this.forwarder.pause();
      else if(message.type === 'resume') this.forwarder.resume();
      else if(message.type === 'flush') {
        this.forwarder.flush();
        this.port.postMessage({type: 'flushed'} satisfies WorkletToPage);
      }
    };
  }

  public process(inputs: Float32Array[][]) {
    return this.forwarder.process(inputs[0]);
  }
}

registerProcessor(PCM_CAPTURE_PROCESSOR, PcmCaptureProcessor);
