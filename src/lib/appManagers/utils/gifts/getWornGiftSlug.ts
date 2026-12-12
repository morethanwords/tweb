import type {EmojiStatus} from '@layer';

export default function getWornGiftSlug(emojiStatus: EmojiStatus | undefined) {
  return emojiStatus?._ === 'emojiStatusCollectible' ? emojiStatus.slug : undefined;
}
