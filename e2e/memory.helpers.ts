import {Browser, CDPSession, Page} from '@playwright/test';
import pause from '@helpers/schedulers/pause';

/*
 * What a tab costs, measured from outside it.
 *
 * Inside the page only the main isolate's heap is readable (`performance.memory` is window-only),
 * while Chrome charges the tab for every SharedWorker it hosts in the same renderer - the MTProto
 * worker, the crypto and lottie pools - and for what no JavaScript heap shows at all: Blink's DOM
 * (Oilpan), ArrayBuffers and wasm memories (PartitionAlloc), shared memory. The browser's DevTools
 * protocol sees all of it:
 * - every isolate's JS heap: attach to each page / worker target and ask `Runtime.getHeapUsage`;
 * - the renderer's memory by allocator: a memory-infra dump, the same one chrome://tracing records;
 * - the DOM's own counters: `Memory.getDOMCounters`.
 * Plus the app's own counts (`memoryReport()`), which say which of its structures hold the memory.
 *
 * Below the probe, the page that session is played in (BarePage, which no DevTools client watches the network
 * of), and the session memorySoakApp.spec.ts plays: conversations scrolled through, the emoji and sticker panels,
 * the profile sidebar - each round ending where it started.
 */

export type IsolateHeap = {kind: string, url: string, used: number, total: number, backing: number};

export type ProcessMemory = {
  pid: number,
  footprint: number,
  // * top-level allocators of the memory-infra dump: v8, blink_gc, partition_alloc, malloc, ...
  allocators: Record<string, number>,
  // * the records a DevTools client watching the network keeps of the requests made in this renderer (see BarePage)
  inspectorRecords: number
};

export type MemoryCheckpoint = {
  label: string,
  at: number,
  isolates: IsolateHeap[],
  // * JS heap per kind of isolate, summed over a pool's members
  heaps: Record<string, number>,
  dom: {documents: number, nodes: number, jsEventListeners: number},
  process?: ProcessMemory,
  metrics: Record<string, number>
};

const MB = 1024 * 1024;
// * the inspector's record of one request, an Oilpan object: named in a detailed dump with its GCInfo index
const INSPECTOR_RECORD = /\/types\/blink::NetworkResourcesData::ResourceData \(0x[0-9a-f]+\)$/;
const ALLOCATORS = ['v8', 'blink_gc', 'partition_alloc', 'malloc', 'shared_memory', 'cc', 'gpu', 'canvas', 'skia', 'web_cache', 'font_caches', 'discardable'];

// * which of the app's threads a target is, by the script it runs
const kindOf = (type: string, url: string) => {
  if(type === 'page') return 'page';
  if(type === 'service_worker') return 'sw';
  // * `index.worker.ts?worker_file` in dev, `index.worker-<hash>.js` built - the part before the dot
  const name = (url.split('?')[0].split('/').pop() || '').split('.')[0];
  if(name === 'index') return 'mtproto';
  if(name === 'tlottie') return 'lottie';
  return name || type;
};

export const formatMB = (bytes: number) => (bytes / MB).toFixed(1);

// * the failure of a target that is not there any more: no retry brings it back
class TargetGoneError extends Error {}

// * Targets reached through a CDP session of the browser's: Playwright's own API has no handle on a SharedWorker at
// * all, nor on a page of a browser context it did not make. Not flattened, so the messages go through
// * `sendMessageToTarget`. A command waits for its answer a limited time, and no longer than its target is there
class TargetLink {
  private sessions = new Map<string, string>(); // targetId -> sessionId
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

  // * one deadline for all of a command: attaching to the target, handing the message over, the answer
  public async send<T = any>(targetId: string, method: string, params: object = {}, timeout = 15000): Promise<T> {
    const id = ++this.lastId;
    let timer: ReturnType<typeof setTimeout>;
    const expired = new Promise<never>((resolve, reject) => {
      timer = setTimeout(() => reject(new Error(`${method} on ${targetId}: no answer in ${timeout} ms`)), timeout);
    });
    const exchange = this.exchange<T>(id, targetId, method, params, Date.now() + timeout);
    // * what fails after the deadline fails unheard
    exchange.catch(() => {});
    try {
      return await Promise.race([exchange, expired]);
    } finally {
      clearTimeout(timer);
      this.replies.delete(id);
    }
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

    // * the command was given up while attaching: it is not sent at all
    if(Date.now() >= deadline) {
      throw new Error(`${method} on ${targetId}: expired`);
    }

    const reply = new Promise<T>((resolve, reject) => this.replies.set(id, {
      sessionId,
      settle: (message) => message.error ?
        reject(new (message.gone ? TargetGoneError : Error)(`${method} on ${targetId}: ${message.error.message}`)) :
        resolve(message.result)
    }));
    // * the target may go away before the message is even taken, failing the answer before anything waits for it
    reply.catch(() => {});
    try {
      await this.cdp.send('Target.sendMessageToTarget', {sessionId, message: JSON.stringify({id, method, params})});
    } catch(err) {
      // * not taken: there is no session to the target any more, and nothing will answer it
      this.replies.delete(id);
      throw new TargetGoneError(`${method} on ${targetId}: ${(err as Error).message}`);
    }

    return reply;
  }
}

// * what a probe needs of the page it measures: a Playwright page or a BarePage
type ProbedPage = {
  title(): Promise<string>,
  evaluate<R>(pageFunction: () => R | Promise<R>): Promise<R>
};

export class MemoryProbe {
  private link: TargetLink;
  // * the page's own target, which its DOM counters are read from
  private pageTargetId: string;
  private blobKinds = new Map<string, string>(); // targetId -> kind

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

  // * The app's own targets only: the page and the workers of its origin - by URL, or by a blob of it:
  // * every member of the crypto and lottie pools but the first runs from a blob the MTProto worker
  // * minted (registerThreadedWorker)
  private async targets() {
    const {targetInfos} = await this.link.cdp.send('Target.getTargets');
    // * where the page is now, as its own target says: not where it was sent, if a redirect moved it
    const origin = new URL(targetInfos.find(({targetId}) => targetId === this.pageTargetId).url).origin;
    return targetInfos.filter((target) => {
      return ['page', 'shared_worker', 'worker', 'service_worker'].includes(target.type) &&
        (target.url.startsWith(origin + '/') || target.url.startsWith('blob:' + origin + '/'));
    });
  }

  // * A blob says nothing of what it runs, so the worker is asked: each pool mounts its message port
  private async kindOfTarget(target: {targetId: string, type: string, url: string}) {
    if(!target.url.startsWith('blob:')) {
      return kindOf(target.type, target.url);
    }

    let kind = this.blobKinds.get(target.targetId);
    if(!kind) {
      const {result} = await this.link.send(target.targetId, 'Runtime.evaluate', {
        expression: `self.lottieMessagePort ? 'lottie' : self.cryptoMessagePort ? 'crypto' : 'blob'`,
        returnByValue: true
      });
      this.blobKinds.set(target.targetId, kind = result.value);
    }

    return kind;
  }

  // * Workers come and go (a spoiler worker leaves with its last spoiler): one that vanished between
  // * listing and asking is skipped. One still there that did not answer fails the measurement - a
  // * missing reading would pass for memory that did not grow
  private async forEachTarget<T>(callback: (target: {targetId: string, type: string, url: string}) => Promise<T>) {
    const results: T[] = [];
    for(const target of await this.targets()) {
      try {
        results.push(await callback(target));
      } catch(err) {
        const {targetInfos} = await this.link.cdp.send('Target.getTargets');
        if(targetInfos.some(({targetId}) => targetId === target.targetId)) {
          throw err;
        }

        console.warn(`[memory] ${target.type} ${target.url} is gone: ${(err as Error).message}`);
      }
    }

    return results;
  }

  // * Twice: the first pass can leave finalizers whose work frees more on the second
  public async collectGarbage() {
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

  // * One memory-infra dump of every process; the page's renderer is the one labelled with its title
  public async processMemory(): Promise<ProcessMemory> {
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
      // * totals and allocators can arrive in separate events for one process - keep the last of each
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
    const renderers = [...dumps.keys()].filter((pid) => dumps.get(pid).allocators?.blink_gc);
    const pid = renderers.find((pid) => title && labels.get(pid)?.includes(title)) ??
      renderers.sort((a, b) => footprintOf(b) - footprintOf(a))[0];
    if(pid === undefined) {
      return undefined;
    }

    const allocators: Record<string, number> = {};
    for(const name of ALLOCATORS) {
      const attrs = dumps.get(pid).allocators?.[name]?.attrs;
      const size = hex(attrs?.effective_size?.value) || hex(attrs?.size?.value);
      if(size) allocators[name] = size;
    }

    let inspectorRecords = 0;
    for(const [name, node] of Object.entries<any>(dumps.get(pid).allocators || {})) {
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

// * One line per checkpoint: what a person reads to see where it went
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
 * A page Playwright does not drive. Playwright turns the DevTools Network domain on for every page it drives, and
 * the inspector then keeps a record of each request the page makes for as long as the document lives - and, when
 * an image the page loaded is collected, a copy of its bytes in that record (base64, in the renderer's
 * `partition_alloc`). An app that shows a few hundred images a round grows by tens of MB a round that way, which
 * a tab nobody inspects never does. So the page measured is opened in a browser context of its own over the
 * browser's CDP session - Playwright lets go of the targets of a context it did not make - and driven by hand:
 * scripts by `Runtime.evaluate`, clicks and keys by `Input`. What it offers is the part of Playwright's page the
 * session below uses, with the same meaning.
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
    // * as Playwright sets up the pages it drives: the size, a focused window, the browser it says it is
    await page.send('Emulation.setDeviceMetricsOverride', {...viewport, deviceScaleFactor: 1, mobile: false});
    await page.send('Emulation.setFocusEmulationEnabled', {enabled: true});
    if(userAgent) await page.send('Emulation.setUserAgentOverride', {userAgent});
    return page;
  }

  // * a page that stops answering - crashed, or gone - fails the call rather than the whole test's time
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

  // * the function runs in the page from its source, as Playwright's does: it can use nothing but its argument
  public evaluate<R, A = undefined>(pageFunction: (arg: A) => R | Promise<R>, arg?: A): Promise<R> {
    return this.evaluateWithin(pageFunction, arg);
  }

  private async evaluateWithin<R, A>(pageFunction: (arg: A) => R | Promise<R>, arg: A, timeout?: number): Promise<R> {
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

  // * What `read` gives once it gives anything, asked every 100 ms, each time for no longer than the time left. A read
  // * that fails counts as not yet - the document may be changing under it - unless the page itself is gone
  private async poll<T>(read: (timeout: number) => Promise<T>, timeout: number, what: string) {
    const end = Date.now() + timeout;
    for(;;) {
      const value = await read(Math.max(end - Date.now(), 1)).catch((err: unknown): T => {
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

  // * where a click on the first match lands, and whether the match is what takes it there - not a plate over it
  private aim(selector: string, timeout?: number) {
    return this.evaluateWithin((selector) => {
      const element = document.querySelector(selector);
      const rect = element?.getBoundingClientRect();
      if(!rect?.width || !rect.height || !element.checkVisibility({visibilityProperty: true})) {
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
      // * a real click, as a person's: a trial only tells whether it would land
      click: async({trial = false, timeout = 30_000}: {trial?: boolean, timeout?: number} = {}) => {
        const aim = await this.poll(async(within) => {
          const aim = await this.aim(selector, within);
          return aim?.receives && aim;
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

// * The conversations a session goes through: the first rows of the chat list
export async function pickPeers(page: BarePage, count: number) {
  return page.evaluate((count) => {
    const ids = [...document.querySelectorAll<HTMLElement>('#column-left .chatlist-chat[data-peer-id]')]
    .map((row) => row.dataset.peerId)
    .filter((peerId) => peerId && peerId !== '0');
    return [...new Set(ids)].slice(0, count);
  }, count);
}

// * One round of an ordinary session, ending where it started: the chat list, no conversation open
export async function playRound(page: BarePage, peers: string[]) {
  for(const peerId of peers) {
    await page.evaluate((peerId) => (window as any).appImManager.setPeer({peerId: +peerId}), peerId);
    await page.waitForFunction((peerId) => String((window as any).appImManager.chat?.peerId) === peerId,
      peerId, {timeout: 30_000});
    // * an empty conversation has no bubbles to wait for - a moment is enough then
    await page.waitForFunction(() => document.querySelectorAll('#column-center .bubble').length > 0,
      null, {timeout: 10_000}).catch(() => {});
    await page.waitForTimeout(1500);

    // * up through the history and back, which loads it, renders it and lets it go off screen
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

// * The emoji and sticker panels of the conversation that is open, scrolled through; skipped where
// * there is no composer to open them from (a channel one cannot post to). Such a channel keeps the button laid out
// * and visible under its plate (Mute, Join), which takes the press: a trial click tells it, where a plain click
// * would wait for it till the test's timeout
async function browsePanels(page: BarePage) {
  const toggle = page.locator('#column-center .toggle-emoticons').first();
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

    // * a real click: the tabs listen through attachClickEvent, which ignores el.click()
    await button.click();
    await page.waitForTimeout(1000);
    // * From the top every round, to the same depths: the panel keeps where it was scrolled, and a
    // * round that went on from there would load new content and grow for no fault of the code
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
