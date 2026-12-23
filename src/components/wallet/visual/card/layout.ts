// The card's layout in Figma design units (the card is 336×205).

import {Vec2} from '@components/wallet/visual/math';

const WIDTH = 336;
export const IOS_CARD_WIDTH = 370;

export const DESIGN = {
  width: WIDTH,
  height: 205,
  radius: 20,
  thickness: 9 * WIDTH / IOS_CARD_WIDTH,
  // The rendered silhouette sits 0.71 points below the canvas center. Offset the canvas to align it with the design glyph.
  gemCenter: [36, 84.34] as Vec2,
  gemCanvas: 96 * WIDTH / 361,
  gemWidth: 20,
  gemHitRadius: 19,
  chip: {x: 242, y: 74, width: 48, height: 36, radius: 8}
};

export const CHIP_BOX = {
  x: DESIGN.chip.x - 1,
  y: DESIGN.chip.y - 1,
  width: DESIGN.chip.width + 2,
  height: DESIGN.chip.height + 2
};

export function cardGemCenter(rtl: boolean): Vec2 {
  return rtl ? [DESIGN.width - DESIGN.gemCenter[0], DESIGN.gemCenter[1]] : DESIGN.gemCenter;
}

export function cardChipX(rtl: boolean) {
  return rtl ? DESIGN.width - CHIP_BOX.x - CHIP_BOX.width : CHIP_BOX.x;
}
