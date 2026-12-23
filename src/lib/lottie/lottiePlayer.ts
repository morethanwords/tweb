import type {AnimationItemGroup, AnimationItemWrapper} from '@components/animationIntersector';
import type {Middleware} from '@helpers/middleware';
import type {LiteModeKey} from '@helpers/liteMode';
import IS_APPLE_MX from '@environment/appleMx';
import {IS_ANDROID, IS_APPLE_MOBILE, IS_APPLE, IS_SAFARI} from '@environment/userAgent';
import EventListenerBase from '@helpers/eventListenerBase';
import {doubleRaf} from '@helpers/schedulers';
import mediaSizes from '@helpers/mediaSizes';
import clamp from '@helpers/number/clamp';
import lottieMessagePort, {LottieOffscreenInit, LottieWorkerMethods} from '@lib/lottie/lottieMessagePort';
import SHOULD_RENDER_OFFSCREEN from '@lib/lottie/shouldRenderOffscreen';
import IS_IMAGE_BITMAP_SUPPORTED from '@environment/imageBitmapSupport';
import framesCache, {FramesCache, FramesCacheItem} from '@helpers/framesCache';
import customProperties from '@helpers/dom/customProperties';
import readValue from '@helpers/solid/readValue';
import applyColorOnContext, {LottieColor, lottieColorToString} from '@helpers/canvas/applyColorOnContext';
import {ensureCompositor, ensureDecodeChannel} from '@lib/customEmoji/compositorChannels';
import compositorMessagePort from '@lib/customEmoji/compositorMessagePort';
import IS_SHARED_WORKER_OFFSCREEN_CANVAS_SUPPORTED from '@environment/sharedWorkerOffscreenCanvasSupport';
import onCanvasRestored from '@helpers/canvas/onCanvasRestored';

export type LottieOptions = {
  container: HTMLElement | HTMLElement[],
  middleware?: Middleware,
  canvas?: HTMLCanvasElement,
  autoplay?: boolean,
  animationData: Blob,
  loop?: LottiePlayer['loop'],
  width?: number,
  height?: number,
  group?: AnimationItemGroup,
  noCache?: boolean,
  needUpscale?: boolean,
  skipRatio?: number,
  initFrame?: number,
  color?: LottieColor,
  textColor?: WrapSomethingOptions['textColor'],
  name?: string,
  skipFirstFrameRendering?: boolean,
  toneIndex?: number,
  sync?: boolean,
  liteModeKey?: LiteModeKey,
  noOffscreen?: boolean,
  compositorDelivery?: boolean
};

export {applyColorOnContext};
export type {LottieColor};

export function getLottiePixelRatio(width: number, height: number, needUpscale?: boolean) {
  let pixelRatio = clamp(window.devicePixelRatio, 1, 2);
  if(pixelRatio > 1 && !needUpscale) {
    if(width > 90 && height > 90) {
      if(!IS_APPLE && mediaSizes.isMobile) {
        pixelRatio = 1;
      }
    } else if((width > 60 && height > 60) || IS_ANDROID) {
      pixelRatio = Math.max(1.5, pixelRatio - 1.5);
    }
  }

  return pixelRatio;
}

export type LottiePlayerEvents = {
  enterFrame: (frameNo: number) => void,
  ready: () => void,
  firstFrame: () => void,
  error: (error: unknown) => void,
  cached: () => void,
  destroy: () => void,
  reqIdChanged: (payload: {previousReqId: number, reqId: number}) => void
};

// doubleRaf cycles ensurePresented waits after the present ack before reporting the frame on screen; empirically tuned against the no-blink e2e test
const PRESENT_PAINT_WAITS = 3;

export default class LottiePlayer extends EventListenerBase<LottiePlayerEvents> implements AnimationItemWrapper {
  public static CACHE = framesCache;

  public reqId: number;
  public offscreen: 'canvas' | 'emoji' | false = false;
  public workerId: number;
  private _curFrame: number;
  private frameCount: number;
  private fps: number;
  private skipDelta: number;
  public name: string;
  public cacheName: string;
  // where its frames are kept, shared with the players of its cache name - but not for a player the renderers share (`sync`): letting it go, a renderer closes the last frame it took, which another player would draw again
  private framesCacheName: string;
  private toneIndex: number;

  public width = 0;
  public height = 0;

  public el: HTMLElement[];
  public canvas: HTMLCanvasElement[];
  public contexts: CanvasRenderingContext2D[];

  public destroyed = false;
  public loadPromise: Promise<void>;
  public error: unknown;
  public paused = true;
  public direction = 1;
  private speed = 1;
  public autoplay = true;
  public _autoplay: boolean; // ! will be used to store original value for settings.stickers.loop
  public loop: number | boolean = true;
  public _loop: LottiePlayer['loop'];
  public group: AnimationItemGroup = '';
  public liteModeKey: LiteModeKey;

  private frInterval: number;
  private frThen: number;
  private rafId: number;

  private cache: FramesCacheItem;
  private imageData: ImageData;
  public clamped: Uint8ClampedArray;
  private cachingDelta = 0;

  private initFrame: number;
  private color: LottieOptions['color'];
  private textColor: LottieOptions['textColor'];

  public minFrame: number;
  public maxFrame: number;

  private playedTimes = 0;

  private currentMethod: LottiePlayer['mainLoopForwards'] | LottiePlayer['mainLoopBackwards'];
  private frameListener: (currentFrame: number) => void;
  private skipFirstFrameRendering: boolean;
  private playToFrameOnFrameCallback: (frameNo: number) => void;

  public overrideRender: (frame: ImageData | HTMLCanvasElement | ImageBitmap) => void;
  private renderedFirstFrame: boolean;
  private paintedFrameNo: number;
  private paints = 0;

  private raw: boolean;
  private clearCacheOnRafId: number;

  private offscreenCanvases: OffscreenCanvas[];
  private offscreenViaCompositor: boolean;
  private offscreenLoadFailed: boolean;
  private pixelRatio: number;

  private freeRunning: boolean;
  private freeRunBarred: boolean;
  private freeRunEpoch: {frame: number, time: number};
  private failed = false;

  constructor({el, options}: {
    el: LottiePlayer['el'],
    options: LottieOptions
  }) {
    super(true);

    this.reqId = lottieMessagePort.getNextTaskId();
    this.workerId = lottieMessagePort.getNextWorkerIndex();
    this.el = el;

    for(const i in options) {
      if(this.hasOwnProperty(i)) {
        // @ts-ignore
        this[i] = options[i];
      }
    }

    this._loop = this.loop;
    this._autoplay = this.autoplay;

    this.initFrame = options.initFrame;
    this.color = options.color;
    this.textColor = options.textColor;
    this.name = options.name;
    this.skipFirstFrameRendering = options.skipFirstFrameRendering;
    this.toneIndex = options.toneIndex;
    this.raw = false;
    this.liteModeKey = options.liteModeKey;

    if(this.name) {
      this.cacheName = LottiePlayer.CACHE.generateName(
        this.name,
        this.width,
        this.height,
        this.color,
        this.toneIndex
      );
      this.framesCacheName = options.sync ? this.cacheName + '-shared' : this.cacheName;
    }

    const eligible = SHOULD_RENDER_OFFSCREEN &&
      !options.noOffscreen &&
      !options.canvas && // LottieIcon shares ONE caller canvas across players
      !this.raw;
    this.offscreen = !eligible ? false : (options.sync ? (options.compositorDelivery ? 'emoji' : false) : 'canvas');
    // OffscreenCanvas present is incompatible with a SharedWorker (IS_SHARED_WORKER_OFFSCREEN_CANVAS_SUPPORTED): route 'canvas' stickers through the per-tab compositor worker; the shared lottie worker keeps decoding and ships ImageBitmaps
    this.offscreenViaCompositor = this.offscreen === 'canvas' && !IS_SHARED_WORKER_OFFSCREEN_CANVAS_SUPPORTED;
    if(this.offscreen && this.cacheName) {
      this.workerId = lottieMessagePort.getWorkerIndexForName(this.cacheName);
    }

    let skipRatio: number;
    if(options.skipRatio !== undefined) skipRatio = options.skipRatio;
    else if(
      (IS_ANDROID || IS_APPLE_MOBILE || (IS_APPLE && !IS_SAFARI && !IS_APPLE_MX)) &&
      this.width < 100 &&
      this.height < 100 &&
      !options.needUpscale
    ) {
      skipRatio = 0.5;
    }

    this.skipDelta = skipRatio !== undefined ? 1 / skipRatio | 0 : 1;

    const pixelRatio = this.pixelRatio = getLottiePixelRatio(this.width, this.height, options.needUpscale);

    this.width = Math.round(this.width * pixelRatio);
    this.height = Math.round(this.height * pixelRatio);

    if(!options.noCache) {
      // size is checked after scaling: popup and sidebar stickers are 80x80 and 68x68 and need 75%
      if(IS_APPLE && this.width > 100 && this.height > 100) {
        this.cachingDelta = 2; // 2 // 50%
      } else if(this.width < 100 && this.height < 100) {
        this.cachingDelta = Infinity; // 100%
      } else {
        this.cachingDelta = 4; // 75%
      }
    }

    if(this.offscreen === 'emoji') {
      this.canvas = [];
    } else if(!this.canvas) {
      this.canvas = this.createCanvases(pixelRatio);

      if(this.offscreen) {
        this.offscreenCanvases = this.canvas.map((canvas) => {
          canvas.dataset.offscreen = '1';
          return canvas.transferControlToOffscreen();
        });
      }
    }

    if(this.offscreen) {
      this.contexts = [];
      this.cache = FramesCache.createCache();
    } else {
      this.initLegacySurfaces();
    }
  }

  private createCanvases(pixelRatio: number) {
    return this.el.map(() => {
      const canvas = document.createElement('canvas');
      canvas.classList.add('lottie');
      canvas.width = this.width;
      canvas.height = this.height;
      canvas.dpr = pixelRatio;
      return canvas;
    });
  }

  private initLegacySurfaces() {
    this.contexts = this.canvas.map((canvas) => canvas.getContext('2d'));
    onCanvasRestored(this.canvas, this.repaintAfterLoss);

    if(!IS_IMAGE_BITMAP_SUPPORTED || this.raw) {
      this.imageData = new ImageData(this.width, this.height);
      this.clamped = new Uint8ClampedArray(this.width * this.height * 4);
    }

    if(this.name) {
      this.cache = LottiePlayer.CACHE.getCache(this.framesCacheName);
    } else {
      this.cache ??= FramesCache.createCache();
    }
  }

  // a lost GPU (a laptop put to sleep) empties the canvases: the frame they showed is painted again, unless one is painted first, even by a player that plays: a pause may yet cancel its next frame
  private repaintAfterLoss = () => {
    // one rendered elsewhere (`overrideRender`, a reaction's effect) is drawn there by its owner, whose own frames it counts
    if(this.destroyed || this.overrideRender || this.paintedFrameNo === undefined) {
      return;
    }

    const paints = this.paints;
    this.requestFrame(this.paintedFrameNo, (frame, frameNo) => {
      if(this.paints === paints) {
        this.paintFrame(frame, frameNo);
      }
    });
  };

  public setSize(width: number, height: number) {
    this.width = width;
    this.height = height;

    if(this.offscreen) { // writing a transferred placeholder's .width throws
      if(this.offscreenViaCompositor) {
        compositorMessagePort.invokeCompositorVoid('resizeSticker', {reqId: this.reqId, width, height});
      } else {
        this.sendQueryVoid('resizeCanvases', {width, height});
      }
      return;
    }

    this.canvas.forEach((canvas) => {
      canvas.width = width;
      canvas.height = height;
    });
  }

  private clearCache() {
    if(this.offscreen) {
      this.sendQueryVoid('clearFramesCache');
      return;
    }

    if(this.cachingDelta === Infinity) {
      return;
    }

    if(this.cacheName && this.cache.counter > 1) { // skip clearing because same sticker can be still visible
      return;
    }

    this.cache.clearCache();
  }

  public clearCacheWhenSafe() {
    if(this.offscreen) {
      this.clearCache();
      return;
    }

    if(this.rafId) {
      this.clearCacheOnRafId = this.rafId;
    } else {
      this.clearCache();
    }
  }

  public sendQuery<T extends keyof LottieWorkerMethods>(
    method: T,
    payload?: Omit<Parameters<LottieWorkerMethods[T]>[0], 'reqId'>,
    transfer?: Transferable[]
  ): Promise<Awaited<ReturnType<LottieWorkerMethods[T]>>> {
    return lottieMessagePort.invokeLottie(
      this.workerId,
      method,
      {...payload, reqId: this.reqId},
      transfer
    ) as any;
  }

  public fail(error: unknown) {
    if(this.destroyed || this.failed) {
      return;
    }

    this.failed = true;
    this.error = error;
    this.dispatchEvent('error', error);
  }

  public get hasFailed() {
    return this.failed;
  }

  public sendQueryVoid<T extends keyof LottieWorkerMethods>(
    method: T,
    payload?: Omit<Parameters<LottieWorkerMethods[T]>[0], 'reqId'>,
    transfer?: Transferable[]
  ) {
    lottieMessagePort.invokeLottieVoid(
      this.workerId,
      method,
      {...payload, reqId: this.reqId} as any,
      transfer
    );
  }

  public exportFrame(frameNo?: number) {
    return this.sendQuery('exportFrame', {frameNo});
  }

  public nudgePresent() {
    if(this.offscreen === 'canvas' && this.renderedFirstFrame) {
      if(this.offscreenViaCompositor) {
        compositorMessagePort.invokeCompositorVoid('presentSticker', {reqId: this.reqId});
      } else {
        this.sendQueryVoid('presentFrame', {frameNo: this.curFrame});
      }
    }
  }

  // Resolves once the current frame is on the placeholder canvas, so a caller can drop the underlay without flashing a blank cell: re-presents the staged frame (a commit while the canvas was detached can be lost), waits for the worker ack, then PRESENT_PAINT_WAITS of the tab's own paints (the SharedWorker pushes the placeholder some frames after the ack, with no event). Non-offscreen players paint synchronously
  public async ensurePresented(): Promise<void> {
    if(this.offscreen !== 'canvas' || !this.renderedFirstFrame || this.destroyed) {
      return;
    }

    if(this.offscreenViaCompositor) {
      await compositorMessagePort.invokeCompositor('presentSticker', {reqId: this.reqId}).catch(() => {});
    } else {
      await this.sendQuery('presentFrame', {frameNo: this._curFrame}).catch(() => {});
    }

    for(let i = 0; i < PRESENT_PAINT_WAITS && !this.destroyed; ++i) {
      await doubleRaf();
    }
  }

  public get hasRenderedFirstFrame() {
    return this.renderedFirstFrame;
  }

  public onFirstFrame(callback: () => void) {
    if(this.renderedFirstFrame) {
      callback();
    } else {
      this.addEventListener('firstFrame', callback, {once: true});
    }
  }

  private getResolvedColor(): string {
    if(this.color) {
      return lottieColorToString(this.color);
    }

    if(this.textColor) {
      return customProperties.getPropertyAsColor(readValue(this.textColor));
    }
  }

  private sendColorToWorker(reTint: boolean) {
    if(this.offscreenViaCompositor) {
      compositorMessagePort.invokeCompositorVoid('configSticker', {reqId: this.reqId, color: this.getResolvedColor()});
      return;
    }

    this.sendQueryVoid('setColor', {color: this.getResolvedColor(), reTint});
  }

  public loadFromData(data: LottieOptions['animationData'], wasmUrl: string): Promise<void> {
    if(this.offscreenViaCompositor) {
      ensureCompositor();
      ensureDecodeChannel(this.workerId);
      compositorMessagePort.invokeCompositorVoid('attachSticker', {
        reqId: this.reqId,
        canvases: this.offscreenCanvases || [],
        color: this.getResolvedColor()
      }, this.offscreenCanvases?.slice());
    } else if(this.offscreen === 'emoji') {
      // FIFO: the compositor port rides the same UI->worker port as this loadFromData, so the worker holds it before this item's first frame
      ensureDecodeChannel(this.workerId);
    }

    const compositorDelivery = this.offscreen === 'emoji' || this.offscreenViaCompositor;
    const offscreen: LottieOffscreenInit = this.offscreen ? {
      canvases: compositorDelivery ? [] : (this.offscreenCanvases || []),
      cacheName: this.cacheName,
      cachingDelta: this.cachingDelta,
      color: compositorDelivery ? undefined : this.getResolvedColor(),
      compositorDelivery: compositorDelivery || undefined
    } : undefined;
    const transfer = offscreen?.canvases.length ? offscreen.canvases.slice() : undefined;
    this.offscreenCanvases = undefined;

    return this.sendQuery('loadFromData', {
      blob: data,
      wasmUrl,
      width: this.width,
      height: this.height,
      toneIndex: this.toneIndex,
      raw: this.raw,
      offscreen
    }, transfer).then(({frameCount, fps}) => {
      if(this.destroyed) {
        return;
      }

      return this.onLoad(frameCount, fps);
    }).catch((err) => {
      if(this.offscreen && !this.offscreenLoadFailed && !this.destroyed) {
        // retry once in legacy mode with fresh canvases (nothing is DOM-appended before firstFrame)
        console.error('offscreen loadFromData error, retrying legacy:', err, this);
        this.offscreenLoadFailed = true;
        this.sendQuery('destroy');
        if(this.offscreenViaCompositor) {
          compositorMessagePort.invokeCompositorVoid('detachSticker', {reqId: this.reqId});
          this.offscreenViaCompositor = false;
        }
        const previousReqId = this.reqId;
        this.reqId = lottieMessagePort.getNextTaskId();
        this.dispatchEvent('reqIdChanged', {previousReqId, reqId: this.reqId}); // keep lottieLoader.players re-keyed to the new id
        this.offscreen = false;
        this.canvas = this.createCanvases(this.pixelRatio);
        this.initLegacySurfaces();
        return this.loadFromData(data, wasmUrl);
      }

      console.error(err, data, this);
      throw err;
    });
  }

  public get curFrame() {
    return this.freeRunning ? this.estimateFreeRunFrame() : this._curFrame;
  }

  public set curFrame(frame: number) {
    this.downgradeFreeRun();
    this._curFrame = frame;
  }

  public addEventListener<T extends keyof LottiePlayerEvents>(
    name: T,
    callback: LottiePlayerEvents[T],
    options?: boolean | AddEventListenerOptions
  ) {
    super.addEventListener(name, callback, options);

    if(name === 'enterFrame' && this.freeRunning && (callback as any) !== this.frameListener) {
      this.downgradeFreeRun();
    }
  }

  private hasExternalEnterFrameListeners() {
    const listeners = this.listeners.enterFrame;
    if(!listeners) {
      return false;
    }

    for(const listener of listeners) {
      if(listener.callback !== this.frameListener) {
        return true;
      }
    }

    return false;
  }

  private canFreeRun() {
    return !!this.offscreen &&
      !this.freeRunBarred &&
      typeof this.loop === 'boolean' && // only booleans free-run in the worker; a numeric loop stays on the UI clock where onLap counts
      this.renderedFirstFrame &&
      !this.hasExternalEnterFrameListeners();
  }

  public onFreeRunStopped(curFrame: number, error: string) {
    if(!this.freeRunning || this.destroyed) {
      return;
    }

    console.error('Lottie free-run stopped, falling back to command mode:', error, this);
    this.freeRunBarred = true;
    this.freeRunning = false;
    this.freeRunEpoch = undefined;
    this._curFrame = curFrame;
    if(!this.paused) {
      this.setMainLoop();
    }
  }

  public onFreeRunEnded(curFrame: number) {
    if(!this.freeRunning || this.destroyed) {
      return;
    }

    this.freeRunning = false;
    this.freeRunEpoch = undefined;
    this._curFrame = curFrame;
    ++this.playedTimes;
    this.autoplay = false; // a finished play-once must not stay autoplay, or animationIntersector re-plays it on every scroll/visibility tick
    this.pause(false);
    this.clearCacheWhenSafe();
  }

  private estimateFreeRunFrame() {
    const epoch = this.freeRunEpoch;
    if(!epoch || !this.frInterval) {
      return this._curFrame;
    }

    const ticks = (Date.now() - epoch.time) / this.frInterval | 0;
    const {skipDelta, minFrame, maxFrame} = this;
    if(!(maxFrame >= minFrame) || !(skipDelta > 0)) {
      return epoch.frame;
    }

    // mirror the worker's lap arithmetic exactly (advance by skipDelta, snap to the opposite bound when exceeding): a plain modulo drifts when skipDelta doesn't divide the range
    const forwards = this.direction === 1;
    const ticksToWrap = Math.floor((forwards ? maxFrame - epoch.frame : epoch.frame - minFrame) / skipDelta) + 1;
    if(ticks < ticksToWrap) {
      return epoch.frame + ticks * skipDelta * this.direction;
    }

    if(!this.loop) {
      return forwards ? maxFrame : minFrame;
    }

    const lapTicks = Math.floor((maxFrame - minFrame) / skipDelta) + 1;
    const offset = ((ticks - ticksToWrap) % lapTicks) * skipDelta;
    return forwards ? minFrame + offset : maxFrame - offset;
  }


  private engageFreeRun() {
    const frame = this._curFrame = this.curFrame;
    this.freeRunning = true;
    this.freeRunEpoch = {frame, time: Date.now()};
    this.sendQueryVoid('playFreeRun', {
      curFrame: frame,
      frInterval: this.frInterval,
      skipDelta: this.skipDelta,
      direction: this.direction,
      minFrame: this.minFrame,
      maxFrame: this.maxFrame,
      loop: !!this.loop
    });
  }

  private downgradeFreeRun() {
    if(!this.freeRunning) {
      return;
    }

    const estimated = this._curFrame = this.estimateFreeRunFrame();
    this.freeRunning = false;

    if(this.destroyed) {
      return;
    }

    this.sendQuery('pauseFreeRun').then((result) => {
      if(this.destroyed || this.freeRunning) {
        return;
      }

      if(result?.curFrame !== undefined && this._curFrame === estimated) {
        this._curFrame = result.curFrame;
      }

      if(!this.paused) {
        this.setMainLoop();
      }
    });
  }

  private updateFreeRunParams() {
    this._curFrame = this.estimateFreeRunFrame();
    this.frInterval = 1000 / this.fps / this.speed * this.skipDelta;
    this.freeRunEpoch = {frame: this._curFrame, time: Date.now()};
    this.sendQueryVoid('updateFreeRun', {
      frInterval: this.frInterval,
      direction: this.direction,
      minFrame: this.minFrame,
      maxFrame: this.maxFrame
    });
  }

  public onPlaybackParamsMutated() {
    if(this.freeRunning && this.loop !== true) {
      this.downgradeFreeRun();
    }
  }

  public play() {
    if(!this.paused) {
      return;
    }

    this.paused = false;
    this.setMainLoop();
  }

  public pause(clearPendingRAF = true) {
    if(this.paused) {
      return;
    }

    this.paused = true;
    this.downgradeFreeRun();
    if(clearPendingRAF) {
      clearTimeout(this.rafId);
      this.rafId = undefined;
    }
  }

  private resetCurrentFrame() {
    return this.curFrame = this.initFrame ?? (this.direction === 1 ? this.minFrame : this.maxFrame);
  }

  public stop(renderFirstFrame = true) {
    this.pause();

    const curFrame = this.resetCurrentFrame();
    if(renderFirstFrame) {
      this.requestFrame(curFrame);
    }
  }

  public restart() {
    this.stop(false);
    this.play();
  }

  public playOrRestart() {
    if(!this.paused) {
      return;
    }

    if(this.curFrame === this.maxFrame) {
      this.restart();
    } else {
      this.play();
    }
  }

  public setSpeed(speed: number) {
    if(this.speed === speed) {
      return;
    }

    this.speed = speed;

    if(this.freeRunning) {
      this.updateFreeRunParams();
      return;
    }

    if(!this.paused) {
      this.setMainLoop();
    }
  }

  public setDirection(direction: number) {
    if(this.direction === direction) {
      return;
    }

    this.direction = direction;

    if(this.freeRunning) {
      this.updateFreeRunParams();
      return;
    }

    if(!this.paused) {
      this.setMainLoop();
    }
  }

  public remove() {
    if(this.destroyed) {
      return;
    }

    this.destroyed = true;
    this.pause();
    this.sendQuery('destroy');
    if(this.offscreenViaCompositor) {
      compositorMessagePort.invokeCompositorVoid('detachSticker', {reqId: this.reqId});
    }
    if(this.cacheName && !this.offscreen) LottiePlayer.CACHE.releaseCache(this.framesCacheName);
    this.dispatchEvent('destroy');
    this.cleanup();
  }

  public applyColor(context: CanvasRenderingContext2D) {
    applyColorOnContext(
      context,
      this.color || customProperties.getPropertyAsColor(readValue(this.textColor)),
      0,
      0,
      this.width,
      this.height
    );
  }

  public applyColorForAllContexts() {
    if(!this.color && !this.textColor) {
      return;
    }

    if(this.offscreen) {
      this.sendColorToWorker(true);
      return;
    }

    this.contexts.forEach((context) => {
      this.applyColor(context);
    });
  }

  private renderFrame2(frame: Uint8ClampedArray | HTMLCanvasElement | ImageBitmap, frameNo: number) {
    if(this.offscreen === 'emoji' || this.offscreenViaCompositor) {
      this.renderedFirstFrame = true;
      this.dispatchEvent('enterFrame', frameNo);
      return;
    }

    if(this.offscreen) {
      if(!this.renderedFirstFrame) {
        this.renderedFirstFrame = true;
        this.sendQuery('presentFrame', {frameNo}).then(() => {
          if(this.destroyed) {
            return;
          }

          this.dispatchEvent('enterFrame', frameNo);
        }).catch((err) => this.fail(err));
      } else {
        this.sendQueryVoid('presentFrame', {frameNo});
        this.dispatchEvent('enterFrame', frameNo);
      }

      return;
    }

    try {
      this.paintFrame(frame, frameNo);
      this.dispatchEvent('enterFrame', frameNo);
    } catch(err) {
      console.error('LottiePlayer renderFrame error:', err, this);
      this.autoplay = false;
      this.pause();
      this.fail(err);
    }
  }

  private paintFrame(frame: Parameters<LottiePlayer['renderFrame2']>[0], frameNo: number) {
    if(frame instanceof Uint8ClampedArray) {
      this.imageData.data.set(frame);
    }

    this.contexts.forEach((context, idx) => {
      let cachedSource: HTMLCanvasElement | ImageBitmap = this.cache.framesNew.get(frameNo);
      if(!(frame instanceof Uint8ClampedArray)) {
        cachedSource = frame;
      } else if(idx > 0) {
        cachedSource = this.canvas[0];
      }

      if(!cachedSource) {
        const c = document.createElement('canvas');
        c.width = context.canvas.width;
        c.height = context.canvas.height;
        c.getContext('2d').putImageData(this.imageData, 0, 0);
        this.cache.framesNew.set(frameNo, c);
        cachedSource = c;
      }

      if(this.overrideRender && this.renderedFirstFrame) {
        this.overrideRender(cachedSource || this.imageData);
      } else if(cachedSource) {
        context.clearRect(0, 0, cachedSource.width, cachedSource.height);
        context.drawImage(cachedSource, 0, 0);
      } else {
        context.putImageData(this.imageData, 0, 0);
      }

      if(this.color || this.textColor) {
        this.applyColor(context);
      }

      if(!this.renderedFirstFrame) {
        this.renderedFirstFrame = true;
      }
    });

    this.paintedFrameNo = frameNo;
    ++this.paints;
  }

  public renderFrame(frame: Parameters<LottiePlayer['renderFrame2']>[0], frameNo: number) {
    const canCacheFrame = this.cachingDelta && (frameNo % this.cachingDelta || !frameNo);
    if(canCacheFrame) {
      if(frame instanceof Uint8ClampedArray && !this.cache.frames.has(frameNo)) {
        this.cache.frames.set(frameNo, new Uint8ClampedArray(frame));
      } else if(IS_IMAGE_BITMAP_SUPPORTED && frame instanceof ImageBitmap && !this.cache.framesNew.has(frameNo)) {
        this.cache.framesNew.set(frameNo, frame);
      }
    }

    if(this.frInterval) {
      const now = Date.now(), delta = now - this.frThen;

      if(delta < 0) {
        const timeout = this.frInterval > -delta ? -delta % this.frInterval : this.frInterval;
        if(this.rafId) clearTimeout(this.rafId);
        const rafId = this.rafId = window.setTimeout(() => {
          this.renderFrame2(frame, frameNo);

          if(this.clearCacheOnRafId === rafId) {
            this.clearCacheOnRafId = undefined;
            this.clearCache();
          }
        }, timeout);
        return;
      }
    }

    this.renderFrame2(frame, frameNo);
  }

  public requestFrame(frameNo: number, paint?: (frame: Parameters<LottiePlayer['renderFrame2']>[0], frameNo: number) => void) {
    const render = paint || ((frame: Parameters<LottiePlayer['renderFrame2']>[0], frameNo: number) => this.renderFrame(frame, frameNo));
    if(this.offscreen) {
      this.sendQuery('renderFrame', {frameNo}).then(({frameNo}) => {
        if(this.destroyed) {
          return;
        }

        this.renderFrame(undefined, frameNo);
      }).catch((err) => this.fail(err));
      return;
    }

    const frame = this.cache.frames.get(frameNo);
    const frameNew = this.cache.framesNew.get(frameNo);
    if(frameNew) {
      render(frameNew, frameNo);
    } else if(frame) {
      render(frame, frameNo);
    } else {
      if(this.clamped && !this.clamped.length) {
        this.clamped = new Uint8ClampedArray(this.width * this.height * 4);
      }

      this.sendQuery('renderFrame', {frameNo}, this.clamped ? [this.clamped.buffer] : undefined)
      .then(({frame, frameNo}) => {
        if(this.destroyed) {
          return;
        }

        if(this.clamped !== undefined && frame instanceof Uint8ClampedArray) {
          this.clamped = frame;
        }

        render(frame, frameNo);
      }).catch((err) => this.fail(err));
    }
  }

  private onLap() {
    ++this.playedTimes;
    if(typeof(this.loop) === 'number' && this.playedTimes >= this.loop) {
      this.loop =
        this.autoplay =
        this._loop =
        this._autoplay =
        false;
    }

    if(!this.loop) {
      this.pause(false);
      this.clearCacheWhenSafe();
      return false;
    }

    return true;
  }

  private mainLoopForwards() {
    const {skipDelta, minFrame, maxFrame} = this;
    // count the lap via onLap (which may end playback) BEFORE choosing the wrap target, so the final lap parks on the last frame instead of flashing back to the start
    if((this.curFrame + skipDelta) > maxFrame) {
      const keepLooping = this.onLap();
      this.requestFrame(this.curFrame = keepLooping ? minFrame : maxFrame);
      return keepLooping;
    }

    this.requestFrame(this.curFrame += skipDelta);
    return true;
  }

  private mainLoopBackwards() {
    const {skipDelta, minFrame, maxFrame} = this;
    if((this.curFrame - skipDelta) < minFrame) {
      const keepLooping = this.onLap();
      this.requestFrame(this.curFrame = keepLooping ? maxFrame : minFrame);
      return keepLooping;
    }

    this.requestFrame(this.curFrame -= skipDelta);
    return true;
  }

  public setMainLoop() {
    clearTimeout(this.rafId);
    this.rafId = undefined;

    this.frInterval = 1000 / this.fps / this.speed * this.skipDelta;
    this.frThen = Date.now() - this.frInterval;

    if(!this.paused && this.canFreeRun()) {
      this.engageFreeRun();
      return;
    }

    const method = (this.direction === 1 ? this.mainLoopForwards : this.mainLoopBackwards).bind(this);
    this.currentMethod = method;

    if(this.frameListener) {
      const lastResult = this.listenerResults.enterFrame;
      if(lastResult !== undefined) {
        this.frameListener(this.curFrame);
      }
    }
  }

  public playPart(options: {
    from: number,
    to: number,
    callback?: () => void
  }) {
    this.pause();

    const {from, to, callback} = options;
    this.curFrame = from - 1;

    return this.playToFrame({
      frame: to,
      direction: to > from ? 1 : -1,
      callback
    });
  }

  public playToFrame(options: {
    frame: number,
    speed?: number,
    direction?: number,
    callback?: () => void
  }) {
    this.pause();

    const {frame, speed, callback, direction} = options;
    this.setDirection(direction === undefined ? this.curFrame > frame ? -1 : 1 : direction);
    speed !== undefined && this.setSpeed(speed);

    const bounds = [this.curFrame, frame];
    if(this.direction === -1) bounds.reverse();

    this.loop = false;
    this.setMinMax(bounds[0], bounds[1]);

    if(this.playToFrameOnFrameCallback) {
      this.removeEventListener('enterFrame', this.playToFrameOnFrameCallback);
    }

    if(callback) {
      this.playToFrameOnFrameCallback = (frameNo: number) => {
        if(frameNo === frame) {
          this.removeEventListener('enterFrame', this.playToFrameOnFrameCallback);
          callback();
        }
      };

      this.addEventListener('enterFrame', this.playToFrameOnFrameCallback);
    }

    this.play();
  }

  public setColor(color: LottieColor | string, renderIfPaused: boolean) {
    if(typeof(color) === 'string') {
      this.textColor = color;
    } else {
      this.color = color;
    }

    if(this.offscreen) {
      this.sendColorToWorker(renderIfPaused && this.paused);
      return;
    }

    if(renderIfPaused && this.paused) {
      this.applyColorForAllContexts();
    }
  }

  private setMinMax(minFrame = 0, maxFrame = this.frameCount - 1) {
    this.minFrame = minFrame;
    this.maxFrame = maxFrame;
  }

  public async onLoad(frameCount: number, fps: number) {
    this.frameCount = frameCount;
    this.fps = fps;
    this.setMinMax();
    if(this.initFrame !== undefined) {
      this.initFrame = clamp(this.initFrame, this.minFrame, this.maxFrame);
    }

    const curFrame = this.resetCurrentFrame();

    if(this.fps < 60 && this.skipDelta !== 1) {
      const diff = 60 / fps;
      this.skipDelta = this.skipDelta / diff | 0;
    }

    this.frInterval = 1000 / this.fps / this.speed * this.skipDelta;
    this.frThen = Date.now() - this.frInterval;

    // Caching at once is not possible: a tiger sticker takes 519ms to render; rendering 75% and taking each frame from the worker takes 475ms (100% would be 593ms, 84ms lost on transfer)

    !this.skipFirstFrameRendering && this.requestFrame(curFrame);
    this.dispatchEvent('ready');
    this.addEventListener('enterFrame', () => {
      // append the canvas BEFORE firstFrame so its listeners see it attached and can re-present / retire the thumb without racing the mount
      if(this.canvas[0] && !this.canvas[0].parentNode && this.el?.[0] && !this.overrideRender) {
        this.el.forEach((container, idx) => container.append(this.canvas[idx]));
        this.nudgePresent();
      }

      this.dispatchEvent('firstFrame');

      this.frameListener = () => {
        if(this.paused || this.freeRunning || !this.currentMethod) { // freeRunning: a stale in-flight ack must not re-ignite the chain
          return;
        }

        // First-frame readiness and the onLoad listener block free-run at startup. Retry here to avoid waiting for a pause and resume.
        if(this.canFreeRun()) {
          this.engageFreeRun();
          return;
        }

        const time = Date.now();

        this.frThen = time + this.frInterval;
        const canContinue = this.currentMethod();
        if(!canContinue && !this.loop && this.autoplay) {
          this.autoplay = false;
        }
      };

      this.addEventListener('enterFrame', this.frameListener);

      // ! fix autoplaying since there will be no animationIntersector for it
      if(this.group === 'none' && this.autoplay) {
        this.play();
      }
    }, {once: true});
  }
}
