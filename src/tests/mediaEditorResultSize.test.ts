// @vitest-environment ./src/tests/domEnv.ts
import {describe, expect, test} from 'vitest';
import calcCodecAndBitrate, {defaultCodec, highResCodec} from '@components/mediaEditor/finalRender/calcCodecAndBitrate';
import getResultSize from '@components/mediaEditor/finalRender/getResultSize';
import type {NumberPair} from '@components/mediaEditor/types';
import {getQualitySide, snapToAvailableQuality, snapToViewport} from '@components/mediaEditor/utils';

const cropOffset = {width: 1320, height: 720};

/** What `crop` px cut out of a `source` are encoded at, with the quality picked (the best one by default), as the editor does it */
function getSize(source: NumberPair, crop: NumberPair, picked = Infinity, mediaType: 'video' | 'image' = 'video') {
  const imageRatio = source[0] / source[1], newRatio = crop[0] / crop[1];
  const [shownWidth] = snapToViewport(imageRatio, cropOffset.width, cropOffset.height);
  const [cropWidth] = snapToViewport(newRatio, cropOffset.width, cropOffset.height);
  const args = {
    imageWidth: source[0],
    imageRatio,
    newRatio,
    cropOffset,
    scale: cropWidth * source[0] / (shownWidth * crop[0]),
    videoType: mediaType === 'video' ? 'video' as const : 'gif' as const
  };
  const best = snapToAvailableQuality(getQualitySide(getResultSize(args), mediaType));
  return getResultSize({...args, quality: Math.min(best, picked)});
}

// * H.264, table A-1: level 4.0 (highResCodec) takes 8192 macroblocks of 16×16 in a frame, level 3.1 (defaultCodec) 3600
const getMacroblocks = ([width, height]: NumberPair) => Math.ceil(width / 16) * Math.ceil(height / 16);

describe('the size of an edited video', () => {
  test.each<[string, NumberPair, NumberPair, NumberPair]>([
    ['a whole 1080p', [1920, 1080], [1920, 1080], [1920, 1080]],
    ['a whole 720p', [1280, 720], [1280, 720], [1280, 720]],
    ['4K', [3840, 2160], [3840, 2160], [1920, 1080]],
    ['4:3', [1440, 1080], [1440, 1080], [1440, 1080]],
    ['a square of 1080p', [1920, 1080], [1080, 1080], [1080, 1080]],
    ['a wide strip of 1080p', [1920, 1080], [1920, 800], [1920, 800]],
    ['a phone\'s screen recording', [1920, 886], [1920, 886], [1920, 886]]
  ])('lying: %s stays as it was', (_, source, crop, size) => {
    expect(getSize(source, crop)).toEqual(size);
  });

  test.each<[string, NumberPair, NumberPair, NumberPair]>([
    ['1080p cut a little from above', [1920, 1080], [1920, 1040], [1920, 1040]],
    ['cinema 2K', [1998, 1080], [1998, 1080], [1920, 1036]],
    ['cinema 4K', [4096, 2160], [4096, 2160], [1920, 1012]]
  ])('lying: %s is made to fit the codec', (_, source, crop, size) => {
    expect(getSize(source, crop)).toEqual(size);
  });

  test.each<[string, NumberPair, NumberPair, NumberPair]>([
    ['a phone\'s 1080p', [1080, 1920], [1080, 1920], [1080, 1920]],
    ['a phone\'s 720p', [720, 1280], [720, 1280], [720, 1280]],
    ['a phone\'s 4K', [2160, 3840], [2160, 3840], [1080, 1920]],
    ['3:4', [1080, 1440], [1080, 1440], [1080, 1440]],
    ['one between two steps', [576, 1024], [576, 1024], [576, 1024]],
    ['4:5 out of a lying 1080p', [1920, 1080], [864, 1080], [864, 1080]],
    ['1080p cut a little from the side', [1080, 1920], [1040, 1920], [1040, 1920]]
  ])('standing: %s keeps its size', (_, source, crop, size) => {
    expect(getSize(source, crop)).toEqual(size);
  });

  test('the quality is the shorter side, whichever way the video stands', () => {
    expect(getSize([1920, 1080], [1920, 1080], 720)).toEqual([1280, 720]);
    expect(getSize([1080, 1920], [1080, 1920], 720)).toEqual([720, 1280]);
  });

  test('every proportion is one the codec takes, in even sides', () => {
    for(let ratio = 1; ratio < 45; ratio *= 1.003) {
      const long = 3840, short = long / ratio;
      for(const crop of [[long, short], [short, long]] as NumberPair[]) {
        const size = getSize([long, long], crop);
        const isHighRes = calcCodecAndBitrate(size[0], size[1], 30).codec === highResCodec.codec;
        const label = `${crop.join('x')} -> ${size.join('x')}`;

        expect(getMacroblocks(size), label).toBeLessThanOrEqual(isHighRes ? 8192 : 3600);
        expect(Math.max(...size), label).toBeLessThanOrEqual(4096);
        expect(size.map((side) => side % 2), label).toEqual([0, 0]);
      }
    }
  });

  test('a size a rounding away from a step is not made smaller', () => {
    // * 4:5 cut out of a 720p in an area of 846×588: 576.0000000000001 of the width, just past the step under 600
    const args = {imageWidth: 1280, imageRatio: 1280 / 720, newRatio: 0.8, cropOffset: {width: 846, height: 588}, videoType: 'video' as const};
    const [shownWidth] = snapToViewport(args.imageRatio, 846, 588), [cropWidth] = snapToViewport(args.newRatio, 846, 588);
    const scale = cropWidth * args.imageWidth / (shownWidth * 576);
    const best = snapToAvailableQuality(getQualitySide(getResultSize({...args, scale}), 'video'));
    expect(getResultSize({...args, scale, quality: best})).toEqual([576, 720]);
  });

  test.each<NumberPair>([[1920, 1080], [1280, 720], [864, 720]])('a video of %i×%i has the same codec and bitrate standing as lying', (width, height) => {
    expect(calcCodecAndBitrate(height, width, 30)).toEqual(calcCodecAndBitrate(width, height, 30));
  });

  // * tdesktop's TargetBitrate: 0.07 bits for a pixel of every frame, from 0.6 to 6.8 Mbps
  test.each<[number, number, number]>([
    [1920, 1080, 4354560],
    [1080, 1920, 4354560],
    [1280, 720, 1935360],
    [640, 360, 600000]
  ])('a video of %i×%i is given %i bits a second', (width, height, bitrate) => {
    expect(calcCodecAndBitrate(width, height, 30).bitrate).toBeCloseTo(bitrate);
  });

  test('a photo its stickers turn into a video keeps the frame it had', () => {
    expect(getSize([4000, 3000], [4000, 3000], Infinity, 'image')).toEqual([960, defaultCodec.height]);
    expect(getSize([3000, 4000], [3000, 4000], Infinity, 'image')).toEqual([540, defaultCodec.height]);
  });
});
