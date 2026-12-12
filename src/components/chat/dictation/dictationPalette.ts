import {hsvToRgb, mixColors, rgbToHsv, type ColorRgb} from '@helpers/color';
import getComputedColorShares from '@helpers/dom/getComputedColorShares';

const FALLBACK: ColorRgb = [0x3e, 0x88, 0xf7];

export type DictationPalette = {
  base: ColorRgb,
  deeper: ColorRgb,
  ice: ColorRgb,
  azure: ColorRgb,
  glow: ColorRgb,
  sheen: {lead: ColorRgb, wake: ColorRgb},
  textSheen: {lead: ColorRgb, wake: ColorRgb}
};

function toHsv(accent: ColorRgb) {
  let [h, s, v] = rgbToHsv(...accent);
  if(s < .25) [h, s, v] = rgbToHsv(...FALLBACK);
  return {h: h / 360, s, v};
}

function shifted({h, s, v}: {h: number, s: number, v: number}, delta: number, saturation = 1, value = 1): ColorRgb {
  const hue = h + delta;
  return hsvToRgb((hue - Math.floor(hue)) * 360, Math.min(1, s * saturation), Math.min(1, v * value));
}

export function getDictationPalette(accent: ColorRgb, dark: boolean): DictationPalette {
  const hsv = toHsv(accent);
  const base = shifted(hsv, 0);
  const deeper = shifted(hsv, .025);
  const lead = -.09, wake = .11;
  return {
    base,
    deeper,
    ice: shifted(hsv, -.012, .5, 1.1),
    azure: shifted(hsv, -.035, .9, 1.1),
    glow: mixColors(deeper, accent, .5),
    sheen: dark ?
      {lead: shifted(hsv, lead, .7, 1.15), wake: shifted(hsv, wake, .8, 1.1)} :
      {lead: shifted(hsv, lead, .8, 1.1), wake: shifted(hsv, wake, .9, 1)},
    textSheen: dark ?
      {lead: shifted(hsv, lead * .9, .55, 1.2), wake: shifted(hsv, wake, .5, 1.2)} :
      {lead: shifted(hsv, lead * .9, 1, .8), wake: shifted(hsv, wake, .95, .85)}
  };
}

function parseComputedColor(computed: string, fallback: ColorRgb = FALLBACK): ColorRgb {
  const shares = getComputedColorShares(computed);
  return shares ? shares.map((share) => Math.round(share * 255)) as ColorRgb : fallback;
}

/** `probe`: an element of the accent's colour kept for the reading, or one is put into `element` for it */
export function readDictationAccent(element: Element, probe?: Element) {
  const accent = parseComputedColor(probe ? getComputedStyle(probe).color : colorOf(element, 'var(--primary-color)'));
  return {accent, dark: element.ownerDocument.documentElement.classList.contains('night')};
}

export type DictationFieldReading = ReturnType<typeof readDictationField>;

export function readDictationField(field: HTMLElement) {
  const rect = field.getBoundingClientRect();
  return {rect, unit: getDictationUnit(field, rect.height), ...readDictationAccent(field)};
}

function colorOf(element: Element, value: string) {
  const probe = element.ownerDocument.createElement('span');
  probe.style.color = value;
  probe.style.display = 'none';
  element.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return color;
}

// * the height of iOS's one-line field (its glass), in points: what its sizes are shares of
const IOS_FIELD_HEIGHT = 40;

export function getDictationUnit(field: Element, height: number) {
  // Use the corner diameter to recover the one-line height so the glow's scale stays steady as the field grows.
  const radius = parseFloat(getComputedStyle(field).borderTopLeftRadius) || Infinity;
  const oneLine = Math.min(radius * 2, height) || IOS_FIELD_HEIGHT;
  return oneLine / IOS_FIELD_HEIGHT;
}

export function rgbString([r, g, b]: ColorRgb, alpha = 1) {
  return alpha >= 1 ? `rgb(${r}, ${g}, ${b})` : `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
