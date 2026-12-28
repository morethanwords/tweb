import {AdjustmentKey, adjustmentsConfig} from '@components/mediaEditor/adjustments';
import {EditingMediaState, HistoryItem, MediaEditorContextValue, MediaEditorState} from '@components/mediaEditor/context';
import type {RenderingPayload} from '@components/mediaEditor/webgl/initWebGL';
import {FontInfo, FontKey, MediaType, NumberPair, ResizableLayer, TextLayerInfo} from '@components/mediaEditor/types';
import StickerType from '@config/stickerType';
import {IS_FIREFOX} from '@environment/userAgent';
import {isEncodedOnWhite} from '@helpers/canvas/fillUnderJpeg';
import {getCoverScale} from '@helpers/canvas/getCoverCrop';
import {hexaToHsla} from '@helpers/color';
import {logger} from '@lib/logger';

export const log = logger('Media editor');

export const delay = (timeout: number) => new Promise((resolve) => setTimeout(resolve, timeout));

type ResultContext = Pick<MediaEditorContextValue, 'mediaType' | 'imageType'>;

export function getResultImageType(context: Pick<ResultContext, 'imageType'>) {
  return context.imageType ?? 'image/jpeg';
}

/** Drawn on white while editing too: a JPEG and a video have no alpha, and what is shown is what is sent */
export function isDrawnOnWhite(context: ResultContext) {
  return context.mediaType === 'image' && isEncodedOnWhite(getResultImageType(context));
}

export function getDrawOptions(
  context: ResultContext,
  payload: NonNullable<RenderingPayload>,
  adjustments: EditingMediaState['adjustments']
) {
  return {
    imageSize: [payload.media.width, payload.media.height] as NumberPair,
    onWhite: isDrawnOnWhite(context),
    ...(Object.fromEntries(
      adjustmentsConfig.map(({key, to100}) => [key, adjustments[key] / (to100 ? 100 : 50)])
    ) as Record<AdjustmentKey, number>)
  };
}

type MirroredFrame = Pick<EditingMediaState, 'rotation' | 'flip'>;

/** A layer goes with the picture, so mirrored it leans the other way; what is in it stays readable (as Web A) */
export function getShownRotation(rotation: number, frame: MirroredFrame) {
  return rotation * frame.flip[0] * frame.flip[1] + frame.rotation;
}

export function getKeptRotation(shown: number, frame: MirroredFrame) {
  return (shown - frame.rotation) * frame.flip[0] * frame.flip[1];
}

export function distance(p1: NumberPair, p2: NumberPair) {
  return Math.hypot(p1[0] - p2[0], p1[1] - p2[1]);
}

export function snapToAngle(from: NumberPair, to: NumberPair, step = Math.PI / 4): NumberPair {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const projection = dx * Math.cos(angle) + dy * Math.sin(angle);

  return [from[0] + Math.cos(angle) * projection, from[1] + Math.sin(angle) * projection];
}

export function snapToViewport(ratio: number, vw: number, vh: number) {
  if(vw / ratio > vh) vw = vh * ratio;
  else vh = vw / ratio;

  return [vw, vh] as NumberPair;
}

export function getSnappedViewportsScale(ratio: number, vw1: number, vh1: number, vw2: number, vh2: number) {
  [vw1, vh1] = snapToViewport(ratio, vw1, vh1);
  [vw2, vh2] = snapToViewport(ratio, vw2, vh2);

  return getCoverScale(vw2, vh2, vw1, vh1);
}

export function getContrastColor(color: string) {
  return hexaToHsla(color).l < 80 ? '#ffffff' : '#000000';
}


const isObject = (obj: any) => obj instanceof Object;

const COMPARISON_ERROR = 0.001;

export function approximateDeepEqual(x: any, y: any): boolean {
  if(typeof x === 'number' && typeof y === 'number') return Math.abs(x - y) < COMPARISON_ERROR;

  if(x === y) return true;

  if(x instanceof Array && y instanceof Array)
    return x.length === y.length && x
    .every((value, idx) => approximateDeepEqual(value, y[idx]));


  if(isObject(x) && isObject(y))
    return Array
    .from(new Set([...Object.keys(x), ...Object.keys(y)]))
    .every(key => approximateDeepEqual(x[key], y[key]))


  return false;
}

export function processHistoryItem(item: HistoryItem, mediaState: any) {
  const path = [...item.path].reverse() as (keyof any)[];
  if(!path?.length) return;

  let obj = mediaState;

  while(path.length > 1)
    obj = obj[path.pop()!];

  const key = path.pop()!;

  if(obj instanceof Array) {
    let index = key as number;
    if(item.findBy) {
      const {id} = item.findBy;
      index = obj.findIndex((value) => value?.id === id);
    }
    if(index === -1) index = obj.length;

    if(item.newValue === HistoryItem.RemoveArrayItem)
      obj.splice(index, 0, item.oldValue);
    else if(item.oldValue === HistoryItem.RemoveArrayItem)
      obj.splice(index, 1);
    else
      obj[index] = item.oldValue;
  } else {
    obj[key] = item.oldValue;
  }
}

export function traverseObjectDeep(obj: any) {
  if(obj instanceof Array) obj.forEach(val => traverseObjectDeep(val));
  else if(obj instanceof Object) Object.values(obj).forEach(val => traverseObjectDeep(val));
}

export {default as cleanupWebGl} from '@helpers/canvas/loseWebGLContext';

export const availableQualityHeights = [
  240,
  360,
  480,
  600, // non-standard, but prevents big quality jumps
  720,
  1080
];

/** The side a quality step ("1080p") is about: the shorter one of a video, the height of a photo its stickers turn into one */
export function getQualitySide([width, height]: NumberPair, mediaType: MediaType) {
  return mediaType === 'video' ? Math.min(width, height) : height;
}

export function snapToAvailableQuality(side: number) {
  const ALLOWED_THRESHOLD = 0.8;

  for(let i = availableQualityHeights.length - 1; i > 0; i--) {
    const higher = availableQualityHeights[i], lower = availableQualityHeights[i - 1];
    const diff = higher - lower;

    if(side > lower + diff * ALLOWED_THRESHOLD) return higher;
  }

  return availableQualityHeights[0];
}

export function checkIfHasAnimatedStickers(layers: ResizableLayer[]) {
  return !!layers.find((layer) => {
    const stickerType = layer.sticker?.sticker;
    return stickerType === StickerType.Lottie || (!IS_FIREFOX && stickerType === StickerType.WebM);
  });
};

export const fontInfoMap: Record<FontKey, FontInfo> = {
  roboto: {
    fontFamily: '\'Roboto\'',
    fontWeight: 500,
    baseline: 0.75
  },
  suez: {
    fontFamily: '\'Suez One\'',
    fontWeight: 400,
    baseline: 0.75
  },
  bubbles: {
    fontFamily: '\'Rubik Bubbles\'',
    fontWeight: 400,
    baseline: 0.75
  },
  playwrite: {
    fontFamily: '\'Playwrite BE VLG\'',
    fontWeight: 400,
    baseline: 0.85
  },
  chewy: {
    fontFamily: '\'Chewy\'',
    fontWeight: 400,
    baseline: 0.75
  },
  courier: {
    fontFamily: '\'Courier Prime\'',
    fontWeight: 700,
    baseline: 0.65
  },
  fugaz: {
    fontFamily: '\'Fugaz One\'',
    fontWeight: 400,
    baseline: 0.75
  },
  sedan: {
    fontFamily: '\'Sedan\'',
    fontWeight: 400,
    baseline: 0.75
  }
};

export const textLayerInfoDefaults: TextLayerInfo = {
  alignment: 'left',
  style: 'outline',
  color: '#ffffff',
  font: 'roboto',
  size: 40
};

export const brushDefaults: MediaEditorState['currentBrush'] = {
  brush: 'pen',
  color: '#fe4438',
  size: 12
};
