/**
 * The frame transform worker of a call without end-to-end encryption, for
 * Opus DRED (opusDredStages.ts): it loads the library as it starts, the host
 * attaches `new RTCRtpScriptTransform(worker, {direction})` to the call's
 * microphone sender and to each incoming audio receiver, and sends the call's
 * setup.
 *
 * A frame goes on with its payload replaced, or as it came when DRED has
 * nothing to do with it or fails on it; one whose audio was already rebuilt
 * and played late is left out.
 */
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

// Installed unconditionally: Chrome defines `onrtctransform` only once the
// event has been seen (see encrypt.worker.ts).
(self as any).onrtctransform = (event: any) => {
  const transformer = event.transformer;
  const direction = (transformer.options as {direction: 'send' | 'recv'}).direction;
  let stage: {dispose: () => void};
  // The payload to put in the frame, undefined to leave it, DROP_PACKET to leave the frame out.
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
        // The frame goes on as it came.
      }

      if(packet === DROP_PACKET) {
        return;
      }

      if(packet) frame.data = packet.buffer as ArrayBuffer;
      controller.enqueue(frame);
    }
  })).pipeTo(transformer.writable).catch(() => {}).finally(() => stage.dispose());
};
