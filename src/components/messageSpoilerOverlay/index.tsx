import {batch, createEffect, createMemo, createSignal, For, on, onCleanup, onMount} from 'solid-js';
import {render} from 'solid-js/web';

import {animateValue} from '@helpers/animateValue';
import {animate} from '@helpers/animation';
import ListenerSetter from '@helpers/listenerSetter';
import getRectMiddle from '@helpers/dom/getRectMiddle';
import watchNearBands, {BAND_HEIGHT, getBandHeight, getBandTop} from '@helpers/dom/nearBands';
import resizeCanvas from '@helpers/canvas/resizeCanvas';
import clamp from '@helpers/number/clamp';
import debounce from '@helpers/schedulers/debounce';
import createMiddleware from '@helpers/solid/createMiddleware';
import {logger} from '@lib/logger';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import type SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';
import type {AnimationItemGroup} from '@components/animationIntersector';
import BluffSpoilerController from '@components/bluffSpoilerController';
import DotRenderer from '@components/dotRenderer';
import {observeResize} from '@components/resizeObserver';
import getLayoutScale from '@helpers/dom/getLayoutScale';
import {drawImageFromSource} from '@components/messageSpoilerOverlay/drawImageFromSource';
import drawGlyphMasks, {type GlyphMaskTarget} from '@components/messageSpoilerOverlay/glyphMask';
import {beginReveal, stopRevealTimer, showTextSpoiler, textSpoilerDeadline} from '@components/messageSpoilerOverlay/reveal';
import {
  adjustSpaceBetweenCloseRects,
  computeMaxDistToMargin,
  CustomDOMRect,
  getCustomDOMRectsForSpoilerSpan,
  getParticleColor,
  getTimeForDist,
  isPointOnAnySpoiler,
  ParentPoint,
  PressPoint,
  UnwrapEasing
} from '@components/messageSpoilerOverlay/utils';


type MessageSpoilerOverlayProps = {
  mid: number;
  messageElement: HTMLDivElement;
  animationGroup: AnimationItemGroup;
};

type InternalMessageSpoilerOverlayProps = MessageSpoilerOverlayProps & {
  parentElement: HTMLDivElement;
  controlsRef: (controls: MessageSpoilerOverlayControls) => void;
};

type MessageSpoilerOverlayControls = {
  update: () => void;
  revealUntil: (deadline: number) => void;
};

const UNWRAPPED_TIMEOUT_MS = 10e3;
const OVERLAY_HEIGHT_STEP = 256;

const log = logger('spoiler-overlay');


type RendererTarget = {
  dpr: number,
  sourceCanvas?: HTMLCanvasElement
};

type Tile = {
  index: number,
  canvas: HTMLCanvasElement,
  overlayHandle?: ReturnType<typeof DotRenderer.attachTextSpoilerOverlay>['overlay'],
  dpr?: number,
  glyphsKey?: string,
  parked?: boolean,
  ctx?: CanvasRenderingContext2D,
  offScreenCanvas?: HTMLCanvasElement,
  offScreenCtx?: CanvasRenderingContext2D,
  animation?: ReturnType<typeof DotRenderer.attachTextSpoilerTarget>['animation']
};

function MessageSpoilerOverlay(props: InternalMessageSpoilerOverlayProps) {
  const {rootScope} = useHotReloadGuard();

  const useWorker = BluffSpoilerController.isWorkerSimSupported();
  const tiles = new Map<number, Tile>();

  const [spanRects, setSpanRects] = createSignal<CustomDOMRect[]>([]);
  const [backgroundColor, setBackgroundColor] = createSignal('transparent');
  const [particleColor, setParticleColor] = createSignal(getParticleColor());
  const [unwrapProgress, setUnwrapProgress] = createSignal<number>(0);
  const [clickCoordinates, setClickCoordinates] = createSignal<[number, number]>();
  const [maxDist, setMaxDist] = createSignal<number>();
  const [rendererInitResult, setRendererInitResult] = createSignal<RendererTarget>();
  const [resizing, setResizing] = createSignal(false);
  const [tilesCount, setTilesCount] = createSignal(1);
  const [nearBandsChanged, onNearBandsChange] = createSignal(undefined, {equals: false});

  const bandsHolder = <div /> as HTMLElement;
  const bands = watchNearBands(bandsHolder, onNearBandsChange);
  const isNear = (index: number) => (nearBandsChanged(), bands.isNear(index));
  let size: {width: number, height: number};

  const dpr = createMemo(() => rendererInitResult()?.dpr || window.devicePixelRatio);

  const controls: MessageSpoilerOverlayControls = {
    revealUntil(deadline) {
      setUnwrapProgress(1);
      setTextShown(true);
      beginReveal(props.messageElement, 0, UNWRAPPED_TIMEOUT_MS, returnToInitial, deadline)();
    },
    update() {
      update();
      if(!useWorker) draw();
    }
  };

  props.controlsRef(controls);

  let cancelAnimation: () => void;

  onMount(() => {
    update();

    const listenerSetter = new ListenerSetter();
    // follows the message on every frame it resizes (a details or a quote opening), or the spoilers miss it for the animation
    const unobserve = observeResize(props.parentElement, onResize);

    listenerSetter.add(props.messageElement)('click', onMessageClick, true);
    listenerSetter.add(props.messageElement)('auxclick', onMessageClick, true);
    listenerSetter.add(props.messageElement)('mousemove', onMessageHover);
    listenerSetter.add(props.messageElement)('mouseout', onMessageOut);
    listenerSetter.add(rootScope)('chat_background_set', onChatBackgroundSet);

    listenerSetter.add(rootScope)('theme_changed', () => {
      setTimeout(() => {
        update();
      }, 200);
    });

    onCleanup(() => {
      cancelAnimation?.();
      stopRevealTimer(props.messageElement);
      settleResize.clearTimeout();
      listenerSetter.removeAll();
      unobserve();
      bands.destroy();

      log('cleaning-up', props.mid);
    });
  });

  const canShowSpoilers = createMemo(() => rendererInitResult() && spanRects().length);

  // every spoiler is under a canvas that has its pixels; otherwise the text stays hidden, since a part far from the screen would be readable under nothing until its band is drawn
  const covered = createMemo(() => spanRects().every((rect) => {
    const last = getTileIndex(rect.top + rect.height - 1);
    for(let index = getTileIndex(rect.top); index <= last; ++index) {
      if(!isNear(index)) return false;
    }

    return true;
  }));

  const setTextShown = (shown: boolean) => {
    props.parentElement.closest('.spoilers-container')?.classList.toggle('can-show-spoiler-text', shown);
  };

  createEffect(() => {
    if(!canShowSpoilers() || !covered() || resizing()) return;
    const timeout = window.setTimeout(() => setTextShown(true), 400);
    onCleanup(() => window.clearTimeout(timeout));
  });

  createEffect(() => {
    if((!canShowSpoilers() || !covered() || resizing()) && unwrapProgress() === 0) {
      setTextShown(false);
    }
  });

  createEffect(() => {
    if(unwrapProgress() > 0 && !covered()) {
      setTextShown(true);
    }
  });


  let failTimeout: number;
  createEffect(() => {
    if(spanRects().length) return;

    failTimeout ||= window.setTimeout(() => {
      failTimeout = undefined;
      if(spanRects().length) return;

      update();
    }, 3000);

    onCleanup(() => {
      if(failTimeout) window.clearTimeout(failTimeout);
    });
  });

  function createTile(index: number) {
    const canvas = (
      <canvas
        class="message-spoiler-overlay__canvas"
        classList={{
          'message-spoiler-overlay__canvas--hidden': unwrapProgress() === 1 || !canShowSpoilers(),
          'message-spoiler-overlay__canvas--committed-size': useWorker
        }}
        style={{top: getBandTop(index) + 'px'}}
      />
    ) as HTMLCanvasElement;

    const offScreenCanvas = useWorker ? undefined : (
      <canvas />
    ) as HTMLCanvasElement;

    const tile: Tile = {
      index,
      canvas,
      ctx: useWorker ? undefined : canvas.getContext('2d'),
      offScreenCanvas,
      offScreenCtx: offScreenCanvas?.getContext('2d')
    };

    tiles.set(index, tile);
    onMount(() => attachDotRendererTarget(tile));
    onCleanup(() => tiles.delete(index));

    return canvas;
  }


  async function attachDotRendererTarget(tile: Tile) {
    const middlewareHelper = createMiddleware();

    onCleanup(() => {
      middlewareHelper.destroy();
    });

    if(useWorker) {
      const initResult = DotRenderer.attachTextSpoilerOverlay({
        animationGroup: props.animationGroup,
        canvas: tile.canvas,
        middleware: middlewareHelper.get()
      });
      tile.overlayHandle = initResult.overlay;
      tile.dpr = initResult.dpr;
      // shown at the size of the picture the worker last drew (--committed-size): one sized here changed a frame before that picture came and stretched the old one
      tile.canvas.style.setProperty('--dpr', '' + tile.dpr);
      pushOverlayState(tile);
      await initResult.readyResult;

      if(rendererInitResult()) return;
      setRendererInitResult(initResult);
      update();
      return;
    }

    const initResult = DotRenderer.attachTextSpoilerTarget({
      animationGroup: props.animationGroup,
      canvas: tile.canvas,
      draw: () => drawTile(tile),
      sources: [tile.offScreenCanvas],
      middleware: middlewareHelper.get()
    });
    tile.animation = initResult.animation;
    updateCanvasSize(tile);
    await initResult.readyResult;

    setRendererInitResult((previous) => previous || initResult);
  }

  // every read before a write: sizing the bands and canvases first would lay the page out anew before the spoilers are measured
  function update() {
    const rect = props.parentElement.getBoundingClientRect();
    // A scale animation doesn't trigger resize when it ends. Measuring in screen pixels would leave the dots
    // misaligned.
    const scale = getLayoutScale(props.parentElement, rect);
    size = scale === 1 ? rect : {width: rect.width / scale, height: rect.height / scale};
    batch(() => {
      updateSpanRects(rect, scale);
      updateColors();
      bands.setHeight(size.height);
      setTilesCount(bands.count);
      updateCanvasSize();
    });

    pushOverlayState();
  }

  function getTileIndex(top: number) {
    return clamp(Math.floor(top / BAND_HEIGHT), 0, tilesCount() - 1);
  }

  function getTileBounds(tile: Tile) {
    const last = tile.index === tilesCount() - 1;
    return {
      top: getBandTop(tile.index),
      from: tile.index ? getBandTop(tile.index) : -Infinity,
      to: last ? Infinity : getBandTop(tile.index + 1)
    };
  }

  // the last tile is a step taller than the message, so one growing every frame (a details opening) does not resize the worker's canvas each frame. Far from the screen it has a pixel, not nothing: a canvas of no size commits no picture and its element would keep the last one
  function getTileSize(tile: Tile) {
    if(!isNear(tile.index) || !size) return {width: 1, height: 1};

    const {top, to} = getTileBounds(tile);
    const height = Math.min(Math.ceil(size.height / OVERLAY_HEIGHT_STEP) * OVERLAY_HEIGHT_STEP, to) - top;
    return {
      width: Math.round(size.width * tile.dpr),
      height: Math.round(Math.max(0, height) * tile.dpr)
    };
  }

  function getTileRects(tile: Tile) {
    if(!isNear(tile.index)) return [];

    const {top, from, to} = getTileBounds(tile);
    return spanRects().filter((rect) => rect.top < to && rect.top + rect.height > from).map((rect): CustomDOMRect => {
      const rectTop = Math.max(rect.top, from);
      return {...rect, top: rectTop - top, height: Math.min(rect.top + rect.height, to) - rectTop};
    });
  }

  function pushOverlayState(only?: Tile) {
    for(const tile of only ? [only] : tiles.values()) {
      const parked = !isNear(tile.index);
      if(!tile.overlayHandle || (parked && tile.parked)) continue;
      tile.parked = parked;
      // Parking a tile drops its glyph mask in the worker, so the next reveal must send it again even if the text and bounds are unchanged.
      if(parked) tile.glyphsKey = undefined;
      tile.overlayHandle.update({
        ...getTileSize(tile),
        rects: getTileRects(tile),
        backgroundColor: backgroundColor(),
        particleColor: particleColor()
      });
    }
  }

  // only a reveal needs the letters: measured as it is tapped, since a resizing message (a details opening) would measure them every frame
  function pushGlyphs() {
    const rect = props.parentElement.getBoundingClientRect();
    const text = Array.from(props.messageElement.querySelectorAll('.spoiler-text'), (span) => span.textContent).join('\n');

    const stale: Tile[] = [], targets: GlyphMaskTarget[] = [];
    for(const tile of tiles.values()) {
      const rects = getTileRects(tile);
      if(!tile.overlayHandle || !rects.length) continue;

      const {width, height} = getTileSize(tile);
      const key = width + 'x' + height + ':' + text + ':' +
        rects.map((spanRect) => Math.round(spanRect.left) + ',' + Math.round(spanRect.top) + ',' + Math.round(spanRect.width)).join(';');
      if(key === tile.glyphsKey) continue;

      tile.glyphsKey = key;
      stale.push(tile);
      targets.push({left: rect.left, top: rect.top + getBandTop(tile.index), width, height, dpr: tile.dpr});
    }

    const bitmaps = stale.length ? drawGlyphMasks(props.messageElement, targets) : [];
    stale.forEach((tile, index) => bitmaps[index] && tile.overlayHandle.glyphs(bitmaps[index]));
  }

  // the overlay follows a frame behind the layout, so the text under it stays hidden while the message resizes: a spoiler coming out from under a clip was readable for that frame
  const settleResize = debounce(() => setResizing(false), 200, false, true);
  function onResize() {
    setResizing(true);
    settleResize();
    update();
    if(!useWorker) draw();
  }

  function resetBeforeResize() {
    for(const tile of tiles.values()) {
      if(useWorker) tile.overlayHandle?.clear();
      else tile.ctx.clearRect(0, 0, tile.canvas.width, tile.canvas.height);
    }

    setSpanRects([]);
  }

  createEffect(on(dpr, () => {
    updateCanvasSize();
  }));

  createEffect(on(nearBandsChanged, () => {
    const resized = updateCanvasSize();
    pushOverlayState();
    if(!useWorker) resized.forEach(drawTile);
  }, {defer: true}));

  function updateCanvasSize(only?: Tile) {
    const resized: Tile[] = [];
    if(useWorker || !size) return resized; // the worker owns the transferred canvas, the size goes through pushOverlayState

    for(const tile of only ? [only] : tiles.values()) {
      // whole pixels: a canvas never keeps a fraction, which would be given to it again
      const height = isNear(tile.index) ? Math.floor(getBandHeight(tile.index, size.height) * dpr()) : 0;
      const width = height ? Math.floor(size.width * dpr()) : 0;
      resizeCanvas(tile.offScreenCanvas, width, height);
      if(resizeCanvas(tile.canvas, width, height) && height) resized.push(tile);
    }

    return resized;
  }

  function updateSpanRects(parentRect: DOMRect, scale: number) {
    const spoilers = Array.from(props.messageElement.querySelectorAll('.spoiler-text'));

    const rects = spoilers.map((el) => getCustomDOMRectsForSpoilerSpan(el as HTMLElement, parentRect, props.messageElement, scale)).flat();
    const adjustedRects = adjustSpaceBetweenCloseRects(rects);
    setSpanRects(adjustedRects);
  }

  function updateColors() {
    batch(() => {
      updateBackgroundColor();
      updateParticleColor();
    });
  }

  function updateBackgroundColor() {
    let bg: string = 'transparent';
    const targetElement = props.messageElement.parentElement;
    if(targetElement) {
      const computedStyle = window.getComputedStyle(targetElement);
      bg = computedStyle.backgroundColor;
    }

    setBackgroundColor(bg);
  }

  function updateParticleColor() {
    setParticleColor(getParticleColor());
  }

  function getPressPoint(e: PressPoint): ParentPoint {
    const rect = props.parentElement.getBoundingClientRect();
    const scale = getLayoutScale(props.parentElement, rect);
    return {x: (e.clientX - rect.left) / scale, y: (e.clientY - rect.top) / scale};
  }

  function onMessageClick(e: MouseEvent) {
    if(e.type === 'auxclick' && e.button !== 1) return;

    // a keyboard click (Enter on a link under it) has no place: taken to be in the middle of what it presses
    let point: PressPoint = e;
    if(!isPointOnAnySpoiler(getPressPoint(e), spanRects())) {
      const target = e.target as Element;
      if(!target.closest?.('.spoiler-text')) return;
      point = getRectMiddle(target.getBoundingClientRect());
    }

    if(unwrapProgress()) {
      return;
    }

    e.stopImmediatePropagation();
    e.stopPropagation();
    e.preventDefault();

    if(!spanRects().length) return;

    const pressed = getPressPoint(point);
    setClickCoordinates([pressed.x, pressed.y]);
    setMaxDist(computeMaxDistToMargin(pressed, spanRects()) + 20);

    props.messageElement.classList.remove('is-hovering-spoiler');

    pushGlyphs();

    // the worker mirrors the same curve for the pixels; this animation keeps driving the visibility class and the click guards
    const startTime = Date.now(), duration = getTimeForDist(maxDist(), useWorker);
    tiles.forEach((tile) => {
      tile.overlayHandle?.unwrap({coords: getTileCoordinates(tile), maxDist: maxDist(), duration, startTime});
    });

    cancelAnimation = animateValue(0, 1, duration, setUnwrapProgress, {
      easing: UnwrapEasing,
      onEnd: beginReveal(props.messageElement, duration, UNWRAPPED_TIMEOUT_MS, returnToInitial)
    });
  }

  // There is some space between span lines, so we need to manually set the cursor because of this
  function onMessageHover(e: MouseEvent) {
    if(unwrapProgress()) return;
    props.messageElement.classList.toggle(
      'is-hovering-spoiler',
      isPointOnAnySpoiler(getPressPoint(e), spanRects())
    );
  }

  function onMessageOut() {
    props.messageElement.classList.remove('is-hovering-spoiler');
  }

  function returnToInitial() {
    cancelAnimation?.();

    if(unwrapProgress() !== 1) {
      const startTime = Date.now(), duration = 200;
      tiles.forEach((tile) => tile.overlayHandle?.wrap({duration, startTime}));
      cancelAnimation = animateValue(unwrapProgress(), 0, duration, setUnwrapProgress, {
        onEnd: () => {
          batch(() => {
            setClickCoordinates();
            setMaxDist();
          });
        }
      });
    } else {
      tiles.forEach((tile) => tile.overlayHandle?.reset());
      batch(() => {
        setUnwrapProgress(0);
        setClickCoordinates();
        setMaxDist();
      });
      tiles.forEach((tile) => {
        if(!useWorker && tile.animation?.paused) {
          animate(() => {
            drawTile(tile);
          });
        }
      });
    }
  }

  function onChatBackgroundSet() {
    resetBeforeResize();
    setTimeout(() => {
      update();
      if(!useWorker) draw();
    }, 200);
  }

  function getTileCoordinates(tile: Tile): [number, number] {
    const coordinates = clickCoordinates();
    return coordinates && [coordinates[0], coordinates[1] - getBandTop(tile.index)];
  }

  function draw() {
    tiles.forEach(drawTile);
  }

  function drawTile(tile: Tile) {
    tile.ctx.clearRect(0, 0, tile.canvas.width, tile.canvas.height);
    drawSpoilerRects(tile);
    drawClippingCircle(tile);
  }

  function timesDpr<T extends number[]>(...values: T) {
    return values.map((value) => value * dpr()) as T;
  }

  function drawSpoilerRects(tile: Tile) {
    const {ctx, offScreenCanvas, offScreenCtx} = tile;
    const bg = backgroundColor();
    const rects = getTileRects(tile);
    const progress = unwrapProgress();
    const initialCoords = getTileCoordinates(tile);

    if(!rects) return;

    const {sourceCanvas} = rendererInitResult() || {};

    for(const rect of rects) {
      const x = rect.left;
      const y = Math.max(0, rect.top);
      const dw = rect.width;
      const dh = rect.height;

      ctx.fillStyle = rect.color || bg;
      ctx.fillRect(...timesDpr(x, y, dw, dh));

      if(!sourceCanvas) continue;

      offScreenCtx.clearRect(...timesDpr(x, y, dw, dh));
      if(!initialCoords) {
        drawImageFromSource(offScreenCtx, sourceCanvas, ...timesDpr(x, y, dw, dh, x, y, dw, dh));
      } else {
        const scaledProgress = progress ** 2 /* * Math.sqrt(progress) */ * 0.4;
        drawImageFromSource(
          offScreenCtx,
          sourceCanvas,
          ...timesDpr(
            x + (initialCoords[0] - x) * scaledProgress,
            y + (initialCoords[1] - y) * scaledProgress,
            dw * (1 - scaledProgress),
            dh * (1 - scaledProgress),
            x,
            y,
            dw,
            dh
          )
        );
      }

      offScreenCtx.globalCompositeOperation = 'source-atop';

      offScreenCtx.fillStyle = particleColor();
      offScreenCtx.fillRect(...timesDpr(x, y, dw, dh));

      offScreenCtx.globalCompositeOperation = 'source-over';

      ctx.drawImage(offScreenCanvas, ...timesDpr(x, y, dw, dh, x, y, dw, dh));
    }
  }

  function drawClippingCircle(tile: Tile) {
    const {ctx} = tile;
    const initialCoords = getTileCoordinates(tile);
    const radius = maxDist();
    if(!initialCoords || !radius) return;

    const progress = unwrapProgress();

    ctx.save();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = 'white';
    ctx.shadowBlur = radius / 3.5 * dpr() * progress;
    ctx.shadowColor = 'white';
    ctx.beginPath();
    ctx.arc(...timesDpr(initialCoords[0], initialCoords[1], radius * progress), 0, 2 * Math.PI);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }

  return (
    <>
      {bandsHolder}
      <For each={Array.from({length: tilesCount()}, (_, index) => index)}>{createTile}</For>
    </>
  );
}

const overlayControls = new WeakMap<Element, MessageSpoilerOverlayControls>();

export function carryMessageSpoilerReveal(from: Element, to: HTMLElement) {
  const message = (root: Element) => root.classList.contains('spoilers-container') ?
    root as HTMLElement : root.querySelector<HTMLElement>('.message.spoilers-container, .attachment.spoilers-container');
  const deadline = textSpoilerDeadline(message(from));
  if(!(deadline > Date.now())) return;
  const next = message(to);
  if(!next) return;
  const controls = overlayControls.get(next.querySelector(':scope > .message-spoiler-overlay'));
  if(controls) controls.revealUntil(deadline);
  else showTextSpoiler(next, false, deadline);
}

// Call after the bubble transition restores the message background. Colours measured while the transition paints it belong to the overlay.
export function updateMessageSpoilerOverlays(root: ParentNode) {
  root.querySelectorAll('.message-spoiler-overlay').forEach((element) => overlayControls.get(element)?.update());
}

export function createMessageSpoilerOverlay(props: MessageSpoilerOverlayProps, HotReloadGuardProvider: typeof SolidJSHotReloadGuardProvider) {
  const element = document.createElement('div');
  element.classList.add('message-spoiler-overlay');

  let controls: MessageSpoilerOverlayControls;

  const disposeRender = render(
    () => (
      <HotReloadGuardProvider>
        <MessageSpoilerOverlay
          parentElement={element}
          controlsRef={(value) => {
            controls = value;
            overlayControls.set(element, value);
          }}
          {...props}
        />
      </HotReloadGuardProvider>
    ),
    element
  );

  return {
    element,
    get controls() {
      return controls;
    },
    dispose: () => {
      overlayControls.delete(element);
      disposeRender();
    }
  };
}
