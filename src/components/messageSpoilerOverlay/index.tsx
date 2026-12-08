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
import {drawImageFromSource} from '@components/messageSpoilerOverlay/drawImageFromSource';
import drawGlyphMasks, {type GlyphMaskTarget} from '@components/messageSpoilerOverlay/glyphMask';
import {
  adjustSpaceBetweenCloseRects,
  computeMaxDistToMargin,
  CustomDOMRect,
  getCustomDOMRectsForSpoilerSpan,
  getParticleColor,
  getTimeForDist,
  isMouseCloseToAnySpoilerElement,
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
};

const UNWRAPPED_TIMEOUT_MS = 10e3;
const OVERLAY_HEIGHT_STEP = 256; // css px, see getTileSize

const log = logger('spoiler-overlay');


type RendererTarget = {
  dpr: number,
  sourceCanvas?: HTMLCanvasElement
};

// * the canvas of one band of the message (`@helpers/dom/nearBands`), with its target: the worker's, or its own
type Tile = {
  index: number,
  canvas: HTMLCanvasElement,
  // drawn by the worker
  overlayHandle?: ReturnType<typeof DotRenderer.attachTextSpoilerOverlay>['overlay'],
  dpr?: number, // * the worker's for this canvas, taken as it is attached
  glyphsKey?: string,
  parked?: boolean, // * told to the worker: far from the screen, its canvas is a pixel
  // drawn here
  ctx?: CanvasRenderingContext2D,
  offScreenCanvas?: HTMLCanvasElement,
  offScreenCtx?: CanvasRenderingContext2D,
  animation?: ReturnType<typeof DotRenderer.attachTextSpoilerTarget>['animation']
};

function MessageSpoilerOverlay(props: InternalMessageSpoilerOverlayProps) {
  const {rootScope} = useHotReloadGuard();

  // when supported, the drawing runs inside the spoiler-renderer worker and this
  // component only measures the DOM and pushes geometry/colors/unwraps to it
  const useWorker = BluffSpoilerController.isWorkerSimSupported();
  const tiles = new Map<number, Tile>();

  const [spanRects, setSpanRects] = createSignal<CustomDOMRect[]>([]);
  const [backgroundColor, setBackgroundColor] = createSignal('transparent'); // For now is just as fallback if inner spans fail to compute individual color
  const [particleColor, setParticleColor] = createSignal(getParticleColor());
  const [unwrapProgress, setUnwrapProgress] = createSignal<number>(0);
  const [clickCoordinates, setClickCoordinates] = createSignal<[number, number]>();
  const [maxDist, setMaxDist] = createSignal<number>();
  const [rendererInitResult, setRendererInitResult] = createSignal<RendererTarget>();
  const [resizing, setResizing] = createSignal(false);
  const [tilesCount, setTilesCount] = createSignal(1);
  const [nearBandsChanged, onNearBandsChange] = createSignal(undefined, {equals: false});

  // * a canvas over the whole message had as many pixels as the message: one band of it has a canvas of its own, which
  // * has its pixels only while the band is near the screen
  const bandsHolder = <div /> as HTMLElement;
  const bands = watchNearBands(bandsHolder, onNearBandsChange);
  const isNear = (index: number) => (nearBandsChanged(), bands.isNear(index));
  // * the message's box, as it was measured last
  let size: {width: number, height: number};

  const dpr = createMemo(() => rendererInitResult()?.dpr || window.devicePixelRatio);

  const controls: MessageSpoilerOverlayControls = {
    update() {
      update();
      // * the canvas drawn here is cleared by being sized: it is drawn again at once, as on a resize
      if(!useWorker) draw();
    }
  };

  props.controlsRef(controls);

  let unwrapTimeout: number;
  let cancelAnimation: () => void;

  onMount(() => {
    update();

    const listenerSetter = new ListenerSetter();
    // const resizeObserver = new ResizeObserver(resizeObserverCallback);
    // * follows the message on every frame it resizes - a details or a quote opening moves the spoilers
    // * with it; they used to be wiped and drawn again once the size settled, missing for the animation
    const unobserve = observeResize(props.parentElement, onResize);

    listenerSetter.add(props.messageElement)('click', onMessageClick, true);
    // * a middle click opens a link in a new tab with no `click` of its own
    listenerSetter.add(props.messageElement)('auxclick', onMessageClick, true);
    listenerSetter.add(props.messageElement)('mousemove', onMessageHover);
    listenerSetter.add(props.messageElement)('mouseout', onMessageOut);
    // listenerSetter.add(window)('blur', returnToInitial);
    listenerSetter.add(rootScope)('chat_background_set', onChatBackgroundSet);

    listenerSetter.add(rootScope)('theme_changed', () => {
      setTimeout(() => {
        update();
      }, 200);
    });
    // resizeObserver.observe(props.parentElement);

    onCleanup(() => {
      cancelAnimation?.();
      window.clearTimeout(unwrapTimeout);
      settleResize.clearTimeout();
      listenerSetter.removeAll();
      unobserve();
      bands.destroy();
      // resizeObserver.disconnect();

      log('cleaning-up', props.mid);
    });
  });

  const canShowSpoilers = createMemo(() => rendererInitResult() && spanRects().length);

  // * Every spoiler is under a canvas that has its pixels. Where one is not, the text is left hidden: a part of the
  // * message far from the screen would be there to read under nothing for the frames it takes its band to be drawn
  // * once it is jumped to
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
    // Hide text when collapsing / uncollapsing blockquote, while the message resizes (see onResize), and where no
    // canvas covers it
    if((!spanRects().length || !covered() || resizing()) && unwrapProgress() === 0) {
      setTextShown(false);
    }
  });

  // * revealed, the text is shown whether or not a canvas is over all of it
  createEffect(() => {
    if(unwrapProgress() > 0 && !covered()) {
      setTextShown(true);
    }
  });


  /**
   * If it fails the first time to compute the rects, try again after some time
  */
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


  //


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
      // * shown at the size of the picture the worker last drew (`--committed-size`): one sized here
      // * changed a frame before the picture of that size came, and the old one was stretched over it
      tile.canvas.style.setProperty('--dpr', '' + tile.dpr);
      pushOverlayState(tile); // * a band that comes later is drawn at once
      await initResult.readyResult;

      if(rendererInitResult()) return;
      setRendererInitResult(initResult);
      update(); // push the state with the final dpr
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

  // * every read before a write: the bands and canvases sized here would have the spoilers measured after them laid
  // * out anew
  function update() {
    const rect = size = props.parentElement.getBoundingClientRect();
    batch(() => {
      updateSpanRects(rect);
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

  // * the part of the message a tile covers, in css px from the message's top: the last one goes on as far as the
  // * message does
  function getTileBounds(tile: Tile) {
    const last = tile.index === tilesCount() - 1;
    return {
      top: getBandTop(tile.index),
      from: tile.index ? getBandTop(tile.index) : -Infinity,
      to: last ? Infinity : getBandTop(tile.index + 1)
    };
  }

  // * a tile's canvas in the worker, in device pixels. The last one is a step taller than the message, not up to its
  // * height - a message growing on every frame (a details opening) does not resize the worker's canvas on every frame,
  // * only the spoilers move in it. One far from the screen has a pixel, not nothing: a canvas of no size commits no
  // * picture, and its element here would keep the last one it was given
  function getTileSize(tile: Tile) {
    if(!isNear(tile.index) || !size) return {width: 1, height: 1};

    const {top, to} = getTileBounds(tile);
    const height = Math.min(Math.ceil(size.height / OVERLAY_HEIGHT_STEP) * OVERLAY_HEIGHT_STEP, to) - top;
    return {
      width: Math.round(size.width * tile.dpr),
      height: Math.round(Math.max(0, height) * tile.dpr)
    };
  }

  // * the spoilers a tile has, from its corner, none for one far from the screen: what two tiles share is cut where
  // * they meet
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
      // * the worker lets the letters of a parked canvas go: a tap after it comes back measures them anew
      if(parked) tile.glyphsKey = undefined;
      tile.overlayHandle.update({
        ...getTileSize(tile),
        rects: getTileRects(tile),
        backgroundColor: backgroundColor(),
        particleColor: particleColor()
      });
    }
  }

  // * what the dust of Spoiler 2.0 gathers into: the letters of the hidden text, measured as it is tapped - only a
  // * reveal needs them, and a message that resizes (a details opening) would measure them again on every frame
  function pushGlyphs() {
    const rect = props.parentElement.getBoundingClientRect();
    // * the text itself: an edit of the same length and boxes (equal-width digits) has other letters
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

    // * the text measured once for every band that needs its letters
    const bitmaps = stale.length ? drawGlyphMasks(props.messageElement, targets) : [];
    stale.forEach((tile, index) => bitmaps[index] && tile.overlayHandle.glyphs(bitmaps[index]));
  }

  // * The overlay follows a frame behind the layout, so the text under it stays hidden while the message
  // * resizes: a spoiler coming out from under a clip (a details opening) was readable for that frame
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
    updateCanvasSize(); // React to dpr() change
  }));

  // * a band coming near the screen or leaving it: its canvas gets its pixels or gives them back - on the page only the
  // * canvases that take a size are drawn anew, the others keep their picture
  createEffect(on(nearBandsChanged, () => {
    const resized = updateCanvasSize();
    pushOverlayState();
    if(!useWorker) resized.forEach(drawTile);
  }, {defer: true}));

  /** Sizes the canvases the page draws, and gives those that took a size (it cleared them) */
  function updateCanvasSize(only?: Tile) {
    const resized: Tile[] = [];
    if(useWorker || !size) return resized; // the worker owns the transferred canvas, the size goes through pushOverlayState

    for(const tile of only ? [only] : tiles.values()) {
      // * in whole pixels, as a canvas keeps them: a fraction is never the size it has, and would be given to it again
      const height = isNear(tile.index) ? Math.floor(getBandHeight(tile.index, size.height) * dpr()) : 0;
      const width = height ? Math.floor(size.width * dpr()) : 0;
      resizeCanvas(tile.offScreenCanvas, width, height);
      if(resizeCanvas(tile.canvas, width, height) && height) resized.push(tile);
    }

    return resized;
  }

  function updateSpanRects(parentRect: DOMRect) {
    const spoilers = Array.from(props.messageElement.querySelectorAll('.spoiler-text'));

    const rects = spoilers.map((el) => getCustomDOMRectsForSpoilerSpan(el as HTMLElement, parentRect, props.messageElement)).flat();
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

  // * a closed spoiler takes every press on what it covers - a link under it is not followed to an address never shown
  function onMessageClick(e: MouseEvent) {
    // * the right button keeps its menu
    if(e.type === 'auxclick' && e.button !== 1) return;

    // * a press is on the spoiler by its place, or by what it presses: a click from the keyboard (Enter on a link under
    // * it) has no place, and is taken to be in the middle of what it presses
    let point: PressPoint = e;
    if(!isMouseCloseToAnySpoilerElement(e, props.parentElement, spanRects())) {
      const target = e.target as Element;
      if(!target.closest?.('.spoiler-text')) return;
      point = getRectMiddle(target.getBoundingClientRect());
    }

    if(unwrapProgress()) {
      // returnToInitial();
      return;
    }

    e.stopImmediatePropagation();
    e.stopPropagation();
    e.preventDefault();

    // * not measured yet: the text is not shown either, and there is nothing to open it from
    if(!spanRects().length) return;

    const rect = props.parentElement.getBoundingClientRect();

    setClickCoordinates([point.clientX - rect.left, point.clientY - rect.top]);
    setMaxDist(computeMaxDistToMargin(point, rect, spanRects()) + 20);

    props.messageElement.classList.remove('is-hovering-spoiler');

    pushGlyphs();

    // the worker mirrors the same curve for the pixels; the signal animation below
    // keeps driving the visibility class and the click guards. Every tile from the same moment: one circle
    const startTime = Date.now(), duration = getTimeForDist(maxDist(), useWorker);
    tiles.forEach((tile) => {
      tile.overlayHandle?.unwrap({coords: getTileCoordinates(tile), maxDist: maxDist(), duration, startTime});
    });

    cancelAnimation = animateValue(0, 1, duration, setUnwrapProgress, {
      easing: UnwrapEasing,
      onEnd: () => {
        unwrapTimeout = window.setTimeout(() => {
          returnToInitial();
        }, UNWRAPPED_TIMEOUT_MS);
      }
    });
  }

  // There is some space between span lines, so we need to manually set the cursor because of this
  function onMessageHover(e: MouseEvent) {
    if(unwrapProgress()) return;
    props.messageElement.classList.toggle(
      'is-hovering-spoiler',
      isMouseCloseToAnySpoilerElement(e, props.parentElement, spanRects())
    );
  }

  function onMessageOut() {
    props.messageElement.classList.remove('is-hovering-spoiler');
  }

  function returnToInitial() {
    cancelAnimation?.();
    window.clearTimeout(unwrapTimeout);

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

  // * where the message was tapped, from the tile's corner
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
      // ctx.fillStyle = 'red';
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

/**
 * The overlays in `root` measure their spoilers and the colours under them again: what they read while something
 * painted the message's background for it (a bubble changing, `bubbleTransitions`) was not the message's
 */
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
