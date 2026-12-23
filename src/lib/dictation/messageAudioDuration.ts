/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

/** Duration by the container, read without decoding (the message's attribute may be missing or understated); undefined when it cannot be told. */
export default async function getMessageAudioDuration(blob: Blob): Promise<number> {
  try {
    const {Input, BlobSource, OGG, MP4, QTFF, WAVE} = await import('mediabunny');
    const input = new Input({source: new BlobSource(blob), formats: [OGG, MP4, QTFF, WAVE]});
    try {
      const duration = await input.computeDuration();
      return Number.isFinite(duration) && duration > 0 ? duration : undefined;
    } finally {
      input.dispose();
    }
  } catch(err) {
    return undefined;
  }
}
