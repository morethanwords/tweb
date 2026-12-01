import loadDecodedImage from '@helpers/dom/loadDecodedImage';
import {ObjectURLScope} from '@helpers/objectUrl';
import appDownloadManager from '@lib/appDownloadManager';
import {Document} from '@layer';

import {StickerFrameByFrameRenderer} from '@components/mediaEditor/finalRender/types';

export default class ImageStickerFrameByFrameRenderer implements StickerFrameByFrameRenderer {
  private image: HTMLImageElement;
  private objectURLs = new ObjectURLScope();
  private destroyed = false;

  async init(doc: Document.document) {
    const blob = await appDownloadManager.downloadMedia({
      media: doc
    });
    if(this.destroyed) return;

    // * an image that cannot be decoded fails the render: it never loads, and waiting for its load kept the render for good
    this.image = await loadDecodedImage(this.objectURLs.create(blob));
  }

  getTotalFrames() {
    return 1;
  }

  getRatio() {
    return this.image.naturalWidth / this.image.naturalHeight;
  }

  async renderFrame() {}

  getRenderedFrame() {
    return this.image;
  }

  destroy() {
    this.destroyed = true;
    this.objectURLs.dispose();
    this.image = null;
  }
}
