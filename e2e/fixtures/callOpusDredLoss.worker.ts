/*
 * The receiving side of e2e/fixtures/callOpusDred.ts: a frame transform that
 * loses packets the way a network would — before anything of the call sees
 * them, in bursts — and hands the rest to Opus DRED's receive stage, as the
 * call's own transform worker (lib/calls/opusDred/opusDred.worker.ts) does.
 */
import type {OpusDredAssets} from '@lib/calls/opusDred/opusDredAssets';
import OpusDredStages, {DROP_PACKET, OpusDredSetup} from '@lib/calls/opusDred/opusDredStages';

declare const self: DedicatedWorkerGlobalScope;

export type LossTransformOptions = {
  /** Lose `burst` packets of every `period`, from the 30th on; none with 0. */
  period: number,
  burst: number,
  dred: boolean
};

const stages = new OpusDredStages();
let lostPackets = 0;
let deliveredPackets = 0;

self.addEventListener('message', (event: MessageEvent<{type: 'setup', assets: OpusDredAssets, setup: OpusDredSetup} | {type: 'report'}>) => {
  if(event.data.type === 'setup') {
    stages.load(event.data.assets);
    stages.configure(event.data.setup);
  } else {
    self.postMessage({report: stages.report(), lostPackets, deliveredPackets});
  }
});

(self as any).onrtctransform = (event: any) => {
  const transformer = event.transformer;
  const options = transformer.options as LossTransformOptions;
  const stage = stages.createReceiveStage();
  let index = 0;
  transformer.readable.pipeThrough(new TransformStream({
    transform(frame: {data: ArrayBuffer, getMetadata: () => any}, controller) {
      const at = index++;
      if(options.period && at >= 30 && at % options.period < options.burst) {
        ++lostPackets;
        return;
      }

      if(options.dred) {
        const metadata = frame.getMetadata();
        const packet = stage.process(new Uint8Array(frame.data), metadata);
        if(packet === DROP_PACKET) return;
        if(packet) frame.data = packet.buffer as ArrayBuffer;
      }

      ++deliveredPackets;
      controller.enqueue(frame);
    }
  })).pipeTo(transformer.writable).catch(() => {}).finally(() => stage.dispose());
};
