import liteMode from '@helpers/liteMode';
import {markEmojiLayoutMoving} from '@lib/customEmoji/layoutWatch';
import getViewportSlice from '@helpers/dom/getViewportSlice';
import copyElement, {CopyPairs, keepStyle, paintPlayerFrame} from '@components/chat/copyElement';
import drawMediaToCanvas from '@helpers/canvas/drawMediaToCanvas';
import getLayoutScale from '@helpers/dom/getLayoutScale';
import {insetClipPath} from '@helpers/dom/boxGeometry';
import type CustomEmojiElement from '@lib/customEmoji/element';
import {settleSendingStatusIconCopy} from '@components/sendingStatusIcon';
import {markOutgoingMessageGradientHeld, measureOutgoingMessageGradientHold, readOutgoingMessageGradient} from '@helpers/outgoingMessageGradient';
import type ReactionElement from '@components/chat/reaction';
import {
  animateTracks,
  Axes,
  BubbleBackground,
  bubbleShapeStyles,
  Box,
  boxHeight,
  boxWidth,
  centerX,
  centerY,
  copyTail,
  createAxes,
  createPart,
  createShapeParts,
  createTracks,
  EASING_X,
  EASING_Y,
  fromOrigin,
  getBubbleBackground,
  getRadii,
  getShapePlaces,
  getShapeTracks,
  getTailOffset,
  isVisible,
  paintShapeGradient,
  Point,
  snapBox,
  startOnNextFrame,
  TailOffset,
  toBox,
  Track,
  Tracks
} from '@components/chat/bubbleShape';
import styles from '@components/chat/bubbleTransitions.module.scss';
import serviceStyles from '@components/chat/bubbles/service.module.scss';

const DURATION = 250;
const TEXT_OUT = 120;
const TEXT_IN = 150;
// a background that grows has the old text go with it till it is grown most of the way, and gives way to the new
// one then: laid out as big as it is at the end, the new text would stand out of the background as it grows
const GROWN_AT = 100;
const GROWN_SWAP = 100;
const REDUCED_DURATION = 180;
const REACTION_SCALE = .5;

const motionTracks = createTracks({x: EASING_X, y: EASING_Y, duration: DURATION});
const reducedTracks = createTracks({x: EASING_X, y: EASING_Y, duration: REDUCED_DURATION});

type Anchor = {right: boolean, bottom: boolean};

export type BubbleChange = 'edit' | 'meta';

type PartCapture = {
  element: HTMLElement,
  role: string,
  anchor: Anchor,
  from: Point,
  box: Box,
  parent?: PartCapture,
  copy?: HTMLElement,
  copies?: CopyPairs,
  look?: string,
  counter?: {text: string, count: number, copy: HTMLElement, offset: Point},
  unseen: boolean
};

type OwnBackground = {element: HTMLElement, box: Box, anchor: Anchor};

type BubbleCapture = {
  bubble: HTMLElement,
  content: HTMLElement,
  replacement?: HTMLElement,
  box: Box,
  filled: boolean,
  background?: BubbleBackground,
  tail?: {offset: TailOffset, element: HTMLElement},
  ghost?: {copy: HTMLElement, box: Box, wrapper: Box, kind: string},
  parts: PartCapture[],
  backgrounds: OwnBackground[],
  text?: {
    anchor: Anchor,
    signature: string,
    copy: HTMLElement,
    width: number
  },
  hadText: boolean,
  downward?: boolean,
  row?: Box,
  time?: {
    from: Point,
    copy: HTMLElement,
    text: string,
    edited: boolean,
    look: string
  }
};

function cssRadii({topLeft, topRight, bottomRight, bottomLeft}: ReturnType<typeof getRadii>) {
  return `${topLeft}px ${topRight}px ${bottomRight}px ${bottomLeft}px`;
}

function cutTrack(element: HTMLElement, from: Box, to: Box, laidOut: Box, round?: string): Track {
  return {
    element,
    keyframes: [{clipPath: insetClipPath(from, laidOut, round)}, {clipPath: insetClipPath(to, laidOut, round)}],
    easing: EASING_Y
  };
}

const pointOf = (rect: DOMRect | Box, {right, bottom}: Anchor): Point => ({
  x: right ? rect.right : rect.left,
  y: bottom ? rect.bottom : rect.top
});

const isMoved = ({x, y}: Point) => Math.abs(x) >= .5 || Math.abs(y) >= .5;
const add = (a: Point, b: Point): Point => ({x: a.x + b.x, y: a.y + b.y});
const subtract = (a: Point, b: Point): Point => ({x: a.x - b.x, y: a.y - b.y});

const createLayer = () => {
  const layer = document.createElement('div');
  layer.classList.add(styles.layer);
  return layer;
};

function place({across, part}: Axes, {x, y}: Point) {
  across.style.transform = `translateX(${x}px)`;
  part.style.transform = `translateY(${y}px)`;
}

// Intersect two fixed-size clips so all four edges can move on the compositor with transforms alone.
function createClip(holder: HTMLElement, list: Point, from: Box, to: Box, tracks: Track[], ways?: Tracks) {
  const size: Point = {
    x: Math.ceil(Math.max(list.x, boxWidth(from), boxWidth(to))),
    y: Math.ceil(Math.max(list.y, boxHeight(from), boxHeight(to)))
  };
  const getCorners = (box: Box) => {
    const start = {x: box.left, y: box.top};
    return {start, end: subtract({x: box.right - size.x, y: box.bottom - size.y}, start)};
  };
  const corners = [getCorners(from), getCorners(to)];
  const [clipStart, clipEnd] = [0, 1].map(() => {
    const clip = createPart(bubbleShapeStyles.clip);
    clip.style.width = `${size.x}px`;
    clip.style.height = `${size.y}px`;
    return createAxes(clip);
  });
  clipStart.part.append(clipEnd.across);
  holder.append(clipStart.across);
  ([[clipStart, 'start'], [clipEnd, 'end']] as const).forEach(([axes, corner]) => {
    place(axes, corners[1][corner]);
    if(ways && isMoved(subtract(corners[0][corner], corners[1][corner]))) {
      tracks.push(...ways.move(axes, corners[0][corner], corners[1][corner]));
    }
  });

  return {
    over: clipEnd.part,
    at: (point: Point, end: boolean) => {
      const {start, end: offset} = corners[+end];
      return subtract(point, add(start, offset));
    }
  };
}

const getContent = (bubble: HTMLElement) => {
  return bubble.querySelector<HTMLElement>(':scope > .bubble-content-wrapper > .bubble-content');
};

function getAnchor(element: HTMLElement, contentRect: DOMRect): Anchor {
  const style = getComputedStyle(element);
  if(style.position !== 'absolute') {
    return {right: isRightToLeft(element, style), bottom: false};
  }

  const rect = element.getBoundingClientRect();
  return {right: centerX(rect) > centerX(contentRect), bottom: centerY(rect) > centerY(contentRect)};
}

/**
 * Which way a part's lines run. A text of its own direction (`dir="auto"`, a message) runs the way its letters do,
 * which its style does not say: it keeps the direction of the interface, and its paragraphs run their own way
 */
function isRightToLeft(element: HTMLElement, style = getComputedStyle(element)) {
  if(element.hasAttribute('dir')) try {
    return element.matches(':dir(rtl)');
  } catch{}

  return style.direction === 'rtl';
}

function getTimeAnchor(time: HTMLElement): Anchor {
  return {right: getComputedStyle(time).direction !== 'rtl', bottom: true};
}

const SERVICE_ADDON = '.' + serviceStyles.addon;
const OWN_BACKGROUNDS = '.quote-like, reaction-element.reaction-block, ' +
  'reaction-element.reaction-tag > .reaction-tag-background, ' + SERVICE_ADDON;

const isReactions = (element: Element) => element.localName === 'reactions-element';
const isReaction = (element: Element) => element.localName === 'reaction-element';
const isSwapped = (element: Element) => isReactions(element) ||
  isReaction(element) ||
  element.classList.contains('reply') ||
  element.classList.contains('audio-transcribed-text');

const getLook = (element: HTMLElement) => {
  const {width, height} = element.getBoundingClientRect();
  const pictures = Array.from(element.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img, video'))
  .map((media) => media.getAttribute('src') ?? (media as HTMLVideoElement).poster);
  return `${element.className} ${Math.round(width)}x${Math.round(height)} ${element.textContent} ${pictures.join(' ')}`;
};

/**
 * A colour as an opaque one and how much of it shows: what is drawn in pieces that meet is drawn opaque, and shown
 * as one, or where they meet it would show more
 */
function splitAlpha(color: string) {
  const match = color.match(/^rgba\((\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\)$/);
  return match ?
    {color: `rgb(${match[1]}, ${match[2]}, ${match[3]})`, alpha: +match[4]} :
    {color, alpha: color === 'transparent' ? 0 : 1};
}

const KINDS = ['photo', 'video', 'round', 'sticker', 'emoji-big', 'document-message', 'has-webpage', 'is-album', 'poll-message', 'contact-message'];
const getKind = (bubble: HTMLElement) => KINDS.filter((kind) => bubble.classList.contains(kind)).join(' ');

const isFilled = (background: BubbleBackground) => !!background && splitAlpha(background.color).alpha > 0;

function getParts(content: HTMLElement) {
  const elements: HTMLElement[] = [];
  const add = (element: Element) => {
    if(element instanceof HTMLElement && isVisible(element) && !element.classList.contains('time') && !isGradient(element)) {
      elements.push(element);
    }
  };

  const wrapper = content.parentElement;
  Array.from(content.children).forEach(add);
  content.querySelectorAll('.message reactions-element, .audio-transcribed-text').forEach(add);
  if(wrapper) {
    Array.from(wrapper.children).forEach((element) => element !== content && add(element));
    wrapper.querySelectorAll('reactions-element > reaction-element').forEach(add);
  }
  return elements;
}

const isGradient = (element: Element) => element.classList.contains('bubble-gradient');

// a bubble lit as the context menu's target, as a selected message, or as the one jumped to: by a stripe behind it, as
// tall as it is (its `::after`), which is laid out at once as big as it ends
const HIGHLIGHTED = '.is-active, .is-selected, .is-highlighted';
const canMovePseudo = typeof KeyframeEffect !== 'undefined' && 'pseudoElement' in KeyframeEffect.prototype;

function getHolder<T>(parts: T[], elementOf: (part: T) => HTMLElement, element: HTMLElement) {
  for(let index = parts.length - 1; index >= 0; --index) {
    const holder = elementOf(parts[index]);
    if(holder !== element && holder.contains(element)) {
      return parts[index];
    }
  }
}

function getRole(element: HTMLElement) {
  const reaction = isReaction(element) && (element as ReactionElement).reactionCount?.reaction;
  return element.localName + '.' + (element.classList[0] ?? '') + (reaction ? ' ' + JSON.stringify(reaction) : '');
}

function copyPseudo(element: HTMLElement, pseudo: '::before' | '::after') {
  const style = getComputedStyle(element, pseudo);
  const copy = document.createElement('span');
  // the computed `content` is a CSS string: in quotes, a character maybe escaped
  copy.textContent = style.content
  .replace(/^["']|["']$/g, '')
  .replace(/\\([0-9a-f]{1,6}) ?/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)));
  for(const property of [
    'font-family', 'font-size', 'font-weight', 'line-height', 'color', 'top', 'left', 'right', 'width', 'height',
    'background-color', 'background-image', 'background-size', 'background-position', 'border-radius', 'z-index'
  ]) {
    copy.style.setProperty(property, style.getPropertyValue(property));
  }

  return copy;
}

function makeCopy(element: HTMLElement, classNames: string[], pairs?: CopyPairs) {
  const copy = copyElement(element, pairs);
  copy.classList.add(...classNames);
  copy.inert = true;
  return copy;
}

/**
 * The custom emoji of what is copied put on its copy (`copies`), as they are drawn: a canvas next to them draws them
 * (the row's of reactions, the text's; by a worker, mostly), which a copy does not take along, so they would go blank
 */
function copyCustomEmoji(element: HTMLElement, copies: CopyPairs) {
  element.querySelectorAll<CustomEmojiElement>('custom-emoji-element').forEach((emoji) => {
    const copy = copies.get(emoji) as HTMLElement;
    const player = emoji.player;
    if(!copy || !player) {
      return;
    }

    const picture = player instanceof HTMLVideoElement ? drawMediaToCanvas(player) : document.createElement('canvas');
    if(!picture) {
      return;
    }

    if(!(player instanceof HTMLVideoElement)) {
      paintPlayerFrame(player, picture, player.curFrame);
    }

    const {width, height} = emoji.getBoundingClientRect();
    picture.classList.add(styles.emoji);
    picture.style.width = `${width}px`;
    picture.style.height = `${height}px`;
    copy.style.position = 'relative';
    copy.append(picture);

    // what the canvas drew of it, copied too where a copy of the canvas has its pixels (no worker draws it), would stay
    // where the picture goes
    const renderer = emoji.renderer && copies.get(emoji.renderer) as HTMLElement;
    if(renderer) renderer.style.visibility = 'hidden';
  });
}

function captureCounter(element: HTMLElement, box: Box, anchor: Anchor): PartCapture['counter'] {
  const counter = element.querySelector<HTMLElement>(':scope > .reaction-counter');
  if(!counter || !isVisible(counter)) {
    return;
  }

  const rect = counter.getBoundingClientRect();
  const scale = getLayoutScale(element, box);
  return {
    text: counter.textContent,
    count: (element as ReactionElement).reactionCount?.count,
    copy: makeCopy(counter, [styles.counterCopy]),
    offset: {x: (anchor.right ? box.right - rect.right : rect.left - box.left) / scale, y: (rect.top - box.top) / scale}
  };
}

function getTextSignature(host: HTMLElement) {
  return host.innerHTML.replace(/ data-source-revision="\d+"/g, '');
}

function getTextLayers(host: HTMLElement): HTMLElement[] {
  const layers: HTMLElement[] = [];
  const collect = (element: Element) => {
    if(!(element instanceof HTMLElement) || element.matches('.time, .clearfix, reactions-element')) {
      return;
    }

    if(getComputedStyle(element).display === 'contents') {
      Array.from(element.children).forEach(collect);
    } else {
      layers.push(element);
    }
  };
  collect(host);
  return layers;
}

const getTextHost = (message: HTMLElement | null) => message?.querySelector<HTMLElement>('[data-message-text-source]');

function getTimeText(time: HTMLElement) {
  let text = '';
  const walker = document.createTreeWalker(time, NodeFilter.SHOW_TEXT);
  for(let node = walker.nextNode(); node; node = walker.nextNode()) {
    if(!node.parentElement?.closest('.time-edited')) {
      text += node.textContent;
    }
  }

  return text + (time.querySelector('.time-pinned') ? ' pinned' : '');
}

function isSeen(container: HTMLElement) {
  const chat = container.closest('.chat');
  return !chat || chat.classList.contains('active');
}

function captureBubble(
  bubble: HTMLElement,
  content: HTMLElement,
  rect: DOMRect,
  motion: boolean,
  replacing: boolean,
  textOf: boolean,
  regrouping: boolean
): BubbleCapture {
  const style = getComputedStyle(content);
  const capture: BubbleCapture = {
    bubble,
    content,
    box: toBox(rect),
    filled: isFilled(getBubbleBackground(content, style, rect)),
    parts: [],
    backgrounds: [],
    hadText: false
  };
  const wrapper = content.parentElement;
  if(replacing && wrapper) {
    // laid out as it was: out of its group, the most a message is wide there (`min(100%, 480px)`) is not what it gets
    const pairs: CopyPairs = new Map();
    const copy = makeCopy(bubble, [styles.ghost], pairs);
    const wrapperCopy = pairs.get(wrapper) as HTMLElement | undefined;
    if(wrapperCopy) keepStyle(wrapper, wrapperCopy, ['width', 'max-width']);
    copyCustomEmoji(wrapper, pairs);
    capture.ghost = {
      copy,
      box: toBox(bubble.getBoundingClientRect()),
      wrapper: toBox(wrapper.getBoundingClientRect()),
      kind: getKind(bubble)
    };
  }

  if(motion) {
    if(canMovePseudo && bubble.matches(HIGHLIGHTED)) {
      capture.row = toBox(bubble.getBoundingClientRect());
    }

    // a box that cuts what it holds (media) cannot be drawn bigger or smaller than it is
    if(style.overflow === 'visible') {
      capture.background = getBubbleBackground(content, style, rect);
      capture.tail = copyTail(content, rect);
    }

    wrapper?.querySelectorAll<HTMLElement>(OWN_BACKGROUNDS).forEach((element) => {
      if(isVisible(element)) {
        capture.backgrounds.push({
          element,
          box: toBox(element.getBoundingClientRect()),
          anchor: {right: isRightToLeft(element), bottom: false}
        });
      }
    });
  }

  for(const element of getParts(content)) {
    const anchor = getAnchor(element, rect);
    const box = toBox(element.getBoundingClientRect());
    const copies: CopyPairs = new Map();
    const isName = regrouping && element.classList.contains('name');
    const copy = replacing || isSwapped(element) || isName ? makeCopy(element, [styles.copy], copies) : undefined;
    if(copy) {
      copyCustomEmoji(element, copies);
    }

    // * shown first in a group only (`.bubble:not(.is-group-first) .name`): its picture, in the bubble, keeps showing
    // * once the bubble is not
    if(isName && copy) {
      keepStyle(element, copy, ['display']);
    }

    capture.parts.push({
      element,
      role: getRole(element),
      anchor,
      from: pointOf(box, anchor),
      box,
      parent: getHolder(capture.parts, (part) => part.element, element),
      copy,
      copies,
      look: replacing || isSwapped(element) ? getLook(element) : undefined,
      counter: isReaction(element) ? captureCounter(element, box, anchor) : undefined,
      unseen: getComputedStyle(element).opacity === '0'
    });
  }

  const message = content.querySelector<HTMLElement>('.message');
  const host = getTextHost(message);
  capture.hadText = !!(message && host && isVisible(message));
  if((textOf || replacing) && message && host && capture.hadText) {
    const pairs: CopyPairs = new Map();
    const copy = makeCopy(message, [styles.copy, styles.textCopy], pairs);
    copyCustomEmoji(host, pairs);
    for(let element = pairs.get(host); element && element !== copy; element = element.parentElement ?? undefined) {
      const parent = element.parentElement;
      if(!parent) break;
      for(const sibling of Array.from(parent.children)) {
        if(sibling !== element && !sibling.classList.contains('message-spoiler-overlay')) {
          (sibling as HTMLElement).style.visibility = 'hidden';
        }
      }
    }

    capture.text = {
      anchor: {right: isRightToLeft(message), bottom: false},
      signature: getTextSignature(host),
      copy,
      width: message.getBoundingClientRect().width
    };
  }

  const time = content.querySelector<HTMLElement>('.time-inner');
  if(time && isVisible(time) && time.parentElement) {
    const copy = makeCopy(time, [styles.timeCopy]);
    copy.querySelectorAll<HTMLElement>('.time-sending-status').forEach(settleSendingStatusIconCopy);
    capture.time = {
      from: pointOf(time.getBoundingClientRect(), getTimeAnchor(time)),
      copy,
      text: getTimeText(time),
      edited: !!time.querySelector('.time-edited'),
      look: time.parentElement.className
    };
  }

  return capture;
}

function captureNeighbours(container: HTMLElement, containerRect: DOMRect, captures: BubbleCapture[]) {
  const {visible} = getViewportSlice({
    overflowElement: container,
    overflowRect: containerRect,
    selector: '.bubble, .bubbles-group-avatar',
    extraSize: containerRect.height / 2
  });

  const tops = new Map<HTMLElement, number>();
  for(const {element, rect} of visible) {
    if(!captures.some(({bubble}) => bubble.contains(element))) {
      tops.set(element, rect.top);
    }
  }

  return tops;
}

export class BubbleTransition {
  // what cuts the old text is at least as big as the list
  private clipSize: Point;
  // what is put in the page, once everything the change needs is read from it: a read after a write would have it
  // laid out again, once for every bubble and reaction
  private writes: VoidFunction[] = [];
  private animations: Animation[];

  constructor(
    private captures: BubbleCapture[],
    private neighbours: Map<HTMLElement, number>,
    private container: HTMLElement,
    private motion: boolean
  ) {}

  public get bubbles() {
    return this.captures.map(({bubble, replacement}) => replacement ?? bubble);
  }

  public replace(source: HTMLElement, bubble: HTMLElement) {
    const capture = this.captures.find((capture) => capture.bubble === source);
    if(capture) capture.replacement = bubble;
  }

  // Play after the mutation and scroll restoration so the destination boxes are measured where the list settles.
  public play(): Promise<void> | undefined {
    const {width, height} = this.container.getBoundingClientRect();
    this.clipSize = {x: width, y: height};
    const tracks: Track[] = [];
    const cleanups: VoidFunction[] = [];
    this.writes = [];
    for(const capture of this.captures) {
      const {bubble, replacement} = capture;
      const content = replacement ? getContent(replacement) : capture.content;
      if(!content?.isConnected || (!replacement && getContent(bubble) !== content)) {
        continue;
      }

      try {
        this.playBubble(capture, content, tracks, cleanups);
      } catch{}
    }

    if(this.motion) {
      this.playNeighbours(tracks, cleanups);
    }

    this.writes.forEach((write) => write());
    this.writes = [];

    if(!tracks.length) {
      cleanups.forEach((cleanup) => cleanup());
      return;
    }

    // a way that goes nowhere (a background that only grows across does not move up) is where it ends: no
    // animation for the compositor to run and the page to restyle every frame
    const moving = tracks.filter(({element, keyframes, pseudoElement}) => {
      const last = keyframes[keyframes.length - 1];
      const still = keyframes.every((keyframe) => keyframe.transform === last.transform &&
        keyframe.translate === last.translate &&
        keyframe.scale === last.scale &&
        keyframe.opacity === last.opacity &&
        keyframe.clipPath === last.clipPath);
      if(still && !pseudoElement && !/^(translate[XY]\(0px\)|0px 0px)$/.test((last.transform ?? last.translate) as string)) {
        if(last.transform !== undefined) element.style.transform = last.transform as string;
        if(last.translate !== undefined) element.style.translate = last.translate as string;
      }

      return !still;
    });
    if(!moving.length) {
      cleanups.forEach((cleanup) => cleanup());
      return;
    }

    const animations = this.animations = animateTracks(moving, this.duration);
    // it is over when its animations are, or long after they should have been (played slower too: the sandbox's
    // speed): one whose clock stopped (a window gone) would hold every change after it
    const slowest = Math.min(1, ...animations.map((animation) => animation.playbackRate || 1));
    const timeout = window.setTimeout(() => this.finish(), this.duration / slowest * 20 + 1000);
    const promise = Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      window.clearTimeout(timeout);
      animations.forEach((animation) => animation.cancel());
      cleanups.forEach((cleanup) => cleanup());
    });
    // custom emoji are drawn over their reactions by a canvas of the row: it follows them as they move (where nothing
    // moves, what is put in and taken out of the page tells it already)
    if(this.motion) {
      markEmojiLayoutMoving(promise);
    }

    return promise;
  }

  public finish() {
    this.animations?.forEach((animation) => animation.cancel());
  }

  private playBubble(capture: BubbleCapture, content: HTMLElement, tracks: Track[], cleanups: VoidFunction[]) {
    const ways = this.motion ? motionTracks : reducedTracks;
    const wrapper = content.parentElement;
    const rect = content.getBoundingClientRect();
    const origin: Point = {x: rect.left, y: rect.top};

    this.playHighlight(capture, tracks);

    if(capture.ghost && capture.replacement && capture.ghost.kind !== getKind(capture.replacement)) {
      this.playKindChange(capture, capture.ghost, content, rect, origin, tracks, cleanups);
      return;
    }

    const current = getParts(content);
    const came = new Set(current);
    const now = new Map<PartCapture, HTMLElement>();
    const madeAnew = new Set<PartCapture>();
    const claim = (part: PartCapture, element: HTMLElement) => {
      now.set(part, element);
      came.delete(element);
    };
    if(!capture.replacement) for(const part of capture.parts) {
      if(came.has(part.element)) claim(part, part.element);
    }

    for(const part of capture.parts) {
      const element = !now.has(part) && current.find((element) => came.has(element) && getRole(element) === part.role);
      if(element) {
        claim(part, element);
        madeAnew.add(part);
      }
    }

    const moves = new Map<PartCapture, Point>();
    now.forEach((element, part) => {
      moves.set(part, subtract(part.from, pointOf(element.getBoundingClientRect(), part.anchor)));
    });

    const deltas = new Map<HTMLElement, Point>();
    if(this.motion) {
      now.forEach((element, part) => {
        const move = moves.get(part);
        if(move) deltas.set(element, move);
      });
    }

    const time = content.querySelector<HTMLElement>('.time-inner');
    if(this.motion && capture.time && time && isVisible(time)) {
      const to = pointOf(time.getBoundingClientRect(), getTimeAnchor(time));
      deltas.set(time, subtract(capture.time.from, to));
    }

    const getOwn = (element: HTMLElement): Point | undefined => {
      const delta = deltas.get(element);
      if(!delta) return;
      for(let parent = element.parentElement; parent && parent !== wrapper; parent = parent.parentElement) {
        const held = deltas.get(parent);
        if(held) {
          return subtract(delta, held);
        }
      }

      return delta;
    };

    const shift = (element: HTMLElement, own: Point) => this.shift(ways, element, own, tracks);

    deltas.forEach((_, element) => {
      const own = getOwn(element);
      if(own) shift(element, own);
    });

    now.forEach((element) => {
      const delta = deltas.get(element);
      if(element.parentElement === wrapper && delta && isMoved(delta) && getComputedStyle(element).position !== 'static') {
        this.writes.push(() => element.classList.add(styles.over));
        cleanups.push(() => element.classList.remove(styles.over));
      }
    });

    const boxTo = fromOrigin(snapBox(toBox(rect)), origin);
    const boxFrom = this.motion ? fromOrigin(snapBox(capture.box), origin) : boxTo;

    const grownBy = boxHeight(boxTo) - boxHeight(boxFrom);
    const grows = boxWidth(boxTo) > boxWidth(boxFrom) + .5 || grownBy > .5;
    const [outFrom, outTo, inFrom, inTo] = grows ?
      [GROWN_AT, GROWN_AT + GROWN_SWAP, GROWN_AT - 10, GROWN_AT - 10 + GROWN_SWAP] :
      [0, TEXT_OUT, 0, Math.min(TEXT_IN, this.duration)];
    const fadeOut = (element: HTMLElement) => ways.fade(element, [1, 0], [1, outFrom], [0, outTo], [0, this.duration]);
    const fadeIn = (element: HTMLElement) => ways.fade(element, [0, 0], [0, inFrom], [1, inTo], [1, this.duration]);
    const late = (element: HTMLElement) => ways.fade(element, [0, 0], [0, this.duration * .5], [1, this.duration]);

    let clip: ReturnType<typeof createClip>, free: HTMLElement;
    const addCopy = (copy: HTMLElement, start: Point, end: Point, cut = true) => {
      const holder = createPart();
      holder.append(copy);
      const axes = createAxes(holder);
      let [from, to] = [start, end];
      if(!cut) {
        if(!free) {
          const layer = free = createLayer();
          this.writes.push(() => content.append(layer));
          cleanups.push(() => layer.remove());
        }

        free.append(axes.across);
      } else {
        if(!clip) {
          const layer = createLayer();
          this.writes.push(() => content.append(layer));
          cleanups.push(() => layer.remove());
          clip = createClip(layer, this.clipSize, boxFrom, boxTo, tracks, this.motion ? ways : undefined);
        }

        clip.over.append(axes.across);
        [from, to] = [clip.at(start, false), clip.at(end, true)];
      }

      place(axes, to);
      if(this.motion && isMoved(subtract(from, to))) {
        tracks.push(...ways.move(axes, from, to));
      }
    };

    const scale = (element: HTMLElement, from: number, to: number) => {
      if(this.motion) {
        tracks.push(ways.scale(element, from, to));
      }
    };

    const text = capture.text;
    const message = content.querySelector<HTMLElement>('.message');
    const host = message && isVisible(message) ? getTextHost(message) : undefined;
    const textChanged = !!(text && message && (!host || getTextSignature(host) !== text.signature));
    const messagePart = capture.parts.find((part) => part.element.classList.contains('message'));
    const textCame = !capture.hadText && !!host && !!messagePart && now.get(messagePart) === message;

    const fadeAway = (element: HTMLElement) => ways.fade(element, [1, 0], [0, this.duration * .7], [0, this.duration]);
    const showGoing = (part: PartCapture, copy: HTMLElement, way: Point, cut: boolean) => {
      const start = subtract({x: part.box.left, y: part.box.top}, origin);
      const end = subtract(start, way);
      copy.style.width = `${boxWidth(part.box)}px`;
      copy.style.height = `${boxHeight(part.box)}px`;
      addCopy(copy, this.motion ? start : end, end, cut);
    };

    capture.parts.forEach((part) => {
      const copy = part.copy;
      if(now.has(part) || !copy || part.unseen || (part.parent && !now.has(part.parent))) {
        return;
      }

      now.forEach((_, other) => {
        if(other !== part && part.element.contains(other.element)) {
          const otherCopy = part.copies?.get(other.element) as HTMLElement | undefined;
          if(otherCopy) otherCopy.style.opacity = '0';
        }
      });

      const row = isReactions(part.element);
      const anchor: Anchor = row ? {right: part.anchor.right, bottom: true} : part.anchor;
      const way = (part.parent && !row && moves.get(part.parent)) ||
        subtract(pointOf(capture.box, anchor), pointOf(rect, anchor));
      const reactions = row || isReaction(part.element);
      showGoing(part, copy, way, !reactions && capture.content.contains(part.element));
      tracks.push(reactions ? fadeAway(copy) : fadeOut(copy));
      (row ? Array.from(copy.querySelectorAll<HTMLElement>('.reaction')) : reactions ? [copy] : [])
      .forEach((element) => scale(element, 1, REACTION_SCALE));
    });

    const crossfaded = new Set<PartCapture>();
    now.forEach((element, part) => {
      const copy = part.copy;
      const move = moves.get(part);
      if(
        !madeAnew.has(part) ||
        !copy ||
        !move ||
        part.unseen ||
        element.classList.contains('message') ||
        isReactions(element) ||
        isReaction(element) ||
        getLook(element) === part.look ||
        (part.parent && crossfaded.has(part.parent))
      ) {
        return;
      }

      crossfaded.add(part);
      showGoing(part, copy, move, false);
      tracks.push(ways.fade(copy, [1, 0], [0, this.duration * .6], [0, this.duration]));
      // Leave the new part opaque beneath the old copy unless it needs more room. Fading both would let the background show through.
      const {width, height} = element.getBoundingClientRect();
      if(width > boxWidth(part.box) + .5 || height > boxHeight(part.box) + .5) {
        const shows = this.motion && element.matches(OWN_BACKGROUNDS) ?
          Array.from(element.children).filter((child): child is HTMLElement => child instanceof HTMLElement) :
          [element];
        tracks.push(...shows.map(late));
      }
    });

    came.forEach((element) => {
      const parent = getHolder(current, (other) => other, element);
      if(isReactions(element) || (parent && came.has(parent) && !isReactions(parent))) {
        return;
      }

      const inside = content.contains(element);
      if(isReaction(element)) {
        tracks.push(inside ? fadeIn(element) : late(element));
        scale(element, REACTION_SCALE, 1);
      } else if(element.classList.contains('message')) {
        tracks.push(...getTextLayers(getTextHost(element) ?? element).map(grows ? late : fadeIn));
      } else {
        tracks.push(grows || !inside ? late(element) : fadeIn(element));
      }
    });

    now.forEach((element, part) => {
      const copy = part.copy;
      const move = moves.get(part);
      if(
        !madeAnew.has(part) &&
        copy &&
        move &&
        element.classList.contains('audio-transcribed-text') &&
        element.textContent !== copy.textContent
      ) {
        showGoing(part, copy, move, true);
        tracks.push(fadeOut(copy), grows ? late(element) : fadeIn(element));
      }
    });

    if(this.motion && capture.downward && message && grownBy > .5) {
      const way = (messagePart && moves.get(messagePart)) || {x: 0, y: 0};
      const from = {
        left: capture.box.left - way.x,
        top: capture.box.top - way.y,
        right: capture.box.right - way.x,
        bottom: capture.box.bottom - way.y
      };
      const round = cssRadii(getRadii(getComputedStyle(content), rect));
      tracks.push(cutTrack(message, from, toBox(rect), toBox(message.getBoundingClientRect()), round));
    }

    if(textChanged) {
      const {copy, width} = text;
      copy.style.width = `${width}px`;
      const to = pointOf(message.getBoundingClientRect(), text.anchor);
      const end = {x: (text.anchor.right ? to.x - width : to.x) - origin.x, y: to.y - origin.y};
      const delta = deltas.get(message);
      addCopy(copy, delta ? add(end, delta) : end, end);
      tracks.push(fadeOut(copy), ...(host ? getTextLayers(host).map(fadeIn) : []));
    } else if(textCame) {
      tracks.push(...getTextLayers(host).map(grows ? late : fadeIn));
    }

    if(this.motion) for(const background of capture.backgrounds) {
      let element: HTMLElement | undefined = background.element;
      if(!wrapper?.contains(element)) {
        const part = capture.parts.find((part) => part.element === element);
        element = part && now.get(part);
      }

      if(element && isVisible(element) && !(textChanged && host?.contains(element))) {
        this.stretchBackground(background, element, tracks, cleanups, shift);
      }
    }

    now.forEach((element, part) => {
      const counter = part.counter;
      const next = counter && element.querySelector<HTMLElement>(':scope > .reaction-counter');
      if(!counter || next?.textContent === counter.text) {
        return;
      }

      const {copy, offset} = counter;
      const side = part.anchor.right ? 'right' : 'left';
      copy.style[side] = `${offset.x}px`;
      copy.style.top = `${offset.y}px`;
      this.writes.push(() => element.append(copy));
      cleanups.push(() => copy.remove());
      const count = (element as ReactionElement).reactionCount?.count;
      const isNumber = (text: string) => /^[\d.]+[KMBT]?$/.test(text);
      if(
        !this.motion ||
        !next ||
        count === counter.count ||
        !isNumber(next.textContent) ||
        !isNumber(counter.text)
      ) {
        tracks.push(ways.fade(copy, [1, 0], [0, TEXT_OUT], [0, this.duration]));
        if(next) tracks.push(ways.fade(next, [0, 0], [1, Math.min(TEXT_IN, this.duration)], [1, this.duration]));
        return;
      }

      this.rollCounter(element, next, copy, side, count > counter.count, tracks, cleanups);
    });

    if(capture.time && time && isVisible(time)) {
      const edited = time.querySelector<HTMLElement>('.time-edited');
      const parent = time.parentElement;
      const looksTheSame = !capture.replacement || parent?.className === capture.time.look;
      if(getTimeText(time) === capture.time.text && looksTheSame) {
        if(edited && !capture.time.edited) {
          tracks.push(fadeIn(edited));
        }
      } else if(parent) {
        const {copy} = capture.time;
        this.writes.push(() => parent.append(copy));
        cleanups.push(() => copy.remove());
        const own = getOwn(time);
        if(own) {
          shift(copy, own);
        }

        tracks.push(fadeOut(copy), fadeIn(time));
      }
    }

    this.playBackground(capture, content, rect, origin, tracks, cleanups);
  }

  private playHighlight(capture: BubbleCapture, tracks: Track[]) {
    const bubble = capture.replacement ?? capture.bubble;
    if(!capture.row || !bubble.matches(HIGHLIGHTED)) {
      return;
    }

    const style = getComputedStyle(bubble, '::after');
    if(style.display === 'none' || style.position !== 'absolute') {
      return;
    }

    const [top, bottom] = [parseFloat(style.top), parseFloat(style.bottom)];
    const stripe = (box: Box | DOMRect) => ({top: box.top + top, bottom: box.bottom - bottom});
    const [from, to] = [stripe(capture.row), stripe(bubble.getBoundingClientRect())];
    const scale = (from.bottom - from.top) / (to.bottom - to.top);
    const y = (from.top + from.bottom - to.top - to.bottom) / 2;
    if(!isFinite(scale) || (Math.abs(y) < .5 && Math.abs(scale - 1) * (to.bottom - to.top) < .5)) {
      return;
    }

    const base = style.transform && style.transform !== 'none' ? ' ' + style.transform : '';
    tracks.push({
      element: bubble,
      pseudoElement: '::after',
      keyframes: [{transform: `translateY(${y}px) scaleY(${scale})${base}`}, {transform: `translateY(0px) scaleY(1)${base}`}],
      easing: EASING_Y
    });
  }

  private shift(ways: Tracks, element: HTMLElement, own: Point, tracks: Track[]) {
    if(Math.abs(own.x) >= .5) {
      tracks.push({element, keyframes: [{translate: `${own.x}px 0px`}, {translate: '0px 0px'}], easing: EASING_X});
    }

    if(Math.abs(own.y) >= .5) {
      const transform = getComputedStyle(element).transform;
      const base = transform && transform !== 'none' ? ' ' + transform : '';
      tracks.push(ways.up(element, `translateY(${own.y}px)${base}`, `translateY(0px)${base}`));
    }
  }

  private rollCounter(
    element: HTMLElement,
    next: HTMLElement,
    copy: HTMLElement,
    side: 'left' | 'right',
    up: boolean,
    tracks: Track[],
    cleanups: VoidFunction[]
  ) {
    const rect = element.getBoundingClientRect();
    const nextRect = next.getBoundingClientRect();
    const scale = getLayoutScale(element, rect);
    const nextCopy = makeCopy(next, [styles.counterCopy]);
    nextCopy.style[side] = `${(side === 'right' ? rect.right - nextRect.right : nextRect.left - rect.left) / scale}px`;
    nextCopy.style.top = `${(nextRect.top - rect.top) / scale}px`;
    this.writes.push(() => element.append(nextCopy));
    cleanups.push(() => nextCopy.remove());

    const split = (picture: HTMLElement) => {
      const letters = Array.from(picture.textContent).map((letter) => {
        const span = document.createElement('span');
        span.textContent = letter;
        return span;
      });
      picture.replaceChildren(...letters);
      picture.classList.add(styles.counterRoll);
      // a number reads left to right: letters each in a box of their own have no direction of their own to keep it
      picture.dir = 'ltr';
      return letters;
    };

    const [from, to] = [split(copy), split(nextCopy)];
    const height = nextRect.height / scale;
    const ways = motionTracks;
    for(let index = 0; index < Math.max(from.length, to.length); ++index) {
      const [was, is] = [from[index], to[index]];
      if(was && is && was.textContent === is.textContent && from.length === to.length) {
        was.style.visibility = 'hidden';
        continue;
      }

      if(was) tracks.push(
        ways.up(was, 'translateY(0px)', `translateY(${up ? -height : height}px)`),
        ways.fade(was, [1, 0], [0, this.duration * .6], [0, this.duration])
      );
      if(is) tracks.push(
        ways.up(is, `translateY(${up ? height : -height}px)`, 'translateY(0px)'),
        ways.fade(is, [0, 0], [1, this.duration * .6], [1, this.duration])
      );
    }

    tracks.push(ways.fade(next, [0, 0], [0, this.duration - 1], [1, this.duration]));
  }

  private playKindChange(
    capture: BubbleCapture,
    ghost: NonNullable<BubbleCapture['ghost']>,
    content: HTMLElement,
    rect: DOMRect,
    origin: Point,
    tracks: Track[],
    cleanups: VoidFunction[]
  ) {
    const ways = this.motion ? motionTracks : reducedTracks;
    const anchor: Anchor = {right: capture.bubble.classList.contains('is-out') !== isRightToLeft(content), bottom: true};
    const way = this.motion ? subtract(pointOf(capture.box, anchor), pointOf(rect, anchor)) : {x: 0, y: 0};
    const shows = [
      ...Array.from(content.children),
      ...(content.parentElement ? Array.from(content.parentElement.children).filter((element) => element !== content) : [])
    ].filter((element): element is HTMLElement => element instanceof HTMLElement && isVisible(element) && !isGradient(element));

    // the old one is put in the list, not in the new one: a rule through the new one's kind (`.emoji-big ...`) would lay
    // it out as that one is; from the corner of the list's content, where its layer stands — read once more, as a
    // change of kind is rare
    const {copy, box} = ghost;
    copy.style.width = `${boxWidth(box)}px`;
    copy.style.height = `${boxHeight(box)}px`;
    const holder = createPart();
    holder.append(copy);
    const axes = createAxes(holder);
    const layer = createLayer();
    layer.append(axes.across);
    const container = this.container;
    const inList = getComputedStyle(container).position !== 'static';
    place(axes, {x: 0, y: 0});
    (inList ? container : content).append(layer);
    cleanups.push(() => layer.remove());
    const layerRect = layer.getBoundingClientRect();
    const wrapperRect = copy.querySelector('.bubble-content-wrapper')?.getBoundingClientRect() ?? layerRect;
    const start = subtract(
      {x: ghost.wrapper.left, y: ghost.wrapper.top},
      {x: wrapperRect.left, y: wrapperRect.top}
    );
    const end = subtract(start, way);
    const layerOrigin = {x: layerRect.left, y: layerRect.top};
    const boxTo = fromOrigin(snapBox(toBox(rect)), layerOrigin);
    const clip = createClip(
      layer,
      this.clipSize,
      this.motion ? fromOrigin(snapBox(capture.box), layerOrigin) : boxTo,
      boxTo,
      tracks,
      this.motion ? ways : undefined
    );
    clip.over.append(axes.across);
    const [from, to] = [clip.at(start, false), clip.at(end, true)];
    place(axes, to);
    if(isMoved(subtract(from, to))) {
      tracks.push(...ways.move(axes, from, to));
    }

    const duration = this.duration;
    const grows = this.motion && (rect.width > boxWidth(capture.box) + .5 || rect.height > boxHeight(capture.box) + .5);
    const [comes, came] = grows ? [duration * .5, duration] : [0, duration * .6];
    tracks.push(ways.fade(copy, [1, 0], [0, duration * .6], [0, duration]));
    for(const element of shows) {
      this.shift(ways, element, way, tracks);

      const opacity = +getComputedStyle(element).opacity;
      if(opacity) {
        tracks.push(ways.fade(element, [0, 0], [0, comes], [opacity, came], [opacity, duration]));
      }
    }

    this.playBackground(capture, content, rect, origin, tracks, cleanups);
  }

  private playBackground(
    capture: BubbleCapture,
    content: HTMLElement,
    rect: DOMRect,
    origin: Point,
    tracks: Track[],
    cleanups: VoidFunction[]
  ) {
    const ways = this.motion ? motionTracks : reducedTracks;
    const style = getComputedStyle(content);
    if(this.motion && capture.background && style.overflow === 'visible') {
      const toBackground = getBubbleBackground(content, style, rect);
      const [fromFilled, toFilled] = [isFilled(capture.background), isFilled(toBackground)];
      const background = fromFilled ? capture.background : toBackground;
      const radii = toFilled ? toBackground.radii : capture.background.radii;
      const tailOffset = getTailOffset(content, rect);
      const tail = tailOffset ?
        capture.tail ?? (fromFilled ? undefined : copyTail(content, rect)) :
        (toFilled ? undefined : capture.tail);
      const from = getShapePlaces(snapBox(capture.box), origin, radii, tail?.offset);
      const to = getShapePlaces(snapBox(toBox(rect)), origin, radii, tail && (tailOffset ?? tail.offset));
      const isResized = from.shape.bands.some((band, index) => {
        const other = to.shape.bands[index];
        return band.left !== other.left || band.top !== other.top || band.right !== other.right || band.bottom !== other.bottom;
      });
      const fades = fromFilled !== toFilled;
      if((fromFilled || toFilled) && (isResized || fades)) {
        const gradient = readOutgoingMessageGradient(content);
        const color = gradient ? toBackground.color : background.color;
        const parts = createShapeParts({...background, color, radii}, tail?.element);
        if(gradient) {
          paintShapeGradient(parts, gradient, to, origin);
        }

        const under = createLayer();
        under.classList.add(styles.under);
        under.append(parts.background);
        this.writes.push(() => {
          content.prepend(under);
          content.classList.add(styles.morphing);
        });
        cleanups.push(() => {
          under.remove();
          content.classList.remove(styles.morphing);
        });
        tracks.push(...getShapeTracks(ways, parts, from, to));
        if(fades) {
          tracks.push(fromFilled ?
            ways.fade(parts.background, [1, 0], [0, this.duration]) :
            ways.fade(parts.background, [0, 0], [1, this.duration * .6], [1, this.duration]));
        }
      }
    }
  }

  private stretchBackground(
    quote: OwnBackground,
    element: HTMLElement,
    tracks: Track[],
    cleanups: VoidFunction[],
    shift: (element: HTMLElement, own: Point) => void
  ) {
    const rect = element.getBoundingClientRect();
    const to = toBox(rect);
    if(Math.abs(boxWidth(to) - boxWidth(quote.box)) < .5 && Math.abs(boxHeight(to) - boxHeight(quote.box)) < .5) {
      return;
    }

    const reaction = isReaction(element);
    const style = getComputedStyle(element);
    const chosen = reaction && element.classList.contains('is-chosen') && element.classList.contains('forwards');
    const {color, alpha} = splitAlpha(chosen ? getComputedStyle(element, '::before').backgroundColor : style.backgroundColor);
    if(!alpha) {
      return;
    }

    const morphing = reaction ? styles.reactionMorphing : styles.quoteMorphing;
    const addon = element.matches(SERVICE_ADDON);

    const [oldStart, newStart] = [pointOf(quote.box, quote.anchor), pointOf(to, quote.anchor)];
    const by = subtract(newStart, oldStart);
    const from = {left: quote.box.left + by.x, top: quote.box.top + by.y, right: quote.box.right + by.x, bottom: quote.box.bottom + by.y};
    const origin: Point = {x: to.left, y: to.top};
    // * in its own pixels, from its corner: a transform on it or above it (a card's bounce) scales what is measured
    const scale = getLayoutScale(element, rect);
    const own = (box: Box): Box => scale === 1 ? box : {
      left: origin.x + (box.left - origin.x) / scale,
      top: origin.y + (box.top - origin.y) / scale,
      right: origin.x + (box.right - origin.x) / scale,
      bottom: origin.y + (box.bottom - origin.y) / scale
    };
    const radii = getRadii(style, rect);
    const parts = createShapeParts({color, shadow: 'none', radii});
    parts.background.style.opacity = '' + alpha;
    const layer = createLayer();
    layer.classList.add(styles.under);
    layer.append(parts.background);
    this.writes.push(() => {
      element.prepend(layer);
      element.classList.add(morphing);
      if(addon) element.classList.add(styles.addonMorphing);
    });
    cleanups.push(() => {
      layer.remove();
      element.classList.remove(morphing, styles.addonMorphing);
    });
    const [ownFrom, ownTo] = [from, to].map((box) => snapBox(own(box)));
    tracks.push(...getShapeTracks(
      motionTracks,
      parts,
      getShapePlaces(ownFrom, origin, radii),
      getShapePlaces(ownTo, origin, radii)
    ));

    if(addon) {
      tracks.push(cutTrack(element, ownFrom, ownTo, own(to), cssRadii(radii)));
    }

    const end: Anchor = {right: !quote.anchor.right, bottom: false};
    const endWay = subtract(subtract(pointOf(quote.box, end), oldStart), subtract(pointOf(to, end), newStart));
    element.querySelectorAll<HTMLElement>(':scope > .quote-like-pattern').forEach((pattern) => shift(pattern, endWay));
    if(element.classList.contains('reaction-tag-background')) {
      element.parentElement?.querySelectorAll<HTMLElement>(':scope > .reaction-tag-svg, :scope > .reaction-tag-dot')
      .forEach((end) => shift(end, endWay));
    }

    if(element.classList.contains('quote-like-border') && Math.abs(boxHeight(to) - boxHeight(from)) >= .5) {
      const border = copyPseudo(element, '::before');
      border.classList.add(styles.border);
      this.writes.push(() => {
        element.append(border);
        element.classList.add(styles.borderGoing);
      });
      cleanups.push(() => {
        border.remove();
        element.classList.remove(styles.borderGoing);
      });
      tracks.push(motionTracks.up(border, `scaleY(${boxHeight(from) / boxHeight(to)})`, 'scaleY(1)'));
    }

    if(element.classList.contains('quote-like-icon')) {
      const mark = copyPseudo(element, '::after');
      mark.classList.add(styles.mark);
      this.writes.push(() => {
        element.append(mark);
        element.classList.add(styles.markGoing);
      });
      cleanups.push(() => {
        mark.remove();
        element.classList.remove(styles.markGoing);
      });
      shift(mark, endWay);
    }
  }

  private playNeighbours(tracks: Track[], cleanups: VoidFunction[]) {
    const containerRect = this.container.getBoundingClientRect();
    const isSeen = (top: number, bottom: number) => bottom > containerRect.top && top < containerRect.bottom;
    const moved: HTMLElement[] = [];
    this.neighbours.forEach((top, element) => {
      if(!element.isConnected) {
        return;
      }

      const rect = element.getBoundingClientRect();
      const y = top - rect.top;
      if(Math.abs(y) < .5 || (!isSeen(rect.top, rect.bottom) && !isSeen(top, top + rect.height))) {
        return;
      }

      tracks.push({
        element,
        keyframes: [{translate: `0px ${y}px`}, {translate: '0px 0px'}],
        easing: EASING_Y,
        composite: 'add'
      });
      moved.push(element);
    });

    if(moved.length) {
      // Firefox may anchor the scroll to a row still on its way and take the end of its `translate` (not of a `transform`)
      // for a shift of the layout: it scrolled the list back by the whole way
      const {style} = this.container;
      this.writes.push(() => {
        style.overflowAnchor = 'none';
        cleanups.push(() => style.overflowAnchor = '');
      });
    }

    const hold = measureOutgoingMessageGradientHold(moved);
    if(hold) {
      this.writes.push(() => {
        hold();
        cleanups.push(markOutgoingMessageGradientHeld(moved));
      });
    }
  }

  private get duration() {
    return this.motion ? DURATION : REDUCED_DURATION;
  }
}

const followed = new WeakMap<HTMLElement, {top: number, height: number}>();
const following: Set<Animation> = new Set();

function getTranslateY(element: HTMLElement) {
  const [, y] = getComputedStyle(element).translate.split(' ');
  return parseFloat(y) || 0;
}

export function noteGrowth(
  container: HTMLElement,
  bubble: HTMLElement,
  containerRect = container.getBoundingClientRect(),
  rect = bubble.getBoundingClientRect()
) {
  const top = rect.top - containerRect.top - getTranslateY(bubble) + container.scrollTop;
  followed.set(bubble, {top, height: rect.height});
  return top;
}

export function followGrowth(container: HTMLElement, bubble: HTMLElement, follow: boolean) {
  const scrollToEnd = () => {
    const before = container.scrollTop;
    if(follow) container.scrollTop = container.scrollHeight;
    return container.scrollTop - before;
  };

  if(
    !liteMode.isAvailable('motion') ||
    container.ownerDocument.visibilityState === 'hidden' ||
    !bubble.isConnected ||
    !isSeen(container)
  ) {
    followed.delete(bubble);
    scrollToEnd();
    return;
  }

  const containerRect = container.getBoundingClientRect();
  const rect = bubble.getBoundingClientRect();
  const last = followed.get(bubble);
  const top = noteGrowth(container, bubble, containerRect, rect);
  const grown = last ? rect.height - last.height : 0;
  const pushed = last && grown > 0 ? Math.max(0, Math.min(last.top - top, grown)) : 0;
  if(pushed < .5 && (!follow || container.scrollHeight - container.clientHeight - container.scrollTop < .5)) {
    return;
  }

  const visible = getViewportSlice({
    overflowElement: container,
    overflowRect: containerRect,
    selector: '.bubble, .bubbles-group-avatar'
  }).visible;
  const scrolled = scrollToEnd();
  if(!scrolled && pushed < .5) {
    return;
  }

  // Read all destinations before starting any animations, which would invalidate layout for the next measurement.
  const ways = visible.map(({element, rect: was}) => {
    let moved = scrolled ? was.top - element.getBoundingClientRect().top : 0;
    if(pushed && (element === bubble || was.bottom <= rect.top + .5) && !element.classList.contains('is-sticky')) {
      moved += pushed;
    }

    return {element, moved};
  });

  const going = ways.filter(({moved}) => Math.abs(moved) >= .5);
  const hold = measureOutgoingMessageGradientHold(going.map(({element}) => element));
  hold?.();
  const animations = going.map(({element, moved}) => element.animate(
    [{translate: `0px ${moved}px`}, {translate: '0px 0px'}],
    {duration: DURATION, easing: EASING_Y, composite: 'add'}
  ));
  if(hold) {
    const release = markOutgoingMessageGradientHeld(going.map(({element}) => element));
    Promise.allSettled(animations.map((animation) => animation.finished)).then(release);
  }

  startOnNextFrame(animations);
  markEmojiLayoutMoving(Promise.allSettled(animations.map((animation) => animation.finished)));
  animations.forEach((animation) => {
    following.add(animation);
    const done = () => following.delete(animation);
    animation.finished.then(done, done);
  });
}

export function finishGrowth() {
  following.forEach((animation) => animation.cancel());
  following.clear();
}

// Capture during the chat's pre-change layout read, then play after the whole batch and scroll restoration.
export default function captureBubbleTransition({bubbles, container, busy, replacing = false, textOf, regrouping = false, downward}: {
  bubbles: Iterable<HTMLElement>,
  container: HTMLElement,
  busy?: (bubble: HTMLElement) => boolean,
  replacing?: boolean,
  textOf?: (bubble: HTMLElement) => boolean,
  regrouping?: boolean,
  downward?: (bubble: HTMLElement) => boolean
}) {
  bubbles = Array.from(bubbles);
  for(const bubble of bubbles) {
    followed.delete(bubble);
  }

  if(!liteMode.isAvailable('animations') || container.ownerDocument.visibilityState === 'hidden' || !isSeen(container)) {
    return;
  }

  const containerRect = container.getBoundingClientRect();
  if(!containerRect.height) {
    return;
  }

  const motion = liteMode.isAvailable('motion');
  const captures: BubbleCapture[] = [];
  for(const bubble of bubbles) {
    const content = bubble.isConnected && !busy?.(bubble) ? getContent(bubble) : undefined;
    if(!content) {
      continue;
    }

    const rect = content.getBoundingClientRect();
    // off the screen: it just changes. What is beside its content counts (a service message's card under its line),
    // looked at only when the content itself is out of sight: what holds the content is in sight wherever it is
    const isOut = (box: DOMRect) => box.bottom <= containerRect.top || box.top >= containerRect.bottom;
    if(isOut(rect) && (!content.parentElement || isOut(content.parentElement.getBoundingClientRect()))) {
      continue;
    }

    try {
      const capture = captureBubble(bubble, content, rect, motion, replacing, textOf?.(bubble) ?? true, regrouping);
      capture.downward = downward?.(bubble);
      captures.push(capture);
    } catch{}
  }

  if(!captures.length) {
    return;
  }

  const neighbours = motion ? captureNeighbours(container, containerRect, captures) : new Map<HTMLElement, number>();
  return new BubbleTransition(captures, neighbours, container, motion);
}
