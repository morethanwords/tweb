/*
 * Browser fixture for e2e/callOpusDred.spec.ts: Opus DRED (lib/calls/opusDred)
 * on a call between two peer connections of the page. The microphone loops
 * generated syllables; the sender is the call's own (OpusDredCall, a group
 * call's settings: 60 ms packets from a 64 kbit/s source, re-encoded with
 * DRED at 40 kbit/s), the receiver loses packets in bursts before DRED's
 * receive stage sees the rest (callOpusDredLoss.worker.ts). Remote audio
 * plays, so the browser's jitter buffer runs as in a call.
 */
import OpusDredCall, {DRED_SOURCE_BITRATE, GROUP_DRED_PACKET_MS} from '@lib/calls/opusDred/opusDredCall';
import {loadOpusDredAssets} from '@lib/calls/opusDred/opusDredAssets';
import type {OpusDredReport} from '@lib/calls/opusDred/opusDredStages';
import {logger} from '@lib/logger';
import {syntheticSpeech, SYNTHETIC_VOICE_RATE} from '@/tests/helpers/syntheticVoice';
import LossWorker from './callOpusDredLoss.worker.ts?worker';
import type {LossTransformOptions} from './callOpusDredLoss.worker';
import loopingMicrophone from './loopingMicrophone';

const VOICE_LEVEL_DB = -20;

type ReceiveSide = {report: OpusDredReport, lostPackets: number, deliveredPackets: number};

let sender: RTCPeerConnection;
let receiver: RTCPeerConnection;
let opusDred: OpusDredCall;
let lossWorker: Worker;

// What the group call's answer sets for our microphone (sdpBuilder's outgoingAudio).
function shapeOutgoingAudio(sdp: string) {
  const opus = /a=rtpmap:(\d+) opus\/48000\/2\r\n/.exec(sdp);
  return sdp
  .replace(new RegExp(`(a=fmtp:${opus[1]} [^\\r]*)`), `$1;maxaveragebitrate=${DRED_SOURCE_BITRATE}`)
  .replace(opus[0], `${opus[0]}a=ptime:${GROUP_DRED_PACKET_MS}\r\n`);
}

const fixture = {
  async start(options: Omit<LossTransformOptions, 'dred'> & {receive: boolean}) {
    const assets = await loadOpusDredAssets();
    const track = await loopingMicrophone(syntheticSpeech(VOICE_LEVEL_DB), SYNTHETIC_VOICE_RATE);
    sender = new RTCPeerConnection();
    receiver = new RTCPeerConnection();
    sender.onicecandidate = (event) => event.candidate && receiver.addIceCandidate(event.candidate);
    receiver.onicecandidate = (event) => event.candidate && sender.addIceCandidate(event.candidate);

    opusDred = await OpusDredCall.create({
      assets,
      send: {mode: 'fixed', packetLossPercent: 25},
      receive: false,
      log: logger('OPUS-DRED-FIXTURE')
    });
    const transceiver = sender.addTransceiver('audio', {direction: 'sendonly'});
    opusDred.attachSend(transceiver.sender);
    await transceiver.sender.replaceTrack(track);

    lossWorker = new LossWorker();
    lossWorker.postMessage({type: 'setup', assets, setup: {receive: true}});
    const audio = document.createElement('audio');
    audio.autoplay = true;
    document.body.append(audio);
    const received = new Promise<void>((resolve) => {
      receiver.ontrack = (event) => {
        const transformOptions: LossTransformOptions = {period: options.period, burst: options.burst, dred: options.receive};
        event.receiver.transform = new RTCRtpScriptTransform(lossWorker, transformOptions);
        audio.srcObject = event.streams[0] || new MediaStream([event.track]);
        resolve();
      };
    });

    await sender.setLocalDescription();
    await receiver.setRemoteDescription(sender.localDescription);
    await receiver.setLocalDescription();
    await sender.setRemoteDescription({type: 'answer', sdp: shapeOutgoingAudio(receiver.localDescription.sdp)});
    await received;
    await audio.play().catch(() => {});
  },

  async state() {
    const receiveSide = await new Promise<ReceiveSide>((resolve) => {
      lossWorker.onmessage = (event) => resolve(event.data);
      lossWorker.postMessage({type: 'report'});
    });
    const pick = async(connection: RTCPeerConnection, type: string) => {
      let found: Record<string, number>;
      (await connection.getStats()).forEach((stats) => {
        if(stats.type === type && stats.kind === 'audio') found = stats;
      });
      return found;
    };
    const [outbound, inbound] = await Promise.all([pick(sender, 'outbound-rtp'), pick(receiver, 'inbound-rtp')]);
    return {
      send: await opusDred.getReport(),
      receive: receiveSide,
      outbound: {packetsSent: outbound.packetsSent, bytesSent: outbound.bytesSent},
      inbound: {
        packetsReceived: inbound.packetsReceived,
        totalSamplesReceived: inbound.totalSamplesReceived,
        concealedSamples: inbound.concealedSamples,
        packetsDiscarded: inbound.packetsDiscarded
      }
    };
  },

  async stop() {
    await opusDred?.destroy();
    lossWorker?.terminate();
    sender?.close();
    receiver?.close();
  }
};

declare global {
  interface Window {
    callOpusDred: typeof fixture;
  }
}

window.callOpusDred = fixture;
