import {createPeakRecorder, MemoryEvent} from '@lib/debug/memoryStats';
import forgetFailedRequest from '@helpers/forgetFailedRequest';

export type TLottieHandle = number;
export type TLottieFitzModifier = 0 | 1 | 2 | 3 | 4 | 5;

type TLottieExports = WebAssembly.Exports & {
  memory: WebAssembly.Memory,
  tlottie_alloc: (length: number) => number,
  tlottie_free: (pointer: number, length: number) => void,
  tlottie_new_with_options: (
    pointer: number,
    length: number,
    fitzModifier: TLottieFitzModifier,
    replacementsPointer: number,
    replacementsLength: number
  ) => TLottieHandle,
  tlottie_drop: (handle: TLottieHandle) => void,
  tlottie_width: (handle: TLottieHandle) => number,
  tlottie_height: (handle: TLottieHandle) => number,
  tlottie_frame_rate: (handle: TLottieHandle) => number,
  tlottie_frame_count: (handle: TLottieHandle) => number,
  tlottie_render: (
    handle: TLottieHandle,
    frame: number,
    width: number,
    height: number,
    antialias: number
  ) => number
};

export type TLottieAnimation = {
  handle: TLottieHandle,
  width: number,
  height: number,
  frameRate: number,
  frameCount: number
};

const getAuthoredFrameCount = (json: string, frameCount: number) => {
  if(frameCount !== 1) {
    return frameCount;
  }

  try {
    const data = JSON.parse(json);
    if(typeof(data?.ip) !== 'number' || typeof(data?.op) !== 'number') {
      return frameCount;
    }

    const authoredFrameCount = Math.floor(Math.fround(data.op) - Math.fround(data.ip));
    if(Number.isNaN(authoredFrameCount)) {
      return frameCount;
    }

    return Math.min(0xffffffff, Math.max(1, authoredFrameCount));
  } catch{
    return frameCount;
  }
};

const instantiate = async(wasmUrl: string) => {
  const response = await fetch(wasmUrl);
  if(!response.ok) {
    throw new Error(`Failed to load tlottie WebAssembly: ${response.status}`);
  }

  if(typeof(WebAssembly.instantiateStreaming) === 'function') {
    try {
      return await WebAssembly.instantiateStreaming(response.clone(), {});
    } catch(err) {
      if(err instanceof WebAssembly.CompileError) {
        throw err;
      }

      // some servers do not send application/wasm: compile the same response from an ArrayBuffer
    }
  }

  return WebAssembly.instantiate(await response.arrayBuffer(), {});
};

// Memory: a wasm heap only grows and the lottie pool's SharedWorkers outlive every tab (a tab once reached 2.8 GB, 1.45 GB of it four lottie heaps). So an animation is a source plus, while in use, an instance:
// - one not rendered for a while sleeps (instance dropped, re-created from the same immutable Blob/JSON; ~2 ms typical, ~13 ms the largest bundled);
// - what is awake is kept under a budget, idlest sleeping first; a playing one never does, so nothing is re-created over and over;
// - once the heap is far bigger than what is awake and re-creating is cheap, the whole instance is replaced by a fresh one - the only way to give the memory back
// of the estimate below, not of the heap, which runs ~2.5x higher (free space, fragments)
const AWAKE_BUDGET = 24 * 1024 * 1024;
const PLAYING_WINDOW = 2000;
const IDLE_SLEEP = 2 * 60 * 1000;
const SWEEP_INTERVAL = 15 * 1000;
// Let a scroll's burst of new animations settle before enforcing the budget.
const BUDGET_DELAY = 1000;
// Give panel closures time to release their animations before deciding whether to recycle the heap.
const RECYCLE_DELAY = 5000;
const RECYCLE_MIN_HEAP = 32 * 1024 * 1024;
const RECYCLE_MIN_HEAP_ASLEEP = 8 * 1024 * 1024;
const RECYCLE_RATIO = 4;
const RECYCLE_MAX_AWAKE_SOURCE = 256 * 1024;
// the estimate may undershoot an animation badly enough to keep the heap looking oversized: this caps the churn at one cheap re-parse a minute
const RECYCLE_MIN_INTERVAL = 60 * 1000;

type TLottieLiveAnimation = {
  pointer: number,
  source: Blob | string,
  fitzModifier: TLottieFitzModifier,
  sourceBytes: number,
  renderBytes: number,
  renderedAt: number
};

// Measurements on bundled stickers put the model at about four times its JSON size, with about three frame buffers.
const estimateBytes = (animation: TLottieLiveAnimation) => {
  return animation.pointer ? 4 * animation.sourceBytes + 3 * animation.renderBytes : 0;
};

const newAnimationPointer = (
  exports: TLottieExports,
  bytes: Uint8Array,
  fitzModifier: TLottieFitzModifier
) => {
  const pointer = exports.tlottie_alloc(bytes.length);
  if(!pointer) {
    throw new Error('tlottie input allocation failed');
  }

  new Uint8Array(exports.memory.buffer, pointer, bytes.length).set(bytes);
  // * not freed after a trap: an instance that trapped is called no more (TLottieWasm.guard)
  const animation = exports.tlottie_new_with_options(pointer, bytes.length, fitzModifier, 0, 0);
  exports.tlottie_free(pointer, bytes.length);
  return animation;
};

export class TLottieWasm {
  private exports: TLottieExports;
  private encoder = new TextEncoder();
  private staticAnimations = new Set<TLottieHandle>();
  private animations = new Map<TLottieHandle, TLottieLiveAnimation>();
  // Handles stay stable across sleep and wake, which assigns a new WASM pointer.
  private lastHandle = 0;
  private awake = 0;
  private awakeBytes = 0;
  private maintenanceTimeout: ReturnType<typeof setTimeout>;
  private maintenanceAt = Infinity;
  private recycledAt = -Infinity;
  public peaks = createPeakRecorder('wasmHeap', {min: 16 * 1024 * 1024});
  public wakes = 0;
  public recycles = 0;

  private constructor(exports: TLottieExports, private module: WebAssembly.Module) {
    this.exports = exports;
  }

  public get heapBytes() {
    return this.exports.memory.buffer.byteLength;
  }

  public get stats() {
    return {
      heapBytes: this.heapBytes,
      animations: this.animations.size,
      awake: this.awake,
      wakes: this.wakes,
      recycles: this.recycles
    };
  }

  public static async create(wasmUrl: string) {
    const {instance, module} = await instantiate(wasmUrl);
    return new TLottieWasm(instance.exports as TLottieExports, module);
  }

  // `source` is what the animation is re-created from after it sleeps; a Blob costs this thread nothing to keep, but only a worker can read one back synchronously, otherwise the JSON itself is kept
  public createAnimation(json: string, fitzModifier: TLottieFitzModifier = 0, source?: Blob): TLottieAnimation {
    if(!Number.isInteger(fitzModifier) || fitzModifier < 0 || fitzModifier > 5) {
      throw new RangeError(`Invalid tlottie Fitz modifier: ${fitzModifier}`);
    }

    const pointer = this.newPointer(json, fitzModifier);
    const handle = ++this.lastHandle;
    const keptSource = source && typeof(FileReaderSync) !== 'undefined' ? source : json;
    const animation: TLottieLiveAnimation = {
      pointer,
      source: keptSource,
      fitzModifier,
      sourceBytes: typeof(keptSource) === 'string' ? keptSource.length : keptSource.size,
      renderBytes: 0,
      renderedAt: performance.now()
    };
    this.animations.set(handle, animation);
    this.onWoken(animation);

    const rendererFrameCount = this.exports.tlottie_frame_count(pointer);
    const frameCount = getAuthoredFrameCount(json, rendererFrameCount);
    if(rendererFrameCount === 1 && frameCount > 1) {
      this.staticAnimations.add(handle);
    }

    return {
      handle,
      width: this.exports.tlottie_width(pointer),
      height: this.exports.tlottie_height(pointer),
      frameRate: this.exports.tlottie_frame_rate(pointer),
      // upstream collapses proven-static compositions to one render frame: keep their authored duration for the player's loop/onComplete timing
      frameCount
    };
  }

  public destroyAnimation(handle: TLottieHandle) {
    const animation = this.animations.get(handle);
    if(!animation) {
      return;
    }

    this.sleep(animation);
    this.animations.delete(handle);
    this.staticAnimations.delete(handle);
    this.requestMaintenance(RECYCLE_DELAY);
  }

  public render(handle: TLottieHandle, frame: number, width: number, height: number) {
    const animation = this.animations.get(handle);
    if(!animation) {
      throw new Error('tlottie animation is destroyed');
    }

    if(!animation.pointer) {
      const {source} = animation;
      const json = typeof(source) === 'string' ? source : new FileReaderSync().readAsText(source);
      animation.pointer = this.newPointer(json, animation.fitzModifier);
      ++this.wakes;
      this.onWoken(animation);
    }

    animation.renderedAt = performance.now();
    const renderBytes = width * height * 4;
    if(animation.renderBytes !== renderBytes) {
      this.awakeBytes -= estimateBytes(animation);
      animation.renderBytes = renderBytes;
      this.awakeBytes += estimateBytes(animation);
      this.checkBudget();
    }

    const rendererFrame = this.staticAnimations.has(handle) ? 0 : frame;
    const pointer = this.guard(() => this.exports.tlottie_render(animation.pointer, rendererFrame, width, height, 1));
    if(!pointer) {
      throw new Error('tlottie frame render failed');
    }

    this.noteHeap(animation);

    // tlottie_render can grow memory, and a fresh instance replaces it. Always derive the view after
    // the call and do not retain it beyond the immediate copy into ImageData/output buffers.
    return new Uint8Array(this.exports.memory.buffer, pointer, width * height * 4);
  }

  public recycle() {
    let exports: TLottieExports;
    try {
      exports = new WebAssembly.Instance(this.module, {}).exports as TLottieExports;
    } catch(err) {
      console.error('tlottie: no fresh instance, keeping the current heap:', err);
      return false;
    }

    this.exports = exports;
    for(const animation of this.animations.values()) {
      animation.pointer = 0;
    }

    this.awake = this.awakeBytes = 0;
    this.recycledAt = performance.now();
    this.peaks.reset();
    ++this.recycles;
    return true;
  }

  /** A call into tlottie. A trap ends the call without putting back the instance's stack, which every animation of the worker shares, so the instance that trapped is not called again: a fresh one takes its place and the others wake in it on their next render. The call fails as it did */
  private guard<T>(call: () => T): T {
    try {
      return call();
    } catch(err) {
      if(err instanceof WebAssembly.RuntimeError) {
        this.recycle();
      }

      throw err;
    }
  }

  private newPointer(json: string, fitzModifier: TLottieFitzModifier) {
    const pointer = this.guard(() => newAnimationPointer(this.exports, this.encoder.encode(json), fitzModifier));
    if(!pointer) {
      throw new Error('tlottie rejected the animation');
    }

    return pointer;
  }

  private onWoken(animation: TLottieLiveAnimation) {
    ++this.awake;
    this.awakeBytes += estimateBytes(animation);
    this.noteHeap(animation);
    this.checkBudget();
    this.requestMaintenance(SWEEP_INTERVAL);
  }

  private noteHeap(animation: TLottieLiveAnimation) {
    this.peaks.observe(this.heapBytes, () => ({
      animations: this.animations.size,
      awake: this.awake,
      awakeEstimateBytes: this.awakeBytes,
      frameBytes: animation.renderBytes,
      sourceBytes: animation.sourceBytes
    }));
  }

  private sleep(animation: TLottieLiveAnimation) {
    if(!animation.pointer) {
      return;
    }

    this.awakeBytes -= estimateBytes(animation);
    --this.awake;
    try {
      this.guard(() => this.exports.tlottie_drop(animation.pointer));
    } catch(err) {
      console.error('tlottie: drop failed:', err);
    }

    animation.pointer = 0;
  }

  private checkBudget() {
    if(this.awakeBytes > AWAKE_BUDGET) {
      this.requestMaintenance(BUDGET_DELAY);
    }
  }

  private requestMaintenance(delay: number) {
    const at = performance.now() + delay;
    if(at >= this.maintenanceAt) {
      return;
    }

    clearTimeout(this.maintenanceTimeout);
    this.maintenanceAt = at;
    this.maintenanceTimeout = setTimeout(this.maintain, delay);
  }

  private maintain = () => {
    this.maintenanceAt = Infinity;
    this.maintenanceTimeout = undefined;

    const now = performance.now();
    const idle: TLottieLiveAnimation[] = [];
    for(const animation of this.animations.values()) {
      if(!animation.pointer) {
        continue;
      }

      const idleFor = now - animation.renderedAt;
      if(idleFor >= IDLE_SLEEP) {
        this.sleep(animation);
      } else if(idleFor >= PLAYING_WINDOW) {
        idle.push(animation);
      }
    }

    if(this.awakeBytes > AWAKE_BUDGET) {
      idle.sort((a, b) => a.renderedAt - b.renderedAt);
      for(const animation of idle) {
        if(this.awakeBytes <= AWAKE_BUDGET) {
          break;
        }

        this.sleep(animation);
      }
    }

    if(this.isRecycleWorthIt()) {
      const wait = this.recycledAt + RECYCLE_MIN_INTERVAL - now;
      if(wait > 0) {
        this.requestMaintenance(wait);
      } else {
        this.recycle();
      }
    }

    if(this.awakeBytes > AWAKE_BUDGET) {
      this.requestMaintenance(PLAYING_WINDOW);
    } else if(this.awake) {
      this.requestMaintenance(SWEEP_INTERVAL);
    }
  };

  private isRecycleWorthIt() {
    const heapBytes = this.heapBytes;
    const minHeap = this.awake ? RECYCLE_MIN_HEAP : RECYCLE_MIN_HEAP_ASLEEP;
    if(heapBytes < minHeap || heapBytes < RECYCLE_RATIO * this.awakeBytes) {
      return false;
    }

    let awakeSourceBytes = 0;
    for(const animation of this.animations.values()) {
      if(animation.pointer) {
        awakeSourceBytes += animation.sourceBytes;
      }
    }

    return awakeSourceBytes <= RECYCLE_MAX_AWAKE_SOURCE;
  }
}

const tlottiePromises = new Map<string, Promise<TLottieWasm>>();
const loadedWasms = new Set<TLottieWasm>();

// the wasm heaps this thread has instantiated: a lottie worker's real cost is mostly here, invisible to performance.memory
export function getTLottieMemoryStats() {
  const total = {heapBytes: 0, animations: 0, awake: 0, wakes: 0, recycles: 0};
  const events: MemoryEvent[] = [];
  for(const wasm of loadedWasms) {
    const stats = wasm.stats;
    for(const key in total) {
      total[key as keyof typeof total] += stats[key as keyof typeof total];
    }

    events.push(...wasm.peaks.events);
  }

  return {...total, events};
}

export default function loadTLottieWasm(wasmUrl: string) {
  let promise = tlottiePromises.get(wasmUrl);
  if(!promise) {
    promise = forgetFailedRequest(TLottieWasm.create(wasmUrl), () => tlottiePromises.get(wasmUrl), () => tlottiePromises.delete(wasmUrl));
    tlottiePromises.set(wasmUrl, promise);
    promise.then((wasm) => loadedWasms.add(wasm), () => {});
  }

  return promise;
}
