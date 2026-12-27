import type {MyDocument} from '@appManagers/appDocsManager';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import LazyLoadQueue from '@components/lazyLoadQueue';
import wrapSticker from '@components/wrappers/sticker';
import customProperties, {CustomProperty} from '@helpers/dom/customProperties';
import findUpClassName from '@helpers/dom/findUpClassName';
import getLayoutScale from '@helpers/dom/getLayoutScale';
import getViewportSlice from '@helpers/dom/getViewportSlice';
import watchNearBands, {BAND_HEIGHT, getBandHeight, getBandTop, NearBands} from '@helpers/dom/nearBands';
import resizeCanvas from '@helpers/canvas/resizeCanvas';
import replaceContent from '@helpers/dom/replaceContent';
import {getHeavyAnimationPromise} from '@hooks/useHeavyAnimationCheck';
import {MediaSize} from '@helpers/mediaSize';
import mediaSizes from '@helpers/mediaSizes';
import liteMode from '@helpers/liteMode';
import apiManagerProxy from '@lib/apiManagerProxy';
import {Middleware, MiddlewareHelper, getMiddleware, ignoreCancelled} from '@helpers/middleware';
import noop from '@helpers/noop';
import {DocumentAttribute} from '@layer';
import LottiePlayer, {applyColorOnContext, getLottiePixelRatio} from '@lib/lottie/lottiePlayer';
import SHOULD_RENDER_OFFSCREEN from '@lib/lottie/shouldRenderOffscreen';
import compositorMessagePort, {EmojiCompositorMethods, EmojiCompositorTile} from '@lib/customEmoji/compositorMessagePort';
import {ensureCompositor} from '@lib/customEmoji/compositorChannels';
import rootScope from '@lib/rootScope';
import CustomEmojiElement, {CustomEmojiElements} from '@lib/customEmoji/element';
import assumeType from '@helpers/assumeType';
import {IS_WEBM_SUPPORTED} from '@environment/videoSupport';
import {IS_ANDROID, IS_CHROMIUM, USER_AGENT} from '@environment/userAgent';
import playStillVideoOnce from '@helpers/dom/playStillVideoOnce';
import safePlay from '@helpers/dom/safePlay';
import createVideo from '@helpers/dom/createVideo';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';
import onMediaLoad from '@helpers/onMediaLoad';
import makeError from '@helpers/makeError';
import {pinObjectURL} from '@helpers/objectUrl';
import {observeResize, unobserveResize} from '@components/resizeObserver';
import {CUSTOM_EMOJI_FADE_IN_DURATION, CUSTOM_EMOJI_FRAME_INTERVAL, PAID_REACTION_EMOJI_DOCID} from '@lib/customEmoji/constants';
import lottieLoader, {getPlayerOwnership} from '@lib/lottie/lottieLoader';
import StickerType from '@config/stickerType';
import {Accessor, createEffect, createMemo, createRoot, createSignal, on, Setter} from 'solid-js';
import readValue from '@helpers/solid/readValue';
import {hotEffect, hotListen} from '@helpers/hotModule';
import {isEmojiLayoutMoving, markEmojiLayoutChanged, measureEmojiLayout, unwatchEmojiLayout, watchEmojiLayout} from '@lib/customEmoji/layoutWatch';
import {createAppWindowFrameScheduler, getAppWindow, onAppWindowChange} from '@helpers/appWindow';
import throttleWith from '@helpers/schedulers/throttleWith';
import createVisibleWindowInterval from '@helpers/visibleWindowInterval';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

const globalLazyLoadQueue = new LazyLoadQueue();

const TAG_NAME = 'custom-emoji-renderer-element';

export class CustomEmojiRendererElement extends HTMLElement {
  public static globalLazyLoadQueue: LazyLoadQueue = globalLazyLoadQueue;

  public canvas: HTMLCanvasElement;
  private _context: CanvasRenderingContext2D;

  public offscreen: boolean;
  public rendererId: number;
  private selfRef: WeakRef<CustomEmojiRenderer> | undefined; // its own entry in emojiRenderers, and the "am I registered" flag
  public lastSentOffsets: Map<DocId, number[]>;
  private lastSentSizes: string;
  private lastSentSuspended: boolean;

  public playersSynced: Map<CustomEmojiElements, LottiePlayer | HTMLVideoElement>;
  public textColored: Set<CustomEmojiElements>;
  public clearedElements: WeakSet<CustomEmojiElements>;
  public customEmojis: Map<DocId, CustomEmojiElements>;
  public lastPausedVideo: HTMLVideoElement | undefined;

  public lastRect: {width: number, height: number};
  public isDimensionsSet: boolean;

  public measuredSignature: number | undefined;
  public measuredOffsets: Map<CustomEmojiElements, {top: number, left: number, width: number}[]> | undefined;

  public animationGroup: AnimationItemGroup;
  public size: MediaSize;

  public isSelectable: boolean;
  public isCanvasClean: boolean;

  public ignoreSettingDimensions: boolean;

  public forceRenderAfterSize: boolean | undefined;

  private pendingRect: {width: number, height: number} | undefined;
  private pass: {removed: boolean, added: Set<DocId>, emptied: Map<DocId, CustomEmojiElements>} | undefined;
  private hold: {groups: Set<DocId>, timeout: number} | undefined;
  private takeOffTimeout: number;
  private awaitsHeavyAnimation: boolean | undefined;
  private pinnedCanvasSize: boolean | undefined;

  private bands: NearBands;
  private tiles: {canvas: HTMLCanvasElement, offscreen?: OffscreenCanvas}[];
  private settingBands: boolean;
  private clearedTiles: ReturnType<CustomEmojiRendererElement['getLegacyTiles']> | undefined;
  public isFar: boolean;

  public middlewareHelper: MiddlewareHelper;

  public auto: boolean;
  public destroyed: boolean;
  public textColor: Accessor<CustomProperty>;
  private _textColor: Accessor<CustomProperty | undefined>;
  private _setTextColor: Setter<CustomProperty | undefined>;

  public observeResizeElement: HTMLElement | false | undefined;

  public renderNonSticker: boolean;

  constructor() {
    super();

    this.classList.add('custom-emoji-renderer');
    this.canvas = document.createElement('canvas');
    this.canvas.classList.add('custom-emoji-canvas');
    this.append(this.canvas);

    this.lastSentOffsets = new Map();
    this.lastSentSuspended = false;
    this.playersSynced = new Map();
    this.textColored = new Set();
    this.clearedElements = new WeakSet();
    this.customEmojis = new Map();

    this.animationGroup = 'EMOJI';
    this.isCanvasClean = false;
    this.isFar = false;
  }

  // Lazy: the custom-element ctor runs before create() can decide the offscreen mode -
  // acquiring a context there would foreclose transferControlToOffscreen()
  public get context() {
    return this._context ??= this.canvas.getContext('2d')!;
  }

  public sendCompositor<T extends keyof EmojiCompositorMethods>(
    method: T,
    payload?: Omit<Parameters<EmojiCompositorMethods[T]>[0], 'rendererId'>,
    transfer?: Transferable[]
  ) {
    compositorMessagePort.invokeCompositorVoid(method, {...payload, rendererId: this.rendererId} as any, transfer);
  }

  private onResizeEntry = (entry: ResizeObserverEntry) => {
    // A box of no size is not laid out (hidden tab, out of the document): taking that size would wipe the canvas, so it is left alone.
    if(!hasSize(entry.contentRect)) {
      return;
    }

    // Taking a new size wipes the canvas, and while a heavy animation runs the emoji are paused and nothing would redraw it: the pixels are kept and
    // the size is taken once the animation ends (one resize instead of one per frame). A renderer with nothing drawn is sized at once.
    const heavyAnimation = getHeavyAnimationPromise();
    const hasSomethingDrawn = this.isDimensionsSet && (this.offscreen || !this.isCanvasClean);
    if(heavyAnimation.isFulfilled || !hasSomethingDrawn) {
      this.setDimensionsFromRect(entry.contentRect);
      return;
    }

    // What is on the canvas was drawn for its old size, so the box it is stretched over is held at that size too, or the picture is squashed during
    // the animation. An offscreen canvas is never stretched (`showsCommittedSize`). A tall box's band canvases are held at their width; their style keeps their heights.
    const pins = this.observeResizeElement === undefined && !this.showsCommittedSize();
    if(pins) {
      this.pinCanvasSize();
    }

    if(!pins || this.tiles?.length) {
      this.pendingRect = entry.contentRect;
    }

    if(this.awaitsHeavyAnimation) {
      return;
    }

    this.awaitsHeavyAnimation = true;
    heavyAnimation.then(() => {
      this.awaitsHeavyAnimation = undefined;
      const rect = this.pendingRect;
      this.pendingRect = undefined;
      if(this.destroyed) {
        return;
      }

      this.forceRenderAfterSize = true;
      this.unpinCanvasSize();
      if(rect) {
        this.setDimensionsFromRect(rect);
      } else {
        // Taken in the same frame rather than by the resize that follows, or the picture is stretched over the new box for one frame; `offsetWidth` is the
        // laid out size the observer reports too (no transform in it).
        const {canvas} = this;
        const size = {width: canvas.offsetWidth, height: canvas.offsetHeight};
        if(hasSize(size)) {
          this.setDimensionsFromRect(size);
        }
      }
    });
  };

  /** The renderer's box changes a frame before the compositor draws for it, and a growing box (details opening) would scale the picture and make the emoji ride up and down: so an offscreen canvas laid out by its own style is shown at the size last committed, and the renderer's own box is what is watched. */
  private showsCommittedSize() {
    return this.offscreen && this.observeResizeElement === undefined;
  }

  // * its own box: a box of text taller than a band is not as tall as any of its canvases
  private getObservedElement() {
    return this.observeResizeElement ?? this;
  }

  private pinCanvasSize() {
    const rect = this.lastRect;
    if(this.pinnedCanvasSize || !rect) {
      return;
    }

    this.pinnedCanvasSize = true;
    if(this.tiles?.length) {
      for(const {canvas} of this.getLegacyTiles()) {
        setCssSize(canvas, 'width', rect.width);
      }
    } else {
      this.setCanvasCssSize(rect.width, rect.height);
    }
  }

  private setCanvasCssSize(width: number, height: number) {
    setCssSize(this.canvas, 'width', width);
    setCssSize(this.canvas, 'height', height);
  }

  private unpinCanvasSize() {
    if(!this.pinnedCanvasSize) {
      return;
    }

    this.pinnedCanvasSize = undefined;
    for(const {canvas} of this.getLegacyTiles()) {
      canvas.style.removeProperty('width');
    }

    if(!this.tiles?.length) {
      this.canvas.style.removeProperty('height');
    }
  }

  public connectedCallback() {
    // Custom element reactions are read off the prototype once, so assigning to this.connectedCallback never stopped the browser calling it: a destroyed
    // then re-inserted renderer must not re-register (it would never be reclaimed).
    if(this.destroyed) {
      return;
    }

    if(!this.selfRef) {
      const observeElement = this.getObservedElement();
      if(observeElement) {
        observeResize(observeElement, this.onResizeEntry);
      }
      const ref = this.selfRef = new WeakRef(this);
      emojiRenderers.add(ref);
      collectedRenderers.register(this, () => emojiRenderers.delete(ref), this);
    }

    if(this.playersSynced.size) {
      this.requestStill();
      scheduleEmojiPlayback();
    }
  }

  public requestStill(elements?: CustomEmojiElement[]) {
    if(this.selfRef && (isPlaybackHeld(this.animationGroup) ||
      elements?.some((element) => element.paused && animationIntersector.isVisible(element)))) {
      stills.add(this.selfRef);
      drawStills();
    }
  }

  public disconnectedCallback() {
    if(this.isConnected || this.destroyed) {
      return;
    }

    // The canvas can leave on its own, without an intersection change on any of its emoji.
    if(this.playersSynced.size) scheduleEmojiPlayback();

    // Deliberately no fallback for non-auto: a renderer can legitimately be detached and kept for re-insertion (the chat list unmounts rows and re-mounts
    // them) and that cannot be told from an owner that was dropped; the owner releases it (see SortedDialogList's onItemDiscard).
    if(this.auto) {
      this.destroy();
    } else if(this.offscreen) {
      // A visible renderer sharing the player can keep frames coming while this canvas is detached.
      this.updateSuspended(true);
      this.toggleFar(false);
    }
  }

  public destroy() {
    // Idempotent: the owner's middleware onDestroy and an explicit destroy() can both land here, and clean() re-enters through onDestroy.
    if(this.destroyed) {
      return;
    }

    this.destroyed = true;

    const observeElement = this.getObservedElement();
    if(observeElement) {
      unobserveResize(observeElement, this.onResizeEntry);
    }

    this.customEmojis.forEach((elements) => {
      elements.forEach((element) => {
        element.clear();
      });
    });

    if(this.offscreen) {
      this.sendCompositor('detachRenderer');
      offscreenRenderers.delete(this.rendererId);
    }

    this.bands?.destroy();

    if(this.selfRef) {
      emojiRenderers.delete(this.selfRef);
      this.selfRef = undefined;
    }

    collectedRenderers.unregister(this);
    clearTimeout(this.takeOffTimeout);
    if(this.hold) {
      clearTimeout(this.hold.timeout);
      this.hold = undefined;
    }

    this.playersSynced.clear();
    this.middlewareHelper?.clean();
    this.customEmojis.clear();
    this.textColored.clear();

    this.lastPausedVideo = undefined;
  }

  public getOffsets(still = false) {
    const offsetsMap = new Map<CustomEmojiElements, {top: number, left: number, width: number}[]>();
    if(!this.playersSynced.size) {
      return offsetsMap;
    }

    const overflowElement = findUpClassName(this, 'scrollable') || this.offsetParent as HTMLElement;
    if(!overflowElement) {
      return offsetsMap;
    }

    const overflowRect = overflowElement.getBoundingClientRect();
    const rect = this.getBoundingClientRect();
    // The canvas is scaled along with the emoji (a sent message flying out of the composer), so they are drawn at their size without the scale.
    const scale = getLayoutScale(this, rect);

    for(const [elements, player] of this.playersSynced) {
      if(still && !this.hasFrame(player)) continue;
      const elementsArr = Array.from(elements);
      const placeholders = this.isSelectable ? elementsArr.map((element) => element.placeholder) : elementsArr;
      const {visible} = getViewportSlice({
        overflowElement,
        overflowRect,
        elements: still ? placeholders : placeholders.filter((el) => !isHeldStill(el)),
        extraSize: this.size.height * 2.5
      });

      const offsets = visible.map(({rect: elementRect}) => {
        const top = (elementRect.top - rect.top) / scale;
        const left = (elementRect.left - rect.left) / scale;
        return {top, left, width: elementRect.width / scale};
      });

      if(offsets.length) {
        offsetsMap.set(elements, offsets);
      }
    }

    return offsetsMap;
  }

  public diffOffsets(offsetsMap: ReturnType<CustomEmojiRendererElement['getOffsets']>) {
    const groups: {groupId: DocId, offsets: number[]}[] = [];

    for(const [groupId, elements] of this.customEmojis) {
      const offsets = offsetsMap.get(elements);
      if(!offsets) {
        continue;
      }

      const last = this.lastSentOffsets.get(groupId);
      let changed = !last || last.length !== offsets.length * 3;
      if(!changed && last) {
        for(let i = 0; i < offsets.length; ++i) {
          const {top, left, width} = offsets[i];
          if(last[i * 3] !== top || last[i * 3 + 1] !== left || last[i * 3 + 2] !== width) {
            changed = true;
            break;
          }
        }
      }

      if(changed) {
        const flat: number[] = [];
        for(const {top, left, width} of offsets) {
          flat.push(top, left, width);
        }

        this.lastSentOffsets.set(groupId, flat);
        groups.push({groupId, offsets: flat});
      }
    }

    for(const groupId of this.lastSentOffsets.keys()) {
      const elements = this.customEmojis.get(groupId);
      if(elements && offsetsMap.has(elements)) {
        continue;
      }

      // getOffsets also leaves out merely PAUSED elements (popup pause sweep while a shared synced player plays for the popup's copies): only a real
      // viewport exit may clear the group; placeholders are restored under the same gate.
      if(elements && isAnyElementVisible(elements)) {
        continue;
      }

      this.lastSentOffsets.delete(groupId);
      groups.push({groupId, offsets: []});
    }

    // At the exit transition the observer may still report it visible. The pause requests another measurement.
    this.restoreAllPlaceholders(offsetsMap);

    return groups;
  }

  // Legacy stops repainting a paused-but-on-screen renderer; the compositor would repaint on every frame a SHARED synced player delivers (emoji-set
  // popup playing the panel's players), so it is suspended worker-side while every element is paused.
  public updateSuspended(suspended = this.isEveryElementHeldStill()) {
    if(this.lastSentSuspended !== suspended) {
      this.lastSentSuspended = suspended;
      this.sendCompositor('suspendRenderer', {suspended});
    }
  }

  /** How many heights of its scrollable it is out of sight by, 0 for one that is to stay as it is. `areas`: the scrollables measured in one go */
  public getDistance(areas: Map<HTMLElement, DOMRect>) {
    // Android holds the playback for as long as a chat scrolls: they would all come back as the scroll starts.
    if(IS_ANDROID || !this.showsCommittedSize() || !this.animationGroup.startsWith('chat-') || isPlaybackHeld(this.animationGroup)) {
      return 0;
    }

    const scrollable = findUpClassName(this, 'scrollable');
    if(!scrollable) {
      return 0;
    }

    let area = areas.get(scrollable);
    if(!area) {
      areas.set(scrollable, area = scrollable.getBoundingClientRect());
    }

    const {top, bottom} = this.getBoundingClientRect();
    const distance = Math.max(area.top - bottom, top - area.bottom) / area.height;
    // One that shows nothing yet is not missed however close it is: its placeholders are what is seen.
    return distance > 0 && !this.isShowingAnything() ? distance + FAR_CANVAS_SHOWN_WITHIN : distance;
  }

  // Attaching a group anew forgets its offsets, and the canvas still shows it in place of the placeholders.
  private isShowingAnything() {
    if(this.isShowingPicture()) {
      return true;
    }

    for(const elements of this.customEmojis.values()) {
      if(this.clearedElements.has(elements)) {
        return true;
      }
    }

    return false;
  }

  public toggleFar(far: boolean) {
    if(this.isFar !== far) {
      this.isFar = far;
      this.style.visibility = far ? 'hidden' : '';
    }
  }

  public hasLayout() {
    return !!this.canvas.getClientRects().length;
  }

  /** While it stays the same and nothing moved, the last measurement holds (`renderEmojis`). */
  public stateSignature() {
    let signature = this.customEmojis.size;
    for(const [elements, player] of this.playersSynced) {
      signature = (signature * 31 + elements.size * 2 + +this.hasFrame(player)) | 0;
      for(const element of elements) {
        signature = (signature * 31 + +isHeldStill(element) + 2 * +animationIntersector.isVisible(element)) | 0;
      }
    }

    return signature;
  }

  public isEveryElementHeldStill() {
    let any = false;
    for(const elements of this.playersSynced.keys()) {
      for(const element of elements) {
        if(!element.paused) {
          return false;
        }

        any = true;
      }
    }

    return any;
  }

  public clearCanvas() {
    if(this.offscreen) {
      return;
    }

    if(this.isCanvasClean) {
      return;
    }

    for(const {canvas, context} of this.getLegacyTiles()) {
      context.clearRect(0, 0, canvas.width, canvas.height);
    }

    this.isCanvasClean = true;
  }

  public render(offsetsMap: ReturnType<CustomEmojiRendererElement['getOffsets']>, tiles?: ReturnType<CustomEmojiRendererElement['getLegacyTiles']>) {
    if(this.offscreen) {
      return;
    }

    const {canvas, isDimensionsSet} = this;
    if(!isDimensionsSet) {
      this.setDimensionsFromRect(undefined, false);
    }

    this.isCanvasClean = false;

    const dpr = canvas.dpr ?? 1;
    const partial = !!tiles;
    tiles ??= this.getLegacyTiles();
    const animationsEnabled = liteMode.isAvailable('emoji_appear');
    let _color: string;
    for(const [elements, offsets] of offsetsMap) {
      const player = this.playersSynced.get(elements);
      if(!player) {
        continue;
      }

      const frame = syncedPlayersFrames.get(player) || (player instanceof HTMLVideoElement ? player : undefined);
      if(!frame || !this.hasFrame(player)) {
        continue;
      }

      const isImageData = frame instanceof ImageData;
      let frameWidth: number, frameHeight: number;
      if(player instanceof HTMLVideoElement) {
        frameWidth = this.size.width * dpr;
        frameHeight = this.size.height * dpr;
      } else {
        frameWidth = frame.width;
        frameHeight = frame.height;
      }

      // ! check performance of scaling
      const elementWidth = Math.round(offsets[0].width * dpr);
      if(elementWidth !== frameWidth) {
        frameWidth = elementWidth;
        frameHeight = elementWidth;
      }

      const color = this.textColored.has(elements) ? (_color ??= customProperties.getProperty(this.textColor())) : undefined;

      let alpha = 1;
      if(animationsEnabled) {
        let startTime = elementsFadeInStartTimes.get(elements);
        if(startTime === undefined) {
          // Skip the fade if a raster thumb <img> is visible under the canvas: the canvas frame replacing it would read as a blink.
          const skipFade = hasRasterThumbPlaceholder(elements);
          startTime = skipFade ? 0 : performance.now();
          elementsFadeInStartTimes.set(elements, startTime);
        }
        alpha = Math.min(1, (performance.now() - startTime) / CUSTOM_EMOJI_FADE_IN_DURATION);
      }
      // putImageData ignores globalAlpha, so fade only applies on the drawImage path
      const applyFade = alpha < 1 && !isImageData;

      let drawn = false;
      offsets.forEach(({top, left}) => {
        top = Math.round(top * dpr), left = Math.round(left * dpr);
        for(const {canvas, context, top: tileTop} of tiles) {
          const y = top - tileTop;
          if(left < 0 || left > canvas.width - frameWidth || y >= canvas.height || y + frameHeight <= 0) {
            continue;
          }

          if(applyFade) {
            context.globalAlpha = alpha;
          }

          if(isImageData) {
            context.putImageData(frame, left, y);
          } else {
            context.drawImage(frame, left, y, frameWidth, frameHeight);
          }

          if(color) {
            applyColorOnContext(context, color, left, y, frameWidth, frameHeight);
          }

          if(applyFade) {
            context.globalAlpha = 1;
          }

          drawn = true;
        }
      });

      // Keep the placeholders visible under the canvas until the fade completes, or a gap shows. A pass over some bands only clears where it draws: a band it leaves shows what it had.
      if((drawn || !partial) && !applyFade && !this.clearedElements.has(elements) && !this.isSelectable) {
        if(this.isSelectable) {
          elements.forEach((element) => {
            if(element.lastChild) {
              element.lastChildWas ??= element.lastChild;
            }
            if(element.firstChild) {
              replaceContent(element, element.firstChild);
            }
          });

          this.clearedElements.add(elements);
        } else {
          this.clearPlaceholders(elements);
        }
      }
    }

    // Restore placeholders only for groups that exited the viewport (animationIntersector tracks it), not merely paused ones: that would re-trigger the fade on every unpause.
    for(const elements of this.customEmojis.values()) {
      if(
        !offsetsMap.has(elements) &&
        this.clearedElements.has(elements) &&
        !isAnyElementVisible(elements)
      ) {
        this.restorePlaceholders(elements);
      }
    }
  }

  public clearPlaceholders(elements: CustomEmojiElements) {
    elements.forEach((element) => {
      element.savedChildren ??= Array.from(element.childNodes);
      element.replaceChildren();
    });

    this.clearedElements.add(elements);
  }

  public restorePlaceholders(elements: CustomEmojiElements) {
    if(this.isSelectable) {
      return;
    }

    elements.forEach((element) => {
      const saved = element.savedChildren;
      if(saved?.length && !element.firstChild) {
        element.replaceChildren(...saved);
      }
    });

    this.onPlaceholdersShown(elements);
  }

  private onPlaceholdersShown(elements: CustomEmojiElements, docId?: DocId) {
    docId ??= elements.values().next().value?.docId;
    if(this.offscreen && docId !== undefined) {
      this.sendCompositor('resetFade', {groupId: docId});
    }

    this.clearedElements.delete(elements);
    elementsFadeInStartTimes.delete(elements);
  }

  public restoreAllPlaceholders(except?: ReturnType<CustomEmojiRendererElement['getOffsets']>) {
    for(const elements of this.customEmojis.values()) {
      if(!except?.has(elements) && this.clearedElements.has(elements) && !isAnyElementVisible(elements)) {
        this.restorePlaceholders(elements);
      }
    }
  }

  private hasFrame(player: LottiePlayer | HTMLVideoElement) {
    if(this.offscreen) {
      return player instanceof HTMLVideoElement ?
        !!sharedVideos.get(player)?.hasFrame :
        player instanceof LottiePlayer && player.offscreen === 'emoji' && player.hasRenderedFirstFrame;
    }

    // A player removed for a failure has closed the bitmap kept from it, which throws where it is drawn.
    return player instanceof HTMLVideoElement || (!player.destroyed && syncedPlayersFrames.has(player));
  }

  public isGroupDrawn(elements: CustomEmojiElements) {
    const player = this.playersSynced.get(elements);
    return this.clearedElements.has(elements) && !!player && this.hasFrame(player);
  }

  public checkForAnyFrame() {
    for(const player of this.playersSynced.values()) {
      if(this.hasFrame(player)) {
        return true;
      }
    }

    return false;
  }

  public remove() {
    super.remove();
  }

  public setDimensionsFromRect(rect: {width: number, height: number} = this.lastRect, forceRenderAfter = true) {
    this.clearedTiles = undefined;
    const {canvas} = this;
    const {dpr} = canvas;

    if(this.lastRect !== rect) {
      this.lastRect = rect;
    }

    if(!rect || !dpr || this.ignoreSettingDimensions) {
      return;
    }

    const {width, height} = rect;

    const newWidth = Math.floor(Math.round(width * dpr));
    const newHeight = Math.floor(Math.round(height * dpr));
    const tiles = this.getTileSizes(newWidth, height, dpr);
    let kept = false;
    if(this.offscreen) { // a transferred placeholder's .width is unreliable and writing it throws
      const sizes = tiles ? tiles.map((tile) => tile.width + 'x' + tile.height).join(',') : newWidth + 'x' + newHeight;
      if(this.lastSentSizes === sizes) {
        return;
      }

      this.lastSentSizes = sizes;
      const transfer: OffscreenCanvas[] = [];
      if(tiles) {
        this.tiles?.forEach((tile, index) => {
          if(tile.offscreen) {
            transfer.push(tiles[index + 1].canvas = tile.offscreen);
            tile.offscreen = undefined;
          }
        });
      }

      const trim = !tiles && this.showsCommittedSize() && this.size.width === this.size.height;
      this.sendCompositor('resizeRenderer', {width: newWidth, height: newHeight, tiles, trim}, transfer);
    } else if(tiles) {
      // Only those whose size changes: a size assigned clears a canvas, and one whose emoji are all paused is not drawn again until they play
      // (but for held playback, below).
      const canvases = this.getLegacyTiles();
      let resized = 0;
      const clearedTiles: ReturnType<CustomEmojiRendererElement['getLegacyTiles']> = this.clearedTiles = [];
      tiles.forEach((tile, index) => {
        canvases[index].canvas.style.height = getBandHeight(index, height) + 'px';
        if(!resizeCanvas(canvases[index].canvas, tile.width, tile.height)) return;
        if(tile.width && tile.height) clearedTiles.push(canvases[index]);
        ++resized;
      });

      if(!resized) {
        return;
      }

      kept = resized < tiles.length;
    } else if(!resizeCanvas(canvas, newWidth, newHeight)) {
      return;
    }

    this.isDimensionsSet = true;
    if(!kept) {
      this.isCanvasClean = true;
    }

    if(this.observeResizeElement || this.observeResizeElement === false) {
      this.setCanvasCssSize(width, height);
    }

    if(this.forceRenderAfterSize || (this.isSelectable && forceRenderAfter)) {
      this.forceRenderAfterSize = undefined;
      this.forceRender();
    } else if(forceRenderAfter && !this.offscreen) {
      // A page canvas whose playback is held shows a still (drawn even before the first size, whose frame comes before the first resize
      // report), which taking a size wipes and no tick draws again: the next frame's still pass draws it, with the other renderers' (emoji
      // about to play are drawn by their ticks, with their fade).
      this.requestStill();
    }
  }

  /** A box taller than a band has a canvas per band: the box's width and the band's height while near the screen, a pixel (a canvas of no size commits no picture, and its element here would keep the last one) or, on the page, nothing while not. */
  private getTileSizes(backingWidth: number, height: number, dpr: number): EmojiCompositorTile[] | undefined {
    if(this.observeResizeElement !== undefined || (!this.bands && height <= BAND_HEIGHT)) {
      return;
    }

    this.bands ??= watchNearBands(this, this.onBandsChange);
    this.settingBands = true;
    this.bands.setHeight(height);
    this.settingBands = false;

    const count = this.bands.count;
    this.setTileCanvases(count - 1);
    if(count === 1) {
      return;
    }

    const far = this.offscreen ? 1 : 0;
    return Array.from({length: count}, (_, index) => {
      const near = this.bands.isNear(index);
      return {
        top: Math.round(getBandTop(index) * dpr),
        width: near ? backingWidth : far,
        height: near ? Math.round(getBandHeight(index, height) * dpr) : far
      };
    });
  }

  private setTileCanvases(count: number) {
    const tiles = this.tiles ??= [];
    while(tiles.length > count) {
      tiles.pop()!.canvas.remove();
    }

    while(tiles.length < count) {
      const canvas = document.createElement('canvas');
      canvas.className = this.canvas.className;
      canvas.dpr = this.canvas.dpr;
      canvas.style.top = getBandTop(tiles.length + 1) + 'px';
      this.append(canvas);
      if(this.offscreen) {
        canvas.style.setProperty('--dpr', '' + canvas.dpr);
        tiles.push({canvas, offscreen: transferToCompositor(canvas)});
      } else {
        tiles.push({canvas});
      }
    }

    if(!this.offscreen && !count) {
      this.canvas.style.removeProperty('height');
    }
  }

  private getLegacyTiles() {
    const {canvas, context} = this;
    const tiles = [{canvas, context, top: 0}];
    const dpr = canvas.dpr ?? 1;
    this.tiles?.forEach((tile, index) => {
      tiles.push({canvas: tile.canvas, context: tile.canvas.getContext('2d')!, top: Math.round(getBandTop(index + 1) * dpr)});
    });

    return tiles;
  }

  // A band coming near or leaving takes or gives back its pixels at the box's current size at once, even during a heavy animation; the compositor paints
  // a band that comes near itself, and on the page that band alone gets what the renderer drew last, so no layout is read in the scroll.
  private onBandsChange = () => {
    if(this.destroyed || this.settingBands || !this.lastRect) {
      return;
    }

    this.setDimensionsFromRect(this.lastRect, false);
    if(this.offscreen) {
      return;
    }

    if(this.measuredOffsets && this.clearedTiles?.length) {
      this.render(this.measuredOffsets, this.clearedTiles);
    }

    if(!this.measuredOffsets || this.measuredSignature !== this.stateSignature()) {
      markEmojiLayoutChanged();
    }
  };

  public forceRender() {
    if(!this.isDimensionsSet) {
      return;
    }

    if(!renderEmojis([this])) {
      if(this.offscreen) {
        this.sendCompositor('clearRenderer');
      } else {
        this.clearCanvas();
      }
    }
  }

  private getPass() {
    if(!this.pass) {
      this.pass = {removed: false, added: new Set(), emptied: new Map()};
      queueMicrotask(this.endPass);
    }

    return this.pass;
  }

  public onElementCleared(docId: DocId, elements: CustomEmojiElements) {
    if(this.destroyed) {
      return;
    }

    const pass = this.getPass();
    pass.removed = true;
    if(!elements.size) {
      pass.emptied.set(docId, elements);
    }
  }

  private onGroupAdded(docId: DocId) {
    if(!this.isSelectable) {
      this.getPass().added.add(docId);
    }
  }

  private endPass = () => {
    if(!this.pass) {
      return;
    }

    const {removed, added, emptied} = this.pass;
    this.pass = undefined;
    if(this.destroyed) {
      return;
    }

    // The last emoji of a document gone is often gone for another of the same emoji in the same pass (a piece moved on a board): the group is kept so
    // that one joins it and is drawn in the frame that takes the old one off.
    emptied.forEach((elements, docId) => {
      if(!elements.size && this.customEmojis.get(docId) === elements) {
        this.customEmojis.delete(docId);
        this.textColored.delete(elements);
        if(this.playersSynced.delete(elements)) scheduleEmojiPlayback();
      }
    });

    // Held playback measures nothing by itself: what is left is drawn again as a still, or a copy taken off stays painted.
    if(removed) this.requestStill();

    // Emoji taken off and new ones not yet drawn: the canvas keeps what it shows until they can be drawn, then changes all of it in one frame.
    const groups = removed && this.isShowingPicture() ? [...added].filter((docId) => this.customEmojis.has(docId)) : [];
    if(groups.length) {
      const hold = this.hold ??= {groups: new Set(), timeout: window.setTimeout(this.endHold, PASS_HOLD_TIMEOUT)};
      groups.forEach((docId) => hold.groups.add(docId));
    }

    if(!this.hold) {
      this.scheduleTakeOffGoneGroups();
    }
  };

  private isShowingPicture() {
    return this.offscreen ? !!this.lastSentOffsets.size : !this.isCanvasClean;
  }

  public isHeld(docId: DocId) {
    return !!this.hold?.groups.has(docId);
  }

  public unhold(docId: DocId) {
    if(this.hold?.groups.delete(docId)) requestEmojiMeasure();
  }

  public isHolding() {
    if(!this.hold) {
      return false;
    }

    for(const docId of this.hold.groups) {
      const elements = this.customEmojis.get(docId);
      const player = elements && this.playersSynced.get(elements);
      if(elements && !(player && this.hasFrame(player))) {
        return true;
      }
    }

    clearTimeout(this.hold.timeout);
    this.hold = undefined;
    return false;
  }

  private endHold = () => {
    this.hold = undefined;
    requestEmojiMeasure();
    this.scheduleTakeOffGoneGroups();
  };

  // A gone group is taken off by the next tick, in the message that draws what came instead; whatever the tick has not taken off by then is taken
  // off here, or it stays painted over the text that took its place.
  private scheduleTakeOffGoneGroups() {
    clearTimeout(this.takeOffTimeout);
    this.takeOffTimeout = window.setTimeout(this.takeOffGoneGroups, CUSTOM_EMOJI_FRAME_INTERVAL * 2);
  }

  private takeOffGoneGroups = () => {
    if(this.destroyed) {
      return;
    }

    if(this.offscreen) {
      const groups: {groupId: DocId, offsets: number[]}[] = [];
      for(const groupId of this.lastSentOffsets.keys()) {
        if(!this.customEmojis.has(groupId)) {
          this.lastSentOffsets.delete(groupId);
          groups.push({groupId, offsets: []});
        }
      }

      if(groups.length) {
        compositorMessagePort.invokeCompositorVoid('setOffsets', {batch: [{rendererId: this.rendererId, groups}]});
      }
    } else if(!this.playersSynced.size) {
      this.clearCanvas();
    }
  };

  private onElementCleanup = (element: CustomEmojiElement, syncedPlayer: SyncedPlayer, middleware: Middleware) => {
    element.clear();

    syncedPlayer.middlewares.delete(middleware);
    syncedPlayer.pausedElements.delete(element);
    syncedPlayer.video?.forget(element);

    if(syncedPlayer.middlewares.size) {
      return;
    }

    // Redrawing text briefly removes the last emoji. Give its replacement time to reuse the player.
    setTimeout(() => this.releaseSyncedPlayer(syncedPlayer), SYNCED_PLAYER_RELEASE_DELAY);
  };

  private dropSyncedPlayer(syncedPlayer: SyncedPlayer, player: SyncedPlayer['player']) {
    syncedPlayer.player = player;
    this.releaseSyncedPlayer(syncedPlayer);
  }

  private releaseSyncedPlayer(syncedPlayer: SyncedPlayer) {
    if(syncedPlayer.middlewares.size) {
      return;
    }

    syncedPlayer.video?.release();

    const synced = syncedPlayer.player;
    if(synced) {
      this.playersSynced.forEach((player, elements) => {
        if(player === synced) this.playersSynced.delete(elements);
      });

      const frame = syncedPlayersFrames.get(synced);
      if(frame) {
        (frame as ImageBitmap).close?.();
        syncedPlayersFrames.delete(synced);
      }

      syncedPlayersFrames.delete(synced);
      if(synced instanceof LottiePlayer) {
        if(this.offscreen) {
          compositorMessagePort.invokeCompositorVoid('detachPlayer', {playerReqId: synced.reqId});
        }

        synced.overrideRender = noop;
        synced.remove();
      }

      syncedPlayer.player = undefined;
    }

    if(
      syncedPlayers.get(syncedPlayer.key) === syncedPlayer &&
      syncedPlayers.delete(syncedPlayer.key) &&
      !syncedPlayers.size
    ) {
      emojiClock.stop();
      unwatchEmojiLayout();
    }
  }

  /** The Stars play as any animated emoji. Drawn in the page, each Star is the canvas of a player of its own, gone with the Star, canvas too: a Star put back would keep the old one under the new. A Star is taken as `add` registered it: one let go before its load comes gets nothing. */
  private async wrapPaidReactionEmoji(
    elements: CustomEmojiElement[],
    registered: Map<CustomEmojiElement, Middleware>,
    loadStickerMiddleware?: Middleware
  ): ReturnType<typeof wrapSticker> {
    const {width, height} = this.size;
    const stars = elements.flatMap((element) => {
      const middleware = registered.get(element);
      return middleware ? [{element, middleware}] : [];
    });
    const loadStars = ({element, middleware}: typeof stars[number]) => {
      return lottieLoader.loadAnimationAsAsset({
        ...getPlayerOwnership(element, middleware, loadStickerMiddleware),
        width,
        height,
        loop: true,
        autoplay: !loadStickerMiddleware,
        group: loadStickerMiddleware ? 'none' : this.animationGroup
      }, 'StarReaction').then((player) => {
        if(!loadStickerMiddleware) middleware.onClean(() => player.canvas.forEach((canvas) => canvas.remove()));
        return player;
      });
    };

    return {
      width,
      height,
      downloaded: true,
      load: () => loadStickerMiddleware ?
        (stars[0] ? loadStars(stars[0]) : Promise.resolve(undefined)) :
        Promise.all(stars.filter(({middleware}) => middleware()).map(loadStars)).then(([player]) => player),
      render: undefined as any
    };
  }

  private wrap({
    doc,
    isPaidReactionEmoji,
    newElements,
    isSyncedVideo,
    registered,
    usingOwnQueue,
    lazyLoadQueue,
    onlyThumb,
    withThumb,
    loadPromises
  }: {
    doc: MyDocument,
    isPaidReactionEmoji?: boolean,
    newElements: CustomEmojiElements,
    isSyncedVideo?: boolean,
    registered: Map<CustomEmojiElement, Middleware>,
    usingOwnQueue?: boolean,
    lazyLoadQueue?: LazyLoadQueue | false,
    onlyThumb?: boolean,
    withThumb?: boolean,
    loadPromises?: Promise<any>[]
  }) {
    const renderer = this;
    const size = this.size;
    const managers = bindManagersToSession(rootScope.managers);
    const docId = doc.id;
    // If the text was replaced during the fetch, registering the old element would create a middleware nobody
    // cleans up.
    for(const element of newElements) {
      if(element.clean) newElements.delete(element);
    }

    if(!newElements.size) {
      return;
    }

    const customEmojis = renderer.customEmojis.get(docId);
    if(!customEmojis) {
      return;
    }

    const newElementsArray = Array.from(newElements);
    const stickerType = doc.sticker ?? (this.renderNonSticker ? StickerType.Static : undefined);
    const isLottie = stickerType === StickerType.Lottie;
    const isStatic = newElementsArray[0].static || (doc.mime_type === 'video/webm' && !IS_WEBM_SUPPORTED);
    const inlineVideo = stickerType === StickerType.WebM && !isSyncedVideo && !onlyThumb && !isStatic;
    const middleware = (inlineVideo && registered.get(newElementsArray[0])) || this.middlewareHelper.get();
    const willHaveSyncedPlayer = (isLottie || isSyncedVideo) && !onlyThumb && !isStatic;

    const attribute = doc.attributes.find((attribute) => attribute._ === 'documentAttributeCustomEmoji') as DocumentAttribute.documentAttributeCustomEmoji;
    if(attribute && attribute.pFlags.text_color) {
      renderer.textColored.add(customEmojis);
    }

    // Already cached locally with a URL: it appears almost instantly, and a fade-in over visible content reads as a blink.
    const cacheContext = apiManagerProxy.getCacheContext(doc);
    const isAlreadyAvailable = !!(cacheContext.downloaded && cacheContext.url);

    let syncedPlayer: SyncedPlayer | undefined;
    // Lottie creates separate players for legacy and offscreen rendering. Sharing their pause counts would leak
    // the first player. Video uses one source across sizes and renderers.
    const key = isSyncedVideo ? docId + '-video' : [docId, size.width, size.height, +!!this.offscreen].join('-');
    if(willHaveSyncedPlayer) {
      syncedPlayer = syncedPlayers.get(key);
      if(!syncedPlayer) {
        syncedPlayer = {
          player: undefined,
          middlewares: new Set(),
          pausedElements: new Set(),
          key
        };

        if(isSyncedVideo) {
          syncedPlayer.video = new SharedEmojiVideo(syncedPlayer);
        }

        syncedPlayers.set(key, syncedPlayer);
      }

      for(const element of newElements) {
        const middleware = element.middlewareHelper.get();
        syncedPlayer.middlewares.add(middleware);
        // A queued element must not keep playback alive before its first draw.
        syncedPlayer.pausedElements.add(element);
        middleware.onClean(this.onElementCleanup.bind(this, element, syncedPlayer, middleware));
      }
    }

    const sharedVideo = syncedPlayer?.video;
    const loadStickerMiddleware = willHaveSyncedPlayer && !sharedVideo ? middleware.create().get(() => {
      return !!syncedPlayer?.middlewares.size;
    }) : undefined;

    // With our own JS fade on a DOM path, wrapSticker leaves the thumb in the DOM so it stays visible under the fading media.
    const willDomFade =
      !willHaveSyncedPlayer &&
      !this.isSelectable &&
      (stickerType === StickerType.Static || onlyThumb || isStatic || !isAlreadyAvailable) &&
      liteMode.isAvailable('emoji_appear');

    // Joining a group that is drawn already, or one waited for in place of what it replaces: no placeholder, drawn at once, no fade.
    const joinsDrawnGroup = !onlyThumb && renderer.isGroupDrawn(customEmojis);
    const held = willHaveSyncedPlayer && renderer.isHeld(docId);
    if(!willHaveSyncedPlayer) {
      renderer.unhold(docId);
    } else if(held) {
      elementsFadeInStartTimes.set(customEmojis, 0);
    }

    const _loadPromises: Promise<any>[] = [];
    const promise = isPaidReactionEmoji ? this.wrapPaidReactionEmoji(newElementsArray, registered, loadStickerMiddleware) : wrapSticker({
      div: newElementsArray,
      doc,
      width: size.width,
      height: size.height,
      loop: true,
      // A shared player's first frame can beat attachment. Only its elements may start the decoder.
      play: !loadStickerMiddleware,
      managers,
      isCustomEmoji: true,
      group: 'none',
      loadPromises: _loadPromises,
      middleware,
      exportLoad: usingOwnQueue || lazyLoadQueue === false ? 2 : 1, // 2 - export load always, 1 - do not export load if cached static
      needFadeIn: false,
      loadStickerMiddleware,
      static: isStatic,
      onlyThumb,
      withThumb: withThumb ?? (joinsDrawnGroup || held ? false : undefined),
      syncedVideo: sharedVideo && ((url) => sharedVideo.load(url)),
      textColor: renderer.textColor,
      keepThumb: willDomFade,
      compositorDelivery: this.offscreen || undefined
    });

    if(loadPromises) {
      promise.then(() => loadPromises.push(..._loadPromises));
    }

    const addition: {
      onRender?: (_p: Awaited<Awaited<typeof promise>['render']>) => Promise<void>,
      inlineVideo: boolean,
      elements: typeof newElements
    } = {
      inlineVideo,
      elements: newElements
    };

    const readyPromise = newElementsArray[0].readyPromise;
    if(readyPromise) {
      promise.then(({render}) => {
        if(!render) {
          readyPromise.resolve();
          return;
        }

        render.then(
          () => readyPromise.resolve(),
          readyPromise.reject.bind(readyPromise)
        );
      });
    }

    if(stickerType === StickerType.Static || onlyThumb || isStatic) {
      addition.onRender = () => {
        // Pre-hide the real media synchronously before the next paint; the thumb stays overlaid at full opacity and the media fades 0 -> 1 on top.
        if(willDomFade) {
          newElementsArray.forEach(preHideMediaWithThumbOverlay);
        }
        return Promise.all(_loadPromises).then(() => {
          if(!middleware()) return;
          if(this.isSelectable) {
            newElementsArray.forEach((element) => {
              const {placeholder} = element;
              placeholder.src = (element.firstElementChild as HTMLImageElement).src;
            });
          } else {
            newElementsArray.forEach(fadeInMediaAndCleanupThumbs);
          }
        });
      };

      return promise.then((res) => ({...res, ...addition}));
    }

    addition.onRender = (_p) => {
      if(willDomFade) {
        newElementsArray.forEach(preHideMediaWithThumbOverlay);
      }
      return Promise.all(_loadPromises).then(() => {
        const players = Array.isArray(_p) ? _p as HTMLVideoElement[] : [_p as LottiePlayer];
        const player = Array.isArray(players) ? players[0] : players;
        assumeType<LottiePlayer | HTMLVideoElement>(player);
        const isSynced = player instanceof LottiePlayer || (player instanceof HTMLVideoElement && !!sharedVideo);

        if(!middleware() || !doc.animated) {
          // The Lottie loader outlives the renderer. Release an unclaimed player unless a new renderer has
          // already requested it.
          if(syncedPlayer && player instanceof LottiePlayer && !syncedPlayer.player) {
            const current = syncedPlayers.get(syncedPlayer.key);
            if(!current || current === syncedPlayer) {
              this.dropSyncedPlayer(syncedPlayer, player);
            }
          }

          return;
        }

        if(sharedVideo && (syncedPlayer?.player !== player || newElementsArray.every((element) => element.clean))) {
          return;
        }

        newElementsArray.forEach((element, idx) => {
          if(element.clean) {
            return;
          }

          const player = players[idx] || players[0];
          element.player = player;

          if(syncedPlayer) {
            element.syncedPlayer = syncedPlayer;
            // It plays with its group: held still until IntersectionObserver first speaks for it, it would be left off the canvas and the group taken for gone and
            // faded in anew (the observer pauses it if it is out of view).
            if((joinsDrawnGroup || held) && element.isConnected && !isPlaybackHeld(renderer.animationGroup)) {
              element.paused = false;
            }

            if(element.paused) {
              element.syncedPlayer.pausedElements.add(element);
            } else {
              element.syncedPlayer.pausedElements.delete(element);
              if(player.paused) safePlay(player);
              scheduleEmojiPlayback();
            }
          }

          if(element.isConnected || middleware()) {
            animationIntersector.addAnimation({
              animation: element,
              group: (element.renderer ?? renderer).animationGroup,
              observeElement: element.placeholder ?? element,
              controlled: true,
              type: 'emoji'
            });
          }
        });

        if(isSynced && syncedPlayer) {
          if(renderer.customEmojis.get(docId) !== customEmojis) {
            if(!sharedVideo) this.dropSyncedPlayer(syncedPlayer, player);
            return;
          }

          if(!sharedVideo) syncedPlayer.player = player;

          renderer.playersSynced.set(customEmojis, player);
        }

        // Reattaching resets the compositor group. Resend offsets even if the coordinates haven't changed.
        const attachGroup = (playerReqId: number) => {
          renderer.lastSentOffsets.delete(docId);
          renderer.sendCompositor('attachGroup', {
            groupId: docId,
            playerReqId,
            textColored: renderer.textColored.has(customEmojis),
            skipFade: held || hasRasterThumbPlaceholder(customEmojis)
          });
        };

        if(player instanceof LottiePlayer) {
          player.group = renderer.animationGroup;

          if(renderer.offscreen && player.offscreen === 'emoji') {
            attachGroup(player.reqId);
          } else {
            if(renderer.offscreen) {
              console.warn('offscreen renderer received a legacy player', player, renderer);
            }

            player.overrideRender ??= (frame) => {
              syncedPlayersFrames.set(player, frame);
            };
          }

          player.onFirstFrame(() => {
            if(syncedPlayer?.player !== player) return;
            // Lottie paints frame zero into its own canvas; overrideRender starts at the next frame.
            if(!renderer.offscreen && !syncedPlayersFrames.has(player)) {
              syncedPlayersFrames.set(player, player.canvas[0]);
            }

            renderer.requestStill(newElementsArray);
            requestEmojiMeasure();
          });
        } else if(sharedVideo) {
          if(renderer.offscreen) {
            // A drawn group keeps its frame in the compositor. A new group must precede its first frame.
            if(!joinsDrawnGroup) attachGroup(sharedVideo.frameId);
            sharedVideo.drawOffPage(newElementsArray.filter((element) => !element.clean), joinsDrawnGroup);
          }
          renderer.requestStill(newElementsArray);
        }

        if(willHaveSyncedPlayer) {
          if(!renderer.offscreen) {
            renderer.canvas.dpr = getLottiePixelRatio(this.size.width, this.size.height);
          }

          watchEmojiLayout(requestEmojiMeasure, isEmojiLayoutRelevant);
        } else if(!isAlreadyAvailable) {
          newElementsArray.forEach(fadeInMediaAndCleanupThumbs);
        }
      });
    };

    return promise.then((res) => ({...res, ...addition}));
  }

  public add({
    addCustomEmojis,
    lazyLoadQueue,
    onlyThumb,
    withThumb
  }: {
    addCustomEmojis: Map<DocId, CustomEmojiElements>,
    lazyLoadQueue?: LazyLoadQueue | false,
    onlyThumb?: boolean,
    withThumb?: boolean
  }) {
    const renderer = this;
    const middleware = this.middlewareHelper.get();
    const registered: Map<CustomEmojiElement, Middleware> = new Map();

    addCustomEmojis.forEach((addElements, docId) => {
      let elements = this.customEmojis.get(docId);
      if(!elements) {
        this.customEmojis.set(docId, elements = new Set());
        this.onGroupAdded(docId);
      }
      // One joining a group that is drawn already is drawn with it on the next frame, so it gets no placeholder: one under the canvas showed through it for a frame or two.
      else if(this.isSelectable) this.clearedElements.delete(elements);
      // Thumbnails put on a group the canvas has drawn: it is shown by its placeholders again, or, still taken for drawn, it would never clear them.
      else if(onlyThumb && this.clearedElements.has(elements)) this.onPlaceholdersShown(elements, docId);

      for(const el of addElements) {
        if(elements.has(el)) {
          addElements.delete(el);
        } else {
          el.clean = false;
          el.renderer = renderer;
          el.elements = elements;
          el.middlewareHelper = middleware.create();
          if(docId === PAID_REACTION_EMOJI_DOCID) registered.set(el, el.middlewareHelper.get());
          elements.add(el);

          if(el.lastChildWas && !el.lastChildWas.parentNode) {
            el.append(el.lastChildWas);
          }
        }
      }

      if(!addElements.size) {
        addCustomEmojis.delete(docId);
      }
    });

    if(!addCustomEmojis.size) {
      return;
    }

    const usingOwnQueue = !!(!lazyLoadQueue && lazyLoadQueue !== false && globalLazyLoadQueue);
    const docIds = Array.from(addCustomEmojis.keys());
    const managers = bindManagersToSession(rootScope.managers);

    const loadPromise = managers.appEmojiManager.getCachedCustomEmojiDocuments(docIds).then((docs) => {
      if(!middleware()) return;

      const wrapOptions = {
        registered,
        usingOwnQueue,
        lazyLoadQueue,
        onlyThumb,
        withThumb
      };

      const loadPromises: Promise<any>[] = [];

      const wrapDocument = (doc: MyDocument, promises?: Promise<any>[]) => {
        const elements = addCustomEmojis.get(doc.id);
        if(!elements) return;
        const options = {...wrapOptions, doc, loadPromises: promises};
        if(doc.sticker === StickerType.WebM && IS_WEBM_SUPPORTED && !onlyThumb) {
          // Custom-sized images can be rectangular. The emoji canvas sizes them by width alone.
          const shared = this.isSelectable || (this.offscreen && drawsVideoFrames() &&
            !Array.from(elements).some((element) => element.classList.contains('custom-emoji-custom-sized')));
          if(shared) return this.wrap({...options, newElements: elements, isSyncedVideo: true});

          // Inline copies have independent visibility, load failures and lifetimes.
          return Array.from(elements, (element) => {
            if(element.clean) return;
            registered.set(element, element.middlewareHelper.get());
            return this.wrap({...options, newElements: new Set([element])});
          });
        }
        return this.wrap({...options, newElements: elements});
      };

      const missing: DocId[] = [];
      const cachedPromises = docs.flatMap((doc, idx) => {
        if(!doc) {
          const docId = docIds[idx];
          if(docId === PAID_REACTION_EMOJI_DOCID) {
            const elements = addCustomEmojis.get(docId);
            if(!elements) return;
            return this.wrap({
              ...wrapOptions,
              newElements: elements,
              doc: {
                _: 'document',
                id: docId,
                attributes: [],
                ...(this.isSelectable && {sticker: StickerType.Lottie, animated: true})
              } as Partial<MyDocument> as MyDocument,
              isPaidReactionEmoji: true,
              loadPromises
            });
          }
          missing.push(docId);
          return;
        }

        return wrapDocument(doc, loadPromises);
      }).filter((p): p is NonNullable<typeof p> => Boolean(p));

      const uncachedPromisesPromise = !missing.length ?
        Promise.resolve([] as typeof cachedPromises) :
        managers.appEmojiManager.getCustomEmojiDocumentsTogether(missing).then((docs) => {
          if(!middleware()) return [];
          return docs.filter((doc): doc is MyDocument => Boolean(doc))
          .flatMap((doc) => wrapDocument(doc))
          .filter((p): p is NonNullable<typeof p> => Boolean(p));
        });

      const loadFromPromises = async(_promises: typeof cachedPromises) => {
        const arr = await Promise.all(_promises);
        const promises = arr.map(({load, onRender, elements, inlineVideo}) => {
          if(!load) {
            return;
          }

          const l = () => load().then(onRender);

          if(!usingOwnQueue && !(inlineVideo && lazyLoadQueue)) {
            return inlineVideo ? l().catch(noop) : l();
          }

          // The queue knows a load by its emoji: one let go and added again meanwhile is the later call's.
          const isOwn = (element: CustomEmojiElement) => registered.get(element)?.() !== false;
          elements.forEach((element) => {
            if(!isOwn(element)) return;
            globalLazyLoadQueue.push({
              div: element,
              load: () => {
                elements.forEach((element) => {
                  if(isOwn(element)) globalLazyLoadQueue.delete({div: element});
                });

                return l();
              }
            });
          });
        });

        return Promise.all(promises.filter(Boolean));
      };

      const load = () => {
        if(!middleware()) return Promise.resolve();
        const cached = loadFromPromises(cachedPromises);
        const uncached = uncachedPromisesPromise.then((promises) => loadFromPromises(promises));
        return Promise.all([cached, uncached]);
      };

      if(lazyLoadQueue) {
        lazyLoadQueue.push({
          // Observe the whole box when it is split into bands, since the first canvas can be far from the emoji in view.
          div: renderer.observeResizeElement === undefined ? renderer : renderer.canvas,
          load,
          middleware
        });
      } else {
        load().catch(ignoreCancelled);
      }

      return Promise.all(cachedPromises).then(() => Promise.all(loadPromises)).then(() => {});
    });

    return loadPromise;
  }

  public setTextColor(textColor: string) {
    this._setTextColor(textColor);
  }

  public static create(options: CustomEmojiRendererElementOptions) {
    // the registered class: after a hot update this module's class is a copy, which the element registry does not know
    const renderer = new (customElements.get(TAG_NAME) as typeof CustomEmojiRendererElement)();
    renderer.animationGroup = options.animationGroup ?? '';
    renderer.size = options.customEmojiSize || mediaSizes.active.customEmoji;
    renderer.isSelectable = !!options.isSelectable;
    // isSelectable renderers stay whole-renderer legacy (live HTMLVideoElement compositing occurs only there)
    renderer.offscreen = SHOULD_RENDER_OFFSCREEN && !options.isSelectable;
    if(renderer.offscreen) {
      renderer.rendererId = ++nextRendererId;
      const rendererId = renderer.rendererId;
      offscreenRenderers.set(rendererId, new WeakRef(renderer));
      collectedRenderers.register(renderer, () => offscreenRenderers.delete(rendererId), renderer);
      const dpr = renderer.canvas.dpr = getLottiePixelRatio(renderer.size.width, renderer.size.height);
      ensureCompositor();
      const offscreenCanvas = transferToCompositor(renderer.canvas);
      renderer.sendCompositor('attachRenderer', {
        canvas: offscreenCanvas,
        dpr,
        fadeEnabled: liteMode.isAvailable('emoji_appear')
      }, [offscreenCanvas]);
    }
    [renderer._textColor, renderer._setTextColor] = createSignal<CustomProperty>();
    renderer.observeResizeElement = options.observeResizeElement;
    if(renderer.showsCommittedSize()) {
      renderer.classList.add('custom-emoji-renderer-committed-size');
      renderer.canvas.classList.add('custom-emoji-canvas-committed-size');
      renderer.canvas.style.setProperty('--dpr', '' + renderer.canvas.dpr);
    }
    renderer.renderNonSticker = !!options.renderNonSticker;
    if(options.wrappingDraft) {
      renderer.contentEditable = 'false';
      renderer.style.height = 'inherit';
    }
    const middleware = options.middleware;
    if(middleware) {
      renderer.middlewareHelper = middleware.create();
      renderer.middlewareHelper.get().onDestroy(() => {
        renderer.destroy?.();
      });
    } else {
      renderer.auto = true;
      renderer.middlewareHelper = getMiddleware();
    }

    createRoot((dispose) => {
      renderer.textColor = createMemo(() => renderer._textColor() || readValue(options.textColor));

      // Only the renderer's own color: nothing global may observe this root (the lite-mode fade is followed for every renderer at once below).
      if(renderer.offscreen) {
        createEffect(() => {
          const property = renderer.textColor();
          renderer.sendCompositor('configRenderer', {
            color: property ? customProperties.getProperty(property) : undefined
          });
        });
      }

      renderer.middlewareHelper.get().onDestroy(dispose);
    });

    return renderer;
  }
}

export type CustomEmojiRenderer = CustomEmojiRendererElement;
export type SyncedPlayer = {
  player: LottiePlayer | HTMLVideoElement | undefined,
  middlewares: Set<Middleware>,
  pausedElements: Set<CustomEmojiElement>,
  key: string,
  video?: SharedEmojiVideo
};
export type CustomEmojiFrame = Parameters<NonNullable<LottiePlayer['overrideRender']>>[0] | HTMLVideoElement;

export type CustomEmojiRendererElementOptions = Partial<{
  loadPromises: Promise<any>[],
  customEmojiRenderer: CustomEmojiRendererElement,

  isSelectable: boolean,
  wrappingDraft: boolean,

  observeResizeElement?: HTMLElement | false,
  renderNonSticker?: boolean
}> & WrapSomethingOptions;

function isPlaybackHeld(group: AnimationItemGroup = '') {
  const only = animationIntersector.getOnlyOnePlayableGroup();
  return animationIntersector.isGroupHeld(group) || (!!only && only !== group);
}

const SYNCED_PLAYER_RELEASE_DELAY = 1000;
const PASS_HOLD_TIMEOUT = 1000;

const isHeldStill = (element: HTMLElement) => {
  return element instanceof CustomEmojiElement && !!element.syncedPlayer?.pausedElements?.has(element);
};

const transferToCompositor = (canvas: HTMLCanvasElement) => {
  canvas.dataset.offscreen = '1';
  return canvas.transferControlToOffscreen();
};

const setCssSize = (canvas: HTMLCanvasElement, property: 'width' | 'height', value: number) => {
  canvas.style.setProperty(property, value + 'px', 'important');
};

const hasSize = (size: {width: number, height: number}) => !!(size.width && size.height);

const isAnyElementVisible = (elements: CustomEmojiElements) => {
  for(const element of elements) {
    // * the observer speaks of an element that left the page only after the frame that has to take it off
    if(element.isConnected && animationIntersector.isVisible(element)) return true;
  }
  return false;
};

const hasRasterThumbPlaceholder = (elements: CustomEmojiElements) => {
  for(const element of elements) {
    return !!element.querySelector?.('img');
  }
  return false;
};

let emojiMeasureFrame: number | undefined, lastEmojiMeasure = 0;

// These registries must NOT own renderers: one whose owner dropped it without destroy() would sit here for the tab's lifetime with its canvas, emoji
// map and players (a day-old tab's heap held 9 211 detached nodes). Whoever legitimately keeps it stays its only owner.
const emojiRenderers: Set<WeakRef<CustomEmojiRenderer>> = new Set();
const collectedRenderers = new FinalizationRegistry<() => void>((release) => release());

const liveEmojiRenderers = (refs = emojiRenderers) => {
  const live: CustomEmojiRenderer[] = [];
  for(const ref of refs) {
    const renderer = ref.deref();
    if(!renderer) {
      emojiRenderers.delete(ref);
      continue;
    }

    live.push(renderer);
  }

  return live;
};
const syncedPlayers: Map<string, SyncedPlayer> = new Map();
const syncedPlayersFrames: Map<LottiePlayer | HTMLVideoElement, CustomEmojiFrame> = new Map();
const elementsFadeInStartTimes: WeakMap<CustomEmojiElements, number> = new WeakMap();

/**
 * On a 120 Hz display, playing an inline video in Chrome capped the whole page at ~30 Hz. Detached playback
 * avoided the cap. Other engines may not deliver frames for detached videos. Keep inline playback on
 * Samsung Internet for Android as a precaution after reports of tab crashes in version 31.
 * DeX, large tablets and desktop mode report X11 instead of Android.
 */
const samsungInternetOnAndroid = !!USER_AGENT && /\bSamsungBrowser\//.test(USER_AGENT) &&
  (IS_ANDROID || USER_AGENT.includes('X11; Linux x86_64'));
const drawsVideoFrames = () => IS_CHROMIUM && !samsungInternetOnAndroid &&
  typeof VideoFrame !== 'undefined' &&
  'requestVideoFrameCallback' in HTMLVideoElement.prototype;
let lastVideoFrameId = 0;
const sharedVideos: WeakMap<HTMLVideoElement, SharedEmojiVideo> = new WeakMap();

/**
 * Editors draw the video directly; offscreen renderers consume its frames. The shared player owns the source
 * until the last emoji releases it, regardless of which renderer started the load.
 */
export class SharedEmojiVideo {
  public video: HTMLVideoElement;
  public frameId: number;
  public hasFrame: boolean;
  private syncedPlayer: SyncedPlayer;
  private loading: Promise<HTMLVideoElement>;
  private cancelLoading: (error: ApiError) => void;
  private unpin: VoidFunction;
  private offAppWindowChange: VoidFunction;
  private drawnOffPage: Set<CustomEmojiElement>;
  private inCompositor: boolean;
  private frameCallback: number | undefined;
  private released: boolean;

  constructor(syncedPlayer: SyncedPlayer) {
    this.syncedPlayer = syncedPlayer;
    this.frameId = --lastVideoFrameId;
    this.drawnOffPage = new Set();
  }

  public load(url: string): Promise<HTMLVideoElement> {
    if(this.released) {
      return Promise.reject(makeError('MIDDLEWARE'));
    }

    return this.loading ??= new Promise<HTMLVideoElement>((resolve, reject) => {
      const video = this.video = createVideo({});
      video.muted = true;
      video.loop = true;
      video.preload = 'auto';
      sharedVideos.set(video, this);
      this.follow(getAppWindow());
      this.offAppWindowChange = onAppWindowChange((win) => this.follow(win));
      this.unpin = pinObjectURL(url);
      this.cancelLoading = reject;
      video.src = url;
      onMediaLoad(video).then(() => {
        if(this.released) {
          return;
        }

        playStillVideoOnce(video);
        this.syncedPlayer.player = video;
        resolve(video);
      }, reject);
    });
  }

  public drawOffPage(elements: CustomEmojiElement[], joinsDrawnGroup = false) {
    elements.forEach((element) => this.drawnOffPage.add(element));
    this.inCompositor = true;
    if(!joinsDrawnGroup) this.sendFrame(true);
    if(this.frameCallback === undefined) {
      this.requestFrame();
    }
  }

  public forget(element: CustomEmojiElement) {
    if(this.drawnOffPage.delete(element) && !this.drawnOffPage.size) {
      this.stopFrames();
    }
  }

  public release() {
    if(this.released) {
      return;
    }

    this.released = true;
    this.cancelLoading?.(makeError('MIDDLEWARE'));
    this.drawnOffPage.clear();
    if(!this.video) {
      return;
    }

    this.stopFrames();
    this.offAppWindowChange();
    if(this.inCompositor) {
      compositorMessagePort.invokeCompositorVoid('detachPlayer', {playerReqId: this.frameId});
    }

    this.unpin();
    clearMediaElementSource(this.video);
  }

  /** Frame callbacks run in the video's document. They stall in the hidden tab behind Document PiP. */
  private follow(win: Window) {
    const {video, syncedPlayer} = this;
    if(video.ownerDocument === win.document) {
      return;
    }

    win.document.adoptNode(video);
    // Adoption can reload the video and leave it paused.
    if(video.paused && syncedPlayer.pausedElements.size < syncedPlayer.middlewares.size) {
      safePlay(video);
    }

    if(this.frameCallback !== undefined) {
      this.stopFrames();
      this.requestFrame();
    }
  }

  private requestFrame() {
    this.frameCallback = this.video.requestVideoFrameCallback(() => {
      this.sendFrame();
      this.requestFrame();
    });
  }

  private stopFrames() {
    if(this.frameCallback !== undefined) {
      this.video.cancelVideoFrameCallback(this.frameCallback);
      this.frameCallback = undefined;
    }
  }

  private sendFrame(anyway?: boolean) {
    if(!anyway && !this.isPlayedOffPage()) {
      return;
    }

    let frame: VideoFrame;
    try {
      frame = new VideoFrame(this.video);
    } catch(err) {
      return;
    }

    if(!this.hasFrame) {
      this.hasFrame = true;
      requestEmojiMeasure();
    }
    compositorMessagePort.invokeCompositorVoid('videoFrame', {playerReqId: this.frameId, frame}, [frame]);
  }

  private isPlayedOffPage() {
    for(const element of this.drawnOffPage) {
      if(!element.paused) {
        return true;
      }
    }

    return false;
  }
}

let nextRendererId = 0;
const offscreenRenderers: Map<number, WeakRef<CustomEmojiRendererElement>> = new Map();

const getOffscreenRenderer = (rendererId: number) => {
  const ref = offscreenRenderers.get(rendererId);
  const renderer = ref?.deref();
  if(ref && !renderer) {
    offscreenRenderers.delete(rendererId);
  }

  return renderer;
};

hotListen(import.meta.hot, compositorMessagePort, 'groupPainted', ({rendererId, groupId}: {rendererId: number, groupId: DocId}) => {
  const renderer = getOffscreenRenderer(rendererId);
  const elements = renderer?.customEmojis.get(groupId);
  if(!renderer || !elements || !renderer.isConnected || renderer.clearedElements.has(elements)) {
    return;
  }

  renderer.clearPlaceholders(elements);
});

hotListen(import.meta.hot, compositorMessagePort, 'groupNeedsFrame', ({rendererId, groupId, playerReqId}: {rendererId: number, groupId: DocId, playerReqId: number}) => {
  const renderer = getOffscreenRenderer(rendererId);
  const elements = renderer?.customEmojis.get(groupId);
  const player = elements && renderer?.playersSynced.get(elements);
  if(player instanceof LottiePlayer && player.reqId === playerReqId && player.paused) player.requestFrame(player.curFrame);
});

const forEachOffscreenRenderer = (callback: (renderer: CustomEmojiRendererElement) => void) => {
  for(const rendererId of Array.from(offscreenRenderers.keys())) {
    const renderer = getOffscreenRenderer(rendererId);
    if(renderer) {
      callback(renderer);
    }
  }
};

hotListen(import.meta.hot, rootScope, 'theme_changed', () => {
  forEachOffscreenRenderer((renderer) => {
    const property = renderer.textColor();
    if(property) {
      renderer.sendCompositor('configRenderer', {
        color: customProperties.getProperty(property)
      });
    }
  });
});

// The fade follows the lite-mode setting through ONE subscription walking the weak registry: a per-renderer effect put every renderer on the settings
// store's observer list, so one its owner never destroyed stayed reachable for good.
hotEffect(import.meta.hot, () => createRoot((dispose) => {
  createEffect(on(() => liteMode.isAvailable('emoji_appear'), (fadeEnabled) => {
    forEachOffscreenRenderer((renderer) => renderer.sendCompositor('configRenderer', {fadeEnabled}));
  }, {defer: true}));

  return dispose;
}));

/**
 * Without `measure` (the timer's ticks, between frames) nothing is read: a renderer whose state did not change keeps its last measurement, one whose
 * state did asks for a measurement in the next frame (`layoutWatch.ts`). Only a measurement of every renderer settles what the watch was told;
 * one of some (`forceRender`) leaves it for the next frame's.
 */
export const renderEmojis = (renderers?: CustomEmojiRenderer[], measure = true, asked = false) => {
  const all = renderers ?? liveEmojiRenderers();
  const t = all.filter((r) => (measure || !r.offscreen) && r.isConnected && r.checkForAnyFrame() && !r.ignoreSettingDimensions);
  if(measure && !renderers) {
    lastEmojiMeasure = performance.now();
    // Re-arm the layout observer even when nothing is drawable, or the next drawable renderer can wait for the periodic measurement.
    return measureEmojiLayout(() => {
      const toggleFarCanvases = measureFarCanvases(all);
      const drawn = t.length ? renderEmojisPass(t, true) : false;
      toggleFarCanvases();
      return drawn;
    });
  }

  return t.length ? renderEmojisPass(t, measure, !!renderers, asked) : false;
};

// In heights of the scrollable. A fling of 6000 px/s with the processor slowed down 4 times brought into sight canvases still hidden within half
// of it, and none within a whole one.
const FAR_CANVAS_SHOWN_WITHIN = 1;
const FAR_CANVAS_SETTLED_AT = 1.25;
const FAR_CANVAS_HIDDEN_BEYOND = 1.5;

/**
 * A canvas is a compositor layer wherever it is, and so is what is painted over it: in a long chat those out of sight took a fifth of a scroll
 * frame. They are hidden only while the emoji clock runs: a scroll or a reflow is measured then before it is painted (a scroll set inside a frame,
 * in the next one), and all come back as it stops. One shown or hidden has the list painted again, so all are settled when the first has to be.
 */
const measureFarCanvases = (renderers: CustomEmojiRenderer[]) => {
  const areas: Map<HTMLElement, DOMRect> = new Map();
  const toggles: [CustomEmojiRenderer, boolean][] = [];
  let isDue = false;
  for(const renderer of renderers) {
    const distance = renderer.getDistance(areas);
    const far = distance > FAR_CANVAS_SETTLED_AT;
    if(far !== renderer.isFar) {
      toggles.push([renderer, far]);
    }

    isDue ||= renderer.isFar ? distance <= FAR_CANVAS_SHOWN_WITHIN : distance > FAR_CANVAS_HIDDEN_BEYOND;
  }

  return () => {
    if(isDue) toggles.forEach(([renderer, far]) => renderer.toggleFar(far));
  };
};

const stills = new Set<WeakRef<CustomEmojiRenderer>>();
const drawStills = createAppWindowFrameScheduler(() => {
  const renderers = liveEmojiRenderers(stills).filter((renderer) => renderer.isEveryElementHeldStill());
  stills.clear();
  if(renderers.length) renderEmojis(renderers, true, true);
});

const renderEmojisPass = (t: CustomEmojiRenderer[], measure: boolean, allowStill = false, askedStill = false) => {
  const legacy: [CustomEmojiRendererElement, ReturnType<CustomEmojiRendererElement['getOffsets']>][] = [];
  const batch: {rendererId: number, groups: {groupId: DocId, offsets: number[]}[]}[] = [];
  for(const renderer of t) {
    if(renderer.isHolding()) {
      continue;
    }

    const still = renderer.isEveryElementHeldStill();
    if(renderer.offscreen) renderer.updateSuspended(still);
    if(still && !allowStill) continue;

    const signature = renderer.offscreen ? undefined : renderer.stateSignature();
    let offsets: ReturnType<CustomEmojiRendererElement['getOffsets']>;
    if(!measure) {
      if(signature !== renderer.measuredSignature) {
        markEmojiLayoutChanged();
        continue;
      }

      if(!renderer.measuredOffsets) {
        continue;
      }

      offsets = renderer.measuredOffsets;
    } else {
      renderer.measuredSignature = signature;
      renderer.measuredOffsets = undefined;
      if(!renderer.hasLayout()) {
        continue;
      }

      offsets = renderer.getOffsets(still);
      if(!renderer.offscreen) {
        // Only a still that was asked for is the last drawing for a while: any other is followed by the ticks that fade it in.
        if(still && askedStill) {
          for(const elements of offsets.keys()) elementsFadeInStartTimes.set(elements, -Infinity);
        }
        renderer.measuredOffsets = offsets;
      }
    }

    if(renderer.offscreen) {
      const groups = renderer.diffOffsets(offsets);
      if(groups.length) {
        batch.push({rendererId: renderer.rendererId, groups});
      }
    } else if(offsets.size) {
      legacy.push([renderer, offsets]);
    } else {
      // No tick follows a still to take off what an emoji gone from it left painted.
      if(still) renderer.clearCanvas();
      renderer.restoreAllPlaceholders();
    }
  }

  if(batch.length) {
    compositorMessagePort.invokeCompositorVoid('setOffsets', {batch});
  }

  for(const [renderer] of legacy) {
    renderer.clearCanvas();
  }

  for(const [renderer, offsets] of legacy) {
    renderer.render(offsets);
  }

  // ! must stay `return true` whenever t.length > 0: returning `legacy.length > 0 || batch.length > 0` would make forceRender() clearCanvas() an all-paused
  // LEGACY renderer that keeps its pixels.
  return true;
};

const EMOJI_MEASURE_ANYWAY_MS = 1000;
let drawingOnPage = false;
const onRenderTick = () => {
  if(drawingOnPage) {
    renderEmojis(undefined, performance.now() - lastEmojiMeasure >= EMOJI_MEASURE_ANYWAY_MS);
  } else {
    requestEmojiMeasure();
  }
};
const onMeasureFrame = () => {
  emojiMeasureFrame = undefined;
  renderEmojis(undefined, true);
  if(isEmojiLayoutMoving()) {
    requestEmojiMeasure();
  }
};
const requestEmojiMeasure = () => {
  if(emojiClock.window && emojiMeasureFrame === undefined) {
    emojiMeasureFrame = emojiClock.window.requestAnimationFrame(onMeasureFrame);
  }
};
const isEmojiLayoutRelevant = (node: Node) => {
  for(const ref of emojiRenderers) {
    const renderer = ref.deref();
    if(renderer && (node.contains(renderer) || renderer.parentElement?.contains(node))) {
      return true;
    }
  }

  return false;
};
const emojiClock = createVisibleWindowInterval(onRenderTick, CUSTOM_EMOJI_FRAME_INTERVAL, (win, previous) => {
  if(emojiMeasureFrame !== undefined) {
    previous?.cancelAnimationFrame(emojiMeasureFrame);
    emojiMeasureFrame = undefined;
  }

  if(win) {
    requestEmojiMeasure();
  } else {
    // No next tick to hold the compositor's last picture.
    forEachOffscreenRenderer((renderer) => {
      if(renderer.isConnected) renderer.updateSuspended();
      renderer.toggleFar(false);
    });
  }
});

// Intersection and idle changes arrive in batches. Count demand once for the batch, including players still waiting for their first frame.
export const scheduleEmojiPlayback = throttleWith(queueMicrotask, updateEmojiPlayback);

function updateEmojiPlayback() {
  // The compositor draws incoming frames itself. Only a playing on-page canvas needs a tick per frame.
  let playing = false;
  drawingOnPage = false;
  for(const ref of emojiRenderers) {
    const renderer = ref.deref();
    if(!renderer?.isConnected || !renderer.playersSynced.size || renderer.isEveryElementHeldStill()) continue;
    playing = true;
    if(!renderer.offscreen) {
      drawingOnPage = true;
      break;
    }
  }

  if(playing) {
    emojiClock.start(drawingOnPage ? CUSTOM_EMOJI_FRAME_INTERVAL : EMOJI_MEASURE_ANYWAY_MS);
    requestEmojiMeasure();
  } else {
    emojiClock.stop();
  }
}

// JS-driven fade-in for DOM-rendered emoji on one shared rAF loop with inline `opacity`: a CSS animation costs heavy repaints / extra compositor layers when many appear.
type DomFadeIn = {element: HTMLElement, startTime: number};
const domFadeIns: Set<DomFadeIn> = new Set();
let domFadeRaf: number | undefined;
const stepDomFadeIns = () => {
  const now = performance.now();
  for(const fade of domFadeIns) {
    const alpha = Math.min(1, (now - fade.startTime) / CUSTOM_EMOJI_FADE_IN_DURATION);
    if(alpha >= 1) {
      fade.element.style.removeProperty('opacity');
      fade.element.style.removeProperty('will-change');
      domFadeIns.delete(fade);
    } else {
      fade.element.style.setProperty('opacity', String(alpha));
    }
  }
  domFadeRaf = domFadeIns.size ? requestAnimationFrame(stepDomFadeIns) : undefined;
};
const startDomFadeIn = (element: HTMLElement) => {
  if(!liteMode.isAvailable('emoji_appear')) {
    return;
  }
  element.style.setProperty('opacity', '0');
  domFadeIns.add({element, startTime: performance.now()});
  if(!domFadeRaf) {
    domFadeRaf = requestAnimationFrame(stepDomFadeIns);
  }
};

// Called synchronously in onRender, before the next paint, so the media never composites at opacity 1.
const preHideMediaWithThumbOverlay = (el: HTMLElement) => {
  const media = el.querySelector('.media-sticker:not(.thumbnail)');
  if(media instanceof HTMLElement) {
    media.style.setProperty('opacity', '0');
    media.style.setProperty('will-change', 'opacity');
  }
  const thumb = el.querySelector('.thumbnail');
  if(thumb instanceof HTMLElement) {
    thumb.style.setProperty('position', 'absolute');
    thumb.style.setProperty('top', '0');
    thumb.style.setProperty('left', '0');
  }
};

// With no separate media element the thumb is left in place rather than torn out.
const fadeInMediaAndCleanupThumbs = (el: HTMLElement) => {
  const media = el.querySelector('.media-sticker:not(.thumbnail)');
  if(!(media instanceof HTMLElement)) return;
  startDomFadeIn(media);
  setTimeout(() => {
    el.querySelectorAll('.thumbnail').forEach((t) => t.remove());
  }, CUSTOM_EMOJI_FADE_IN_DURATION);
};

(window as any).syncedPlayers = syncedPlayers;
(window as any).emojiRenderers = emojiRenderers;

if(!customElements.get(TAG_NAME)) {
  customElements.define(TAG_NAME, CustomEmojiRendererElement);
}

if(import.meta.hot) import.meta.hot.accept();
