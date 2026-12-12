import {ChatFull, StickerSet} from '@layer';

export default function getGroupStickerSet(chatFull: ChatFull, isEmoji?: boolean) {
  const channelFull = chatFull as ChatFull.channelFull;
  return (isEmoji ? channelFull?.emojiset : channelFull?.stickerset) as StickerSet.stickerSet;
}
