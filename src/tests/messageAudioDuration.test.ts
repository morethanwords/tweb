import OggOpusWriter from '@helpers/voiceRecorder/oggOpusWriter';
import getMessageAudioDuration from '@lib/dictation/messageAudioDuration';

function oggOfSeconds(seconds: number) {
  const writer = new OggOpusWriter({channels: 1, inputSampleRate: 48000, serialNumber: 1});
  for(let i = 0; i < seconds * 50; ++i) writer.writePacket(new Uint8Array([0xF8, 1, 2, 3]), 960);
  return new Blob([writer.finalize() as Uint8Array<ArrayBuffer>], {type: 'audio/ogg'});
}

describe('the length of a message\'s audio by its container', () => {
  test('an Ogg voice message of 25 minutes says so, whatever its message said', async() => {
    const duration = await getMessageAudioDuration(oggOfSeconds(25 * 60));
    expect(duration).toBeGreaterThan(24.9 * 60);
    expect(duration).toBeLessThanOrEqual(25 * 60);
  });

  test('a file it cannot read says nothing', async() => {
    await expect(getMessageAudioDuration(new Blob([new Uint8Array(64)]))).resolves.toBeUndefined();
  });
});
