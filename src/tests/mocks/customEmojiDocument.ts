import StickerType from '@config/stickerType';

/** An animated custom emoji as the server describes one, with no thumbnail, the fields a test cares about given as overrides */
export default function makeAnimatedCustomEmoji(id: string, fields: Record<string, any> = {}): any {
  return {
    _: 'document',
    id,
    mime_type: 'application/x-tgsticker',
    sticker: StickerType.Lottie,
    animated: true,
    thumbs: [],
    attributes: [{_: 'documentAttributeCustomEmoji', pFlags: {}}],
    ...fields
  };
}
