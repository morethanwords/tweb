// The card's layout in Figma design units (the card is 336×205).

import {Vec2} from '@components/wallet/visual/math';

const WIDTH = 336;
/** The iOS card is 370 points wide where iOS gives a size in its points: the thickness, the stars. */
export const IOS_CARD_WIDTH = 370;

export const DESIGN = {
  width: WIDTH,
  height: 205,
  radius: 20,
  /** Card thickness: 9 points on the iOS card (WalletCardComponent). */
  thickness: 9 * WIDTH / IOS_CARD_WIDTH,
  /**
   * Centre of the gem canvas: the «Diamond 20» glyph is centred at (36, 85.05),
   * and the gem's silhouette sits 0.71 points below the canvas centre.
   */
  gemCenter: [36, 84.34] as Vec2,
  /** The gem canvas is wider than the gem, for growth and sparkles (96 on a 361 card). */
  gemCanvas: 96 * WIDTH / 361,
  /** Gem width — the glyph's width in the design. */
  gemWidth: 20,
  /** The gem's touch circle. */
  gemHitRadius: 19,
  /** The QR chip: a 48×36 rectangle, corner radius 8. */
  chip: {x: 242, y: 74, width: 48, height: 36, radius: 8}
};

/** The QR chip with its rim: the 50×38 box it is drawn in, iOS's chip in its own points */
export const CHIP_BOX = {
  x: DESIGN.chip.x - 1,
  y: DESIGN.chip.y - 1,
  width: DESIGN.chip.width + 2,
  height: DESIGN.chip.height + 2
};

/**
 * The gem's middle on the card. The card's text is the interface's and stands mirrored right to left; the gem heads
 * the balance, so it goes with it to the inline start, and the QR chip to the inline end.
 */
export function cardGemCenter(rtl: boolean): Vec2 {
  return rtl ? [DESIGN.width - DESIGN.gemCenter[0], DESIGN.gemCenter[1]] : DESIGN.gemCenter;
}

/** The left edge of the QR chip's box on the card, mirrored as the gem is */
export function cardChipX(rtl: boolean) {
  return rtl ? DESIGN.width - CHIP_BOX.x - CHIP_BOX.width : CHIP_BOX.x;
}
