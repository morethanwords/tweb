import smoothstep01 from '@helpers/number/smoothstep01';
import animateHeld from '@helpers/dom/animateHeld';
import styles from '@components/chat/composerLight.module.scss';
import {drawPiece, textRevealStyles, type TextPiece} from '@components/chat/textReveal';
import {rgbString, type DictationPalette} from '@components/chat/dictation/dictationPalette';

/**
 * A crossing of the light (`ChatInputDictationSheen`'s pass): `crossing` ms over the field every `period` (once when
 * `iterations` is 1), `delay` ms after the light's start; its front from `margin` points before the field to as far
 * after it, slanted `lean` per point of height
 */
export type SheenPass = {period: number, crossing: number, delay: number, margin: number, lean: number, strength: number, iterations: number};

export const PROCESSING_PASSES: SheenPass[] = [
  {period: 2600, crossing: 1600, delay: 0, margin: 110, lean: .55, strength: 1, iterations: Infinity},
  {period: 3500, crossing: 2300, delay: 900, margin: 110, lean: -.3, strength: .6, iterations: Infinity}
];
export const STOP_SWEEP: SheenPass = {period: 1150, crossing: 1150, delay: 0, margin: 110, lean: .55, strength: 1, iterations: 1};
// * the AI's light comes up already 300 ms into its first crossing
export const LIGHT_LEAD_IN = 300;

// * in points: crisp ahead, a long soft wake behind; the letters keep .6 of the light far in the wake, take at most .88
// * of it and cool with a .35 s time constant once it has passed
const AHEAD = 50;
const WAKE_SHARE = .6;
const TEXT_MIX = .88;
const LIGHT_COOL = 350;
const CHROMA_EDGE = 8;
const WAKE_STRIP = 40;
const GLASS_ALPHA = .3;
const GLASS_ALPHA_DARK = .35;

function sheenIntensity(distance: number, wakeScale = 1) {
  if(distance >= 0) return Math.exp(-distance * distance / (2 * 11 * 11));
  return (.6 * Math.exp(distance / 55) + .4 * Math.exp(-distance * distance / (2 * 7 * 7))) * wakeScale;
}

function sampleCrossing(options: {
  width: number,
  offset: number,
  rtl: boolean,
  from: number,
  to: number,
  ahead: number,
  behind: number,
  inverse?: boolean
}) {
  const {width, offset, rtl, from, to, ahead, behind, inverse} = options;
  return Array.from({length: 25}, (_, index) => {
    const progress = index / 24;
    // Match the shader's sheenEase so the light crossing the letters stays aligned with the light crossing the glass.
    const eased = progress * .55 + smoothstep01(progress) * .45;
    const front = from + (to - from) * eased;
    const x = (rtl ? width - front - ahead : front - behind) - offset;
    return {progress, transform: `translateX(${(inverse ? -x : x).toFixed(1)}px)`};
  });
}

function sweepIntensity(distance: number) {
  return sheenIntensity(distance, 1 - (1 - WAKE_SHARE) * Math.min(1, -distance / 22)) + .12 * Math.exp(-distance * distance / (2 * 60 * 60));
}

function sweepMask(width: number, height: number, behind: number, unit: number, tail: number, lean: number, rtl: boolean) {
  const angle = 90 + Math.atan(lean) * 180 / Math.PI;
  const radians = angle * Math.PI / 180;
  const sin = Math.sin(radians), cos = Math.abs(Math.cos(radians));
  const length = width * sin + height * cos;
  const stops: string[] = [];
  for(let i = 0; i <= 40; ++i) {
    const x = width * i / 40;
    const distance = (x - behind) / unit;
    const lit = Math.max(sweepIntensity(distance), distance < 0 ? .9 * Math.exp(distance * unit / tail) : 0);
    // Project the stops onto the slanted gradient so their distances match the sweep across the band's midpoint.
    const position = length / 2 + (x - width / 2) * sin;
    stops.push(`rgba(0, 0, 0, ${(Math.min(1, lit) * TEXT_MIX).toFixed(3)}) ${position.toFixed(1)}px`);
  }
  return `linear-gradient(${rtl ? 360 - angle : angle}deg, ${stops.join(', ')})`;
}

/**
 * Draws one pass of the light into `parent`, crossing `width` pixels (the field's; `offset` from it to `parent`) of
 * `height` the way `rtl` says: what `fill` makes for a colour and the field's width (copies of the letters, or the
 * glass's tint) is seen through three windows — the accent wide, the wake's colour just behind the front and the lead's ahead of it — that
 * move with the front while what they show stays put. `leadIn` ms of the pass are over as it starts. Returns the
 * band's crossing: a clock of the pass.
 */
export function drawSheenBand(parent: HTMLElement, options: {
  pass: SheenPass,
  width: number,
  height: number,
  offset: number,
  unit: number,
  rtl: boolean,
  palette: DictationPalette,
  fill: (color: string, width: number) => HTMLElement,
  leadIn?: number
}) {
  const {pass, width, height, offset, unit, rtl, palette, fill, leadIn = 0} = options;
  const margin = pass.margin * unit;
  const ahead = AHEAD * unit;
  const speed = (width + 2 * margin) / pass.crossing;
  const tail = speed * LIGHT_COOL;
  const behind = Math.min(width + 2 * margin, tail * 3 + 60 * unit);
  const bandWidth = behind + ahead;
  const band = document.createElement('div');
  band.className = textRevealStyles.sweepBand;
  Object.assign(band.style, {width: bandWidth + 'px', height: height + 'px', opacity: '' + pass.strength});
  band.style.maskImage = band.style.webkitMaskImage = sweepMask(bandWidth, height, behind, unit, tail, pass.lean, rtl);

  const at = (distance: number) => rtl ? ahead - distance : behind + distance;
  const windows: [number, number, string][] = [
    [-behind, CHROMA_EDGE * unit, rgbString(palette.base)],
    [-WAKE_STRIP * unit, -CHROMA_EDGE * unit, rgbString(palette.textSheen.wake)],
    [CHROMA_EDGE * unit, ahead, rgbString(palette.textSheen.lead)]
  ];
  const fills: HTMLElement[] = [];
  for(const [from, to, color] of windows) {
    const left = Math.min(at(from), at(to)), right = Math.max(at(from), at(to));
    const clip = document.createElement('div');
    clip.className = textRevealStyles.sweepWindow;
    Object.assign(clip.style, {left: left + 'px', width: right - left + 'px'});
    const content = fill(color, width);
    content.style.left = -left + 'px';
    clip.append(content);
    band.append(clip);
    fills.push(content);
  }

  parent.append(band);

  const share = pass.crossing / pass.period;
  const keyframes = (inverse: boolean): Keyframe[] => {
    const samples = sampleCrossing({width, offset, rtl, from: -margin, to: width + margin, ahead, behind, inverse});
    const frames: Keyframe[] = samples.map(({progress, transform}) => ({transform, offset: progress * share}));
    if(share < 1) frames.push({transform: samples[0].transform, offset: Math.min(.9999, share + .0001)}, {transform: samples[0].transform, offset: 1});
    return frames;
  };
  const timing: KeyframeAnimationOptions = {duration: pass.period, iterations: pass.iterations, delay: pass.delay - leadIn, easing: 'linear'};
  const crossing = animateHeld(band, keyframes(false), timing);
  for(const content of fills) animateHeld(content, keyframes(true), timing);
  // * the wake reaches past the front, so a repeating band goes out before it is put back at the start
  if(pass.iterations > 1) {
    const fade = Math.max(0, share - .12);
    animateHeld(band, [
      {opacity: pass.strength, offset: 0},
      {opacity: pass.strength, offset: fade},
      {opacity: 0, offset: share},
      {opacity: 0, offset: 1}
    ], timing);
  }
  return crossing;
}

/** Copies of the letters of `pieces` for `drawSheenBand`, in the window's colour */
export function makeLettersFill(pieces: TextPiece[]) {
  return (color: string) => {
    const letters = document.createElement('div');
    letters.className = textRevealStyles.layer;
    letters.style.color = color;
    letters.append(...pieces.map((piece) => drawPiece(piece, piece.text, textRevealStyles.piece)));
    return letters;
  };
}

/**
 * The glass's tint for `drawSheenBand`, when its light cannot be drawn by the shader: as wide as the field, since it
 * stays put while its window crosses the whole of it (the band, and so a layer as wide as it, is narrower)
 */
export function makeGlassFill(dark: boolean) {
  return (color: string, width: number) => {
    const tint = document.createElement('div');
    tint.className = textRevealStyles.layer;
    Object.assign(tint.style, {right: 'auto', width: width + 'px'});
    tint.style.backgroundColor = color;
    tint.style.opacity = '' + (dark ? GLASS_ALPHA_DARK : GLASS_ALPHA);
    return tint;
  };
}

// * the field's rows have its background as well, over its glass: they let the light through while there is any (a
// * light going out may still be there as the next one comes)
const lightsIn = new WeakMap<HTMLElement, number>();
export function toggleLight(field: HTMLElement, on: boolean) {
  const count = (lightsIn.get(field) ?? 0) + (on ? 1 : -1);
  lightsIn.set(field, count);
  field.classList.toggle(styles.lit, count > 0);
}
