// The card proportions come from Android's QrShareView, measured with a 268 dp card on a 360 dp phone.
export const CARD_WIDTH_RATIO = 0.745;
export const CARD_HEIGHT_RATIO = 1.07;
export const CARD_CENTER_RATIO = 0.468;
export const CARD_RAISE = 15;
export const CARD_NO_PILL_DROP = 16;
export const PILL_GAP = 14;
export const PILL_HEIGHT = 36;

const ANDROID_CARD_WIDTH = 268;

export const CARD_RADIUS_RATIO = 30 / ANDROID_CARD_WIDTH;
export const CARD_SHADOW_BLUR_RATIO = 24 / ANDROID_CARD_WIDTH;
export const CARD_SHADOW_OFFSET_RATIO = 4 / ANDROID_CARD_WIDTH;
export const QR_SIDE_RATIO = 0.70;
export const QR_TOP_RATIO = 0.12;
export const CAPTION_FONT_RATIOS = [30, 25, 19].map((size) => size / ANDROID_CARD_WIDTH);
export const CAPTION_INSET_RATIO = 20 / ANDROID_CARD_WIDTH;
export const CAPTION_LINE_HEIGHT = 1.2;
export const CAPTION_MAX_LINES = 3;

export const BACKDROP_RADIUS_RATIO = 0.62;
export const BACKDROP_TILT = 18 * Math.PI / 180;

export type CardGeometry = {
  width: number,
  height: number,
  radius: number,
  shadowBlur: number,
  shadowOffset: number,
  qrSide: number,
  qrLeft: number,
  qrTop: number,
  captionTop: number,
  captionHeight: number,
  captionWidth: number,
  captionFonts: number[]
};

export function cardGeometry(width: number, captioned = true): CardGeometry {
  const height = width * (captioned ? CARD_HEIGHT_RATIO : 1);
  const qrSide = width * QR_SIDE_RATIO;
  const qrTop = captioned ? width * QR_TOP_RATIO : (width - qrSide) / 2;
  const qrBottom = qrTop + qrSide;
  return {
    width,
    height,
    radius: width * CARD_RADIUS_RATIO,
    shadowBlur: width * CARD_SHADOW_BLUR_RATIO,
    shadowOffset: width * CARD_SHADOW_OFFSET_RATIO,
    qrSide,
    qrLeft: (width - qrSide) / 2,
    qrTop,
    captionTop: qrBottom,
    captionHeight: height - qrBottom,
    captionWidth: width - 2 * width * CAPTION_INSET_RATIO,
    captionFonts: CAPTION_FONT_RATIOS.map((ratio) => width * ratio)
  };
}

export type SurfaceGeometry = {
  width: number,
  height: number,
  card: CardGeometry,
  cardTop: number,
  cardCenterY: number,
  backdropRadius: number,
  pillExtra: number
};

const BAR_ROOM = 20 + 40 + 13;

export function surfaceGeometry(width: number, height: number, options: {captioned?: boolean, pill?: boolean} = {}): SurfaceGeometry {
  const captioned = options.captioned !== false;
  const pillExtra = options.pill ? PILL_GAP + PILL_HEIGHT : 0;
  const room = height - SHEET_TOP_INSET - BAR_ROOM - pillExtra;
  const fitWidth = Math.floor(Math.max(0, room) / (captioned ? CARD_HEIGHT_RATIO : 1));
  const card = cardGeometry(Math.min(Math.round(width * CARD_WIDTH_RATIO), fitWidth), captioned);
  const centredTop = height * CARD_CENTER_RATIO - card.height / 2 - CARD_RAISE + (options.pill ? 0 : CARD_NO_PILL_DROP);
  const cardTop = Math.max(SHEET_TOP_INSET, Math.min(centredTop, height - BAR_ROOM - pillExtra - card.height));
  return {
    width,
    height,
    card,
    cardTop,
    cardCenterY: cardTop + card.height / 2,
    backdropRadius: Math.hypot(width, height) * BACKDROP_RADIUS_RATIO,
    pillExtra
  };
}

export const SHEET_INSET = 10;
export const SHEET_RADIUS = 28;
export const SHEET_BOTTOM = 10;
export const SHEET_TOP_INSET = 51;
export const SHEET_CARD_GAP = 13;
const MIN_CARD_SCALE = 0.5;

export const sheetHeightFor = (surfaceHeight: number, surfaceWidth: number) => Math.round(Math.max(160, surfaceHeight - SHEET_BOTTOM - (SHEET_TOP_INSET + surfaceWidth * CARD_WIDTH_RATIO * CARD_HEIGHT_RATIO + 24 + 11 + SHEET_CARD_GAP)));

export type OpenLayout = {
  scale: number,
  shift: number
};

export function openLayout(surface: SurfaceGeometry, sheetHeight: number): OpenLayout {
  const top = SHEET_TOP_INSET;
  const bottom = surface.height - SHEET_BOTTOM - sheetHeight - SHEET_CARD_GAP;
  const room = Math.max(0, bottom - top);
  const full = surface.card.height + surface.pillExtra;
  const scale = Math.max(MIN_CARD_SCALE, Math.min(1, room / full));
  const height = full * scale;
  const openTop = Math.max(top, Math.min(surface.cardTop, top + (room - height) / 2));
  return {scale, shift: openTop - surface.cardTop};
}
