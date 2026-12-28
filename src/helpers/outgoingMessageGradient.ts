import {channelsLuminance, ColorRgb, darkenToMaxLuminance, getHexColorFromTelegramColor, hexToRgb, LIGHT_LUMINANCE, mixColors, relativeLuminance, rgbaToHexa} from '@helpers/color';
import {getGradientPixels, GRADIENT_PHASES, GRADIENT_SIZE} from '@helpers/freeformGradient';
import clamp from '@helpers/number/clamp';
import bytesToDataURL from '@helpers/bytes/bytesToDataURL';
import crc32 from '@helpers/number/crc32';
import type {zlibSync as ZlibSync} from 'fflate';
import {holdCount, releaseCount} from '@helpers/holdCount';
import {lerp} from '@helpers/lerp';
import setStyleProperty from '@helpers/dom/setStyleProperty';
import accumulate from '@helpers/array/accumulate';
import noop from '@helpers/noop';

export const MESSAGE_OUT_GRADIENT_PROPERTY = '--message-out-gradient';
const IMAGE_PROPERTY = '--message-out-gradient-image';
export const MESSAGE_OUT_GRADIENT_IMAGE_PROPERTY = `${IMAGE_PROPERTY}-0`;
const FREEFORM_PROPERTY = '--message-out-gradient-freeform';
const RENDERING_PROPERTY = '--message-out-gradient-rendering';
// * whether the theme has a gradient, for what draws it to be laid out (`display`): a piece is a layer of the
// * compositor's even when it draws nothing
const DISPLAY_PROPERTY = '--message-out-gradient-display';
const NEXT_DISPLAY_PROPERTY = '--message-out-gradient-next-display';
// * a bubble's own pieces are fixed to the chat's frame: a contained bubble would be their frame instead
const CONTAIN_PROPERTY = '--message-out-gradient-contain';
// * a bubble of a gradient paints its own colour under its piece of it, in the piece's clip, and not itself: the
// * colour of the bubble stood out as a rim where the compositor cut the piece a pixel short of what the bubble painted
const CONTENT_BACKGROUND_PROPERTY = '--message-out-gradient-content-background';
const UNDER_PROPERTY = '--message-out-gradient-under';
const LIGHT_PRIMARY_PROPERTY = '--message-out-gradient-light-primary-color';
const SOLID_PROPERTY = '--message-out-gradient-solid-color';

// * the freeform gradient's phase, and its move to the next one, are classes of the chat's frame, which its pieces take
// * their pictures by (`message-out-gradient-phase` in _chatBubble.scss): a property changed there would restyle every
// * message, a class only what it is written for
const PHASE_CLASS = 'message-out-gradient-phase-';
const ADVANCING_CLASS = 'is-message-out-gradient-advancing';
const ADVANCE_CLASS = 'message-out-gradient-advance-';
// Keep the phase steps in sync with _chatBubble.scss and the wallpaper scroll duration from fastSmoothScroll.
const ADVANCE_STEP = 50;
const ADVANCE_STEPS = [5, 12];

export type OutgoingMessageGradient = {
  colors: ColorRgb[],
  freeform?: {textColor: ColorRgb},
  solid: ColorRgb
};

type Picture = {url: string, rendering: string, width: number, height: number, pixels: Uint8ClampedArray};

// * the vertical gradient's picture is a column a pixel wide, which every part of a bubble stretches across: the
// * compositor draws it from that column, where a gradient as wide as the frame would be painted again in full for
// * every part; the freeform one's is the wallpapers' picture, which the compositor stretches as it is. The column is
// * taller than a frame is on any screen, and drawn from the row nearest to each pixel (`pixelated`): of a colour between
// * two whole ones it has rows of one and rows of the other, as many of each as the colour is near it, and so has the
// * screen, as where the browser dithers a gradient of its own. A column smoothed as it is stretched over the frame
// * draws a step of a colour every few pixels, where the eye sees it, and smoothed as it is shrunk mixes its rows into
// * such steps again; one as tall as the frame would be made anew at every resize
const COLUMN_HEIGHT = 4096;
const images = new Map<string, string>();
const pictures = new Map<string, Picture>();
const SMOOTH = 'auto';
const NEAREST = 'pixelated';

const READABLE_CONTRAST = 4.5;
const ROUNDING = .05;
// Subdivide the contrast-adjusted stops to smooth the curve and check their blends, which can read worse than either endpoint.
const STEPS_BETWEEN = 16;
const MAX_STEPS_BETWEEN = 32;
export const MESSAGE_OUT_TINT = .08;

function tintOver(under: ColorRgb, color: ColorRgb) {
  return under.map((value, channel) => value + (color[channel] - value) * MESSAGE_OUT_TINT) as ColorRgb;
}

const isLight = (textColor: ColorRgb) => relativeLuminance(textColor) > LIGHT_LUMINANCE;

function readsUnder(color: ColorRgb, textColor: ColorRgb, ratio = READABLE_CONTRAST) {
  const textLuminance = relativeLuminance(textColor);
  const light = isLight(textColor);
  const reads = (under: ColorRgb) => {
    const luminance = relativeLuminance(under);
    return (light ? (textLuminance + .05) / (luminance + .05) : (luminance + .05) / (textLuminance + .05)) >= ratio;
  };

  return reads(color) && reads(tintOver(color, textColor));
}

function moveFromText(color: ColorRgb, light: boolean, amount: number) {
  const scale = Math.exp(-amount);
  return color.map((value) => light ? value * scale : 255 - (255 - value) * scale) as ColorRgb;
}

function roundColor(color: ColorRgb) {
  return color.map((value) => clamp(Math.round(value), 0, 255)) as ColorRgb;
}

function getReadableAmount(color: ColorRgb, textColor: ColorRgb) {
  const light = isLight(textColor);
  let [low, high] = [-4, 8];
  for(let i = 0; i < 16; ++i) {
    const amount = (low + high) / 2;
    if(readsUnder(moveFromText(color, light, amount), textColor)) high = amount;
    else low = amount;
  }

  return high;
}

function makeReadable(color: ColorRgb, textColor: ColorRgb): ColorRgb {
  const light = isLight(textColor);
  return roundColor(moveFromText(color, light, Math.max(0, getReadableAmount(color, textColor))));
}

// * the vertical gradient's colours are moved by a smooth max(0, amount) of this softness: as far as it takes where they
// * have to be moved, a little further where that starts, and next to nothing where they read with room to spare. Moved
// * only where they have to be, the gradient changes how fast it goes at the place the move starts, and the eye sees a
// * line across the bubbles there
const SOFTNESS = .1;
const smoothAmount = (amount: number) => SOFTNESS * Math.log1p(Math.exp(amount / SOFTNESS));

export function getOutgoingMessageGradientColors(colors: number[] | undefined, textColor: ColorRgb): ColorRgb[] | undefined {
  const hexes = (colors || []).map(getHexColorFromTelegramColor);
  if(new Set(hexes).size < 2) {
    return;
  }

  const theme = hexes.map(hexToRgb);
  const light = isLight(textColor);
  for(let steps = STEPS_BETWEEN; ; steps *= 2) {
    const gradient = theme.flatMap((color, index) => {
      const next = theme[index + 1];
      return Array.from({length: next ? steps : 1}, (_, step) => {
        const mixed = next ? mixColors(next, color, step / steps) : color;
        return roundColor(moveFromText(mixed, light, smoothAmount(getReadableAmount(mixed, textColor))));
      });
    });

    const readable = getPainted(gradient).every((color) => readsUnder(color, textColor, READABLE_CONTRAST - ROUNDING));
    if(readable || steps >= MAX_STEPS_BETWEEN) {
      return gradient;
    }
  }
}

function getPainted(colors: ColorRgb[]) {
  return colors.flatMap((color, index) => index ? [.25, .5, .75].map((t) => mixColors(color, colors[index - 1], t)).concat([color]) : [color]);
}

// Check mixtures of all the freeform stops because pixels, crossfades and compositor scaling can produce a darker colour than any stop.
const MIX_STEPS = 20;

function getMixes(colors: ColorRgb[]) {
  const mixes: ColorRgb[] = [];
  const mix = (index: number, left: number, r: number, g: number, b: number) => {
    const [cr, cg, cb] = colors[index];
    if(index === colors.length - 1) {
      const weight = left / MIX_STEPS;
      mixes.push([r + cr * weight, g + cg * weight, b + cb * weight]);
      return;
    }

    for(let steps = 0; steps <= left; ++steps) {
      const weight = steps / MIX_STEPS;
      mix(index + 1, left - steps, r + cr * weight, g + cg * weight, b + cb * weight);
    }
  };

  mix(0, MIX_STEPS, 0, 0, 0);
  return mixes;
}

function getDarkestMix(colors: ColorRgb[]) {
  return getMixes(colors).reduce((darkest, [r, g, b]) => Math.min(darkest, channelsLuminance(r, g, b)), Infinity);
}

export function getOutgoingMessageFreeformColors(colors: number[] | undefined, textColor: ColorRgb): ColorRgb[] | undefined {
  const hexes = (colors || []).slice(0, 4).map(getHexColorFromTelegramColor);
  if(hexes.length < 3 || new Set(hexes).size < 2) {
    return;
  }

  const points = hexes.map((hex) => makeReadable(hexToRgb(hex), textColor));
  const textLuminance = relativeLuminance(textColor);
  const toWhite = (by: number) => points.map((color) => color.map((value) => Math.ceil(value + (255 - value) * by)) as ColorRgb);
  const read = (by: number) => {
    const darkest = getDarkestMix(toWhite(by).map((point) => tintOver(point, textColor)));
    return (darkest + .05) / (textLuminance + .05) >= READABLE_CONTRAST;
  };
  if(textLuminance > LIGHT_LUMINANCE || read(0)) {
    return points;
  }

  let [low, high] = [0, 1];
  for(let i = 0; i < 10; ++i) {
    const by = (low + high) / 2;
    if(read(by)) high = by;
    else low = by;
  }

  return toWhite(high);
}

const gradients = new Map<string, OutgoingMessageGradient | undefined>();

export function getOutgoingMessageGradient(colors: number[] | undefined, animated: boolean, textColor: ColorRgb): OutgoingMessageGradient | undefined {
  const key = [colors?.join(), animated, textColor.join()].join('|');
  if(gradients.has(key)) {
    return gradients.get(key);
  }

  const freeform = animated && getOutgoingMessageFreeformColors(colors, textColor);
  const vertical = !freeform && getOutgoingMessageGradientColors(colors, textColor);
  const gradient: OutgoingMessageGradient | undefined = freeform ?
    {colors: freeform, freeform: {textColor}, solid: getSolidColor(freeform, true, textColor)} :
    vertical ? {colors: vertical, solid: getSolidColor(vertical, false, textColor)} : undefined;
  gradients.set(key, gradient);
  return gradient;
}

function getSolidColor(colors: ColorRgb[], freeform: boolean, textColor: ColorRgb): ColorRgb {
  const weights = colors.map((_, index) => freeform || (index && index < colors.length - 1) ? 1 : .5);
  const total = accumulate(weights, 0);
  const mean = [0, 1, 2].map((channel) => {
    return colors.reduce((sum, color, index) => sum + color[channel] * weights[index], 0) / total;
  }) as ColorRgb;
  return makeReadable(mean, textColor);
}

export function makeOutgoingMessageGradient(colors: ColorRgb[] | undefined) {
  return colors ? `linear-gradient(to top, ${colors.map(rgbaToHexa).join(', ')})` : 'none';
}

// * a PNG of the pixels written here, each row filtered by the one above it and deflated: a canvas's took 4-7ms to encode
// * the vertical gradient's column, on every theme it was made for, and came out four times the size, an address the page
// * reads with every piece of it. In a data URL it is in the page as soon as it is set, no frame of the bubbles drawn
// * without it
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

// * fflate deflates the pictures, and comes on its own, not in the app's start: the chat list it starts with has no
// * bubbles. It is fetched once a gradient is applied, or soon after a theme without one (a chat's own theme may have
// * one), and a gradient applied before it is here is applied as it comes
let zlibSync: typeof ZlibSync | undefined;
let deflateLoading: Promise<void> | undefined;
function loadDeflate() {
  return deflateLoading ??= import('fflate').then((fflate) => {
    zlibSync = fflate.zlibSync;
  });
}

const DEFLATE_PRELOAD_DELAY = 2000;
let deflatePreloading = false;
function preloadDeflate() {
  if(deflatePreloading || zlibSync) return;
  deflatePreloading = true;
  setTimeout(() => loadDeflate().catch(noop), DEFLATE_PRELOAD_DELAY);
}

function makePicture(width: number, height: number, pixels: Uint8ClampedArray) {
  const stride = width * 3 + 1;
  const rows = new Uint8Array(stride * height);
  for(let row = 0; row < height; ++row) {
    rows[row * stride] = 2;
    for(let column = 0; column < width; ++column) {
      for(let channel = 0; channel < 3; ++channel) {
        const from = (row * width + column) * 4 + channel;
        rows[row * stride + 1 + column * 3 + channel] = pixels[from] - (row ? pixels[from - width * 4] : 0);
      }
    }
  }

  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, width);
  headerView.setUint32(4, height);
  header.set([8, 2], 8);
  const chunks: [string, Uint8Array][] = [['IHDR', header], ['IDAT', zlibSync!(rows)], ['IEND', new Uint8Array(0)]];
  const bytes = new Uint8Array(chunks.reduce((size, [, data]) => size + 12 + data.length, PNG_SIGNATURE.length));
  const view = new DataView(bytes.buffer);
  bytes.set(PNG_SIGNATURE);
  let at = PNG_SIGNATURE.length;
  for(const [type, data] of chunks) {
    view.setUint32(at, data.length);
    for(let i = 0; i < 4; ++i) bytes[at + 4 + i] = type.charCodeAt(i);
    bytes.set(data, at + 8);
    view.setUint32(at + 8 + data.length, crc32(bytes.subarray(at + 4, at + 8 + data.length)));
    at += 12 + data.length;
  }

  return bytesToDataURL(bytes, 'image/png');
}

function makeImage(key: string, width: number, height: number, rendering: string, make: () => [pixels: Uint8ClampedArray, shown?: Uint8ClampedArray]) {
  let image = images.get(key);
  if(!image) {
    const [pixels, shown = pixels] = make();
    const url = makePicture(width, height, pixels);
    images.set(key, image = `url("${url}")`);
    pictures.set(url, {url, rendering, width, height, pixels: shown});
  }

  return image;
}

// * the vertical gradient's channels at the middle of each row of a column of this height, from the top, as the page
// * paints the gradient (`makeOutgoingMessageGradient`): not the canvas's gradient, which strews its pixels a step of a
// * colour up and down
function getColumnValues(colors: ColorRgb[], height: number) {
  const values = new Float32Array(height * 3);
  for(let row = 0; row < height; ++row) {
    const at = (height - row - .5) / height * (colors.length - 1);
    const index = Math.min(Math.floor(at), colors.length - 2);
    const [from, to] = [colors[index], colors[index + 1]];
    for(let channel = 0; channel < 3; ++channel) {
      values[row * 3 + channel] = lerp(from[channel], to[channel], at - index);
    }
  }

  return values;
}

const GOLDEN_RATIO = (Math.sqrt(5) - 1) / 2;
const getThreshold = (row: number) => (row * GOLDEN_RATIO) % 1;

function toPixels(values: Float32Array, toWhole: (value: number, row: number) => number) {
  const height = values.length / 3;
  const pixels = new Uint8ClampedArray(height * 4);
  for(let row = 0; row < height; ++row) {
    for(let channel = 0; channel < 3; ++channel) {
      pixels[row * 4 + channel] = toWhole(values[row * 3 + channel], row);
    }

    pixels[row * 4 + 3] = 255;
  }

  return pixels;
}

export function makeOutgoingMessageGradientImage(colors: ColorRgb[] | undefined) {
  const key = colors?.map(rgbaToHexa).join();
  if(!colors || !key) {
    return 'none';
  }

  return makeImage(key, 1, COLUMN_HEIGHT, NEAREST, () => {
    const values = getColumnValues(colors, COLUMN_HEIGHT);
    return [toPixels(values, (value, row) => Math.floor(value + getThreshold(row))), toPixels(values, Math.round)];
  });
}

function getFreeformKey({colors, freeform}: OutgoingMessageGradient) {
  return (freeform ? [...colors, freeform.textColor] : colors).map(rgbaToHexa).join();
}

const freeformPixels = new Map<string, Uint8ClampedArray>();

export function getOutgoingMessageFreeformPixels(gradient: OutgoingMessageGradient, phase: number) {
  const key = `${getFreeformKey(gradient)}@${phase}`;
  let pixels = freeformPixels.get(key);
  if(!pixels) {
    freeformPixels.set(key, pixels = getGradientPixels(gradient.colors.map(([r, g, b]) => ({r, g, b})), phase));
  }

  return pixels;
}

function makeFreeformImage(gradient: OutgoingMessageGradient, phase: number) {
  return makeImage(`${getFreeformKey(gradient)}@${phase}`, GRADIENT_SIZE, GRADIENT_SIZE, SMOOTH, () => {
    return [getOutgoingMessageFreeformPixels(gradient, phase)];
  });
}

export function keepReadableOnOutgoingMessageGradient(hex: string, gradient: Pick<OutgoingMessageGradient, 'colors' | 'freeform'>) {
  const painted = gradient.freeform ? getMixes(gradient.colors) : getPainted(gradient.colors);
  const luminances = painted.map(relativeLuminance);
  const contrast = (a: number, b: number) => (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  const reads = (accent: string) => {
    const rgb = hexToRgb(accent);
    const luminance = relativeLuminance(rgb);
    return painted.every((color, index) => {
      return contrast(luminance, luminances[index]) >= READABLE_CONTRAST &&
        contrast(luminance, relativeLuminance(tintOver(color, rgb))) >= READABLE_CONTRAST;
    });
  };

  const darkest = Math.min(...luminances);
  let [low, high] = [0, (darkest + .05) / READABLE_CONTRAST - .05];
  if(reads(darkenToMaxLuminance(hex, high))) {
    return darkenToMaxLuminance(hex, high);
  }

  for(let i = 0; i < 16; ++i) {
    const luminance = (low + high) / 2;
    if(reads(darkenToMaxLuminance(hex, luminance))) low = luminance;
    else high = luminance;
  }

  return darkenToMaxLuminance(hex, low);
}

type FrameMove = {phase: number, advancing?: number};
const frameMoves = new WeakMap<HTMLElement, FrameMove>();

function setClasses(frame: HTMLElement, phase: number, advance?: number) {
  for(let index = 0; index < GRADIENT_PHASES; ++index) {
    frame.classList.toggle(PHASE_CLASS + index, index === phase);
  }

  for(let step = ADVANCE_STEPS[0]; step <= ADVANCE_STEPS[1]; ++step) {
    frame.classList.toggle(ADVANCE_CLASS + step * ADVANCE_STEP, step === advance);
  }

  frame.classList.toggle(ADVANCING_CLASS, advance !== undefined);
}

const appliedListeners = new Set<VoidFunction>();
const waitingGradients = new WeakMap<HTMLElement, OutgoingMessageGradient>();
export function subscribeOutgoingMessageGradient(callback: VoidFunction) {
  appliedListeners.add(callback);
  return (): void => void appliedListeners.delete(callback);
}

export function hasOutgoingMessageGradient(element: Element) {
  const image = getComputedStyle(element).getPropertyValue(MESSAGE_OUT_GRADIENT_IMAGE_PROPERTY).trim();
  return !!image && image !== 'none';
}

export function applyOutgoingMessageGradient(element: HTMLElement, gradient: OutgoingMessageGradient | undefined) {
  if(gradient && !zlibSync) {
    const isWaiting = waitingGradients.has(element);
    waitingGradients.set(element, gradient);
    if(!isWaiting) loadDeflate().then(() => {
      if(!waitingGradients.has(element)) return;
      const waiting = waitingGradients.get(element);
      waitingGradients.delete(element);
      applyOutgoingMessageGradient(element, waiting);
    }, noop);
    return;
  }

  waitingGradients.delete(element);
  if(!gradient) preloadDeflate();

  let background = 'none';
  const images = new Array<string>(GRADIENT_PHASES).fill('none');
  if(gradient?.freeform) {
    images.forEach((_, index) => images[index] = makeFreeformImage(gradient, index));
    background = images[0];
  } else if(gradient) {
    images.fill(makeOutgoingMessageGradientImage(gradient.colors));
    background = makeOutgoingMessageGradient(gradient.colors);
  }

  const set = (name: string, value: string) => setStyleProperty(element.style, name, value);

  set(MESSAGE_OUT_GRADIENT_PROPERTY, background);
  images.forEach((image, index) => set(`${IMAGE_PROPERTY}-${index}`, image));
  set(FREEFORM_PROPERTY, gradient?.freeform ? '1' : '0');
  set(RENDERING_PROPERTY, gradient && !gradient.freeform ? NEAREST : SMOOTH);
  set(DISPLAY_PROPERTY, gradient ? 'block' : 'none');
  set(NEXT_DISPLAY_PROPERTY, gradient?.freeform ? 'block' : 'none');
  set(CONTAIN_PROPERTY, gradient ? 'none' : 'layout style');
  // * `initial` is no value, and the bubble's own colour is taken instead
  set(CONTENT_BACKGROUND_PROPERTY, gradient ? 'transparent' : 'initial');
  set(UNDER_PROPERTY, gradient ? 'initial' : 'transparent');
  set(LIGHT_PRIMARY_PROPERTY, gradient ? 'var(--light-message-out-primary-color)' : 'initial');
  set(SOLID_PROPERTY, gradient ? rgbaToHexa(gradient.solid) : 'initial');
  appliedListeners.forEach((callback) => callback());
}

export function advanceOutgoingMessageGradient(frame: HTMLElement, duration: number) {
  // * the nearest theme's, read where it is set: a computed style would be worked out anew for a message just added
  let element: HTMLElement | null = frame;
  while(element && !element.style.getPropertyValue(FREEFORM_PROPERTY)) {
    element = element.parentElement;
  }

  if(element?.style.getPropertyValue(FREEFORM_PROPERTY) !== '1') {
    return false;
  }

  let move = frameMoves.get(frame);
  if(!move) {
    frameMoves.set(frame, move = {phase: 0});
  }

  if(move.advancing !== undefined) {
    return false;
  }

  const phase = (move.phase + GRADIENT_PHASES - 1) % GRADIENT_PHASES;
  const done = () => {
    move.phase = phase;
    move.advancing = undefined;
    setClasses(frame, phase);
  };

  if(!duration) {
    done();
    return true;
  }

  const step = clamp(Math.round(duration / ADVANCE_STEP), ADVANCE_STEPS[0], ADVANCE_STEPS[1]);
  setClasses(frame, move.phase, step);
  // Leave time for the compositor to present the final frame before clearing the transition classes.
  move.advancing = window.setTimeout(done, step * ADVANCE_STEP + 32);
  return true;
}

export type OutgoingMessageGradientPlace = {picture: Picture, frame: {left: number, top: number, right: number, bottom: number}};

export function readOutgoingMessageGradient(content: Element): OutgoingMessageGradientPlace | undefined {
  const frame = content.closest('.bubbles');
  const piece = frame && content.querySelector(':scope > .bubble-gradient');
  const pseudo = frame?.classList.contains(ADVANCING_CLASS) ? '::after' : '::before';
  const url = piece && getComputedStyle(piece, pseudo).backgroundImage.match(/^url\("?([^")]+)"?\)$/)?.[1];
  const picture = url && pictures.get(url);
  if(!picture) {
    return;
  }

  return {picture, frame: frame.getBoundingClientRect()};
}

export function measureOutgoingMessageGradientHold(elements: HTMLElement[]): VoidFunction | undefined {
  const held = elements.filter((element) => element.offsetParent && element.closest('.bubble.is-out'));
  const frame = held[0]?.closest('.bubbles');
  if(!frame || !hasOutgoingMessageGradient(frame)) {
    return;
  }

  const frameRect = frame.getBoundingClientRect();
  // A transformed ancestor captures the fixed gradient. Measure from layout offsets so the element's own transform cannot shift the held colours.
  const places = held.map((element) => {
    const parent = element.offsetParent as HTMLElement;
    const parentRect = parent.getBoundingClientRect();
    return {
      left: parentRect.left + parent.clientLeft + element.offsetLeft,
      top: parentRect.top + parent.clientTop + element.offsetTop
    };
  });
  return () => held.forEach((element, index) => {
    element.style.setProperty('--message-out-gradient-held-left', `${frameRect.left - places[index].left}px`);
    element.style.setProperty('--message-out-gradient-held-top', `${frameRect.top - places[index].top}px`);
    element.style.setProperty('--message-out-gradient-held-width', `${frameRect.width}px`);
    element.style.setProperty('--message-out-gradient-held-height', `${frameRect.height}px`);
  });
}

export function holdOutgoingMessageGradient(elements: HTMLElement[]) {
  measureOutgoingMessageGradientHold(elements)?.();
}

// Measure with the container untransformed. Start the returned counter-animation with the container's translate so the gradient stays on the chat frame.
export function measureOutgoingMessageGradientCounterMove(container: HTMLElement, from: number, to: number) {
  const frame = container.closest('.bubbles');
  const image = frame && getComputedStyle(frame).getPropertyValue(MESSAGE_OUT_GRADIENT_IMAGE_PROPERTY).trim();
  const {clientWidth: width, clientHeight: height} = container;
  if(!image || image === 'none' || !height) {
    return;
  }

  // * a gradient whose pieces cannot be moved back (no animation of a pseudo-element, an older browser): `null`, so the
  // * container is not moved at all
  if(!('pseudoElement' in KeyframeEffect.prototype)) {
    return null;
  }

  const frameRect = frame.getBoundingClientRect();
  const rect = container.getBoundingClientRect();
  const y = frameRect.top - (rect.top + container.clientTop);
  const scaleY = frameRect.height / height;
  const freeform = {
    x: frameRect.left + frameRect.width / 2 - (rect.left + container.clientLeft + width / 2),
    scaleX: frameRect.width / width
  };
  const column = {x: 0, scaleX: 1};
  const reach = Math.max(Math.abs(from), Math.abs(to));
  const moves: {element: HTMLElement, pseudoElement: string, across: typeof column}[] = [];
  container.querySelectorAll<HTMLElement>('.bubbles-gradient, .bubble.is-out .bubble-gradient, .bubble.is-out .bubble-tail').forEach((element) => {
    if(element.closest('.is-gradient-held, .is-gesturing-reply, .can-zoom-fade')) {
      return;
    }

    const elementRect = element.getBoundingClientRect();
    if(elementRect.bottom <= frameRect.top - reach || elementRect.top >= frameRect.bottom + reach) {
      return;
    }

    for(const pseudoElement of ['::before', '::after']) {
      const style = getComputedStyle(element, pseudoElement);
      if(style.position === 'fixed' && style.display !== 'none') {
        moves.push({element, pseudoElement, across: parseFloat(style.width) > 1 ? freeform : column});
      }
    }
  });

  return (options: KeyframeAnimationOptions) => moves.map(({element, pseudoElement, across: {x, scaleX}}) => element.animate([
    {translate: `${x}px ${y - from}px`, scale: `${scaleX} ${scaleY}`},
    {translate: `${x}px ${y - to}px`, scale: `${scaleX} ${scaleY}`}
  ], {...options, pseudoElement}));
}

const MESSAGE_OUT_GRADIENT_HELD_CLASS = 'is-gradient-held';
const heldBy = new WeakMap<HTMLElement, number>();

export function markOutgoingMessageGradientHeld(elements: HTMLElement[]): VoidFunction {
  for(const element of elements) {
    holdCount(heldBy, element);
    element.classList.add(MESSAGE_OUT_GRADIENT_HELD_CLASS);
  }

  return () => {
    for(const element of elements) {
      if(releaseCount(heldBy, element)) {
        element.classList.remove(MESSAGE_OUT_GRADIENT_HELD_CLASS);
      }
    }
  };
}

function getPictureColor({width, height, pixels}: Picture, across: number, down: number) {
  const [x, y] = [clamp(across * width - .5, 0, width - 1), clamp(down * height - .5, 0, height - 1)];
  const [left, top] = [Math.floor(x), Math.floor(y)];
  const [right, bottom] = [Math.min(left + 1, width - 1), Math.min(top + 1, height - 1)];
  const at = (column: number, row: number): ColorRgb => {
    const offset = (row * width + column) * 4;
    return [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
  };

  const [above, below] = [mixColors(at(left, top), at(right, top), 1 - (x - left)), mixColors(at(left, bottom), at(right, bottom), 1 - (x - left))];
  return rgbaToHexa(mixColors(above, below, 1 - (y - top)));
}

export function getOutgoingMessageGradientColorAt(
  {picture, frame}: OutgoingMessageGradientPlace,
  box: {left: number, top: number, right: number, bottom: number}
) {
  return getPictureColor(
    picture,
    ((box.left + box.right) / 2 - frame.left) / (frame.right - frame.left),
    ((box.top + box.bottom) / 2 - frame.top) / (frame.bottom - frame.top)
  );
}
