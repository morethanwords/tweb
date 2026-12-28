/*
 * A voice message flies nothing: the send button it is sent from stays in the composer, and a copy of it would be a second one.
 * The copy is laid out once and then only moved and faded by transform and opacity animations: nothing of it may be laid out or drawn again on the way.
 */

import BezierEasing from '@vendor/bezierEasing';
import liteMode from '@helpers/liteMode';
import {getAppWindow} from '@helpers/appWindow';
import pause from '@helpers/schedulers/pause';
import noop from '@helpers/noop';
import deferredPromise from '@helpers/cancellablePromise';
import animationIntersector from '@components/animationIntersector';
import drawMediaToCanvas, {DrawableMedia} from '@helpers/canvas/drawMediaToCanvas';
import clamp from '@helpers/number/clamp';
import {lerp} from '@helpers/lerp';
import lottieLoader from '@lib/lottie/lottieLoader';
import type LottiePlayer from '@lib/lottie/lottiePlayer';
import {getSendingStatusIconState, setSendingStatusIconState, settleSendingStatusIconCopy} from '@components/sendingStatusIcon';
import {getOutgoingMessageGradientColorAt, OutgoingMessageGradientPlace, readOutgoingMessageGradient} from '@helpers/outgoingMessageGradient';
import shallowCopy from '@helpers/dom/shallowCopy';
import {boxAround} from '@helpers/dom/boxGeometry';
import {
  Axes,
  bubbleShapeStyles,
  BubbleBackground,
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
  CURVE_X,
  CURVE_Y,
  EASING_X,
  EASING_Y,
  fromOrigin,
  getBubbleBackground,
  getRadii,
  getShapePlaces,
  getShapeTracks,
  isVisible,
  layOut,
  moveBox,
  paintShapeGradient,
  Point,
  setShapeRadii,
  ShapeParts,
  snapBox,
  startOnNextFrame,
  TailOffset,
  toBox,
  Track
} from '@components/chat/bubbleShape';
import copyElement, {dropIdentity, keepContext, paintPlayerFrame} from '@components/chat/copyElement';
import {Message, MessageMedia} from '@layer';
import type {MyDocument} from '@appManagers/appDocsManager';
import styles from '@components/chat/sendFlights.module.scss';

const DURATION = 300;
const EASE_X = BezierEasing(...CURVE_X);
const EASE_Y = BezierEasing(...CURVE_Y);
const HOLD_TIMEOUT = 1500;
const SETTLE_TIMEOUT = 300;
const IMAGES_WAIT = 150;
const BACKGROUND_IN = 100;
const TEXT_IN = 80;
const TEXT_OUT = 100;
const STATUS_IN = 250;
const REPLY_IN = 100;
const REPLY_OUT = 150;
const EMOJI_TEXT_OUT = 150;
const REST_IN_DELAY = 160;
const REST_IN = 150;
const LAND_FADE = 100;
const SNAPSHOT_OUT = 80;
const MOMENT_WAIT = DURATION + SETTLE_TIMEOUT;
const ABORT_FADE = 150;
const BEND_UNTIL = .98;

// Keep the list scroll in step with the flight's vertical timing so the message meets the copy at landing.
export const SEND_FLIGHT_SCROLL = {duration: DURATION, transition: EASE_Y};

type Glyphs = {first: DOMRect, last: DOMRect, text: string, color: string};

export type SendFlightsHost = {
  container: () => HTMLElement,
  composer: () => HTMLElement,
  canFly: () => boolean,
  viewportHeight: () => number,
  /** How far up the list has yet to go to rest at its end, negative when it goes down */
  scrollToEnd: () => number,
  observed: () => Element[]
};

type Layer = {
  element: HTMLElement
};

type Moment = {frame?: number, time?: number};

type FlightTarget = {
  target: HTMLElement,
  hidden: HTMLElement[],
  lateIn?: HTMLElement[]
};

const atEnd = (rect: DOMRect, scrollToEnd: number): Box => ({
  left: rect.left,
  right: rect.right,
  top: rect.top - scrollToEnd,
  bottom: rect.bottom - scrollToEnd
});

const clamp01 = (value: number) => clamp(value, 0, 1);

function lerpBox(source: Box, place: Box, progress: number): Box {
  return {
    left: lerp(source.left, place.left, progress),
    right: lerp(source.right, place.right, progress),
    top: lerp(source.top, place.top, progress),
    bottom: lerp(source.bottom, place.bottom, progress)
  };
}

function fitInto(box: Box, aspect: number): Box {
  const width = Math.min(boxWidth(box), boxHeight(box) * aspect);
  const height = width / aspect;
  const x = (box.left + box.right - width) / 2;
  const y = (box.top + box.bottom - height) / 2;
  return {left: x, top: y, right: x + width, bottom: y + height};
}

const translate = (x: number, y: number) => `translate(${x}px, ${y}px)`;

const flightTracks = createTracks({x: EASING_X, y: EASING_Y, duration: DURATION});
const {across, up, shift, move, fade} = flightTracks;

function grow(wrapper: HTMLElement, part: HTMLElement, base: Box, from: Box, to: Box): Track[] {
  const alongX = (box: Box) => {
    return `translateX(${centerX(box) - centerX(base)}px) scale(${boxWidth(box) / boxWidth(base)}, ${boxHeight(box) / boxHeight(base)})`;
  };
  const alongY = (box: Box) => `translateY(${centerY(box) - centerY(base)}px)`;
  return [across(part, alongX(from), alongX(to)), up(wrapper, alongY(from), alongY(to))];
}

function hasBackground(color: string) {
  return color !== 'transparent' && !/,\s*0\)$/.test(color);
}

function getGlyphs(root: Element | null | undefined, skip?: string): Glyphs | undefined {
  if(!root) {
    return;
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) => {
      return !node.textContent?.trim() || (skip && node.parentElement?.closest(skip)) ?
        NodeFilter.FILTER_SKIP :
        NodeFilter.FILTER_ACCEPT;
    }
  });

  let first: Text | undefined, last: Text | undefined, text = '';
  for(let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    first ??= node;
    last = node;
    text += node.textContent ?? '';
  }

  if(!first || !last || !first.parentElement) {
    return;
  }

  const range = document.createRange();
  const firstText = first.textContent ?? '';
  const start = firstText.search(/\S/);
  range.setStart(first, start);
  range.setEnd(first, start + ((firstText.codePointAt(start) ?? 0) > 0xFFFF ? 2 : 1));
  const firstRect = range.getBoundingClientRect();

  const lastText = last.textContent ?? '';
  const end = lastText.trimEnd().length;
  const lowSurrogate = end > 1 && /[\uDC00-\uDFFF]/.test(lastText[end - 1]);
  range.setStart(last, end - (lowSurrogate ? 2 : 1));
  range.setEnd(last, end);
  const lastRect = range.getBoundingClientRect();

  return {
    first: firstRect,
    last: lastRect,
    text: text.replace(/\s+/g, ' ').trim(),
    color: getComputedStyle(first.parentElement).color
  };
}

type FieldEmoji = {docId: string | undefined, picture: HTMLCanvasElement, box: Box};

// The field holds transparent emoji placeholders and paints their pixels on a sibling canvas a DOM copy misses.
export function getFieldEmoji(input: HTMLElement): FieldEmoji[] {
  const placeholders = Array.from(input.querySelectorAll<HTMLElement>('.custom-emoji-placeholder'));
  const renderer = placeholders.length ? input.previousElementSibling : undefined;
  const sources = renderer?.matches('custom-emoji-renderer-element') ?
    Array.from(renderer.querySelectorAll('canvas')).filter((canvas) => canvas.width && canvas.height) :
    [];
  if(!sources.length) {
    return [];
  }

  const sourceRects = sources.map((source) => source.getBoundingClientRect());
  const scaleX = sources[0].width / sourceRects[0].width;
  const scaleY = sources[0].height / sourceRects[0].height;
  return placeholders.map((placeholder) => {
    const box = toBox(placeholder.getBoundingClientRect());
    const picture = document.createElement('canvas');
    picture.width = Math.max(1, Math.round(boxWidth(box) * scaleX));
    picture.height = Math.max(1, Math.round(boxHeight(box) * scaleY));
    const context = picture.getContext('2d');
    // An emoji can straddle two canvas bands, so composite both slices.
    if(context) {
      sources.forEach((source, index) => {
        const sourceRect = sourceRects[index];
        if(box.top >= sourceRect.bottom || box.bottom <= sourceRect.top) return;
        context.drawImage(
          source,
          (box.left - sourceRect.left) * scaleX, (box.top - sourceRect.top) * scaleY, picture.width, picture.height,
          0, 0, picture.width, picture.height
        );
      });
    }
    return {docId: placeholder.dataset.docId, picture, box};
  });
}

function putEmoji(copy: HTMLElement, picture: HTMLCanvasElement, box: Box, from: Point) {
  const element = document.createElement('canvas');
  element.width = picture.width;
  element.height = picture.height;
  element.getContext('2d')?.drawImage(picture, 0, 0);
  element.style.cssText = `position: absolute; left: ${box.left - from.x}px; top: ${box.top - from.y}px; ` +
    `width: ${boxWidth(box)}px; height: ${boxHeight(box)}px`;
  copy.append(element);
}

function snapshotMedia(container: HTMLElement) {
  const candidates = container.matches('canvas, img, video') ?
    [container] :
    Array.from(container.querySelectorAll<HTMLElement>('canvas, img, video'));
  const media = candidates.reverse().find((element) => {
    const rect = element.getBoundingClientRect();
    return rect.width && rect.height && getComputedStyle(element).opacity !== '0';
  }) as DrawableMedia;
  if(!media) {
    return;
  }

  const moment: Moment = {};
  const player = media instanceof HTMLCanvasElement ?
    lottieLoader.getAnimation(container) || (media.parentElement ? lottieLoader.getAnimation(media.parentElement) : undefined) :
    undefined;
  if(player) {
    moment.frame = player.curFrame;
  } else if(media instanceof HTMLVideoElement) {
    moment.time = media.currentTime;
  }

  let canvas: HTMLCanvasElement | undefined;
  if(media instanceof HTMLCanvasElement && media.dataset.offscreen) {
    if(!player?.offscreen) {
      return;
    }

    canvas = document.createElement('canvas');
    canvas.width = media.width;
    canvas.height = media.height;
    paintPlayerFrame(player, canvas, moment.frame);
  } else {
    try {
      canvas = drawMediaToCanvas(media);
    } catch{}
  }

  if(!canvas) {
    return;
  }

  const style = getComputedStyle(media);
  const objectFit = style.objectFit === 'fill' ? 'contain' : style.objectFit;
  canvas.style.objectFit = objectFit;
  if(style.transform !== 'none') {
    canvas.style.transform = style.transform;
  }

  const rect = toBox(media.getBoundingClientRect());
  return {
    canvas,
    rect,
    picture: objectFit === 'contain' && canvas.width && canvas.height ? fitInto(rect, canvas.width / canvas.height) : rect,
    moment
  };
}

function getTitleOffset(reply: Element): Point {
  const title = reply.querySelector('.reply-title');
  const replyRect = reply.getBoundingClientRect();
  const titleRect = (title || reply).getBoundingClientRect();
  return {x: titleRect.left - replyRect.left, y: titleRect.top - replyRect.top};
}

function getMessageDocument(message: Message.message) {
  return (message.media as MessageMedia.messageMediaDocument)?.document as MyDocument;
}

function isRoundDocument(document: MyDocument) {
  return document?.type === 'round' || !!document?.attributes?.some((attribute) => {
    return attribute._ === 'documentAttributeVideo' && attribute.pFlags.round_message;
  });
}

function createPictureBox(layers: HTMLElement[], round?: boolean) {
  const box = createPart(styles.box);
  if(round) {
    box.classList.add(styles.round);
  }

  for(const layer of layers) {
    layer.classList.add(styles.fill);
    box.append(layer);
  }

  return box;
}

type MovableParent = Element & {moveBefore?: (node: Node, child: Node | null) => void};

// moves an element as it is: a video playing goes on playing. Says whether it did; moved the old way, a canvas drawn
// by a worker may show nothing till its frame is put on it again
function moveTo(parent: MovableParent, element: Element, before: Node | null) {
  if(parent.moveBefore) try {
    parent.moveBefore(element, before);
    return true;
  } catch{}

  parent.insertBefore(element, before);
  return false;
}

/**
 * Takes a picture out of its message to fly it: the very element (a sticker, a GIF, the big emoji), so that
 * nothing of it is drawn anew when it is back. Nothing of it plays on the way — what comes into it on the way
 * neither, a sticker or a video loaded late — and it goes on once it is back. An empty element as big as it,
 * unseen, holds its place in the message meanwhile. Where it flies it stays in empty copies of what holds it, up
 * to its bubble, which are neither laid out nor drawn: the rules that style it through them style it there too.
 */
function borrow(element: HTMLElement, into: HTMLElement, bubble: HTMLElement, size: {width: number, height: number}) {
  let placeholder: HTMLElement;
  if(element.style.width && element.style.height) {
    placeholder = shallowCopy(element);
    placeholder.style.boxSizing = 'border-box';
    placeholder.style.width = `${size.width}px`;
    placeholder.style.height = `${size.height}px`;
  } else {
    placeholder = element.cloneNode(true) as HTMLElement;
    dropIdentity(placeholder);
  }

  placeholder.classList.add(styles.hidden);
  element.before(placeholder);

  let holder = into;
  const chain: HTMLElement[] = [];
  for(let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    chain.unshift(ancestor);
    if(ancestor === bubble) {
      break;
    }
  }

  for(const ancestor of chain) {
    const shell = shallowCopy(ancestor);
    shell.classList.add(styles.context);
    holder.insertBefore(shell, holder === into ? into.firstChild : null);
    holder = shell;
  }

  element.classList.add(styles.borrowed);
  moveTo(holder, element, null);
  // a canvas drawn by a worker may lose its frame on a move
  lottieLoader.nudgePresentWithin(element);

  // a video plays by itself: it is not let to till it is back, and is stopped should anything start it (media
  // events do not bubble, but they are caught on their way down)
  const autoplaying = new Set<HTMLVideoElement>();
  const hold = () => {
    animationIntersector.toggleAnimationsUnder(element, true);
    element.querySelectorAll('video').forEach((video) => {
      if(video.autoplay) {
        video.autoplay = false;
        autoplaying.add(video);
      }

      video.pause();
    });
  };
  const stop = (e: Event) => (e.target as HTMLVideoElement).pause();
  const observer = new MutationObserver(hold);
  observer.observe(element, {childList: true, subtree: true});
  element.addEventListener('play', stop, true);
  hold();
  return {
    placeholder,
    giveBack: (): Promise<void> | undefined => {
      observer.disconnect();
      element.removeEventListener('play', stop, true);
      element.classList.remove(styles.borrowed);
      let presented: Promise<void> | undefined;
      if(placeholder.parentElement) {
        if(!moveTo(placeholder.parentElement, element, placeholder)) {
          presented = getPlayer(element)?.ensurePresented();
        }

        lottieLoader.nudgePresentWithin(element);
      }

      placeholder.remove();
      autoplaying.forEach((video) => video.autoplay = true);
      animationIntersector.toggleAnimationsUnder(element, false);
      return presented;
    }
  };
}

function getAround(part: HTMLElement, root: HTMLElement) {
  const around: HTMLElement[] = [];
  for(let element = part; element !== root && element.parentElement; element = element.parentElement) {
    for(const sibling of Array.from(element.parentElement.children)) {
      if(sibling !== element && sibling instanceof HTMLElement) {
        around.push(sibling);
      }
    }
  }

  return around;
}

function getPlayer(element: HTMLElement) {
  const canvas = element.querySelector('canvas');
  return lottieLoader.getAnimation(element) || (canvas?.parentElement ? lottieLoader.getAnimation(canvas.parentElement) : undefined);
}

function showFrame(player: LottiePlayer, frame: number) {
  return new Promise<void>((resolve) => player.onFirstFrame(() => {
    if(player.curFrame === frame) {
      resolve();
      return;
    }

    const onFrame = (frameNo: number) => {
      if(frameNo === frame) {
        player.removeEventListener('enterFrame', onFrame);
        resolve();
      }
    };
    player.addEventListener('enterFrame', onFrame);
    player.curFrame = frame;
    player.requestFrame(frame);
  }));
}

function showTime(video: HTMLVideoElement, time: number) {
  return new Promise<void>((resolve) => {
    const seek = () => {
      video.addEventListener('seeked', () => resolve(), {once: true});
      video.currentTime = time;
    };

    if(video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      seek();
    } else {
      video.addEventListener('loadedmetadata', seek, {once: true});
    }
  });
}

function showMoment(element: HTMLElement, moment: Moment): Promise<unknown> {
  let observer: MutationObserver | undefined;
  const shown = new Promise<void>((resolve) => {
    const show = () => {
      const {frame, time} = moment;
      const player = frame !== undefined ? getPlayer(element) : undefined;
      const video = time !== undefined ? element.querySelector('video') : undefined;
      if(!player && !video && (frame !== undefined || time !== undefined)) {
        return false;
      }

      observer?.disconnect();
      (player && frame !== undefined ? showFrame(player, frame) : video && time !== undefined ? showTime(video, time) : Promise.resolve()).then(resolve);
      return true;
    };

    if(!show()) {
      observer = new MutationObserver(show);
      observer.observe(element, {childList: true, subtree: true});
    }
  });

  return Promise.race([shown, pause(MOMENT_WAIT)]).finally(() => observer?.disconnect());
}

function readOrigin(overlay: Element): Point {
  const rect = overlay.getBoundingClientRect();
  return {x: rect.left, y: rect.top};
}

export abstract class SendFlight {
  public root: HTMLElement;
  public done: boolean;
  public overPanel = false;
  protected target: HTMLElement;
  protected hidden: HTMLElement[] = [];
  protected lateIn: HTMLElement[] = [];
  protected sourceHidden: HTMLElement[] = [];
  protected landFade = 0;
  /**
   * What it carries is laid out at the width it was copied at (a bubble's text): a target laid out anew at another
   * width on the way (a sidebar opened, the window resized) cannot be followed, and the flight is let go
   */
  protected fixedWidth = false;
  protected heightAcross = false;
  protected lateOnLanding = false;
  private lateAnimations: Animation[] = [];
  protected landingReady = true;
  public message: Message.message;
  public claimedMid: number | undefined;
  public startFrame: number | undefined;
  private own: {picture: HTMLElement, bubble: HTMLElement};
  private borrowed: ReturnType<typeof borrow>;
  protected base: Box;
  protected end: Box;
  protected shift: Box = {left: 0, top: 0, right: 0, bottom: 0};
  private animations: Animation[] = [];
  // A later send moves the whole finished shape with the list on its own clock. Bending the original
  // 300 ms flight instead would squeeze this movement into its last frames, or jump once it is over.
  private listMovement: {animation: Animation, from: Point, to: Point};
  private followedEnd: Box;
  public launched = false;
  public bubble: HTMLElement;
  // Keep the origin from when the copy was placed and convert later measurements back to it if the overlay moves.
  protected origin: Point;
  public landed = deferredPromise<void>();
  private arrivedAt: number | undefined;
  private holdTimeout: number;
  private settleTimeout: number;
  private observer: ResizeObserver;

  constructor(
    protected flights: SendFlights,
    public matches: (message: Message.message) => boolean
  ) {
    this.root = createPart(styles.flight);
  }

  public hold() {
    this.origin = this.flights.mount(this);
    this.holdTimeout = window.setTimeout(() => this.abort(true), HOLD_TIMEOUT);
    this.place();
    for(const element of this.sourceHidden) {
      element.classList.add(styles.hidden);
    }
  }

  public launch(bubble: HTMLElement) {
    clearTimeout(this.holdTimeout);
    if(this.done || this.launched) {
      return;
    }

    this.launched = true;
    this.bubble = bubble;
    this.flights.followOthers(this);
    const go = () => {
      bubble?.classList.remove(styles.hidden);
      if(this.done) {
        return;
      }

      try {
        this.start(bubble);
      } catch(err) {
        console.error('send flight', err);
        this.abort();
      }
    };

    const loading = Array.from(bubble?.querySelectorAll<HTMLImageElement>('.attachment img') || [])
    .filter((image) => !image.complete);
    if(loading.length) {
      bubble.classList.add(styles.hidden);
      Promise.race([Promise.all(loading.map((image) => image.decode().catch(noop))), pause(IMAGES_WAIT)]).then(go);
    } else {
      go();
    }
  }

  private start(bubble: HTMLElement) {
    const rect = bubble?.isConnected ? this.prepare(bubble) : undefined;
    if(!rect?.width || rect.height > this.flights.host.viewportHeight()) {
      this.abort(true);
      return;
    }

    this.base = this.end = this.sinceHeld(atEnd(rect, this.flights.host.scrollToEnd()));

    this.build();
    for(const element of this.hidden) {
      element.classList.add(styles.hidden);
    }

    this.lateAnimations = this.lateIn.map((element) => {
      const animation = element.animate([{opacity: 0}, {opacity: 1}], {
        duration: REST_IN,
        delay: this.lateOnLanding ? 0 : REST_IN_DELAY,
        fill: 'backwards'
      });
      if(this.lateOnLanding) {
        animation.pause();
      }

      return animation;
    });

    this.animate();
    this.watch();
    this.settleTimeout = window.setTimeout(this.settle, DURATION);
  }

  protected sinceHeld(box: Box) {
    const now = readOrigin(this.root.parentElement!);
    const x = this.origin.x - now.x, y = this.origin.y - now.y;
    return moveBox(box, {left: x, right: x, top: y, bottom: y});
  }

  protected getSource(box: Box) {
    return moveBox(box, this.shift);
  }

  private getElapsed() {
    return (this.animations[0]?.currentTime as number) || 0;
  }

  /**
   * The way to the compositor. It starts with the next frame: that frame shows where the way starts, whenever
   * the page gets to draw it, and the way is timed from then — a way waiting for the compositor to start it
   * would wait again each time it is planned anew. Planned again, the same animations get new keyframes and
   * go on on their clock, from where they are.
   */
  protected animate() {
    const tracks = this.getTracks();
    if(this.animations.length === tracks.length) {
      tracks.forEach(({keyframes}, index) => (this.animations[index].effect as KeyframeEffect).setKeyframes(keyframes));
      return;
    }

    const animations = this.animations = tracks.map(({element, keyframes, easing}) => {
      return element.animate(keyframes, {duration: DURATION, easing, fill: 'forwards'});
    });
    startOnNextFrame(animations);
  }

  private watch() {
    this.observer = new ResizeObserver(() => this.follow());
    for(const element of [this.target, ...this.flights.host.observed()]) {
      this.observer.observe(element, {box: 'border-box'});
    }
  }

  private follow() {
    this.measureFollow()?.();
  }

  public measureFollow(newMessage = false): (() => void) | undefined {
    if(this.done || !this.target) {
      return;
    }

    if(!this.target.isConnected) {
      return () => this.abort(true);
    }

    const now = this.sinceHeld(atEnd(this.target.getBoundingClientRect(), this.flights.host.scrollToEnd()));
    const end = this.getLanding();
    const delta: Box = {
      left: now.left - end.left,
      top: now.top - end.top,
      right: now.right - end.right,
      bottom: now.bottom - end.bottom
    };
    if(Object.values(delta).every((value) => Math.abs(value) < .5)) {
      return;
    }

    const sameSize = Math.abs(boxWidth(now) - boxWidth(end)) < .5 && Math.abs(boxHeight(now) - boxHeight(end)) < .5;
    if(
      this.fixedWidth && Math.abs(boxWidth(now) - boxWidth(this.base)) >= .5 ||
      (newMessage || this.listMovement) && !sameSize
    ) {
      return () => this.abort(true);
    }

    // A move while the way still goes is this send's own (the composer shrinking under the copy): the way bends
    // to it and still comes on time. One a later send makes, or one the way is too far on to bend to, goes with
    // the list on its own clock - the list may resize before the next flight launches, and a finished flight's
    // keyframes are not moved to the new end either.
    const t = clamp01(this.getElapsed() / DURATION);
    const canBend = (progress: number, ...moves: number[]) => progress < BEND_UNTIL || moves.every((move) => Math.abs(move) < .5);
    const withList = sameSize && (
      newMessage ||
      !!this.listMovement ||
      !canBend(EASE_X(t), delta.left, delta.right) ||
      !canBend(EASE_Y(t), delta.top, delta.bottom)
    );

    return () => {
      if(withList) {
        const movement = this.listMovement;
        const progress = movement?.animation.effect?.getComputedTiming().progress || 0;
        const from = movement ? {
          x: lerp(movement.from.x, movement.to.x, progress),
          y: lerp(movement.from.y, movement.to.y, progress)
        } : {x: 0, y: 0};
        const to = {x: now.left - this.end.left, y: now.top - this.end.top};
        const animation = this.root.animate([
          {transform: translate(from.x, from.y)},
          {transform: translate(to.x, to.y)}
        ], {duration: DURATION, easing: EASING_Y, fill: 'forwards'});
        movement?.animation.cancel();
        this.listMovement = {animation, from, to};
        this.followedEnd = now;
        this.arrivedAt = undefined;
        this.followLanding(now);
        return;
      }

      const back = (progress: number) => progress >= BEND_UNTIL ? 0 : progress / (1 - progress);
      const x = back(EASE_X(t)), y = back(EASE_Y(t));
      const height = this.heightAcross ? x : y;
      const middleDelta = (delta.top + delta.bottom) / 2, heightDelta = delta.bottom - delta.top;
      this.shift = moveBox(this.shift, {
        left: -delta.left * x,
        right: -delta.right * x,
        top: -middleDelta * y + heightDelta * height / 2,
        bottom: -middleDelta * y - heightDelta * height / 2
      });
      this.end = now;
      this.followLanding(now);
      this.animate();
    };
  }

  protected followLanding(end: Box) {}

  protected getLanding() {
    return this.followedEnd || this.end;
  }

  public followGradient() {}

  private settle = () => {
    if(this.done) {
      return;
    }

    const elapsed = Math.min(this.getElapsed(), (this.listMovement?.animation.currentTime as number) ?? DURATION);
    if(elapsed < DURATION) {
      this.settleTimeout = window.setTimeout(this.settle, DURATION - elapsed);
      return;
    }

    this.arrivedAt ??= performance.now();
    if(!this.target.isConnected) {
      this.abort(true);
    } else if(
      (Math.abs(this.flights.host.scrollToEnd()) < .5 && this.landingReady) ||
      performance.now() - this.arrivedAt > SETTLE_TIMEOUT
    ) {
      this.land();
    } else {
      getAppWindow().requestAnimationFrame(this.settle);
    }
  };

  public land() {
    const presented = this.finish();
    if(presented) {
      this.cover();
      presented.then(() => this.leave(this.landFade));
    } else {
      this.leave(this.landFade);
    }

    if(this.lateOnLanding) {
      this.lateAnimations.forEach((animation) => animation.play());
    }
  }

  public abort(fade?: boolean) {
    if(this.done) {
      return;
    }

    clearTimeout(this.holdTimeout);
    this.lateAnimations.forEach((animation) => animation.cancel());
    this.finish();
    this.leave(fade ? ABORT_FADE : 0);
  }

  public cancel() {
    this.abort();
    this.leave(0);
  }

  private finish() {
    this.done = true;
    clearTimeout(this.settleTimeout);
    this.observer?.disconnect();
    for(const element of [this.bubble, ...this.hidden, ...this.sourceHidden].filter(Boolean)) {
      element.classList.remove(styles.hidden);
    }

    this.hidden = this.sourceHidden = [];
    const presented = this.borrowed?.giveBack();
    this.restore();
    this.flights.forget(this);
    this.landed.resolve();
    return presented;
  }

  protected restore() {}

  protected cover() {}

  protected flyOwn(picture: HTMLElement, bubble: HTMLElement, wrappers: HTMLElement[] = []) {
    this.own = {picture, bubble};
    this.landFade = 0;
    this.lateOnLanding = true;
    this.lateIn.push(...wrappers.flatMap((wrapper) => getAround(picture, wrapper)));
  }

  protected takeOwn(into: HTMLElement) {
    if(!this.own) {
      return;
    }

    const {picture, bubble} = this.own;
    this.borrowed = borrow(picture, into, bubble, {width: boxWidth(this.base), height: boxHeight(this.base)});
    this.target = this.borrowed.placeholder;
    return picture;
  }

  private leave(fade: number) {
    const {root} = this;
    if(!fade || !root.isConnected) {
      root.remove();
      this.flights.forget(this);
      return;
    }

    root.animate([{opacity: 1}, {opacity: 0}], {duration: fade, fill: 'forwards'})
    .finished.catch(() => {}).finally(() => {
      root.remove();
      this.flights.forget(this);
    });
  }

  protected abstract place(): void;
  protected abstract prepare(bubble: HTMLElement): DOMRect | undefined;
  protected abstract build(): void;
  protected abstract getTracks(): Track[];
}

type BubbleParts = ShapeParts & {
  clipStart: Axes,
  clipEnd: Axes,
  bubble: Axes,
  field: Axes,
  panelReply?: Axes
};

class TextFlight extends SendFlight {
  private field: Box;
  private fieldText: Box;
  private fieldGlyphs: Glyphs | undefined;
  private fieldCopy: HTMLElement;
  private fieldEmoji: FieldEmoji[];
  private fieldClipped: boolean;

  private contentOffset: Point;
  private contentFrom: Point;
  private keepFieldText: boolean;
  private background: BubbleBackground;
  private gradient: OutgoingMessageGradientPlace | undefined;
  private fill: HTMLElement;
  private shapeObserver: MutationObserver;
  private tail: HTMLElement | undefined;
  private tailOffset: TailOffset | undefined;
  private bubbleCopy: HTMLElement;
  private clipSize: Point;
  private status: HTMLElement | null | undefined;
  private statusAtEnd: boolean;
  private messageStatus: HTMLElement;
  private statusObserver: MutationObserver;
  private panelReply: HTMLElement;
  private panelReplyFrom: Box;
  private panelTitleOffset: Point;
  private bubbleReply: HTMLElement | null | undefined;
  private bubbleReplyOffset: Point;
  private bubbleTitleOffset: Point;
  private emoji: HTMLElement;
  private emojiFrom: Box;
  private parts: BubbleParts;

  constructor(flights: SendFlights, options: {field: HTMLElement, input: HTMLElement, reply?: HTMLElement}) {
    super(flights, (message) => {
      return !message.fwd_from && (
        !message.media ||
        message.media._ === 'messageMediaWebPage' ||
        message.media._ === 'messageMediaDice'
      );
    });

    const {field, input} = options;
    this.field = toBox(field.getBoundingClientRect());
    this.fieldText = toBox(input.getBoundingClientRect());
    this.fieldGlyphs = getGlyphs(input);

    const fieldCopy = this.fieldCopy = createPart(styles.window);
    fieldCopy.style.width = `${boxWidth(this.fieldText)}px`;
    fieldCopy.style.height = `${boxHeight(this.fieldText)}px`;
    const copy = copyElement(input);
    const style = getComputedStyle(input);
    copy.removeAttribute('style');
    copy.classList.add(styles.fieldText);
    for(const property of [
      'font', 'line-height', 'color', 'letter-spacing', 'text-align', 'direction', 'white-space',
      'word-break', 'overflow-wrap', 'padding'
    ]) {
      copy.style.setProperty(property, style.getPropertyValue(property));
    }
    copy.style.width = `${input.clientWidth}px`;
    copy.style.top = `${-input.scrollTop}px`;
    keepContext(input, copy, flights.host.container());
    this.fieldEmoji = getFieldEmoji(input);
    this.fieldClipped = input.scrollHeight > input.clientHeight + 1;
    const copyFrom = {
      x: this.fieldText.left + input.clientLeft,
      y: this.fieldText.top + input.clientTop - input.scrollTop
    };
    this.fieldEmoji.forEach(({picture, box}) => putEmoji(copy, picture, box, copyFrom));
    fieldCopy.append(copy);
    this.root.append(fieldCopy);

    const panelReply = options.reply?.querySelector<HTMLElement>('.reply');
    if(panelReply && isVisible(panelReply)) {
      this.panelReplyFrom = toBox(panelReply.getBoundingClientRect());
      this.panelTitleOffset = getTitleOffset(panelReply);
      const replyCopy = this.panelReply = copyElement(panelReply);
      replyCopy.classList.add(styles.quote);
      replyCopy.style.width = `${boxWidth(this.panelReplyFrom)}px`;
      replyCopy.style.height = `${boxHeight(this.panelReplyFrom)}px`;
      keepContext(panelReply, replyCopy, flights.host.container());
      this.root.append(replyCopy);
      this.sourceHidden.push(panelReply);
    }
  }

  protected place() {
    const {origin} = this;
    this.fieldCopy.style.transform = translate(this.fieldText.left - origin.x, this.fieldText.top - origin.y);
    if(this.panelReply) {
      this.panelReply.style.transform = translate(this.panelReplyFrom.left - origin.x, this.panelReplyFrom.top - origin.y);
    }

    const copy = this.fieldCopy.firstElementChild as HTMLElement;
    const glyphs = this.fieldGlyphs;
    // Align the copied glyphs after the browser lays them out so the send keypress avoids a synchronous layout.
    const observer = new ResizeObserver(() => {
      observer.disconnect();
      if(!this.done && !this.launched && glyphs) {
        const copied = getGlyphs(copy);
        if(copied) {
          copy.style.left = `${glyphs.first.left - copied.first.left}px`;
          copy.style.top = `${parseFloat(copy.style.top) + glyphs.first.top - copied.first.top}px`;
        }
      }
    });
    observer.observe(copy);
  }

  protected prepare(bubble: HTMLElement) {
    const content = bubble.querySelector<HTMLElement>('.bubble-content');
    if(!content) {
      return;
    }

    const wrapper = bubble.querySelector<HTMLElement>('.bubble-content-wrapper') || content;
    const contentStyle = getComputedStyle(content);
    const contentRect = content.getBoundingClientRect();
    const background = getBubbleBackground(content, contentStyle, contentRect);
    if(!hasBackground(background.color)) {
      return this.prepareEmoji(bubble, wrapper);
    }

    this.hidden.push(wrapper);
    const bubbleRect = bubble.getBoundingClientRect();
    this.target = content;
    this.fixedWidth = true;
    this.contentOffset = {x: contentRect.left - bubbleRect.left, y: contentRect.top - bubbleRect.top};

    const textRoot = bubble.querySelector('[data-message-text-source]') || bubble.querySelector('.message');
    const bubbleGlyphs = getGlyphs(textRoot, '.time, .reply, .webpage, .name');
    const fieldGlyphs = this.fieldGlyphs;
    if(textRoot && bubbleGlyphs && fieldGlyphs) {
      this.contentFrom = {
        x: fieldGlyphs.first.left - (bubbleGlyphs.first.left - contentRect.left),
        y: fieldGlyphs.first.top - (bubbleGlyphs.first.top - contentRect.top)
      };

      // laid out alike and of one colour, the two texts are one on the other all the way: the field's flies,
      // as the bubble's would, and the bubble's is not drawn over it a second time. Not with a spoiler, which
      // the field shows and the bubble hides, nor from a field scrolled, which showed only a part of it
      this.keepFieldText = !this.fieldClipped &&
        textRoot.matches('[data-message-text-source]') &&
        !textRoot.querySelector('.spoiler-text') &&
        fieldGlyphs.text === bubbleGlyphs.text &&
        fieldGlyphs.color === bubbleGlyphs.color &&
        Math.abs((fieldGlyphs.last.left - fieldGlyphs.first.left) - (bubbleGlyphs.last.left - bubbleGlyphs.first.left)) < 1 &&
        Math.abs((fieldGlyphs.last.top - fieldGlyphs.first.top) - (bubbleGlyphs.last.top - bubbleGlyphs.first.top)) < 1;
    } else {
      const textRect = (textRoot || content).getBoundingClientRect();
      this.contentFrom = {
        x: this.fieldText.left - (textRect.left - contentRect.left),
        y: this.fieldText.top - (textRect.top - contentRect.top)
      };
    }

    this.background = background;
    const gradient = readOutgoingMessageGradient(content);
    this.gradient = gradient && {picture: gradient.picture, frame: this.sinceHeld(toBox(gradient.frame))};
    const tail = copyTail(content, contentRect);
    this.tail = tail?.element;
    this.tailOffset = tail?.offset;

    const bubbleCopy = this.bubbleCopy = copyElement(bubble);
    bubbleCopy.classList.add(styles.bubble);
    bubbleCopy.style.width = `${bubbleRect.width}px`;
    const container = this.flights.host.container();
    keepContext(bubble, bubbleCopy, container);
    bubbleCopy.querySelector('.bubble-content')?.classList.add(styles.bubbleContent);
    if(this.keepFieldText) {
      const copiedTextRoot = bubbleCopy.querySelector<HTMLElement>('[data-message-text-source]');
      if(copiedTextRoot) copiedTextRoot.style.visibility = 'hidden';
    } else if(textRoot && this.fieldEmoji.length && bubble.querySelector('custom-emoji-renderer-element > canvas[data-offscreen]')) {
      const pictures = new Map<string, HTMLCanvasElement[]>();
      this.fieldEmoji.forEach(({docId, picture}) => {
        if(!docId) return;
        let queue = pictures.get(docId);
        if(!queue) pictures.set(docId, queue = []);
        queue.push(picture);
      });
      const bubbleFrom = {x: bubbleRect.left, y: bubbleRect.top};
      textRoot.querySelectorAll<HTMLElement>('custom-emoji-element').forEach((element) => {
        const docId = element.dataset.docId;
        const picture = docId ? pictures.get(docId)?.shift() : undefined;
        if(picture) {
          putEmoji(bubbleCopy, picture, toBox(element.getBoundingClientRect()), bubbleFrom);
        }
      });
    }

    const time = content.querySelector<HTMLElement>('.time-inner');
    if(time && isVisible(time)) {
      const timeRect = time.getBoundingClientRect();
      this.status = bubbleCopy.querySelector<HTMLElement>('.time-inner');
      this.statusAtEnd = timeRect.left + timeRect.width / 2 > contentRect.left + contentRect.width / 2;
      this.messageStatus = time;
    }

    const reply = this.panelReply && content.querySelector('.reply');
    if(reply && isVisible(reply)) {
      const replyRect = reply.getBoundingClientRect();
      this.bubbleReply = bubbleCopy.querySelector<HTMLElement>('.reply');
      this.bubbleReplyOffset = {x: replyRect.left - contentRect.left, y: replyRect.top - contentRect.top};
      this.bubbleTitleOffset = getTitleOffset(reply);
    }

    const {width, height} = container.getBoundingClientRect();
    this.clipSize = {x: width, y: height};
    return contentRect;
  }

  private prepareEmoji(bubble: HTMLElement, wrapper: HTMLElement) {
    const media = bubble.querySelector<HTMLElement>('.attachment');
    const glyphs = this.fieldGlyphs;
    const boxes: Box[] = [...(glyphs ? [glyphs.first, glyphs.last] : []), ...this.fieldEmoji.map(({box}) => box)];
    if(!media || !boxes.length) {
      return;
    }

    // the message's own emoji fly, held still on the way, on their own frame: a custom emoji's player is shared by
    // every one of its kind and size on the screen, so it is not set to the field's
    this.flyOwn(media, bubble, wrapper !== media ? [wrapper] : []);
    this.heightAcross = true;
    const rect = toBox(media.getBoundingClientRect());
    const from = boxAround(boxes);
    const emoji = Array.from(media.querySelectorAll('.emoji, custom-emoji-element'), (element) => element.getBoundingClientRect());
    const to = emoji.length ? boxAround(emoji) : rect;
    const scale = boxHeight(from) / (boxHeight(to) || 1);
    const x = centerX(from) - centerX(to) * scale, y = centerY(from) - centerY(to) * scale;
    this.emojiFrom = {left: x + rect.left * scale, top: y + rect.top * scale, right: x + rect.right * scale, bottom: y + rect.bottom * scale};
    this.emoji = createPictureBox([]);
    this.target = media;
    return media.getBoundingClientRect();
  }

  protected build() {
    const {origin} = this;
    this.fieldCopy.style.transform = '';
    if(this.emoji) {
      const wrapper = createPart();
      wrapper.append(this.emoji);
      layOut(this.emoji, fromOrigin(snapBox(this.base), origin));

      const fieldWrapper = createPart();
      fieldWrapper.append(this.fieldCopy);
      this.fieldCopy.style.left = `${this.fieldText.left - origin.x}px`;
      this.fieldCopy.style.top = `${this.fieldText.top - origin.y}px`;
      const middle = {x: centerX(this.emojiFrom) - this.fieldText.left, y: centerY(this.emojiFrom) - this.fieldText.top};
      this.fieldCopy.style.transformOrigin = `${middle.x}px ${middle.y}px`;
      this.root.append(wrapper, fieldWrapper);
      this.takeOwn(this.emoji);
      return;
    }

    const field = createAxes(this.fieldCopy);
    this.paint(this.end);
    const {background, bands, corners, tail} = createShapeParts(this.background, this.tail);
    this.fill = background;

    const [clipStart, clipEnd] = [0, 1].map(() => {
      const clip = createPart(bubbleShapeStyles.clip);
      clip.style.width = `${this.clipSize.x}px`;
      clip.style.height = `${this.clipSize.y}px`;
      return createAxes(clip);
    });
    const bubble = createAxes(this.bubbleCopy);
    let panelReply: Axes | undefined;
    if(this.panelReply) {
      this.panelReply.style.transform = '';
      panelReply = createAxes(this.panelReply);
    }

    clipEnd.part.append(bubble.across, field.across);
    if(panelReply) {
      clipEnd.part.append(panelReply.across);
    }
    clipStart.part.append(clipEnd.across);
    this.root.append(background, clipStart.across);
    this.parts = {background, bands, corners, tail, clipStart, clipEnd, bubble, field, panelReply};
    if(this.gradient) {
      this.paintGradient(this.end);
    }

    this.followStatus();
    this.followShape();
  }

  private paint(end: Box) {
    if(!this.gradient) {
      return;
    }

    this.background.color = getOutgoingMessageGradientColorAt(this.gradient, end);
    if(this.fill) {
      this.fill.style.color = this.background.color;
      this.paintGradient(end);
    }
  }

  private paintGradient(end: Box) {
    if(!this.gradient) {
      return;
    }

    const {origin} = this;
    paintShapeGradient(this.parts, this.gradient, this.getPlaces(true), {
      x: origin.x + end.left - this.end.left,
      y: origin.y + end.top - this.end.top
    });
  }

  protected followLanding(end: Box) {
    this.paint(end);
  }

  // * the copy lands in the colour of the phase the gradient moves on to, as the bubbles around it come to it. The move
  // * starts with the scroll the copy flies with, while its background is still coming in (`BACKGROUND_IN`): changed at
  // * once, the colour is not seen changing, and nothing of the copy is restyled on every frame for it
  public followGradient() {
    if(!this.gradient) {
      return;
    }

    const gradient = readOutgoingMessageGradient(this.target);
    if(!gradient || gradient.picture === this.gradient.picture) {
      return;
    }

    this.gradient = {...this.gradient, picture: gradient.picture};
    this.paint(this.getLanding());
  }

  private followShape() {
    const bubble = this.bubble;
    const isGrouping = (classes: string) => ['is-group-first', 'is-group-last'].map((name) => classes.split(' ').includes(name)).join();
    this.shapeObserver = new MutationObserver((mutations) => {
      if(this.done || !mutations.some(({oldValue}) => isGrouping(oldValue || '') !== isGrouping(bubble.className))) {
        return;
      }

      const content = this.target;
      const radii = this.background.radii = getRadii(getComputedStyle(content), content.getBoundingClientRect());
      setShapeRadii(this.parts.corners, radii);
      if(this.gradient) {
        this.paintGradient(this.getLanding());
      }
      const bubbleTail = content.querySelector('.bubble-tail');
      this.parts.tail?.across.classList.toggle(styles.hidden, !(bubbleTail && isVisible(bubbleTail)));
      this.animate();
    });
    this.shapeObserver.observe(bubble, {attributes: true, attributeFilter: ['class'], attributeOldValue: true});
  }

  private followStatus() {
    const icon = this.status?.querySelector<HTMLElement>(':scope > .time-sending-status');
    if(!icon) {
      return;
    }

    settleSendingStatusIconCopy(icon);
    this.statusObserver = new MutationObserver(() => {
      const messageIcon = this.messageStatus.querySelector<HTMLElement>(':scope > .time-sending-status');
      const state = messageIcon && getSendingStatusIconState(messageIcon);
      if(state) {
        setSendingStatusIconState(icon, state);
      }
    });
    this.statusObserver.observe(this.messageStatus, {subtree: true, childList: true, attributes: true, attributeFilter: ['class']});
  }

  protected restore() {
    this.statusObserver?.disconnect();
    this.shapeObserver?.disconnect();
  }

  private getPlaces(atEnd: boolean) {
    const {origin} = this;
    const progress = +atEnd;
    const page = snapBox(lerpBox(this.getSource(this.field), this.end, progress));
    const {box, shape, tail} = getShapePlaces(page, origin, this.background.radii, this.tailOffset);
    const content = {
      x: lerp(this.contentFrom.x + this.shift.left, this.end.left, progress) - origin.x,
      y: lerp(this.contentFrom.y + this.shift.top, this.end.top, progress) - origin.y
    };
    const clip = {x: box.right - this.clipSize.x, y: box.bottom - this.clipSize.y};
    const replyFrom = this.panelReplyFrom;
    const titleFrom = replyFrom && {x: replyFrom.left + this.panelTitleOffset.x, y: replyFrom.top + this.panelTitleOffset.y};
    const titleTo = this.bubbleReplyOffset ? {
      x: this.end.left + this.bubbleReplyOffset.x + this.bubbleTitleOffset.x,
      y: this.end.top + this.bubbleReplyOffset.y + this.bubbleTitleOffset.y
    } : titleFrom;
    const title = titleFrom && {
      x: lerp(titleFrom.x + this.shift.left, titleTo.x, progress) - origin.x,
      y: lerp(titleFrom.y + this.shift.top, titleTo.y, progress) - origin.y
    };

    return {
      box,
      shape,
      tail,
      clipStart: {x: box.left, y: box.top},
      clipEnd: {x: clip.x - box.left, y: clip.y - box.top},
      bubble: {x: content.x - this.contentOffset.x - clip.x, y: content.y - this.contentOffset.y - clip.y},
      field: {
        x: this.fieldText.left - this.contentFrom.x + content.x - clip.x,
        y: this.fieldText.top - this.contentFrom.y + content.y - clip.y
      },
      status: {x: (this.statusAtEnd ? box.right : box.left) - content.x, y: box.bottom - content.y},
      panelReply: title && {x: title.x - this.panelTitleOffset.x - clip.x, y: title.y - this.panelTitleOffset.y - clip.y},
      bubbleReply: title && this.bubbleReplyOffset && {
        x: title.x - this.bubbleTitleOffset.x - (content.x + this.bubbleReplyOffset.x),
        y: title.y - this.bubbleTitleOffset.y - (content.y + this.bubbleReplyOffset.y)
      }
    };
  }

  protected getTracks() {
    return this.emoji ? this.getEmojiTracks() : this.getBubbleTracks();
  }

  private getBubbleTracks() {
    const {parts} = this;
    const from = this.getPlaces(false), to = this.getPlaces(true);
    const backgroundIn: [number, number][] = [[0, 0], [1, BACKGROUND_IN], [1, DURATION]];
    const tracks = [
      fade(parts.background, ...backgroundIn),
      ...getShapeTracks(flightTracks, parts as ShapeParts, from, to),
      ...move(parts.clipStart, from.clipStart, to.clipStart),
      ...move(parts.clipEnd, from.clipEnd, to.clipEnd),
      ...move(parts.bubble, from.bubble, to.bubble),
      ...move(parts.field, from.field, to.field)
    ];

    if(this.keepFieldText) {
      tracks.push(fade(this.bubbleCopy, ...backgroundIn));
    } else {
      tracks.push(
        fade(this.bubbleCopy, [0, 0], [1, TEXT_IN], [1, DURATION]),
        fade(this.fieldCopy, [1, 0], [0, TEXT_OUT], [0, DURATION])
      );
    }

    if(this.status) {
      const offset = (places: typeof from) => ({x: places.status.x - to.status.x, y: places.status.y - to.status.y});
      tracks.push(
        ...shift(this.status, offset(from), offset(to)),
        fade(this.status, [0, 0], [1, STATUS_IN], [1, DURATION])
      );
    }

    if(parts.panelReply) {
      tracks.push(
        ...move(parts.panelReply, from.panelReply, to.panelReply),
        fade(this.panelReply, [1, 0], [0, REPLY_OUT], [0, DURATION])
      );
    }

    if(this.bubbleReply && from.bubbleReply) {
      tracks.push(
        ...shift(this.bubbleReply, from.bubbleReply, to.bubbleReply),
        fade(this.bubbleReply, [0, 0], [1, REPLY_IN], [1, DURATION])
      );
    }

    return tracks;
  }

  private getEmojiTracks() {
    const emoji = this.emoji;
    const from = this.getSource(this.emojiFrom), to = this.end;
    const fieldAcross = (box: Box) => {
      return `translateX(${centerX(box) - centerX(this.emojiFrom)}px) scale(${boxWidth(box) / boxWidth(this.emojiFrom)})`;
    };
    const fieldUp = (box: Box) => `translateY(${centerY(box) - centerY(this.emojiFrom)}px)`;
    return [
      ...grow(emoji.parentElement!, emoji, this.base, from, to),
      fade(emoji, [0, 0], [1, BACKGROUND_IN], [1, DURATION]),
      across(this.fieldCopy, fieldAcross(from), fieldAcross(to)),
      up(this.fieldCopy.parentElement!, fieldUp(from), fieldUp(to)),
      fade(this.fieldCopy, [1, 0], [0, EMOJI_TEXT_OUT], [0, DURATION]),
      ...(this.panelReply ? [fade(this.panelReply, [1, 0], [0, REPLY_OUT], [0, DURATION])] : [])
    ];
  }
}

class BoxFlight extends SendFlight {
  private box: HTMLElement;
  private layers: Layer[];
  private radii: string[];

  constructor(flights: SendFlights, private options: {
    matches: SendFlight['matches'],
    from: Box,
    layers: Layer[],
    round?: boolean,
    findTarget: (bubble: HTMLElement) => FlightTarget | null | undefined,
    moment?: Moment,
    sourceHidden?: HTMLElement[],
    overPanel?: boolean
  }) {
    super(flights, options.matches);
    this.overPanel = !!options.overPanel;
    this.sourceHidden.push(...(options.sourceHidden || []));
    this.landFade = LAND_FADE;
    this.heightAcross = true;
    this.startFrame = options.moment?.frame;
    this.layers = [...options.layers];
    this.box = createPictureBox(this.layers.map((layer) => layer.element), options.round);
    this.root.append(this.box);
  }

  protected place() {
    layOut(this.box, fromOrigin(this.options.from, this.origin));
  }

  protected prepare(bubble: HTMLElement) {
    const found = this.options.findTarget(bubble);
    if(!found?.target || !isVisible(found.target)) {
      return;
    }

    this.target = found.target;
    if(this.options.moment) {
      this.flyOwn(found.target, bubble, found.lateIn);
    } else {
      this.hidden.push(...found.hidden);
      this.lateIn.push(...(found.lateIn || []));
    }

    if(!this.options.round) {
      const style = getComputedStyle(found.target);
      this.radii = [style.borderStartStartRadius, style.borderStartEndRadius, style.borderEndStartRadius, style.borderEndEndRadius];
    }

    return found.target.getBoundingClientRect();
  }

  protected build() {
    const {box} = this;
    for(const layer of this.layers) {
      if(!layer.element.parentElement) {
        layer.element.classList.add(styles.fill);
        box.append(layer.element);
      }
    }

    if(this.radii) {
      [box.style.borderStartStartRadius, box.style.borderStartEndRadius, box.style.borderEndStartRadius, box.style.borderEndEndRadius] = this.radii;
    }

    const wrapper = createPart();
    wrapper.append(box);
    layOut(box, fromOrigin(snapBox(this.base), this.origin));
    this.root.append(wrapper);

    const own = this.takeOwn(box);
    if(own && this.options.moment) {
      this.landingReady = false;
      showMoment(own, this.options.moment).then(() => Promise.all(this.options.layers.map(({element}) => {
        return element.animate([{opacity: 1}, {opacity: 0}], {duration: SNAPSHOT_OUT, fill: 'forwards'}).finished;
      }))).catch(noop).finally(() => {
        this.landingReady = true;
      });
    }
  }

  protected getTracks() {
    return grow(this.box.parentElement!, this.box, this.base, this.getSource(this.options.from), this.end);
  }

  protected cover() {
    for(const {element} of this.options.layers) {
      element.getAnimations().forEach((animation) => animation.cancel());
    }
  }
}

const findMediaTarget = (selector: string) => (bubble: HTMLElement): FlightTarget | null => {
  const target = bubble.querySelector<HTMLElement>(selector);
  const wrapper = bubble.querySelector<HTMLElement>('.bubble-content-wrapper');
  return target && {
    target,
    hidden: [target],
    lateIn: wrapper && wrapper !== target ? [wrapper] : []
  };
};

export default class SendFlights {
  private overlays: {[parent in 'container' | 'composer']?: HTMLElement} = {};
  private holding: SendFlight[] = [];
  private shown: Set<SendFlight> = new Set();

  constructor(public host: SendFlightsHost) {}

  public canCapture() {
    const container = this.host.container();
    return liteMode.isAvailable('motion') &&
      !!container?.isConnected &&
      container.ownerDocument.visibilityState === 'visible' &&
      this.host.canFly();
  }

  public captureText(options: {field: HTMLElement, input: HTMLElement, reply?: HTMLElement}) {
    this.capture(() => isVisible(options.input) && new TextFlight(this, options));
  }

  public captureDocument({target, document}: {target: HTMLElement, document: MyDocument}) {
    this.capture(() => {
      const snapshot = isVisible(target) && snapshotMedia(target);
      return snapshot && this.isOverChat(snapshot.rect) && new BoxFlight(this, {
        matches: (message) => getMessageDocument(message)?.id === document.id,
        from: snapshot.picture,
        layers: [{element: snapshot.canvas}],
        findTarget: findMediaTarget('.attachment'),
        moment: snapshot.moment,
        overPanel: true
      });
    });
  }

  public captureRound({circle, video}: {circle: HTMLElement, video: HTMLVideoElement}) {
    this.capture(() => {
      const snapshot = isVisible(circle) && snapshotMedia(video);
      if(!snapshot) {
        return;
      }

      snapshot.canvas.style.objectFit = 'cover';
      return new BoxFlight(this, {
        matches: (message) => isRoundDocument(getMessageDocument(message)),
        from: toBox(circle.getBoundingClientRect()),
        layers: [{element: snapshot.canvas}],
        round: true,
        findTarget: findMediaTarget('.media-round'),
        sourceHidden: [circle]
      });
    });
  }

  // a copy that cannot be made is no reason for its message not to go: a capture never throws
  private capture(build: () => SendFlight | false | void) {
    if(!this.canCapture()) {
      return;
    }

    let flight: SendFlight | undefined;
    try {
      flight = build() || undefined;
      flight?.hold();
    } catch(err) {
      console.error('send flight', err);
      flight?.abort();
    }
  }

  public claim(message: Message) {
    if(message?._ !== 'message' || !message.pFlags.is_outgoing || !this.holding.length) {
      return;
    }

    const index = this.holding.findIndex((flight) => flight.matches(message));
    const flight = index === -1 ? undefined : this.holding.splice(index, 1)[0];
    if(flight) {
      flight.message = message;
      flight.claimedMid = message.mid;
    }

    return flight;
  }

  // Keep matching the original temporary id after rekeying because a bubble still being drawn can use it.
  private isOf(flight: SendFlight, mid: number | undefined, peerId?: PeerId) {
    return mid !== undefined &&
      !!flight.message &&
      (flight.message.mid === mid || flight.claimedMid === mid) &&
      (peerId === undefined || flight.message.peerId === peerId);
  }

  public rekey(tempMessage: {mid?: number, peerId?: PeerId}, message: Message) {
    if(message?._ !== 'message') {
      return;
    }

    for(const flight of this.shown) {
      if(this.isOf(flight, tempMessage.mid, tempMessage.peerId)) {
        flight.message = message;
      }
    }
  }

  public getFlight(message: {mid?: number, peerId?: PeerId}) {
    for(const flight of this.shown) {
      if(this.isOf(flight, message.mid, message.peerId) && !flight.launched) {
        return flight;
      }
    }
  }

  /**
   * When what flies into this bubble is over (landed, or let go), or nothing when nothing does: till then what is
   * in the bubble may be away in the flight, or stood in for
   */
  public whenLanded(bubble: HTMLElement) {
    const mid = bubble.dataset.mid !== undefined ? +bubble.dataset.mid : undefined;
    for(const flight of this.shown) {
      if(!flight.done && (flight.bubble ? flight.bubble === bubble : this.isOf(flight, mid))) {
        return flight.landed;
      }
    }
  }

  /** A new bubble can move older ones without resizing any observed box (a short, bottom-aligned list). */
  public followOthers(launched: SendFlight) {
    const updates = Array.from(this.shown)
    .filter((flight) => flight !== launched && flight.launched && !flight.done)
    .map((flight) => flight.measureFollow(true));
    updates.forEach((update) => update?.());
  }

  public followGradient() {
    for(const flight of this.shown) {
      if(flight.launched && !flight.done) {
        flight.followGradient();
      }
    }
  }

  public abortAll() {
    for(const flight of [...this.shown]) {
      flight.cancel();
    }
  }

  public mount(flight: SendFlight) {
    this.holding.push(flight);
    this.shown.add(flight);
    const overlay = this.getOverlay(flight);
    // read before the copy is put in, while nothing is to be laid out
    const origin = readOrigin(overlay);
    overlay.append(flight.root);
    return origin;
  }

  public forget(flight: SendFlight) {
    const index = this.holding.indexOf(flight);
    if(index !== -1) {
      this.holding.splice(index, 1);
    }

    if(!flight.root.isConnected) {
      this.shown.delete(flight);
    }
  }

  private isOverChat(rect: Box) {
    const container = this.host.container().getBoundingClientRect();
    const x = (rect.left + rect.right) / 2, y = (rect.top + rect.bottom) / 2;
    return x >= container.left && x <= container.right && y >= container.top && y <= container.bottom;
  }

  // put in once and kept there, empty when nothing flies: putting it in lays its parent out again. What flies out of the
  // panel is not in the composer, which slides down with the panel under it and is back in its place once that is gone
  private getOverlay({overPanel}: SendFlight) {
    const key = overPanel ? 'container' : 'composer';
    let overlay = this.overlays[key];
    if(!overlay) {
      overlay = this.overlays[key] = createPart(styles.overlay);
      overlay.setAttribute('aria-hidden', 'true');
      overlay.inert = true;
    }

    const parent = this.host[key]();
    if(overlay.parentElement !== parent) {
      parent.append(overlay);
    }

    return overlay;
  }
}
