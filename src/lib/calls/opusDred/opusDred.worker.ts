import OpusDredStages, {DROP_PACKET, OpusDredStreamMetadata} from '@lib/calls/opusDred/opusDredStages';
import type {OpusDredWorkerRequest, OpusDredWorkerResponse} from '@lib/calls/opusDred/opusDredProtocol';

declare const self: DedicatedWorkerGlobalScope;

type EncodedAudioFrame = {
  data: ArrayBuffer,
  timestamp?: number,
  getMetadata?: () => OpusDredStreamMetadata
};

const stages = new OpusDredStages();

function post(response: OpusDredWorkerResponse) {
  self.postMessage(response);
}

self.addEventListener('message', (event: MessageEvent<OpusDredWorkerRequest>) => {
  const request = event.data;
  switch(request.type) {
    case 'load':
      try {
        stages.load(request.assets);
        post({type: 'ready'});
      } catch(err) {
        post({type: 'failed', message: String(err)});
      }
      break;
    case 'setup':
      stages.configure(request.setup);
      break;
    case 'update':
      stages.update(request.update);
      break;
    case 'report':
      post({type: 'report', id: request.id, report: stages.report()});
      break;
  }
});

// Chrome defines `onrtctransform` only once the event has been seen (see encrypt.worker.ts).
(self as any).onrtctransform = (event: any) => {
  const transformer = event.transformer;
  const direction = (transformer.options as {direction: 'send' | 'recv'}).direction;
  let stage: {dispose: () => void};
  let transform: (frame: EncodedAudioFrame) => Uint8Array | undefined;
  if(direction === 'send') {
    const send = stage = stages.createSendStage();
    transform = (frame) => send.process(new Uint8Array(frame.data), frame.getMetadata?.()?.mimeType);
  } else {
    const receive = stage = stages.createReceiveStage();
    transform = (frame) => {
      const metadata = frame.getMetadata?.() || {};
      return receive.process(new Uint8Array(frame.data), {
        synchronizationSource: metadata.synchronizationSource,
        sequenceNumber: metadata.sequenceNumber,
        // Firefox and Safari keep it on the frame.
        rtpTimestamp: metadata.rtpTimestamp ?? frame.timestamp,
        mimeType: metadata.mimeType
      });
    };
  }

  transformer.readable.pipeThrough(new TransformStream({
    transform(frame: EncodedAudioFrame, controller) {
      let packet: Uint8Array;
      try {
        packet = transform(frame);
      } catch{
      }

      if(packet === DROP_PACKET) {
        return;
      }

      if(packet) frame.data = packet.buffer as ArrayBuffer;
      controller.enqueue(frame);
    }
  })).pipeTo(transformer.writable).catch(() => {}).finally(() => stage.dispose());
};
