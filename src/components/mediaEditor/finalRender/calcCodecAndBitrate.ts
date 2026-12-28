import clamp from '@helpers/number/clamp';

export const BITRATE_TARGET_FPS = 30;

// * the numbers of tdesktop and Web A
const BITS_PER_PIXEL = 0.07;
const MIN_BITRATE = 600e3;
const MAX_BITRATE = 6.8e6;

export const highResCodec = {
  codec: 'avc1.4d4028',
  width: 1920,
  height: 1080,
  bitrate: MAX_BITRATE
};

export const defaultCodec = {
  codec: 'avc1.42001f',
  width: 1280,
  height: 720,
  bitrate: MAX_BITRATE
};

export default function calcCodecAndBitrate(w: number, h: number, fps: typeof BITRATE_TARGET_FPS) {
  const isHighRes = Math.min(w, h) > defaultCodec.height || Math.max(w, h) > defaultCodec.width;
  const {codec} = isHighRes ? highResCodec : defaultCodec;

  return {
    codec,
    bitrate: clamp(w * h * fps * BITS_PER_PIXEL, MIN_BITRATE, MAX_BITRATE)
  };
}
