import type {EmojiStatus} from '@layer';

/** The collectible gift worn as this emoji status, by its slug */
export default function getWornGiftSlug(emojiStatus: EmojiStatus | undefined) {
  return emojiStatus?._ === 'emojiStatusCollectible' ? emojiStatus.slug : undefined;
}
