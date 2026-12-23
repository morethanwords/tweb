import StickerType from '@config/stickerType';
import {STICKER_SIZE} from '@components/mediaEditor/finalRender/constants';
import {ScaledLayersAndLines} from '@components/mediaEditor/finalRender/getScaledLayersAndLines';
import ImageStickerFrameByFrameRenderer from '@components/mediaEditor/finalRender/imageStickerFrameByFrameRenderer';
import LottieStickerFrameByFrameRenderer from '@components/mediaEditor/finalRender/lottieStickerFrameByFrameRenderer';
import {StickerFrameByFrameRenderer} from '@components/mediaEditor/finalRender/types';
import VideoStickerFrameByFrameRenderer from '@components/mediaEditor/finalRender/videoStickerFrameByFrameRenderer';

export default function createRenderResources() {
  const renderers = new Map<number, StickerFrameByFrameRenderer>();
  let encoder: VideoEncoder, released = false;

  const release = () => {
    released = true;
    try { encoder?.close(); } catch{}
    encoder = undefined;
    renderers.forEach((renderer) => {
      try { renderer.destroy(); } catch{}
    });
    renderers.clear();
  };

  const setEncoder = <T extends {encoder: VideoEncoder}>(created: T) => {
    encoder = created.encoder;
    if(released) release();
    return created;
  };

  const startSticker = async(layer: ScaledLayersAndLines['scaledLayers'][number], pixelRatio: number) => {
    if(!layer.sticker) return;

    const stickerType = layer.sticker?.sticker;
    let renderer: StickerFrameByFrameRenderer;

    if(stickerType === StickerType.Static) renderer = new ImageStickerFrameByFrameRenderer();
    if(stickerType === StickerType.Lottie) renderer = new LottieStickerFrameByFrameRenderer();
    if(stickerType === StickerType.WebM) renderer = new VideoStickerFrameByFrameRenderer();
    if(!renderer) return;

    renderers.set(layer.id, renderer);
    try {
      await renderer.init(layer.sticker!, STICKER_SIZE * layer.scale * pixelRatio);
    } finally {
      if(released) renderer.destroy();
    }

    return renderer;
  };

  return {renderers, release, isReleased: () => released, setEncoder, startSticker};
}
