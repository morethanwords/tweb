import {HlsStandardResolutionHeight} from '@lib/hls/types';

export function snapQualityHeight(width: number, height: number) {
  const shortSide = Math.min(width, height);
  const standardHeights: HlsStandardResolutionHeight[] = [480, 720, 1080];

  const threshold1 = (standardHeights[1] - standardHeights[0]) / 2;
  if(shortSide < standardHeights[0] + threshold1) return standardHeights[0];

  const threshold2 = (standardHeights[2] - standardHeights[1]) / 2;
  if(shortSide < standardHeights[1] + threshold2) return standardHeights[1];

  return standardHeights[2];
}
