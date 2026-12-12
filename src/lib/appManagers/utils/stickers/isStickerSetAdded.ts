import {StickerSet} from '@layer';

// An archived set keeps its installed_date.
export default function isStickerSetAdded(set: StickerSet.stickerSet) {
  return !!set.installed_date && !set.pFlags.archived;
}
