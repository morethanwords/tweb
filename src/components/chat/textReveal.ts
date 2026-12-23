import pickKeys from '@helpers/object/pickKeys';
import {CROSS_FADE_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import styles from '@components/chat/textReveal.module.scss';
import animateHeld from '@helpers/dom/animateHeld';
import {splitGraphemesPlain} from '@lib/richTextProcessor/graphemes';

/** a word in focus over `focus`, seen by `appear`, its pictures `frameStep` apart, cooling over `cool` after */
export type WordTiming = {focus: number, appear: number, cool: number, frameStep: number, pictures: number};
// * iOS's word (`ChatInputDictationTextEffect`)
export const DICTATION_WORD: WordTiming = {focus: 320, appear: 100, cool: 800, frameStep: 60, pictures: 4};
// * a send's reveal: stray letters, then the word, settled by 140 ms
export const QUICK_WORD: WordTiming = {focus: 140, appear: 100, cool: 100, frameStep: 98, pictures: 2};
const WORD_FADE = 150;
const COOL_HOLD = .85;
// * out of focus and out of place, in shares of its text (iOS's 17 points): blur 7 → 3.15 (at 140 of 320 ms) → 0, 3
// * points down
const BLUR = 7 / 17;
const BLUR_MID = BLUR * .45;
const BLUR_MID_AT = 140 / 320;
const DROP = 3 / 17;
const SHRINK = .96;
const FOCUS_EASING = 'cubic-bezier(.2, .9, .3, 1)';
// * a longer piece (a line of a long text) comes in without stray letters: a picture per letter would be thousands
const MAX_LETTERS = 32;
// * a reveal of a long text (the AI rewrite) draws and reads letters for its first words only: the rest of the text
// * comes in whole, as at the reduced level — ~110 elements and a read per letter are paid for each lettered word
export const MAX_REVEAL_LETTERS = 160;

export function getRevealLength(level: number, timing = QUICK_WORD) {
  return level > 1 ? timing.focus + timing.cool : WORD_FADE;
}

export {styles as textRevealStyles};

const TEXT_STYLE = [
  'color', 'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontStretch', 'fontVariant', 'fontFeatureSettings',
  'fontVariationSettings', 'letterSpacing', 'wordSpacing', 'textTransform', 'direction'
] as const;
export type TextStyle = Pick<CSSStyleDeclaration, typeof TEXT_STYLE[number]>;

export type TextStyleCache = Map<Element, TextStyle> | WeakMap<Element, TextStyle>;

/**
 * The direction text of its own direction (`dir="auto"`) is ordered in: its first strong letter's, whatever the box's
 * `direction` (which keeps the layout's, `_global.scss`); none for any other text
 */
function getOwnTextDirection(element: Element): 'ltr' | 'rtl' | undefined {
  if(element.closest('[dir]')?.getAttribute('dir') !== 'auto') return;
  try {
    return element.matches(':dir(rtl)') ? 'rtl' : 'ltr';
  } catch{} // * a browser without `:dir()`: as the box is
}

function getTextStyle(element: Element, cache: TextStyleCache) {
  let style = cache.get(element);
  if(!style) {
    style = pickKeys(getComputedStyle(element), TEXT_STYLE);
    // * a copy is drawn in the direction its text is ordered in: in the layout's, a Latin word's "!" would stand on its
    // * other side, and the copy would be laid out as if mirrored with the layout while its word is not
    style.direction = getOwnTextDirection(element) ?? style.direction;
    cache.set(element, style);
  }

  return style;
}

export type TextPiece = {
  text: string,
  left: number,
  top: number,
  width: number,
  height: number,
  style: TextStyle
};

export type MeasuredPiece = TextPiece & {node: Text, start: number, end: number};

export function getTextOrigin(root: HTMLElement) {
  const rect = root.getBoundingClientRect();
  return {left: rect.left - root.scrollLeft, top: rect.top - root.scrollTop};
}

type TextFrame = {origin: {left: number, top: number}, view: DOMRect, styles: TextStyleCache};

function measureSpan(node: Text, start: number, end: number, range: Range, frame: TextFrame, pieces: MeasuredPiece[]) {
  const parent = node.parentElement;
  if(!parent || start >= end) return;
  range.setStart(node, start);
  range.setEnd(node, end);
  const rects = range.getClientRects();
  const parts = rects.length > 1 ? splitByLines(node, start, end - start, range) : [{start, end, rect: rects[0]}];
  const {origin, view} = frame;
  for(const part of parts) {
    const {rect} = part;
    if(!rect || rect.bottom <= view.top || rect.top >= view.bottom || !rect.width) continue;
    pieces.push({
      text: node.data.slice(part.start, part.end),
      left: rect.left - origin.left,
      top: rect.top - origin.top,
      width: rect.width,
      height: rect.height,
      style: getTextStyle(parent, frame.styles),
      node,
      start: part.start,
      end: part.end
    });
  }
}

function splitByLines(node: Text, index: number, length: number, range: Range) {
  const parts: {start: number, end: number, rect: DOMRect}[] = [];
  for(let i = index; i < index + length; ++i) {
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const rect = range.getBoundingClientRect();
    const last = parts[parts.length - 1];
    if(last && Math.abs(last.rect.top - rect.top) < 1) {
      last.end = i + 1;
      last.rect = new DOMRect(Math.min(last.rect.left, rect.left), last.rect.top, Math.max(last.rect.right, rect.right) - Math.min(last.rect.left, rect.left), last.rect.height);
    } else {
      parts.push({start: i, end: i + 1, rect});
    }
  }
  return parts;
}

function measureWords(node: Text, start: number, end: number, range: Range, frame: TextFrame, pieces: MeasuredPiece[]) {
  for(const {0: word, index} of node.data.slice(start, end).matchAll(/\S+/g)) {
    measureSpan(node, start + index, start + index + word.length, range, frame, pieces);
  }
}

function joinLineRuns(pieces: MeasuredPiece[]) {
  const runs: MeasuredPiece[] = [];
  for(const piece of pieces) {
    const last = runs[runs.length - 1];
    if(last && last.node === piece.node && Math.abs(last.top - piece.top) < 1) {
      const right = Math.max(last.left + last.width, piece.left + piece.width);
      last.left = Math.min(last.left, piece.left);
      last.width = right - last.left;
      last.end = piece.end;
      last.text = piece.node.data.slice(last.start, last.end);
    } else {
      runs.push({...piece});
    }
  }
  return runs;
}

export function measureFieldText(input: HTMLElement, root: HTMLElement, byWord: boolean, maxWords: number) {
  const frame: TextFrame = {origin: getTextOrigin(root), view: input.getBoundingClientRect(), styles: new Map()};
  const pieces: MeasuredPiece[] = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(input, NodeFilter.SHOW_TEXT);
  for(let node = walker.nextNode() as Text; node; node = walker.nextNode() as Text) {
    measureWords(node, 0, node.data.length, range, frame, pieces);
  }

  return byWord && pieces.length <= maxWords ? pieces : joinLineRuns(pieces);
}

function measureRanges(ranges: Range[], root: HTMLElement, view: DOMRect, styles: TextStyleCache, measure: typeof measureWords) {
  const frame: TextFrame = {origin: getTextOrigin(root), view, styles};
  const pieces: MeasuredPiece[] = [];
  const range = document.createRange();
  for(const {startContainer, startOffset, endContainer, endOffset} of ranges) {
    if(startContainer !== endContainer || startContainer.nodeType !== Node.TEXT_NODE) continue;
    measure(startContainer as Text, startOffset, endOffset, range, frame, pieces);
  }

  return pieces;
}

export function measureTextRangeLines(ranges: Range[], root: HTMLElement, view: DOMRect) {
  return joinLineRuns(measureRanges(ranges, root, view, new Map(), measureWords));
}

export function measureTextRanges(ranges: Range[], root: HTMLElement, view: DOMRect, styles: TextStyleCache) {
  return measureRanges(ranges, root, view, styles, measureSpan);
}

// * scripts whose letters join: their words come in whole, without stray letters (shaped as one, as the field draws them)
const JOINING = /[؀-ࣿऀ-෿ༀ-࿿က-႟ក-᢯ﭐ-﷿ﹰ-﻿]/;
const ALPHANUMERIC = /^[\p{L}\p{N}]$/u;
const DIGIT = /^\p{Nd}$/u;
const CYRILLIC = /^[Ѐ-ӿ]$/;
const POOL_CYRILLIC = [...'абвгдежзиклмнопрстуфхцчшщыэюяδζθλξπσφψω'];
const POOL_DIGIT = [...'0123456789'];
const POOL_LATIN = [...'abcdeghkmnopqrsuvwxyzδζθλξπσφψω∂µ'];

type Letter = {text: string, left: number, width: number, stray: [string, string]};
export type RevealPiece = MeasuredPiece & {letters?: Letter[]};

function strayLetter(char: string) {
  if(!ALPHANUMERIC.test(char)) return char;
  const pool = CYRILLIC.test(char) ? POOL_CYRILLIC : DIGIT.test(char) ? POOL_DIGIT : POOL_LATIN;
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * Reads where each letter of `pieces` stands, for their stray pictures: before anything is drawn. Stops at the piece
 * that would take more than `budget` letters in all, and returns its index (the pieces' count when all fit)
 */
export function measureLetters(pieces: RevealPiece[], root: HTMLElement, budget = Infinity) {
  const range = document.createRange();
  const origin = getTextOrigin(root);
  for(let i = 0; i < pieces.length; ++i) {
    const piece = pieces[i];
    if(piece.text.length > MAX_LETTERS || JOINING.test(piece.text)) continue;
    if((budget -= piece.text.length) < 0) return i;
    const letters: Letter[] = piece.letters = [];
    let offset = piece.start;
    for(const text of splitGraphemesPlain(piece.text)) {
      range.setStart(piece.node, offset);
      range.setEnd(piece.node, offset += text.length);
      const rect = range.getBoundingClientRect();
      letters.push({
        text,
        left: rect.left - origin.left - piece.left,
        width: rect.width,
        stray: [strayLetter(text), strayLetter(text)]
      });
    }
  }
  return pieces.length;
}

export function drawPiece(piece: TextPiece, text: string, className: string, ownColor?: boolean) {
  const element = document.createElement('span');
  element.className = className;
  element.textContent = text;
  const {color, ...style} = piece.style;
  Object.assign(element.style, style, {
    left: piece.left + 'px',
    top: piece.top + 'px',
    width: piece.width + 'px',
    height: piece.height + 'px',
    lineHeight: piece.height + 'px'
  });
  if(ownColor) element.style.color = color;
  return element;
}

// * plays `keyframes` before it ends only: what it ends in is the element's own style, so a finished one leaves the
// * element's animations (each style recalculation of the page goes through every animation an element holds)
function animateUntilDone(element: HTMLElement, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
  return element.animate(keyframes, {...options, fill: 'backwards'});
}

function drawPictures(piece: RevealPiece, from: number, delay: number, timing: WordTiming) {
  const {letters} = piece;
  if(!letters) {
    const element = document.createElement('span');
    element.className = styles.picture;
    element.textContent = piece.text;
    return element;
  }

  const strip = document.createElement('span');
  strip.className = styles.picture;
  const stride = piece.width + piece.height;
  const resolved = Math.ceil(letters.length * .5);
  const last = timing.pictures - 1;
  from = Math.min(from, last);
  for(let picture = from; picture <= last; ++picture) {
    const element = document.createElement('span');
    element.className = styles.picture;
    // * the word's own width, not the strip's inset: right to left the text aligns to the frame's right edge
    Object.assign(element.style, {left: (picture - from) * stride + 'px', right: 'auto', width: piece.width + 'px'});
    if(picture === last) element.textContent = piece.text;
    else for(let i = 0; i < letters.length; ++i) {
      const letter = letters[i];
      const isResolved = last > 1 && picture === 2 && i < resolved;
      const glyph = document.createElement('span');
      glyph.className = isResolved ? styles.letter : `${styles.letter} ${styles.stray}`;
      glyph.textContent = isResolved ? letter.text : letter.stray[picture === 1 ? 1 : 0];
      glyph.style.left = letter.left + 'px';
      element.append(glyph);
    }
    strip.append(element);
  }

  const at = (picture: number) => `translateX(${-(picture - from) * stride}px)`;
  const keyframes: Keyframe[] = [{transform: at(from)}];
  for(let picture = from + 1; picture <= last; ++picture) {
    const offset = picture / last;
    keyframes.push({transform: at(picture - 1), offset}, {transform: at(picture), offset});
  }
  keyframes.push({transform: at(last)});
  strip.style.transform = at(last);
  animateUntilDone(strip, keyframes, {duration: timing.frameStep * last, delay});
  return strip;
}

// Crossfade copies with fixed blur radii so the compositor can animate the transition without repainting the blur each frame.
function drawWordPiece(piece: RevealPiece, delay: number, timing: WordTiming) {
  const {focus, appear, cool} = timing;
  const total = focus + cool;
  const word = drawPiece(piece, '', `${styles.word} ${styles.dictationWord}`);
  const em = parseFloat(piece.style.fontSize) || 16;
  const mid = BLUR_MID_AT;
  const levels: [number, number, Keyframe[]][] = [
    [BLUR, 0, [{opacity: 1}, {opacity: 1, offset: mid / 2}, {opacity: 0, offset: mid}, {opacity: 0}]],
    [BLUR_MID, 1, [{opacity: 0, easing: 'ease-out'}, {opacity: 1, offset: mid}, {opacity: 1, offset: .6}, {opacity: 0}]],
    [0, 2, [{opacity: 0}, {opacity: 0, offset: mid, easing: 'ease-out'}, {opacity: 1}]]
  ];
  for(const [radius, from, keyframes] of levels) {
    const level = document.createElement('span');
    level.className = `${styles.picture} ${styles.window}`;
    if(radius) {
      level.style.filter = `blur(${(radius * em).toFixed(2)}px)`;
      level.style.opacity = '0';
    }
    level.append(drawPictures(piece, from, delay, timing));
    animateUntilDone(level, keyframes, {duration: focus, delay});
    word.append(level);
  }

  animateHeld(word, [
    {opacity: 0},
    {opacity: 1, offset: appear / total},
    {opacity: 1, offset: (focus + cool * COOL_HOLD) / total},
    {opacity: 0}
  ], {duration: total, delay});
  animateUntilDone(word, [
    {transform: `translateY(${(DROP * em).toFixed(2)}px) scale(${SHRINK})`},
    {transform: 'none'}
  ], {duration: focus, delay, easing: FOCUS_EASING});
  return word;
}

function getOwnOpacity({focus, cool, pictures}: WordTiming) {
  const total = focus + cool;
  if(pictures < 3) return [{opacity: 0}, {opacity: 0, offset: (focus - cool) / total}, {opacity: 1, offset: focus / total}, {opacity: 1}];
  const keyframes: Keyframe[] = [{opacity: 0}, {opacity: 0, offset: focus / total}];
  for(let i = 1; i <= 8; ++i) {
    const t = i / 8;
    keyframes.push({opacity: +(t * t).toFixed(3), offset: (focus + cool * t) / total});
  }
  return keyframes;
}

/**
 * Draws `piece` coming in into `layer`: at the full level glowing out of focus through stray letters (`measureLetters`
 * first), a copy of it in the text's colour taking over as it cools; at the reduced one a fade where it stands
 */
export function revealPiece(layer: HTMLElement, piece: RevealPiece, delay: number, level: number, timing = QUICK_WORD) {
  const length = getRevealLength(level, timing);
  if(level < 2) {
    const word = drawPiece(piece, '', styles.word);
    const settled = drawPiece(piece, piece.text, styles.piece, true);
    settled.style.left = settled.style.top = '0';
    word.append(settled);
    layer.append(word);
    animateHeld(word, CROSS_FADE_KEYFRAMES, {duration: length, delay});
    return;
  }

  // * the field's own glyphs stay hidden while the word cools: a copy of them in the text's colour comes in over its
  // * glowing picture instead (crossfaded, not two glyphs thickening each other), and they take over from it once it
  // * has cooled
  const own = drawPiece(piece, piece.text, styles.piece, true);
  animateUntilDone(own, getOwnOpacity(timing), {duration: length, delay});
  layer.append(drawWordPiece(piece, delay, timing), own);
}

export function createTextLayer(root: HTMLElement) {
  const layer = document.createElement('div');
  layer.className = styles.layer;
  layer.setAttribute('aria-hidden', 'true');
  root.append(layer);
  return layer;
}

// The caller hides the original glyphs until the returned duration elapses, when the animated copies have settled.
export function revealFieldText(input: HTMLElement, root: HTMLElement, options: {
  level: number,
  stagger: number | ((count: number) => number),
  maxWords: number
}) {
  const {level} = options;
  const words = measureFieldText(input, root, true, options.maxWords);
  const lettered = level > 1 ? measureLetters(words, root, MAX_REVEAL_LETTERS) : 0;
  const layer = createTextLayer(root);
  const stagger = typeof(options.stagger) === 'function' ? options.stagger(words.length) : options.stagger;
  let duration = 0;
  words.forEach((piece, index) => {
    const pieceLevel = index < lettered ? level : 1;
    revealPiece(layer, piece, index * stagger, pieceLevel);
    duration = Math.max(duration, index * stagger + getRevealLength(pieceLevel));
  });
  return {layer, duration: duration || getRevealLength(level)};
}
