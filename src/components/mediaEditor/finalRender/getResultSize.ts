import type {NumberPair} from '@components/mediaEditor/types';
import {snapToAvailableQuality, snapToViewport} from '@components/mediaEditor/utils';
import {defaultCodec, highResCodec} from '@components/mediaEditor/finalRender/calcCodecAndBitrate';

const SIDE_MAX = 2560;
const SIDE_MIN = 240;

// * the codecs take even sides only; a division leaves 885.9999999999999 of 886, which would lose two pixels
const toEven = (side: number) => Math.floor((side + 1e-6) / 2) * 2;


type Args = {
  videoType?: 'video' | 'gif';
  imageWidth: number;
  imageRatio: number;
  cropOffset: {width: number; height: number;};
  newRatio: number;
  scale: number;
  quality?: number;
};

export default function getResultSize({imageWidth, cropOffset, imageRatio, newRatio, scale, videoType, quality}: Args) {
  const [w] = snapToViewport(imageRatio, cropOffset.width, cropOffset.height);
  const [cw] = snapToViewport(newRatio, cropOffset.width, cropOffset.height);

  let scaledWidth = cw / (w * scale) * imageWidth,
    scaledHeight = scaledWidth / newRatio;

  const willResultInVideo = !!videoType;

  const isStandingVideo = videoType === 'video' && newRatio < 1;
  const [maxVideoWidth, maxVideoHeight] = isStandingVideo ?
    [highResCodec.height, highResCodec.width] :
    [highResCodec.width, highResCodec.height];

  if(Math.max(scaledWidth, scaledHeight) < SIDE_MIN) {
    [scaledWidth, scaledHeight] = snapToViewport(newRatio, SIDE_MIN, SIDE_MIN);
  }
  if(videoType === 'gif' && (scaledWidth > defaultCodec.width || scaledHeight > defaultCodec.height)) {
    [scaledWidth, scaledHeight] = snapToViewport(newRatio, defaultCodec.width, defaultCodec.height);
  }
  if(videoType === 'video' && (scaledWidth > maxVideoWidth || scaledHeight > maxVideoHeight)) {
    [scaledWidth, scaledHeight] = snapToViewport(newRatio, maxVideoWidth, maxVideoHeight);
  }
  if(!willResultInVideo && Math.max(scaledWidth, scaledHeight) > SIDE_MAX) {
    [scaledWidth, scaledHeight] = snapToViewport(newRatio, SIDE_MAX, SIDE_MAX);
  }

  // * the best step of a video is its own size: rounded up to the step, 1920×1040 becomes a frame the codec refuses
  const isBestQuality = videoType === 'video' && !!quality && quality >= snapToAvailableQuality(Math.min(toEven(scaledWidth), toEven(scaledHeight)));
  if(quality && !isBestQuality) {
    [scaledWidth, scaledHeight] = isStandingVideo ? [quality, quality / newRatio] : [quality * newRatio, quality];
  }

  return [toEven(scaledWidth), toEven(scaledHeight)] as NumberPair;
}
