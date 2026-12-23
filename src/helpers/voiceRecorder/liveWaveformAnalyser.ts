import getSamplesPeak from '@helpers/voiceRecorder/samplesPeak';

const BUFFER_LENGTH = 2048;

export default class LiveWaveformAnalyser {
  private sourceNode: AudioNode;
  private scriptProcessor: ScriptProcessorNode;
  private finished = false;
  private paused = false;

  public onpeak: (peak: number) => void = () => {};

  constructor(sourceNode: AudioNode) {
    this.sourceNode = sourceNode;
    const ctx = sourceNode.context;
    this.scriptProcessor = ctx.createScriptProcessor(BUFFER_LENGTH, 1, 1);
    this.scriptProcessor.onaudioprocess = this.onAudioProcess;
    sourceNode.connect(this.scriptProcessor);
    this.scriptProcessor.connect(ctx.destination);
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
  }

  private onAudioProcess = (e: AudioProcessingEvent) => {
    if(this.finished || this.paused) return;

    this.onpeak(getSamplesPeak(e.inputBuffer.getChannelData(0)));
  };

  public destroy() {
    if(this.finished) return;
    this.finished = true;
    try {
      this.sourceNode.disconnect(this.scriptProcessor);
    } catch(e) {}
    this.scriptProcessor.disconnect();
    this.scriptProcessor.onaudioprocess = null;
  }
}
