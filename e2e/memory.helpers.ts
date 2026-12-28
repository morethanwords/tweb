import {Browser, CDPSession, Page} from '@playwright/test';
import pause from '@helpers/schedulers/pause';

/*
 * What a tab costs, measured from outside it: `performance.memory` sees the main isolate only, while Chrome charges the
 * tab for every SharedWorker in its renderer and for memory no JS heap shows. The DevTools protocol sees all of it:
 * each isolate's heap (`Runtime.getHeapUsage`), the renderer by allocator (a memory-infra dump) and the DOM's counters.
 */

export type IsolateHeap = {kind: string, url: string, used: number, total: number, backing: number};

export type ProcessMemory = {
  pid: number,
  footprint: number,
  allocators: Record<string, number>,
  inspectorRecords: number
};

export type MemoryCheckpoint = {
  label: string,
  at: number,
  isolates: IsolateHeap[],
  heaps: Record<string, number>,
  dom: {documents: number, nodes: number, jsEventListeners: number},
  process?: ProcessMemory,
  metrics: Record<string, number>
};

const MB = 1024 * 1024;
const INSPECTOR_RECORD = /\/types\/blink::NetworkResourcesData::ResourceData \(0x[0-9a-f]+\)$/;
const ALLOCATORS = ['v8', 'blink_gc', 'partition_alloc', 'malloc', 'shared_memory', 'cc', 'gpu', 'canvas', 'skia', 'web_cache', 'font_caches', 'discardable'];

const kindOf = (type: string, url: string) => {
  if(type === 'page') return 'page';
  if(type === 'service_worker') return 'sw';
  const name = (url.split('?')[0].split('/').pop() || '').split('.')[0];
  if(name === 'index') return 'mtproto';
  if(name === 'tlottie') return 'lottie';
  return name || type;
};

export const formatMB = (bytes: number) => (bytes / MB).toFixed(1);

class TargetGoneError extends Error {}

// Targets reached through a CDP session of the browser's: Playwright's own API has no handle on a SharedWorker, nor on
// a page of a browser context it did not make. Not flattened, so the messages go through `sendMessageToTarget`.
export class TargetLink {
  private sessions = new Map<string, string>();
  private replies = new Map<number, {sessionId: string, settle: (message: any) => void}>();
  private lastId = 0;

  private constructor(public cdp: CDPSession) {
    cdp.on('Target.receivedMessageFromTarget', ({message}) => {
      const parsed = JSON.parse(message);
      const reply = this.replies.get(parsed.id);
      if(reply) {
        this.replies.delete(parsed.id);
        reply.settle(parsed);
      }
    });
    cdp.on('Target.detachedFromTarget', ({sessionId}) => {
      for(const [targetId, id] of this.sessions) {
        if(id === sessionId) this.sessions.delete(targetId);
      }

      for(const [id, reply] of this.replies) {
        if(reply.sessionId === sessionId) {
          this.replies.delete(id);
          reply.settle({gone: true, error: {message: 'the target went away'}});
        }
      }
    });
  }

  public static async open(browser: Browser) {
    return new TargetLink(await browser.newBrowserCDPSession());
  }

  public async send<T = any>(targetId: string, method: string, params: object = {}, timeout = 15000): Promise<T> {
    const id = ++this.lastId;
    let timer!: ReturnType<typeof setTimeout>;
    const expired = new Promise<never>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${method} on ${targetId}: no answer in ${timeout} ms`)), timeout);
    });
    const exchange = this.exchange<T>(id, targetId, method, params, Date.now() + timeout);
    exchange.catch(() => {});
    try {
      return await Promise.race([exchange, expired]);
    } finally {
      clearTimeout(timer);
      this.replies.delete(id);
    }
  }

  // Workers come and go: one that vanished between listing and asking is skipped, but one still there that did not
  // answer fails the measurement: a missing reading would pass for memory that did not grow.
  public async forEachTarget<T>(targets: Target[], callback: (target: Target) => Promise<T>) {
    const results: T[] = [];
    for(const target of targets) {
      try {
        results.push(await callback(target));
      } catch(err) {
        const {targetInfos} = await this.cdp.send('Target.getTargets');
        if(targetInfos.some(({targetId}) => targetId === target.targetId)) {
          throw err;
        }

        console.warn(`[targets] ${target.type} ${target.url} is gone: ${(err as Error).message}`);
      }
    }

    return results;
  }

  private async exchange<T>(id: number, targetId: string, method: string, params: object, deadline: number) {
    let sessionId = this.sessions.get(targetId);
    if(!sessionId) {
      try {
        ({sessionId} = await this.cdp.send('Target.attachToTarget', {targetId, flatten: false}));
      } catch(err) {
        throw new TargetGoneError(`${method} on ${targetId}: ${(err as Error).message}`);
      }

      this.sessions.set(targetId, sessionId);
    }

    if(Date.now() >= deadline) {
      throw new Error(`${method} on ${targetId}: expired`);
    }

    const reply = new Promise<T>((resolve, reject) => this.replies.set(id, {
      sessionId,
      settle: (message) => message.error ?
        reject(new (message.gone ? TargetGoneError : Error)(`${method} on ${targetId}: ${message.error.message}`)) :
        resolve(message.result)
    }));
    // A detached target can reject the reply before the CDP send returns and anyone awaits the reply.
    reply.catch(() => {});
    try {
      await this.cdp.send('Target.sendMessageToTarget', {sessionId, message: JSON.stringify({id, method, params})});
    } catch(err) {
      this.replies.delete(id);
      throw new TargetGoneError(`${method} on ${targetId}: ${(err as Error).message}`);
    }

    return reply;
  }
}

type Target = {targetId: string, type: string, url: string};

/** A page or a worker with a heap of its own, not a tab's or the browser's own target */
export const isPageOrWorker = ({type}: Target) => ['page', 'shared_worker', 'worker', 'service_worker'].includes(type);

type ProbedPage = {
  title(): Promise<string>,
  evaluate<R>(pageFunction: () => R | Promise<R>): Promise<R>
};

export class MemoryProbe {
  private link: TargetLink;
  private pageTargetId: string;
  private blobKinds = new Map<string, string>();

  private constructor(private page: ProbedPage) {}

  public static async attach(browser: Browser, page: Page | BarePage) {
    const probe = new MemoryProbe(page);
    probe.link = await TargetLink.open(browser);
    if(page instanceof BarePage) {
      probe.pageTargetId = page.targetId;
    } else {
      const session = await page.context().newCDPSession(page);
      probe.pageTargetId = (await session.send('Target.getTargetInfo')).targetInfo.targetId;
      await session.detach();
    }

    return probe;
  }

  // The app's own targets only: the page and the workers of its origin, by URL or by a blob (every member of the
  // crypto and lottie pools but the first runs from a blob the MTProto worker minted).
  private async targets() {
    const {targetInfos} = await this.link.cdp.send('Target.getTargets');
    const origin = new URL(targetInfos.find(({targetId}) => targetId === this.pageTargetId)!.url).origin;
    return targetInfos.filter((target) => {
      return isPageOrWorker(target) &&
        (target.url.startsWith(origin + '/') || target.url.startsWith('blob:' + origin + '/'));
    });
  }

  private async kindOfTarget(target: Target): Promise<string> {
    if(!target.url.startsWith('blob:')) {
      return kindOf(target.type, target.url);
    }

    let kind = this.blobKinds.get(target.targetId);
    if(!kind) {
      const {result} = await this.link.send(target.targetId, 'Runtime.evaluate', {
        expression: `self.lottieMessagePort ? 'lottie' : self.cryptoMessagePort ? 'crypto' : 'blob'`,
        returnByValue: true
      });
      kind = result.value as string;
      this.blobKinds.set(target.targetId, kind);
    }

    return kind;
  }

  private async forEachTarget<T>(callback: (target: Target) => Promise<T>) {
    return this.link.forEachTarget(await this.targets(), callback);
  }

  public async collectGarbage() {
    // The first GC pass can leave finalizers that make more memory collectible on the second pass.
    for(let i = 0; i < 2; ++i) {
      await this.forEachTarget((target) => this.link.send(target.targetId, 'HeapProfiler.collectGarbage'));
    }
  }

  public async isolates(): Promise<IsolateHeap[]> {
    return this.forEachTarget(async(target) => {
      const usage = await this.link.send(target.targetId, 'Runtime.getHeapUsage');
      return {
        kind: await this.kindOfTarget(target),
        url: target.url,
        used: usage.usedSize,
        total: usage.totalSize,
        backing: usage.backingStorageSize || 0
      };
    });
  }

  public async processMemory(): Promise<ProcessMemory | undefined> {
    const events: any[] = [];
    const onData = ({value}: {value: any[]}) => events.push(...value);
    const complete = new Promise<void>((resolve) => this.link.cdp.once('Tracing.tracingComplete', () => resolve()));
    this.link.cdp.on('Tracing.dataCollected', onData);
    try {
      await this.link.cdp.send('Tracing.start', {
        traceConfig: {
          includedCategories: ['disabled-by-default-memory-infra'],
          excludedCategories: ['*'],
          memoryDumpConfig: {triggers: []}
        },
        transferMode: 'ReportEvents'
      } as any);
      await this.link.cdp.send('Tracing.requestMemoryDump', {deterministic: true, levelOfDetail: 'detailed'} as any);
      await this.link.cdp.send('Tracing.end');
      await complete;
    } finally {
      this.link.cdp.off('Tracing.dataCollected', onData);
    }

    const title = await this.page.title();
    const labels = new Map<number, string>();
    const dumps = new Map<number, {totals?: any, allocators?: any}>();
    for(const event of events) {
      if(event.ph === 'M' && event.name === 'process_labels') labels.set(event.pid, String(event.args?.labels || ''));
      // CDP can send totals and allocator records in separate events for the same process, so retain the latest of each.
      const dump = event.ph === 'v' && event.args?.dumps;
      if(dump) {
        const entry = dumps.get(event.pid) || {};
        if(dump.process_totals) entry.totals = dump.process_totals;
        if(dump.allocators) entry.allocators = dump.allocators;
        dumps.set(event.pid, entry);
      }
    }

    const hex = (value: string) => value ? parseInt(value, 16) : 0;
    const footprintOf = (pid: number) => hex(dumps.get(pid)?.totals?.private_footprint_bytes);
    const renderers = [...dumps.keys()].filter((pid) => dumps.get(pid)?.allocators?.blink_gc);
    const pid = renderers.find((pid) => title && labels.get(pid)?.includes(title)) ??
      renderers.sort((a, b) => footprintOf(b) - footprintOf(a))[0];
    if(pid === undefined) {
      return undefined;
    }

    const dump = dumps.get(pid)!;
    const allocators: Record<string, number> = {};
    for(const name of ALLOCATORS) {
      const attrs = dump.allocators?.[name]?.attrs;
      const size = hex(attrs?.effective_size?.value) || hex(attrs?.size?.value);
      if(size) allocators[name] = size;
    }

    let inspectorRecords = 0;
    for(const [name, node] of Object.entries<any>(dump.allocators || {})) {
      if(INSPECTOR_RECORD.test(name)) inspectorRecords += hex(node.attrs?.object_count?.value);
    }

    return {pid, footprint: footprintOf(pid), allocators, inspectorRecords};
  }

  public async checkpoint(label: string): Promise<MemoryCheckpoint> {
    await this.collectGarbage();
    const isolates = await this.isolates();
    const heaps: Record<string, number> = {};
    for(const isolate of isolates) {
      heaps[isolate.kind] = (heaps[isolate.kind] || 0) + isolate.used;
    }

    const dom = await this.link.send<MemoryCheckpoint['dom']>(this.pageTargetId, 'Memory.getDOMCounters');
    const metrics = await this.page.evaluate(async() => {
      const report = await (window as any).memoryReport?.({quiet: true});
      return (report?.metrics || {}) as Record<string, number>;
    });
    const process = await this.processMemory();
    return {label, at: Date.now(), isolates, heaps, dom, process, metrics};
  }
}

export function describeCheckpoint(checkpoint: MemoryCheckpoint) {
  const heaps = Object.entries(checkpoint.heaps)
  .sort(([, a], [, b]) => b - a)
  .map(([kind, bytes]) => `${kind} ${formatMB(bytes)}`)
  .join(', ');
  const process = checkpoint.process ?
    `footprint ${formatMB(checkpoint.process.footprint)} (` +
      Object.entries(checkpoint.process.allocators).sort(([, a], [, b]) => b - a).slice(0, 5)
      .map(([name, bytes]) => `${name} ${formatMB(bytes)}`).join(', ') + ')' :
    'no memory-infra dump';
  const metrics = checkpoint.metrics;
  const lottieHeap = Object.keys(metrics).filter((key) => /^lottie_\d+\.wasmHeapBytes$/.test(key))
  .reduce((sum, key) => sum + metrics[key], 0);
  return `${checkpoint.label.padEnd(10)} JS MB: ${heaps} | ${process} | DOM ${checkpoint.dom.nodes} nodes, ` +
    `${checkpoint.dom.jsEventListeners} listeners | lottie wasm ${formatMB(lottieHeap)} MB`;
}

/*
 * A page Playwright does not drive: Playwright turns the DevTools Network domain on for every page it drives, and the
 * inspector then keeps a copy of the bytes of every image the page loaded (in the renderer's `partition_alloc`),
 * growing an image-heavy app by tens of MB a round. So the page measured is opened in a browser context of its own
 * over the browser's CDP session and driven by hand (`Runtime.evaluate`, `Input`); it offers the part of Playwright's
 * page the session uses, with the same meaning.
 */
export class BarePage {
  private link: TargetLink;
  private contextId: string;
  public targetId: string;

  private constructor(private baseURL: string) {}

  public static async open(browser: Browser, {baseURL, viewport, userAgent}: {
    baseURL: string,
    viewport: {width: number, height: number},
    userAgent?: string
  }) {
    const page = new BarePage(baseURL);
    page.link = await TargetLink.open(browser);
    ({browserContextId: page.contextId} = await page.link.cdp.send('Target.createBrowserContext', {}));
    ({targetId: page.targetId} = await page.link.cdp.send('Target.createTarget', {url: 'about:blank', browserContextId: page.contextId}));
    await page.send('Emulation.setDeviceMetricsOverride', {...viewport, deviceScaleFactor: 1, mobile: false});
    await page.send('Emulation.setFocusEmulationEnabled', {enabled: true});
    if(userAgent) await page.send('Emulation.setUserAgentOverride', {userAgent});
    return page;
  }

  private send<T = any>(method: string, params: object = {}, timeout = 60_000): Promise<T> {
    return this.link.send<T>(this.targetId, method, params, timeout);
  }

  public async close() {
    await this.link.cdp.send('Target.disposeBrowserContext', {browserContextId: this.contextId}).catch(() => {});
    await this.link.cdp.detach().catch(() => {});
  }

  public async goto(url: string) {
    const href = new URL(url, this.baseURL).href;
    const {errorText} = await this.send('Page.navigate', {url: href});
    if(errorText) {
      throw new Error(`goto ${href}: ${errorText}`);
    }
  }

  public title() {
    return this.evaluate(() => document.title);
  }

  // Pass captured values through `arg` because the function runs from serialized source in the page.
  public evaluate<R, A = undefined>(pageFunction: (arg: A) => R | Promise<R>, arg?: A): Promise<R> {
    return this.evaluateWithin(pageFunction, arg);
  }

  private async evaluateWithin<R, A>(pageFunction: (arg: A) => R | Promise<R>, arg?: A, timeout?: number): Promise<R> {
    const {result, exceptionDetails} = await this.send('Runtime.evaluate', {
      expression: `(${pageFunction.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true
    }, timeout);
    if(exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description || exceptionDetails.text);
    }

    return result.value;
  }

  // What `read` gives once it gives anything, asked every 100 ms; a read that fails counts as not yet unless the page itself is gone.
  private async poll<T>(read: (timeout: number) => Promise<T>, timeout: number, what: string) {
    const end = Date.now() + timeout;
    for(;;) {
      const value = await read(Math.max(end - Date.now(), 1)).catch((err: unknown): T | undefined => {
        if(err instanceof TargetGoneError) throw err;
        return undefined;
      });
      if(value) {
        return value;
      }

      if(Date.now() >= end) {
        throw new Error(`${what}: ${timeout} ms exceeded`);
      }

      await pause(100);
    }
  }

  public async waitForFunction<A>(pageFunction: (arg: A) => unknown, arg?: A, {timeout = 30_000}: {timeout?: number} = {}) {
    await this.poll((within) => this.evaluateWithin(pageFunction, arg, within), timeout, 'waitForFunction');
  }

  public waitForTimeout(ms: number) {
    return pause(ms);
  }

  private aim(selector: string, timeout?: number) {
    return this.evaluateWithin((selector) => {
      const element = document.querySelector(selector);
      const rect = element?.getBoundingClientRect();
      if(!element || !rect?.width || !rect.height || !element.checkVisibility({visibilityProperty: true})) {
        return undefined;
      }

      const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
      const hit = document.elementFromPoint(x, y);
      return {x, y, receives: !!hit && element.contains(hit)};
    }, selector, timeout);
  }

  public locator(selector: string) {
    const locator = {
      first: () => locator,
      isVisible: async() => !!(await this.aim(selector)),
      click: async({trial = false, timeout = 30_000}: {trial?: boolean, timeout?: number} = {}) => {
        const aim = await this.poll(async(within) => {
          const aim = await this.aim(selector, within);
          return aim?.receives ? aim : undefined;
        }, timeout, `click ${selector}`);
        if(trial) {
          return;
        }

        for(const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
          await this.send('Input.dispatchMouseEvent', {
            type,
            x: aim.x,
            y: aim.y,
            button: 'left',
            buttons: type === 'mousePressed' ? 1 : 0,
            clickCount: 1
          });
        }
      }
    };
    return locator;
  }

  public keyboard = {
    press: async(key: 'Escape') => {
      const codes = {Escape: 27};
      for(const type of ['keyDown', 'keyUp']) {
        await this.send('Input.dispatchKeyEvent', {type, key, code: key, windowsVirtualKeyCode: codes[key]});
      }
    }
  };
}

export async function pickPeers(page: BarePage, count: number) {
  return page.evaluate((count) => {
    const ids = [...document.querySelectorAll<HTMLElement>('#column-left .chatlist-chat[data-peer-id]')]
    .map((row) => row.dataset.peerId)
    .filter((peerId): peerId is string => !!peerId && peerId !== '0');
    return [...new Set(ids)].slice(0, count);
  }, count);
}

export async function playRound(page: BarePage, peers: string[]) {
  for(const peerId of peers) {
    await page.evaluate((peerId) => (window as any).appImManager.setPeer({peerId: +peerId}), peerId);
    await page.waitForFunction((peerId) => String((window as any).appImManager.chat?.peerId) === peerId,
      peerId, {timeout: 30_000});
    await page.waitForFunction(() => document.querySelectorAll('#column-center .bubble').length > 0,
      null, {timeout: 10_000}).catch(() => {});
    await page.waitForTimeout(1500);

    for(let i = 0; i < 4; ++i) {
      await page.evaluate(() => {
        const container = (window as any).appImManager.chat?.bubbles?.scrollable?.container as HTMLElement;
        if(container) container.scrollTop -= 1500;
      });
      await page.waitForTimeout(800);
    }

    await page.evaluate(() => {
      const container = (window as any).appImManager.chat?.bubbles?.scrollable?.container as HTMLElement;
      if(container) container.scrollTop = container.scrollHeight;
    });
    await page.waitForTimeout(800);
  }

  await browsePanels(page);
  await openProfile(page);

  await page.evaluate(() => (window as any).appImManager.setPeer({peerId: 0}));
  await page.waitForTimeout(2000);
}

async function browsePanels(page: BarePage) {
  const toggle = page.locator('#column-center .toggle-emoticons').first();
  // A read-only channel can leave the toggle visible under its Join or Mute plate, which takes the click.
  if(!await toggle.click({trial: true, timeout: 2000}).then(() => true, () => false)) {
    return;
  }

  await toggle.click();
  await page.waitForTimeout(1500);
  for(const tab of ['.emoji-tabs-stickers', '.emoji-tabs-emoji']) {
    const button = page.locator(`.emoji-dropdown ${tab}`).first();
    if(!await button.isVisible().catch(() => false)) {
      continue;
    }

    await button.click();
    await page.waitForTimeout(1000);
    // From the top every round, to the same depths: the panel keeps where it was scrolled, and a round that went on
    // from there would load new content and grow for no fault of the code.
    for(let i = 0; i <= 6; ++i) {
      await page.evaluate((top) => {
        const scrollables = [...document.querySelectorAll<HTMLElement>('.emoji-dropdown .scrollable')]
        .filter((element) => element.offsetParent && element.scrollHeight > element.clientHeight);
        const container = scrollables[scrollables.length - 1];
        if(container) container.scrollTop = top;
      }, i * 600);
      await page.waitForTimeout(500);
    }
  }

  await toggle.click();
  await page.waitForTimeout(1000);
}

async function openProfile(page: BarePage) {
  const info = page.locator('#column-center .chat-info').first();
  if(!await info.isVisible().catch(() => false)) {
    return;
  }

  await info.click();
  await page.waitForTimeout(2500);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(1000);
}
