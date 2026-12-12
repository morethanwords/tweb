import {StickerSet, Update} from '@layer';

export type StickerSetType = 'stickers' | 'emojis' | 'masks';

export default function getStickerSetType(
  set: Pick<StickerSet.stickerSet | Update.updateStickerSetsOrder | Update.updateStickerSets, 'pFlags'>
): StickerSetType {
  return set.pFlags.emojis ? 'emojis' : (set.pFlags.masks ? 'masks' : 'stickers');
}
