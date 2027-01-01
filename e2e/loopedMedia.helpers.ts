import {readFileSync} from 'node:fs';
import {
  ALL_FORMATS, BufferSource, BufferTarget, EncodedAudioPacketSource, EncodedPacket, EncodedPacketSink, EncodedVideoPacketSource, Input, Mp3OutputFormat,
  Mp4OutputFormat, OggOutputFormat, Output
} from 'mediabunny';

const FIXTURES = {
  video: ['video.mp4', () => new Mp4OutputFormat({fastStart: 'in-memory'})],
  audio: ['audio.mp3', () => new Mp3OutputFormat({xingHeader: true})],
  voice: ['voice.ogg', () => new OggOutputFormat()]
} as const;

/** A real file of any length: the packets of a short one over and over, nothing is encoded */
export async function makeLoopedMedia(type: keyof typeof FIXTURES, duration: number) {
  const [file, makeFormat] = FIXTURES[type];
  const input = new Input({formats: ALL_FORMATS, source: new BufferSource(readFileSync(`src/tests/fixtures/ephemeralBot/media/${file}`))});
  const track = type === 'video' ? await input.getPrimaryVideoTrack() : await input.getPrimaryAudioTrack();
  const packets: EncodedPacket[] = [];
  for await (const packet of new EncodedPacketSink(track!).packets()) packets.push(packet);
  const {timestamp: start} = packets[0];
  // a video's packets are in the order of decoding, the last of them is not the last to be shown
  const loop = Math.max(...packets.map(({timestamp, duration}) => timestamp + duration)) - start;

  const target = new BufferTarget();
  const output = new Output({format: makeFormat(), target});
  const source = track!.isVideoTrack() ? new EncodedVideoPacketSource(track.codec!) : new EncodedAudioPacketSource((track as any).codec);
  if(source instanceof EncodedVideoPacketSource) output.addVideoTrack(source);
  else output.addAudioTrack(source);
  await output.start();
  const decoderConfig = await track!.getDecoderConfig() as any;
  for(let offset = -start; offset < duration; offset += loop) {
    for(const packet of packets) {
      await source.add(packet.clone({timestamp: packet.timestamp + offset}), {decoderConfig});
    }
  }
  await output.finalize();
  return new Uint8Array(target.buffer!);
}
