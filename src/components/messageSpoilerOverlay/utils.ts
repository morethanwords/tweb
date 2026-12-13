import {unwrapEasing} from '@helpers/easings';
import themeController from '@helpers/themeController';
import {hexToRgb} from '@helpers/color';
import {getOutgoingMessageGradientColorAt, readOutgoingMessageGradient} from '@helpers/outgoingMessageGradient';

export const UnwrapEasing = unwrapEasing;

const MAX_SPACE_BETWEEN_SPOILER_LINES = 2;

export type CustomDOMRect = {
  left: number;
  top: number;
  width: number;
  height: number;
  color?: string;
};

type RGBA = Record<'a' | 'r' | 'g' | 'b', number>;


/** `scale`: what the screen's px are of the parent's own, under a transform (`getLayoutScale`) */
export function getInnerCustomRect(parentRect: DOMRect, rect: CustomDOMRect, scale = 1): CustomDOMRect {
  return {
    left: Math.floor((rect.left - parentRect.left) / scale),
    top: Math.floor((rect.top - parentRect.top) / scale),
    width: Math.ceil(rect.width / scale + 0.99),
    height: Math.ceil(rect.height / scale + 0.99)
  };
}

export type PressPoint = Pick<MouseEvent, 'clientX' | 'clientY'>;

// * a press's place in the parent's own px, from its top left corner, as the spoilers are measured (`getInnerCustomRect`)
export type ParentPoint = {x: number, y: number};

export function computeMaxDistToMargin(point: ParentPoint, rects: CustomDOMRect[]) {
  return Math.max(...rects.map((rect) => Math.max(
    Math.hypot(point.x - rect.left, point.y - rect.top),
    Math.hypot(point.x - rect.left, point.y - (rect.top + rect.height)),
    Math.hypot(point.x - (rect.left + rect.width), point.y - rect.top),
    Math.hypot(point.x - (rect.left + rect.width), point.y - (rect.top + rect.height))
  )));
}

export function farthestCornerDistance(x: number, y: number, width: number, height: number) {
  return Math.max(
    Math.hypot(x, y),
    Math.hypot(width - x, y),
    Math.hypot(x, height - y),
    Math.hypot(width - x, height - y)
  );
}

// the worker's dust gathers into the letters on the way, which takes longer than the legacy reveal
const DUST_SLOWDOWN = 1.7;

export function getTimeForDist(dist: number, dust: boolean) {
  return Math.max(600, Math.sqrt((dist / 160)) * 350) * (dust ? DUST_SLOWDOWN : 1);
}

export function toDOMRectArray(list: DOMRectList) {
  const result: DOMRect[] = [];
  for(let i = 0; i < list.length; i++) {
    result.push(list.item(i));
  }
  return result;
}

export function isPointOnAnySpoiler({x, y}: ParentPoint, spanRects: CustomDOMRect[]) {
  return spanRects.some((rect) => rect.left <= x && x <= rect.left + rect.width && rect.top <= y && y <= rect.top + rect.height);
}

export function getParticleColor() {
  return themeController.isNight() ? 'white' : '#101010';
}

function parseRgba(rgba: string): RGBA {
  const match = rgba.match(/rgba?\((\d+), (\d+), (\d+),?\s?(\d?.?\d+)?\)/);
  if(!match) return {
    r: 0, g: 0, b: 0, a: 0
  };
  return {
    r: parseInt(match[1], 10),
    g: parseInt(match[2], 10),
    b: parseInt(match[3], 10),
    a: parseFloat(match[4] ?? '1')
  };
}

function blendColors(base: RGBA, overlay: RGBA): RGBA {
  const blendedAlpha = overlay.a + base.a * (1 - overlay.a);
  const r = Math.round(
    (overlay.a * overlay.r + base.a * base.r * (1 - overlay.a)) / blendedAlpha
  );
  const g = Math.round(
    (overlay.a * overlay.g + base.a * base.g * (1 - overlay.a)) / blendedAlpha
  );
  const b = Math.round(
    (overlay.a * overlay.b + base.a * base.b * (1 - overlay.a)) / blendedAlpha
  );
  return {
    r,
    g,
    b,
    a: blendedAlpha
  };
}

function blendBackgrounds(element: HTMLElement, until?: Element, maxDepth = 10) {
  let color: RGBA = {r: 0, g: 0, b: 0, a: 0};

  while(element && element !== until && color.a < 1 && maxDepth--) {
    const bgColor = window.getComputedStyle(element).backgroundColor;
    if(bgColor !== 'rgba(0, 0, 0, 0)' && bgColor !== 'transparent') {
      const rgba = parseRgba(bgColor);
      color = blendColors(rgba, color);
    }
    element = element.parentElement;
  }

  return color;
}

const toRgb = (color: RGBA) => `rgb(${color.r}, ${color.g}, ${color.b})`;

export function computeFinalBackgroundColor(element: HTMLElement, maxDepth?: number) {
  const color = blendBackgrounds(element, undefined, maxDepth);
  return color.a === 1 ? toRgb(color) : undefined;
}

// * A message without a bubble of its own (`.chat.is-bubbleless`, News's posts) stands on the page its bubble's colour is
// * set to, which no box between them paints: the spoiler hides the text under it with that
function getBubblePageColor(element: HTMLElement) {
  const bubble = element.closest<HTMLElement>('.bubble');
  const value = bubble && window.getComputedStyle(bubble).getPropertyValue('--message-background-color').trim();
  if(!value) return;
  const color = value.startsWith('#') ? (([r, g, b]) => ({r, g, b, a: 1}))(hexToRgb(value)) : parseRgba(value);
  return color.a === 1 ? toRgb(color) : undefined;
}

/** The part of the page a spoiler can be seen in: inside every box between it and the message that clips overflow (a collapsed quote, a closed or opening details); drawn outside it, the dots covered the text next to it */
function getSpoilerClipRect(el: HTMLElement, root: HTMLElement) {
  let clip: {left: number, top: number, right: number, bottom: number};
  for(let element = el.parentElement; element && element !== root; element = element.parentElement) {
    const style = window.getComputedStyle(element);
    if(style.overflowX === 'visible' && style.overflowY === 'visible') continue;
    const rect = element.getBoundingClientRect();
    clip = clip ? {
      left: Math.max(clip.left, rect.left),
      top: Math.max(clip.top, rect.top),
      right: Math.min(clip.right, rect.right),
      bottom: Math.min(clip.bottom, rect.bottom)
    } : {left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom};
  }

  return clip;
}

export function getCustomDOMRectsForSpoilerSpan(el: HTMLElement, parentRect: DOMRect, root: HTMLElement, scale = 1): CustomDOMRect[] {
  const content = el.closest('.bubble-content');
  const gradient = content && readOutgoingMessageGradient(content);
  const over = gradient && blendBackgrounds(el, content);
  const color = gradient ? undefined : computeFinalBackgroundColor(el) ?? getBubblePageColor(el);
  const getColor = (rect: CustomDOMRect) => {
    if(!gradient) {
      return color;
    }

    const box = {left: rect.left, top: rect.top, right: rect.left + rect.width, bottom: rect.top + rect.height};
    const [r, g, b] = hexToRgb(getOutgoingMessageGradientColorAt(gradient, box));
    return toRgb(blendColors({r, g, b, a: 1}, over));
  };

  const clip = getSpoilerClipRect(el, root);

  return toDOMRectArray(el.getClientRects())
  .map((rect): CustomDOMRect => {
    if(!clip) return rect;
    const left = Math.max(rect.left, clip.left), top = Math.max(rect.top, clip.top);
    return {left, top, width: Math.min(rect.right, clip.right) - left, height: Math.min(rect.bottom, clip.bottom) - top};
  })
  .filter((rect) => rect.width > 0 && rect.height > 0)
  .map((spoilerRect) => ({...getInnerCustomRect(parentRect, spoilerRect, scale), color: getColor(spoilerRect)}));
}

export function adjustSpaceBetweenCloseRects(rects: CustomDOMRect[]): CustomDOMRect[] {
  rects = [...rects].sort((a, b) => a.top - b.top);

  for(let idx = 0; idx < rects.length - 1; idx++) {
    const rect = rects[idx];

    let nextIdx = idx ;
    while(++nextIdx < rects.length) {
      const nextRect = rects[nextIdx];

      const dist = nextRect.top - (rect.top + rect.height);
      if(dist <= MAX_SPACE_BETWEEN_SPOILER_LINES) {
        if(dist < 0) continue;

        const flooredHalfDist = Math.floor(dist / 2);
        const restHalfDist = dist - flooredHalfDist;

        rects[nextIdx] = {...nextRect, top: nextRect.top - flooredHalfDist, height: nextRect.height + flooredHalfDist};
        rects[idx] = {...rect, height: rect.height + restHalfDist};
      } else break;
    }
  }

  return rects;
}
