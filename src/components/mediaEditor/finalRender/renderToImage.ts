import StickerType from '@config/stickerType';
import fillUnderJpeg from '@helpers/canvas/fillUnderJpeg';
import {getResultImageType} from '@components/mediaEditor/utils';
import {MediaEditorContextValue} from '@components/mediaEditor/context';
import {MediaEditorFinalResultPayload} from '@components/mediaEditor/finalRender/createFinalResult';

import drawStickerLayer from '@components/mediaEditor/finalRender/drawStickerLayer';
import drawTextLayer from '@components/mediaEditor/finalRender/drawTextLayer';
import {ScaledLayersAndLines} from '@components/mediaEditor/finalRender/getScaledLayersAndLines';

export type RenderToImageArgs = {
  context: MediaEditorContextValue;
  scaledLayers: ScaledLayersAndLines['scaledLayers'];
  ctx: CanvasRenderingContext2D;
  imageCanvas: HTMLCanvasElement;
  brushCanvas: HTMLCanvasElement;
  resultCanvas: HTMLCanvasElement;
};

export default async function renderToImage({
  context,
  scaledLayers,
  ctx,
  imageCanvas,
  brushCanvas,
  resultCanvas
}: RenderToImageArgs) {
  const {editorState: {stickersLayersInfo}, canImageResultInGIF, dontCreatePreview, imageQuality} = context;
  const imageType = getResultImageType(context);

  fillUnderJpeg(ctx, imageType, resultCanvas.width, resultCanvas.height);
  ctx.drawImage(imageCanvas, 0, 0);
  ctx.drawImage(brushCanvas, 0, 0);

  scaledLayers.forEach((layer) => {
    if(layer.type === 'text') drawTextLayer(context, ctx, layer);
    if(layer.type === 'sticker' && (!canImageResultInGIF || layer.sticker?.sticker === StickerType.Static)) {
      const {container} = stickersLayersInfo[layer.id];
      const stickerChild = container?.lastElementChild;

      let ratio: number;
      if(stickerChild instanceof HTMLImageElement) {
        ratio = stickerChild.naturalWidth / stickerChild.naturalHeight;
      } else if(stickerChild instanceof HTMLVideoElement) {
        ratio = stickerChild.videoWidth / stickerChild.videoHeight;
      } else if(stickerChild instanceof HTMLCanvasElement) {
        ratio = stickerChild.width / stickerChild.height;
      } else {
        return;
      }

      drawStickerLayer(context, ctx, layer, stickerChild, ratio);
    }
  });

  // canvas.toBlob() defaults to PNG: a large image is ~10MB and the server rejects it as a photo (PHOTO_SAVE_FILE_INVALID)
  const result = await new Promise<MediaEditorFinalResultPayload>((resolve) =>
    resultCanvas.toBlob(blob => resolve({
      blob,
      hasSound: false
    }), imageType, imageQuality)
  );

  return {
    preview: dontCreatePreview ? undefined : result.blob,
    isVideo: false,
    getResult: () => result
  };
}
