import {unwrap} from 'solid-js/store';
import {canvasToOptionalBlob} from '@helpers/canvas/canvasToBlob';
import {useCropOffset} from '@components/mediaEditor/canvas/useCropOffset';
import useProcessPoint from '@components/mediaEditor/canvas/useProcessPoint';
import {useMediaEditorContext} from '@components/mediaEditor/context';
import {getShownRotation, snapToViewport} from '@components/mediaEditor/utils';
import drawStickerLayer from '@components/mediaEditor/finalRender/drawStickerLayer';
import drawTextLayer from '@components/mediaEditor/finalRender/drawTextLayer';


type Args = {
  scaledWidth: number;
  scaledHeight: number;
};

export async function generateVideoPreview({scaledWidth, scaledHeight}: Args) {
  const context = useMediaEditorContext();
  if(!context) throw new Error('MediaEditorContext is not available');

  const {
    editorState: {
      canvasSize, imageCanvas, brushCanvas, currentTab, stickersLayersInfo, finalTransform: {scale}
    },
    mediaState
  } = context;

  if(!canvasSize || !imageCanvas) throw new Error('Media editor canvas is not initialized');
  const [cw, ch] = canvasSize;

  const processPoint = useProcessPoint(false);
  const cropOffset = useCropOffset();

  const isCropping = currentTab === 'crop';

  const ratio = scaledWidth / scaledHeight;

  const [previewWidth, previewHeight] = snapToViewport(ratio, isCropping ? cropOffset().width : cw, isCropping ? cropOffset().height : ch);

  const mirrorCanvas = document.createElement('canvas');
  [mirrorCanvas.width, mirrorCanvas.height] = [cw, ch];

  const previewCanvas = document.createElement('canvas');
  [previewCanvas.width, previewCanvas.height] = [previewWidth, previewHeight];


  const previewCtx = previewCanvas.getContext('2d');
  const mirrorCtx = mirrorCanvas.getContext('2d');
  if(!previewCtx || !mirrorCtx) throw new Error('Failed to get 2D canvas context');

  mirrorCtx.drawImage(imageCanvas, 0, 0, cw, ch);
  if(brushCanvas) mirrorCtx.drawImage(brushCanvas, 0, 0, cw, ch);

  const processedLayers = unwrap(mediaState.resizableLayers).map(layer => ({
    ...layer,
    position: processPoint(layer.position),
    rotation: getShownRotation(layer.rotation, mediaState),
    scale: layer.scale * scale,
    textInfo: layer.textInfo ? {
      ...layer.textInfo,
      size: layer.textInfo.size * layer.scale * scale
    } : undefined
  }));

  processedLayers.forEach((layer) => {
    if(layer.type === 'text') drawTextLayer(context, mirrorCtx, layer, false);

    if(layer.type === 'sticker') {
      const container = stickersLayersInfo[layer.id]?.container;
      const stickerChild = container?.lastElementChild;

      let ratio: number;

      if(stickerChild instanceof HTMLImageElement)
        ratio = stickerChild.naturalWidth / stickerChild.naturalHeight;
      else if(stickerChild instanceof HTMLCanvasElement)
        ratio = 1;
      else if(stickerChild instanceof HTMLVideoElement)
        ratio = stickerChild.videoWidth / stickerChild.videoHeight;
      else return;

      drawStickerLayer(context, mirrorCtx, layer, stickerChild, ratio, false);
    }
  });

  if(isCropping) {
    previewCtx.drawImage(
      mirrorCanvas,
      cropOffset().left + (cropOffset().width - previewWidth) / 2, cropOffset().top + (cropOffset().height - previewHeight) / 2, previewWidth, previewHeight,
      0, 0, previewWidth, previewHeight
    );
  } else {
    previewCtx.drawImage(
      mirrorCanvas,
      (cw - previewWidth) / 2, (ch - previewHeight) / 2, previewWidth, previewHeight,
      0, 0, previewWidth, previewHeight
    );
  }

  return canvasToOptionalBlob(previewCanvas);
}
