import type {MyDocument} from '@appManagers/appDocsManager';
import type {MyPhoto} from '@appManagers/appPhotosManager';
import {PhotoSize} from '@layer';
import getPreviewURLFromBytes from '@helpers/bytes/getPreviewURLFromBytes';

export default function getPreviewURLFromThumb(photo: MyPhoto | MyDocument, thumb: PhotoSize.photoCachedSize | PhotoSize.photoStrippedSize, isSticker = false) {
  return getPreviewURLFromBytes(thumb.bytes, isSticker, isSticker && !!(photo as MyDocument).pFlags.stickerThumbConverted);
}
