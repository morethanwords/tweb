import {StickerSet, Update} from '@layer';

export type StickerSetType = 'stickers' | 'emojis' | 'masks';

/**
 * Which of the user's lists a set belongs to — the stickers, the custom emoji or the masks — read from the set or from
 * an update about one of the lists (`updateStickerSetsOrder`, `updateStickerSets`)
 */
export default function getStickerSetType(
  set: Pick<StickerSet.stickerSet | Update.updateStickerSetsOrder | Update.updateStickerSets, 'pFlags'>
): StickerSetType {
  return set.pFlags.emojis ? 'emojis' : (set.pFlags.masks ? 'masks' : 'stickers');
}
