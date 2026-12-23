import {hasLoadedURL} from '@helpers/dom/loadedUrlCache';
import {isObjectURL} from '@helpers/objectUrlUtils';

export type SnapshotImageSource = Pick<
  HTMLImageElement,
  'complete' | 'currentSrc' | 'naturalWidth' | 'src'
>;

// a worker-owned blob URL the LRU dropped no longer resolves: a copy of its src stays empty for the whole opening while
// the source keeps painting its decoded bitmap, so snapshot onto a canvas unless the URL is provably alive
export default function shouldSnapshotImage(image: SnapshotImageSource) {
  const url = image.currentSrc || image.src;
  if(!isObjectURL(url) || hasLoadedURL(url)) {
    return false;
  }

  return image.complete && image.naturalWidth > 0;
}
