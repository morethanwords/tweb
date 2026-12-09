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

// * the outgoing bubbles' fill when the theme gives them more than one colour: a gradient over the chat's frame
// * (`.bubbles`), of which every bubble shows the part it stands over, as on Android, iOS and Desktop
// * (`message-out-gradient` in _chatBubble.scss) - vertical, or the wallpapers' freeform one when the theme's colours
// * move. Properties of the element the theme is applied on, so a chat's theme covers the app's, `none` included: the
// * gradient as a background (the theme's tile), the pictures of it the bubbles are filled with (`-image-<phase>`,
// * the same one at every phase but the freeform gradient's), and how they are drawn
export const MESSAGE_OUT_GRADIENT_PROPERTY = '--message-out-gradient';
const IMAGE_PROPERTY = '--message-out-gradient-image';
export const MESSAGE_OUT_GRADIENT_IMAGE_PROPERTY = `${IMAGE_PROPERTY}-0`;
// * 1 for the freeform gradient: its picture is stretched over the whole frame, not from a column
const FREEFORM_PROPERTY = '--message-out-gradient-freeform';
// * how its picture is drawn stretched (`image-rendering`): the vertical one's column from its nearest row (`COLUMN_HEIGHT`)
const RENDERING_PROPERTY = '--message-out-gradient-rendering';
// * whether the theme has a gradient, for what draws it to be laid out (`display`): a piece is a layer of the
// * compositor's even when it draws nothing
const DISPLAY_PROPERTY = '--message-out-gradient-display';
// * the freeform gradient's next phase is drawn by a piece of its own, which comes up over the current one
const NEXT_DISPLAY_PROPERTY = '--message-out-gradient-next-display';
// * a bubble of a gradient paints its own colour under its piece of it, in the piece's clip, and not itself: the
// * colour of the bubble stood out as a rim where the compositor cut the piece a pixel short of what the bubble painted
const CONTENT_BACKGROUND_PROPERTY = '--message-out-gradient-content-background';
const UNDER_PROPERTY = '--message-out-gradient-under';
// * a tint of the accent in a bubble of a gradient (a reaction) is see-through, as on iOS and Android: the filled one is
// * mixed with the bubble's own colour, which is not seen there
const LIGHT_PRIMARY_PROPERTY = '--message-out-gradient-light-primary-color';
// * the one colour a bubble of the gradient is painted in where the gradient may not be under what it holds (a widget,
// * which is told its background as one colour: `.bubble.is-out.widget-message`)
const SOLID_PROPERTY = '--message-out-gradient-solid-color';

// * the freeform gradient's phase, and its move to the next one, are classes of the chat's frame, which its pieces take
// * their pictures by (`message-out-gradient-phase` in _chatBubble.scss): a property changed there would restyle every
// * message, a class only what it is written for
const PHASE_CLASS = 'message-out-gradient-phase-';
const ADVANCING_CLASS = 'is-message-out-gradient-advancing';
// * the move takes as long as the scroll the wallpaper's takes, in steps of 50ms (250ms to 600ms, `fastSmoothScroll`)
const ADVANCE_CLASS = 'message-out-gradient-advance-';
const ADVANCE_STEP = 50;
const ADVANCE_STEPS = [5, 12];

export type OutgoingMessageGradient = {
  // * vertical: the colours from the bottom up; freeform: those of its points
  colors: ColorRgb[],
  // * the text the freeform gradient is read under, which each of its pixels is moved for
  freeform?: {textColor: ColorRgb},
  // * the colour it shows most (`getSolidColor`)
  solid: ColorRgb
};

// * what a gradient's piece is filled with, a picture stretched over the frame: its address, how it is drawn stretched
// * (`image-rendering`), and the colours it shows, to tell the colour at a place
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
// * how the freeform gradient's picture, 50 pixels across, is drawn: smoothed, as the wallpaper's
const SMOOTH = 'auto';
const NEAREST = 'pixelated';

// * what the text is read on (WCAG's for text), and how far under it a moved colour may land, rounded to whole channels
const READABLE_CONTRAST = 4.5;
const ROUNDING = .05;
// * how many colours are put between two of the theme's, at first and at most: as many as it takes for the curve of their
// * move to read (`smoothAmount`) to be drawn without a crease, and where they mix the text has to be read too, and a mix
// * of two colours can be darker or lighter than both
const STEPS_BETWEEN = 16;
const MAX_STEPS_BETWEEN = 32;
// * a reaction in a bubble of a gradient is a see-through tint of the bubbles' own colour over it
// * (`--light-message-out-primary-color`, made with this by themeController), and its counter is of that colour
export const MESSAGE_OUT_TINT = .08;

// * a reaction's tint of a colour over another, as the page mixes it
function tintOver(under: ColorRgb, color: ColorRgb) {
  return under.map((value, channel) => value + (color[channel] - value) * MESSAGE_OUT_TINT) as ColorRgb;
}

// * light text is read on colours darker than it, dark text on lighter ones (as ensureTextContrast tells them)
const isLight = (textColor: ColorRgb) => relativeLuminance(textColor) > LIGHT_LUMINANCE;

/**
 * Whether the outgoing text reads on a colour of the gradient, and on a tint of the text over it: a reaction's counter
 * is of the bubbles' own colour, which is the text's under light text (the night's) and under dark text no lighter than
 * it takes to read (`keepReadableOnOutgoingMessageGradient`), and it stands on a tint of itself. Read on the side of the
 * text the colour is moved to (`moveFromText`), of channels past their ends too
 */
function readsUnder(color: ColorRgb, textColor: ColorRgb, ratio = READABLE_CONTRAST) {
  const textLuminance = relativeLuminance(textColor);
  const light = isLight(textColor);
  const reads = (under: ColorRgb) => {
    const luminance = relativeLuminance(under);
    return (light ? (textLuminance + .05) / (luminance + .05) : (luminance + .05) / (textLuminance + .05)) >= ratio;
  };

  return reads(color) && reads(tintOver(color, textColor));
}

/**
 * A colour moved away from the text by an amount, as ensureTextContrast moves one: under light text its channels times
 * e^-amount, toward black, under dark text its distance from white so, toward white. 0 leaves it as it is, and below 0
 * moves it toward the text, past the channels' ends too, to tell by how much a colour that reads could be
 */
function moveFromText(color: ColorRgb, light: boolean, amount: number) {
  const scale = Math.exp(-amount);
  return color.map((value) => light ? value * scale : 255 - (255 - value) * scale) as ColorRgb;
}

// * a moved colour in whole channels: one moved by next to nothing stays as it is (`ROUNDING`)
function roundColor(color: ColorRgb) {
  return color.map((value) => clamp(Math.round(value), 0, 255)) as ColorRgb;
}

// * how far a colour has to be moved from the text to read (`moveFromText`): below 0 for one that reads already, by how
// * much it could be moved toward the text and still read
function getReadableAmount(color: ColorRgb, textColor: ColorRgb) {
  const light = isLight(textColor);
  // * from e^4 times its channels, or its distance from white, which reads under no text, to e^-8 of them: black or white
  let [low, high] = [-4, 8];
  for(let i = 0; i < 16; ++i) {
    const amount = (low + high) / 2;
    if(readsUnder(moveFromText(color, light, amount), textColor)) high = amount;
    else low = amount;
  }

  return high;
}

// * a colour moved as far from the text as it takes to be read on, the text's tint over it included (`readsUnder`)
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

/**
 * The gradient's colours for the theme's ones under the outgoing text of this colour: from the bottom up, evenly
 * spaced; nothing for one colour. Each is moved from the text as far as it takes to read it - darker under white text,
 * as on Desktop, lighter under dark text - and smoothly where that starts (`smoothAmount`), and more are put between
 * the theme's until every mix of two that stand side by side reads as well
 */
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

// * the colours the gradient is painted in: its own and the mixes of each two that stand side by side
function getPainted(colors: ColorRgb[]) {
  return colors.flatMap((color, index) => index ? [.25, .5, .75].map((t) => mixColors(color, colors[index - 1], t)).concat([color]) : [color]);
}

// * the mixes of the freeform gradient's points' colours the text is read on, in steps of 1/20 of each: every colour it
// * is painted in is one (a pixel mixes them, so does a crossfade of two pixels when it moves, and the compositor
// * stretching its picture), and the darkest one (under dark text, the one that reads worst) can be between them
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

/**
 * Three colours or four that move (`message_colors_animated`) are the wallpapers' freeform gradient of them, as on
 * Android: its points' colours, each moved to read the text on (`readsUnder`), and all of them further, to white, as far
 * as it takes for every mix of them, and the text's tint over it, to read too (a mix of colours can be darker than any of
 * them; under light text it is not lighter than all of them, nor is a tint over it)
 */
export function getOutgoingMessageFreeformColors(colors: number[] | undefined, textColor: ColorRgb): ColorRgb[] | undefined {
  const hexes = (colors || []).slice(0, 4).map(getHexColorFromTelegramColor);
  if(hexes.length < 3 || new Set(hexes).size < 2) {
    return;
  }

  const points = hexes.map((hex) => makeReadable(hexToRgb(hex), textColor));
  const textLuminance = relativeLuminance(textColor);
  const toWhite = (by: number) => points.map((color) => color.map((value) => Math.ceil(value + (255 - value) * by)) as ColorRgb);
  // * under dark text the text's tint takes a mix darker still, and a tint of every mix is a mix of the tinted points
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

// * the gradients worked out, by the theme's colours and the text's: a theme is applied again on every chat opened
const gradients = new Map<string, OutgoingMessageGradient | undefined>();

export function getOutgoingMessageGradient(colors: number[] | undefined, animated: boolean, textColor: ColorRgb): OutgoingMessageGradient | undefined {
  const key = [colors?.join(), animated, textColor.join()].join('|');
  if(gradients.has(key)) {
    return gradients.get(key);
  }

  const freeform = animated && getOutgoingMessageFreeformColors(colors, textColor);
  const vertical = !freeform && getOutgoingMessageGradientColors(colors, textColor);
  const gradient: OutgoingMessageGradient = freeform ?
    {colors: freeform, freeform: {textColor}, solid: getSolidColor(freeform, true, textColor)} :
    vertical ? {colors: vertical, solid: getSolidColor(vertical, false, textColor)} : undefined;
  gradients.set(key, gradient);
  return gradient;
}

/**
 * The one colour that stands for the gradient, the one it shows most (widget-sandbox's SDK §5.1): the mean of what it
 * is painted in, moved to read the text on as its colours are. The vertical one's colours are evenly spaced, each two
 * mixed between them, so its ends weigh half; the freeform one's are its points, as on Android
 */
function getSolidColor(colors: ColorRgb[], freeform: boolean, textColor: ColorRgb): ColorRgb {
  const weights = colors.map((_, index) => freeform || (index && index < colors.length - 1) ? 1 : .5);
  const total = accumulate(weights, 0);
  const mean = [0, 1, 2].map((channel) => {
    return colors.reduce((sum, color, index) => sum + color[channel] * weights[index], 0) / total;
  }) as ColorRgb;
  return makeReadable(mean, textColor);
}

export function makeOutgoingMessageGradient(colors: ColorRgb[] | undefined) {
  // the first colour at the bottom, by the newest messages (Android)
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
let zlibSync: typeof ZlibSync;
let deflateLoading: Promise<void>;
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
  // * a byte of the filter (2, the row above), then red, green and blue of each pixel, less those above it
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
  // * 8 bits a channel, of colour with no alpha
  header.set([8, 2], 8);
  const chunks: [string, Uint8Array][] = [['IHDR', header], ['IDAT', zlibSync(rows)], ['IEND', new Uint8Array(0)]];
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

// * a picture of the pixels made, and the colours of it to tell, if not these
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
    // * the colours from the bottom up, evenly spaced
    const at = (height - row - .5) / height * (colors.length - 1);
    const index = Math.min(Math.floor(at), colors.length - 2);
    const [from, to] = [colors[index], colors[index + 1]];
    for(let channel = 0; channel < 3; ++channel) {
      values[row * 3 + channel] = lerp(from[channel], to[channel], at - index);
    }
  }

  return values;
}

// * a threshold for each row, from 0 to 1, as evenly spread over any number of rows next to each other, or taken a row
// * in so many, as they can be: of the golden ratio's multiples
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
  if(!key) {
    return 'none';
  }

  return makeImage(key, 1, COLUMN_HEIGHT, NEAREST, () => {
    const values = getColumnValues(colors, COLUMN_HEIGHT);
    // * the colour at a place is the gradient's, not a row's
    return [toPixels(values, (value, row) => Math.floor(value + getThreshold(row))), toPixels(values, Math.round)];
  });
}

function getFreeformKey({colors, freeform}: OutgoingMessageGradient) {
  return [...colors, freeform.textColor].map(rgbaToHexa).join();
}

const freeformPixels = new Map<string, Uint8ClampedArray>();

/** the freeform gradient's picture at a phase: mixes of its points' colours, which all read (`getOutgoingMessageFreeformColors`) */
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

/**
 * A colour of the bubbles' own under dark text (the time, the ticks, the links, a reaction's counter), darkened to be read
 * all over their gradient, the freeform one's moves included, and on its own tint over it (a reaction)
 */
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

  // * read on the darkest colour, where its own tint does not take it under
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
// * the phase each chat's freeform gradient is at, as its wallpaper's is its own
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

// * what draws the gradient for a whole chat (`OutgoingGradientUnion`), told of a theme applied: it may give the chat a
// * gradient or take it away
const appliedListeners = new Set<VoidFunction>();
const waitingGradients = new WeakMap<HTMLElement, OutgoingMessageGradient>();
export function subscribeOutgoingMessageGradient(callback: VoidFunction) {
  appliedListeners.add(callback);
  return (): void => void appliedListeners.delete(callback);
}

/** whether the outgoing bubbles where the element is are of a gradient (a read of its computed style) */
export function hasOutgoingMessageGradient(element: Element) {
  const image = getComputedStyle(element).getPropertyValue(MESSAGE_OUT_GRADIENT_IMAGE_PROPERTY).trim();
  return !!image && image !== 'none';
}

/** the outgoing bubbles' gradient of a theme on the element it is applied on (`themeController`) */
export function applyOutgoingMessageGradient(element: HTMLElement, gradient: OutgoingMessageGradient | undefined) {
  if(gradient && !zlibSync) {
    // * the last one asked for this element is applied once its pictures can be made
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

  // * the same theme is applied again on every chat opened
  const set = (name: string, value: string) => setStyleProperty(element.style, name, value);

  set(MESSAGE_OUT_GRADIENT_PROPERTY, background);
  images.forEach((image, index) => set(`${IMAGE_PROPERTY}-${index}`, image));
  set(FREEFORM_PROPERTY, gradient?.freeform ? '1' : '0');
  set(RENDERING_PROPERTY, gradient && !gradient.freeform ? NEAREST : SMOOTH);
  set(DISPLAY_PROPERTY, gradient ? 'block' : 'none');
  set(NEXT_DISPLAY_PROPERTY, gradient?.freeform ? 'block' : 'none');
  // * `initial` is no value, and the bubble's own colour is taken instead
  set(CONTENT_BACKGROUND_PROPERTY, gradient ? 'transparent' : 'initial');
  set(UNDER_PROPERTY, gradient ? 'initial' : 'transparent');
  set(LIGHT_PRIMARY_PROPERTY, gradient ? 'var(--light-message-out-primary-color)' : 'initial');
  set(SOLID_PROPERTY, gradient ? rgbaToHexa(gradient.solid) : 'initial');
  appliedListeners.forEach((callback) => callback());
}

/**
 * The freeform gradient of the frame's outgoing bubbles moves on to its next phase, as the wallpaper does when a message
 * is sent, and in the same time: the pieces of the next phase come up over those of this one (their opacity, which
 * the compositor animates) and then take its place, so nothing is painted again while it moves. Returns whether it moves
 */
export function advanceOutgoingMessageGradient(frame: HTMLElement, duration: number) {
  // * the nearest theme's, read where it is set: a computed style would be worked out anew for a message just added
  let element = frame;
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

  // * a move is not hurried by another (Android)
  if(move.advancing !== undefined) {
    return false;
  }

  // * the way the wallpaper turns (`ChatBackgroundGradientRenderer.toNextPosition`)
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
  // * a frame past the end, which the compositor keeps
  move.advancing = window.setTimeout(done, step * ADVANCE_STEP + 32);
  return true;
}

export type OutgoingMessageGradientPlace = {picture: Picture, frame: {left: number, top: number, right: number, bottom: number}};

/**
 * The gradient the content of an outgoing bubble shows: the picture it is filled with (the next phase's, while it moves
 * to it), and the box it spans (the chat's frame). Nothing where the bubble is of one colour, which it is too where its
 * piece is not drawn (no picture of the gradient, as in one that holds a widget; no clip for a fixed piece)
 */
export function readOutgoingMessageGradient(content: Element): OutgoingMessageGradientPlace | undefined {
  const frame = content.closest('.bubbles');
  const piece = frame && content.querySelector(':scope > .bubble-gradient');
  // * while it moves, the phase it moves on to: what is measured now is seen once it is there
  const pseudo = frame?.classList.contains(ADVANCING_CLASS) ? '::after' : '::before';
  const url = piece && getComputedStyle(piece, pseudo).backgroundImage.match(/^url\("?([^")]+)"?\)$/)?.[1];
  const picture = url && pictures.get(url);
  if(!picture) {
    return;
  }

  return {picture, frame: frame.getBoundingClientRect()};
}

/**
 * The pieces of the gradient are fixed to the frame, until a transform on what they are in (a bubble swiped or moved
 * aside by a change of another, its wrapper zoomed in by a ladder) takes them in, and they are laid out in that instead:
 * placed there where the frame is, against where the element is laid out (past a transform of its own, which may be on
 * already), they keep their colours while it lasts (`--message-out-gradient-held-top`, `-height`, which only the moving
 * states read). The reads are made now; what is returned writes
 */
export function measureOutgoingMessageGradientHold(elements: HTMLElement[]): VoidFunction | undefined {
  // * one laid out: a bubble deleted while it moves is not
  const held = elements.filter((element) => element.offsetParent && element.closest('.bubble.is-out'));
  const frame = held[0]?.closest('.bubbles');
  if(!frame || !hasOutgoingMessageGradient(frame)) {
    return;
  }

  const frameRect = frame.getBoundingClientRect();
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

/**
 * A move of what all the bubbles are in (`container`, by a `translate` along y from `from` to `to`) takes in the pieces
 * of the gradient in it, the chat's and every bubble's (both phases'), which are then laid out against its padding box, as tall as it is, and a
 * freeform one as wide: each piece seen on the way is moved from there onto the frame, and back as the container
 * goes, so that it stays on the frame and the bubbles go through the gradient as they would scrolled there. The reads
 * are made now, with no transform on the container; what is returned starts the moves, in the container's time
 */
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
  // * scaled from its middle across, from its top down (`message-out-gradient-piece`)
  const y = frameRect.top - (rect.top + container.clientTop);
  const scaleY = frameRect.height / height;
  const freeform = {
    x: frameRect.left + frameRect.width / 2 - (rect.left + container.clientLeft + width / 2),
    scaleX: frameRect.width / width
  };
  const column = {x: 0, scaleX: 1};
  const reach = Math.max(Math.abs(from), Math.abs(to));
  const moves: {element: HTMLElement, pseudoElement: string, across: typeof column}[] = [];
  // * the chat's piece the bubbles at rest are cut out of (`OutgoingGradientUnion`), and the pieces of those left out
  container.querySelectorAll<HTMLElement>('.bubbles-gradient, .bubble.is-out .bubble-gradient, .bubble.is-out .bubble-tail').forEach((element) => {
    // * a transform of its bubble's own has it held there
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
        // * a column a pixel wide stretched across any width, or a freeform picture as wide as the frame
        moves.push({element, pseudoElement, across: parseFloat(style.width) > 1 ? freeform : column});
      }
    }
  });

  return (options: KeyframeAnimationOptions) => moves.map(({element, pseudoElement, across: {x, scaleX}}) => element.animate([
    {translate: `${x}px ${y - from}px`, scale: `${scaleX} ${scaleY}`},
    {translate: `${x}px ${y - to}px`, scale: `${scaleX} ${scaleY}`}
  ], {...options, pseudoElement}));
}

// * a move with no class of its own to be told by (a change's): the elements are marked while any of theirs lasts
const MESSAGE_OUT_GRADIENT_HELD_CLASS = 'is-gradient-held';
const heldBy = new WeakMap<HTMLElement, number>();

/** marks the elements as moved (a write); what is returned unmarks them, once the last of their moves is over */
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

// * the picture's colour at a place of the box it is stretched over (0 to 1 across and down), as the compositor
// * stretches it: between the middles of its pixels
function getPictureColor({width, height, pixels}: Picture, across: number, down: number) {
  const [x, y] = [clamp(across * width - .5, 0, width - 1), clamp(down * height - .5, 0, height - 1)];
  const [left, top] = [Math.floor(x), Math.floor(y)];
  const [right, bottom] = [Math.min(left + 1, width - 1), Math.min(top + 1, height - 1)];
  const at = (column: number, row: number): ColorRgb => {
    const offset = (row * width + column) * 4;
    return [pixels[offset], pixels[offset + 1], pixels[offset + 2]];
  };

  // * mixColors weighs its first colour
  const [above, below] = [mixColors(at(left, top), at(right, top), 1 - (x - left)), mixColors(at(left, bottom), at(right, bottom), 1 - (x - left))];
  return rgbaToHexa(mixColors(above, below, 1 - (y - top)));
}

// * the colour a bubble of the gradient is (nearly) all of where it stands (`box`, on the page as the frame is): the
// * gradient's at its middle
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
