import ctx from '@environment/ctx';
import IS_IMAGE_BITMAP_SUPPORTED from '@environment/imageBitmapSupport';
import readBlobAsText from '@helpers/blob/readBlobAsText';
import applyColorOnContext, {paintFrameTinted} from '@helpers/canvas/applyColorOnContext';
import {KEPT_IN_MEMORY} from '@helpers/canvas/onCanvasRestored';
import listenMessagePort from '@helpers/listenMessagePort';
import makeError from '@helpers/makeError';
import safeAssign from '@helpers/object/safeAssign';
import lottieMessagePort, {LottieOffscreenInit} from '@lib/lottie/lottieMessagePort';
import loadTLottieWasm, {getTLottieMemoryStats, TLottieFitzModifier, TLottieHandle, TLottieWasm} from '@lib/lottie/tlottieWasm';
import {canvasBytes, readThreadMemory} from '@lib/debug/memoryStats';
import SuperMessagePort from '@lib/superMessagePort';

type WorkerFramesCacheEntry = {frames: Map<number, ImageBitmap>, refs: Set<number>, replayBytes: number};
const framesCacheByName: Map<string, WorkerFramesCacheEntry> = new Map();

// Fill holes in the partial cache only on replay. Four decode workers at most: 32 MiB of extra RGBA pixels across the pool.
const REPLAY_BUDGET = 8 * 1024 * 1024;
let replayBytes = 0;

function clearFrames(entry: WorkerFramesCacheEntry, keep?: ImageBitmap) {
  for(const bitmap of entry.frames.values()) {
    if(bitmap !== keep) bitmap.close?.();
  }
  entry.frames.clear();
  replayBytes -= entry.replayBytes;
  entry.replayBytes = 0;
}

const compositorPorts: Map<MessageEventSource, MessagePort> = new Map();

const suspendedPorts: Set<MessageEventSource> = new Set();

type RenderOffscreenResult = {frameNo: number};

export class TLottieItem {
  private tlottie: TLottieWasm;
  private handle: TLottieHandle;
  private frameCount: number;
  private fps: number;

  private dead: boolean;

  private imageData: ImageData;

  public port: MessageEventSource;
  public offscreen: boolean;
  public canvases?: OffscreenCanvas[];
  public contexts?: OffscreenCanvasRenderingContext2D[];
  private cacheName?: string;
  private cacheEntry?: WorkerFramesCacheEntry;
  private cachingDelta: number;
  private color?: string;
  private compositorDelivery?: boolean;
  private stagedFrame?: ImageBitmap;
  private stagedFrameNo: number;
  private stagedFrameInCache: boolean;

  private freeRun?: {
    timeout?: ReturnType<typeof setTimeout>,
    frThen: number,
    curFrame: number,
    frInterval: number,
    skipDelta: number,
    direction: number,
    minFrame: number,
    maxFrame: number,
    loop: boolean,
    replay?: boolean
  };
  private freeRunSuspended: boolean;

  constructor(
    private reqId: number,
    private width: number,
    private height: number,
    private wasmUrl: string,
    private raw?: boolean
  ) {
  }

  public initOffscreen(offscreen: LottieOffscreenInit) {
    this.offscreen = true;
    this.canvases = offscreen.canvases;
    // the UI cacheName is generated from pre-pixelRatio dimensions while this item renders at the scaled size, and tabs sharing the cache (SharedWorker pool) can differ in dpr: key by the scaled dimensions so a hit never serves a wrong-size bitmap
    this.cacheName = offscreen.cacheName && `${this.wasmUrl}|${offscreen.cacheName}-${this.width}x${this.height}`;
    this.cachingDelta = offscreen.cachingDelta;
    this.color = offscreen.color;
    this.compositorDelivery = offscreen.compositorDelivery;
    this.contexts = offscreen.canvases.map((canvas) => canvas.getContext('2d')!);

    if(this.cacheName) {
      let entry = framesCacheByName.get(this.cacheName);
      if(!entry) {
        framesCacheByName.set(this.cacheName, entry = {frames: new Map(), refs: new Set(), replayBytes: 0});
      }

      entry.refs.add(this.reqId);
      this.cacheEntry = entry;
    }
  }

  public init(json: string, tlottie: TLottieWasm, fitzModifier: TLottieFitzModifier, source: Blob) {
    if(this.dead) {
      throw makeError('ITEM_DESTROYED');
    }

    this.tlottie = tlottie;

    try {
      const animation = this.tlottie.createAnimation(json, fitzModifier, source);
      this.handle = animation.handle;
      this.frameCount = animation.frameCount;
      this.fps = Math.max(1, Math.min(60, animation.frameRate));

      if(!this.raw && IS_IMAGE_BITMAP_SUPPORTED) {
        this.imageData = new ImageData(this.width, this.height);
      }

      return {
        frameCount: this.frameCount,
        fps: this.fps
      };
    } catch(e) {
      console.error('init TLottieItem error:', e);
      throw e;
    }
  }

  private assertRenderable(frameNo: number) {
    if(this.dead || this.handle === undefined) {
      throw makeError('ITEM_DESTROYED');
    }

    if(this.frameCount < frameNo || frameNo < 0) {
      throw makeError('FRAME_OUT_OF_RANGE');
    }
  }

  private renderToHeap(frameNo: number): Uint8Array {
    return this.tlottie.render(this.handle, frameNo, this.width, this.height);
  }

  private heapToBitmap<T>(data: Uint8Array, use: (bitmap: ImageBitmap) => MaybePromise<T>): Promise<T> {
    this.imageData.data.set(data);
    return createImageBitmap(this.imageData).then((bitmap) => {
      if(this.dead) {
        bitmap.close();
        throw makeError('ITEM_DESTROYED');
      }

      return use(bitmap);
    });
  }

  public render(frameNo: number, clamped?: Uint8ClampedArray) {
    this.assertRenderable(frameNo);

    try {
      const data = this.renderToHeap(frameNo);

      if(this.imageData) {
        return this.heapToBitmap(data, (imageBitmap) => {
          return new SuperMessagePort.TransferableResult({frameNo, frame: imageBitmap}, [imageBitmap]);
        });
      } else {
        if(!clamped) {
          clamped = new Uint8ClampedArray(data);
        } else {
          clamped.set(data);
        }

        return new SuperMessagePort.TransferableResult({frameNo, frame: clamped}, [clamped.buffer]);
      }
    } catch(e) {
      console.error('Render error:', e);
      this.dead = true;
      throw e;
    }
  }

  public renderOffscreen(frameNo: number, withDelivery = true): RenderOffscreenResult | Promise<RenderOffscreenResult> {
    this.assertRenderable(frameNo);

    const entry = this.cacheEntry;
    const cachedBitmap = entry?.frames.get(frameNo);
    if(cachedBitmap) {
      this.stage(cachedBitmap, frameNo, true);
      return withDelivery && this.compositorDelivery ? this.deliver(frameNo) : {frameNo};
    }

    try {
      const data = this.renderToHeap(frameNo);

      return this.heapToBitmap(data, (bitmap) => {
        let inCache = false;
        if(entry && this.cachingDelta && !entry.frames.has(frameNo)) {
          inCache = !!(frameNo % this.cachingDelta || !frameNo);
          if(!inCache && this.freeRun?.replay) {
            const bytes = canvasBytes(bitmap);
            if(replayBytes + bytes <= REPLAY_BUDGET) {
              entry.replayBytes += bytes;
              replayBytes += bytes;
              inCache = true;
            }
          }

          if(inCache) entry.frames.set(frameNo, bitmap);
        }

        this.stage(bitmap, frameNo, inCache);
        return withDelivery && this.compositorDelivery ? this.deliver(frameNo) : {frameNo};
      });
    } catch(e) {
      console.error('Render error:', e);
      this.dead = true;
      throw e;
    }
  }

  // a cached bitmap must NEVER be transferred (it would detach for every other item sharing the cache): ship a copy; an uncached staged one transfers directly
  private async deliver(frameNo: number): Promise<RenderOffscreenResult> {
    const staged = this.stagedFrame;
    const port = staged ? compositorPorts.get(this.port) : undefined;
    if(!staged || !port) {
      return {frameNo};
    }

    let frame: ImageBitmap;
    if(!this.stagedFrameInCache && this.stagedFrame === staged) {
      this.stagedFrame = undefined; // stagedFrameNo stays tracked (it is exportFrame's default)
      frame = staged;
    } else {
      frame = await createImageBitmap(staged);
    }

    port.postMessage({reqId: this.reqId, frame}, [frame]);
    return {frameNo};
  }

  private stage(bitmap: ImageBitmap, frameNo: number, inCache: boolean) {
    const previous = this.stagedFrame;
    if(previous && !this.stagedFrameInCache && previous !== bitmap) {
      previous.close?.();
    }

    this.stagedFrame = bitmap;
    this.stagedFrameNo = frameNo;
    this.stagedFrameInCache = inCache;
  }

  private paintStaged(context: OffscreenCanvasRenderingContext2D) {
    if(!this.stagedFrame) {
      return;
    }

    paintFrameTinted(context, this.stagedFrame, this.color || '');
  }

  public presentFrame() {
    if(!this.stagedFrame || !this.contexts) {
      return;
    }

    for(const context of this.contexts) {
      context.clearRect(0, 0, context.canvas.width, context.canvas.height);
      this.paintStaged(context);
    }
  }

  public resizeCanvases(width: number, height: number) {
    this.canvases?.forEach((canvas) => {
      canvas.width = width;
      canvas.height = height;
    });
  }

  public setColor(color: string | undefined, reTint: boolean) {
    this.color = color;

    if(reTint && color) {
      this.contexts?.forEach((context) => {
        applyColorOnContext(context, color, 0, 0, context.canvas.width, context.canvas.height);
      });
    }
  }

  public async exportFrame(frameNo?: number) {
    frameNo ??= this.stagedFrameNo ?? 0;

    if(this.stagedFrameNo !== frameNo || !this.stagedFrame) {
      await this.renderOffscreen(frameNo, false); // no delivery - the staged bitmap must survive for the export
    }

    const canvas = new OffscreenCanvas(this.width, this.height);
    // the tab reads the frame's pixels at once: a frame on the GPU would hold its main thread till the GPU's queue is done
    const context = canvas.getContext('2d', KEPT_IN_MEMORY)!;
    this.paintStaged(context);

    const frame = canvas.transferToImageBitmap();
    return new SuperMessagePort.TransferableResult({frameNo, frame}, [frame]);
  }

  public clearFramesCache() {
    if(this.cachingDelta === Infinity) {
      return;
    }

    const entry = this.cacheEntry;
    if(!entry || entry.refs.size > 1) {
      return;
    }

    // The compositor keeps its own copy of what it was given: a staged frame that is only a cache entry goes with the cache, as an uncached one
    // was transferred, rather than stay out of the replay budget.
    const release = this.compositorDelivery && this.stagedFrameInCache;
    clearFrames(entry, release ? undefined : this.stagedFrame);
    if(release) this.stagedFrame = undefined;
    this.stagedFrameInCache = false;
  }


  public playFreeRun(params: {curFrame: number, frInterval: number, skipDelta: number, direction: number, minFrame: number, maxFrame: number, loop: boolean}) {
    this.stopFreeRun('play');
    this.freeRun = {...params, timeout: undefined, frThen: Date.now()};

    if(suspendedPorts.has(this.port)) {
      this.freeRunSuspended = true;
      return;
    }

    this.armFreeRun();
  }

  public pauseFreeRun() {
    const curFrame = this.freeRun ? this.freeRun.curFrame : this.stagedFrameNo;
    this.stopFreeRun('pause');
    return {curFrame};
  }

  public updateFreeRun(params: Partial<{frInterval: number, direction: number, minFrame: number, maxFrame: number}>) {
    const freeRun = this.freeRun;
    if(!freeRun) {
      return;
    }

    safeAssign(freeRun, params);
  }

  public suspendFreeRun() {
    const freeRun = this.freeRun;
    if(!freeRun) {
      return;
    }

    if(freeRun.timeout !== undefined) {
      clearTimeout(freeRun.timeout);
      freeRun.timeout = undefined;
    }

    this.freeRunSuspended = true;
  }

  public resumeFreeRun() {
    const freeRun = this.freeRun;
    if(!freeRun || !this.freeRunSuspended) {
      return;
    }

    this.freeRunSuspended = false;
    freeRun.frThen = Date.now();
    this.armFreeRun();
  }

  public stopFreeRun(reason = '?') {
    const freeRun = this.freeRun;
    if(!freeRun) {
      return;
    }

    if(freeRun.timeout !== undefined) {
      clearTimeout(freeRun.timeout);
    }

    this.freeRun = undefined;
    this.freeRunSuspended = false;
  }

  private armFreeRun() {
    const freeRun = this.freeRun;
    if(!freeRun || freeRun.timeout !== undefined) {
      return;
    }

    const now = Date.now();
    freeRun.frThen = Math.max(now, freeRun.frThen + freeRun.frInterval);
    freeRun.timeout = setTimeout(this.freeRunTick, freeRun.frThen - now);
  }

  private freeRunTick = async() => {
    const freeRun = this.freeRun;
    if(!freeRun || this.dead) {
      return;
    }

    freeRun.timeout = undefined;

    // Keep boundary steps in sync with LottiePlayer's command loops so handing playback between clocks preserves the end frame.
    const {curFrame, skipDelta, direction, minFrame, maxFrame, loop} = freeRun;
    const forwards = direction === 1;
    const frame = forwards ?
      ((curFrame + skipDelta) > maxFrame ? (loop ? minFrame : maxFrame) : curFrame + skipDelta) :
      ((curFrame - skipDelta) < minFrame ? (loop ? maxFrame : minFrame) : curFrame - skipDelta);
    freeRun.curFrame = frame;
    if(loop && (forwards ? frame < curFrame : frame > curFrame)) freeRun.replay = true;
    const ended = !loop && curFrame === frame &&
      (forwards ? (frame + skipDelta) > maxFrame : (frame - skipDelta) < minFrame);

    try {
      await this.renderOffscreen(frame);

      if(this.dead || this.freeRun !== freeRun || this.freeRunSuspended) {
        return;
      }

      this.presentFrame();
    } catch(err) {
      // any throw here must not kill the clock silently: hand the player back to the UI so it downgrades to command mode and logs the cause
      this.stopFreeRun('error');
      if(!this.dead) {
        lottieMessagePort.invokeVoid('freeRunStopped', {
          reqId: this.reqId,
          curFrame: freeRun.curFrame,
          error: String((err as Error)?.message || err)
        }, this.port);
      }

      return;
    }

    if(ended) {
      this.stopFreeRun('ended');
      if(!this.dead) {
        lottieMessagePort.invokeVoid('freeRunEnded', {reqId: this.reqId, curFrame: frame}, this.port);
      }

      return;
    }

    this.armFreeRun();
  };

  public destroy() {
    this.dead = true;
    this.stopFreeRun();

    if(this.handle !== undefined) {
      this.tlottie.destroyAnimation(this.handle);
    }

    if(this.offscreen) {
      const entry = this.cacheEntry;
      if(entry) {
        entry.refs.delete(this.reqId);
        if(!entry.refs.size) {
          clearFrames(entry);
          if(this.cacheName) framesCacheByName.delete(this.cacheName);
        }

        this.cacheEntry = undefined;
      }

      if(this.stagedFrame && !this.stagedFrameInCache) {
        this.stagedFrame.close?.();
      }

      this.stagedFrame = undefined;
      this.canvases = this.contexts = undefined;
    }
  }
}

const items: {[reqId: string]: TLottieItem} = {};

const destroyItem = (reqId: number | string) => {
  const item = items[reqId];
  if(!item) {
    return;
  }

  item.destroy();
  delete items[reqId];
};

const withItem = <T>(reqId: number, callback: (item: TLottieItem) => T): T | undefined => {
  const item = items[reqId];
  if(item) return callback(item);
};

const forEachItemOfSource = (source: MessageEventSource, callback: (item: TLottieItem, reqId: string) => void) => {
  for(const reqId in items) {
    const item = items[reqId];
    if(item.port === source) {
      callback(item, reqId);
    }
  }
};

lottieMessagePort.addMultipleEventsListeners({
  terminate: () => {
    ctx.close();
  },

  port: (_, __, event) => {
    lottieMessagePort.attachPort(event.ports[0]);
  },

  loadWasm: async({wasmUrl}) => {
    await loadTLottieWasm(wasmUrl);
  },

  loadFromData: async({reqId, blob, wasmUrl, width, height, toneIndex, raw, offscreen}, source) => {
    const item = items[reqId] = new TLottieItem(reqId, width, height, wasmUrl, raw);
    item.port = source;
    try {
      if(offscreen) {
        item.initOffscreen(offscreen);
      }

      const json = await readBlobAsText(blob);
      const tlottie = await loadTLottieWasm(wasmUrl);
      const fitzModifier = typeof(toneIndex) === 'number' && Number.isInteger(toneIndex) && toneIndex >= 1 && toneIndex <= 5 ?
        toneIndex as TLottieFitzModifier : 0;

      return item.init(json, tlottie, fitzModifier, blob);
    } catch(err) {
      destroyItem(reqId);
      console.error('Unable to load lottie animation:', err);
      throw err;
    }
  },

  destroy: ({reqId}) => {
    destroyItem(reqId);
  },

  renderFrame: ({reqId, frameNo, clamped}) => {
    const item = items[reqId];
    return (item.offscreen ? item.renderOffscreen(frameNo) : item.render(frameNo, clamped)) as any;
  },

  presentFrame: async({reqId, frameNo}) => {
    withItem(reqId, (item) => item.presentFrame());
    return {frameNo};
  },

  resizeCanvases: ({reqId, width, height}) => withItem(reqId, (item) => item.resizeCanvases(width, height)),

  setColor: ({reqId, color, reTint}) => withItem(reqId, (item) => item.setColor(color, reTint)),

  exportFrame: ({reqId, frameNo}) => withItem(reqId, (item) => item.exportFrame(frameNo) as any),

  clearFramesCache: ({reqId}) => withItem(reqId, (item) => item.clearFramesCache()),

  compositorPort: (_, source, event) => {
    compositorPorts.set(source, event.ports[0]);
  },

  playFreeRun: ({reqId, curFrame, frInterval, skipDelta, direction, minFrame, maxFrame, loop}) => withItem(reqId, (item) => {
    item.playFreeRun({curFrame, frInterval, skipDelta, direction, minFrame, maxFrame, loop});
  }),

  pauseFreeRun: async({reqId}) => withItem(reqId, (item) => item.pauseFreeRun()),

  updateFreeRun: ({reqId, ...params}) => withItem(reqId, (item) => item.updateFreeRun(params)),

  suspendTab: (_, source) => {
    suspendedPorts.add(source);
    forEachItemOfSource(source, (item) => item.suspendFreeRun());
  },

  debugTag: () => 'tlottie-simd-8', // bump on worker edits to verify the running bundle

  memoryStats: () => {
    let cachedFrames = 0, cachedFrameBytes = 0, itemCanvasBytes = 0, orphanedCaches = 0;
    for(const entry of framesCacheByName.values()) {
      cachedFrames += entry.frames.size;
      for(const frame of entry.frames.values()) {
        cachedFrameBytes += canvasBytes(frame);
      }

      if(!entry.refs.size) ++orphanedCaches;
    }

    const itemsArr = Object.values(items);
    for(const item of itemsArr) {
      item.canvases?.forEach((canvas) => itemCanvasBytes += canvasBytes(canvas));
    }

    const wasm = getTLottieMemoryStats();
    return readThreadMemory('lottie', {
      items: itemsArr.length,
      tabs: compositorPorts.size,
      frameCaches: framesCacheByName.size,
      orphanedFrameCaches: orphanedCaches,
      cachedFrames,
      replayBytes,
      cachedFrameGpuBytes: cachedFrameBytes,
      itemCanvasGpuBytes: itemCanvasBytes,
      wasmHeapBytes: wasm.heapBytes,
      wasmAwake: wasm.awake,
      wasmAsleep: wasm.animations - wasm.awake,
      wasmWakes: wasm.wakes,
      wasmRecycles: wasm.recycles
    }, wasm.events);
  },

  resumeTab: (_, source) => {
    suspendedPorts.delete(source);
    forEachItemOfSource(source, (item) => item.resumeFreeRun());
  }
});

if(typeof(MessageChannel) !== 'undefined') listenMessagePort(lottieMessagePort, (source) => {
  const channel = new MessageChannel();
  lottieMessagePort.attachPort(channel.port1);
  lottieMessagePort.invokeVoid('port', undefined, source, [channel.port2]);
}, (source) => {
  forEachItemOfSource(source, (item, reqId) => destroyItem(reqId));

  const compositorPort = compositorPorts.get(source);
  if(compositorPort) {
    compositorPort.close();
    compositorPorts.delete(source);
  }

  suspendedPorts.delete(source);
});
