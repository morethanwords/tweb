// The part of the vendored widget-sandbox web host (src/vendor/widget-sandbox) that tweb uses. The
// sources are reached through the Vite-only `widget-sandbox` alias and stay out of tsc (they are written
// for strictNullChecks); keep these declarations in step with them.

declare module 'widget-sandbox/host/renderer' {
  export interface Renderer {
    readonly element: HTMLElement;
    readonly cssScope?: 'document' | 'shadow';
    destroy(): void;
  }

  export type RendererFactory = (container: HTMLElement, theme: 'light' | 'dark') => Renderer;
}

declare module 'widget-sandbox/host/iframe-renderer' {
  import type {RendererFactory} from 'widget-sandbox/host/renderer';

  export class IframeRenderer {
    static readonly factory: RendererFactory;
  }
}

declare module 'widget-sandbox/renderer/core' {
  export type EmojiRun = string | {emoji: string, src: string};

  export interface RendererEnv {
    doc: Document;
    root: Document | ShadowRoot;
    roots(): {html: HTMLElement, head: HTMLElement, body: HTMLElement};
    origin(): {x: number, y: number, scale?: number} | null;
    viewport(): {innerWidth: number, innerHeight: number, dpr: number};
    docHeight(): number;
    matchMedia(query: string): boolean;
    onViewportResize(cb: () => void): () => void;
    onColorSchemeChange(cb: () => void): () => void;
    deferSize?: boolean;
    emoji?(text: string, max: number): EmojiRun[] | undefined;
  }

  export function createRenderer(env: RendererEnv): {
    init(send: (msg: unknown) => void): void,
    onMessage(msg: {type: string, [key: string]: unknown}): void,
    /** The message's protection: protected, a copy or a cut is cancelled and a press starts no selection. */
    setInteractionPolicy(policy: {isProtected: boolean}): void,
    destroy(): void
  };

  export function paceFrame(time: number, next: number): {deliver: boolean, next: number};

  export function asksBeforeReading(): number;
  export function animationLookup(
    frameOf: (el: Element) => number | null,
    ask: (el: Element, pseudo: boolean) => readonly Animation[],
    readAll: () => readonly Animation[],
    asks: number
  ): {find(el: Element, pseudo: boolean): readonly Animation[], forget(): void};
}

declare module 'widget-sandbox/renderer/frame-runtime' {}

declare module 'widget-sandbox/host/shadow-renderer' {
  import type {RendererFactory} from 'widget-sandbox/host/renderer';
  import type {EmojiRun} from 'widget-sandbox/renderer/core';

  export class ShadowDomRenderer {
    static readonly factory: RendererFactory;
  }

  /**
   * tweb: the client's own emoji for every renderer made from now on; none: the platform's font. `max`: the most parts
   * the renderer takes for the text now (its budget); a text of more may come back undefined as soon as that is known.
   */
  export function setClientEmoji(emoji: ((text: string, max: number) => EmojiRun[] | undefined) | undefined): void;
}

declare module 'widget-sandbox/host/html-tree' {
  export function parseHtmlTree(arg: string): string;
}

declare module 'widget-sandbox/host/html-tree-parse5' {
  export function parseHtmlTreeParse5(arg: string): string;
}

declare module 'widget-sandbox/host/user-activation' {
  /** Numbers a widget's presses: one physical press is one gesture, a privileged call needs one (0: none). */
  export class GestureCounter {
    gestureFor(ev: {type?: unknown, detail?: unknown}): number;
    pressBegan(): void;
  }
}

declare module 'widget-sandbox/host/url-policy' {
  export function checkUrl(raw: string, kind: 'image' | 'fragment-only'): string | null;
  export function dataImageSize(url: string): [number, number] | null;
  export const MAX_IMAGE_PIXELS: number;
  export const BROKEN_IMAGE: string;
}

declare module 'widget-sandbox/host/validator' {
  export function countCssRules(css: string): {rules: number, keyframes: number};

  export class Validator {
    constructor(diag: (kind: string, detail: string) => void, opts?: {colorScheme?: 'light' | 'dark', scope?: 'document' | 'shadow', reducedMotion?: boolean});
    setPolicy(policy: 'compat' | 'strict'): void;
    setClock(clock: () => number): void;
    markLoaded(): void;
    processOps(batch: unknown): unknown[];
    validateAnim(list: unknown): unknown[];
    setReducedMotion(reduced: boolean): unknown[];
    rewriteMediaQuery(query: string): string;
    readonly stopped: string | null;
  }
}

declare module 'widget-sandbox/host/glue' {
  export interface Glue {
    receive(msg: {type: string, [key: string]: unknown}): void;
    adopt(restored: unknown, msg: {type: 'start', html: string, config: unknown}): void;
    destroy(): void;
    kill(reason: string): void;
  }

  export function createGlue(env: {
    post(msg: {type: string, [key: string]: unknown}): void,
    query?(queryJson: string): {json: string},
    ask?(query: unknown): Promise<{json: string, hostMs: number}>,
    parseHTML?(arg: string): string
  }): Glue;
}

declare module 'widget-sandbox/host/inline-snapshot' {
  export interface Snapshot {
    pages: number;
  }

  export function takeSnapshot(module: WebAssembly.Module, sandboxBundle: string): Promise<Snapshot>;
  export function copyMaximum(snapshot: Snapshot, memoryLimitBytes: number): number;
  export function instantiate(module: WebAssembly.Module, pages: number, maximum: number): Promise<{memory: WebAssembly.Memory, QuickJS: unknown}>;
  export function restoreVM(QuickJS: unknown, memory: WebAssembly.Memory, snapshot: Snapshot, memoryLimitBytes: number, suspender?: unknown): {pending: {type: string}[], rt: {setMaxStackSize(bytes: number): void}};
}

declare module 'widget-sandbox/host/suspend' {
  export function instantiateSuspendable(module: WebAssembly.Module, kind: 'jspi' | 'asyncify', pages: number, maximum: number):
    Promise<{memory: WebAssembly.Memory, QuickJS: unknown, suspender: unknown}>;
}

declare module 'widget-sandbox/shared/protocol' {
  export const LIMIT_DEFAULTS: {
    memoryLimitBytes: number,
    cpuLimitMs: number,
    cpuQuotaMs: number,
    cpuQuotaWindowMs: number,
    cpuKillAfterMs: number,
    mainThreadQuotaMs: number,
    maxTimers: number
  };
}

declare module 'widget-sandbox/sandbox/canvas' {
  export class HandlePool<T extends object> {
    constructor(max: number, what: string);
    [member: string]: any;
  }

  export class Path2D {
    constructor(d?: unknown);
    [member: string]: any;
  }

  export class Context2D {
    constructor(canvas: unknown);
    [member: string]: any;
  }

  export function flushCanvases(push: (op: {op: 'canvas', id: number, cmds: unknown[][]}) => void): void;
}

declare module 'widget-sandbox/shared/canvas-policy' {
  export const CANVAS_MAX_PATHS: number;
  export const CANVAS_MAX_PAINTS: number;
  export const CANVAS_MAX_COLOR_STOPS: number;
  export const CANVAS_MAX_PATH_SEGMENTS: number;
  export function svgSegments(d: string): number;
  export function isCanvasHandle(id: unknown, max: number): id is number;
}

declare module 'widget-sandbox/sandbox/globals' {
  export function matchMedia(media: string): any;
  export function mediaChanged(): void;
}

declare module 'widget-sandbox/sandbox/host' {
  export function invalidateLayout(keepBoxes?: boolean): void;
}

declare module 'widget-sandbox/sandbox/capture' {
  export function setHooks(hooks: {
    elementCreated(el: unknown, id: number): void,
    attributeChanged(el: unknown, name: string, value: string | null): void,
    elementSynced(el: unknown, id: number, push: (op: unknown) => void, isNew: boolean): void,
    flushExtra(push: (op: unknown) => void): void
  }): void;
  export function ensureCreated(node: unknown): number;
  export function collectPrototypes(samples: unknown[]): unknown[];
  export function installDirtyTracking(protos: unknown[], tokenListProto: unknown): void;
  export function domGeneration(): number;
}

declare module 'widget-sandbox/sandbox/layout' {
  export function getComputedStyle(el: unknown, pseudo?: string | null): CSSStyleDeclaration;
}

declare module 'widget-sandbox/sandbox/dom' {
  export const document: Document;
}

declare module 'widget-sandbox/host/css-sanitizer' {
  export type CssDiag = (kind: string, detail: string) => void;
  export type CssEnv = {colorScheme: 'light' | 'dark', scope?: 'document' | 'shadow', strict?: boolean};
  export function sanitizeCssValue(value: string, diag: CssDiag, where?: string, env?: CssEnv, prop?: string): string | null;
  export function fastStyleValue(name: string, value: string): string | undefined;
  export function sanitizeStylePropertyFull(name: string, value: string, diag: CssDiag, env?: CssEnv): {name: string, value: string} | null;
  export function mediaInProfile(text: string): boolean;
  export function rewriteMediaQuery(text: string, env: CssEnv): string;
  export function sanitizeStylesheet(css: string, diag: CssDiag, env?: CssEnv): string;
  export function sanitizeStyleAttribute(css: string, diag: CssDiag, env?: CssEnv): string;
  export function sanitizeStyleProperty(name: string, value: string, diag: CssDiag, env?: CssEnv): {name: string, value: string} | null;
  export function sanitizeFontValue(prop: 'font' | 'font-family', value: string, diag: CssDiag): string | null;
  export function clearStylesheetCache(): void;
  export function setCssFastPath(on: boolean): void;
  export function mediaToContainer(text: string): string | null;
  export function containerMatches(container: string, width: number, height: number, emPx?: number, remPx?: number): boolean;
}

declare module 'widget-sandbox/shared/css-supports' {
  export const CSS_MAX_NESTING: number;
  export function cssNestingDepth(s: string, stopAbove?: number): number;
  export function cssTooDeep(s: string): boolean;
  export function cssSupports(...args: unknown[]): boolean;
  export function supportsCondition(text: string): boolean;
  export function supportsDeclaration(property: string, value: string): boolean;
}

declare module 'widget-sandbox/shared/svg-use-budget' {
  export const SVG_USE_BUDGET: number;
  export interface SvgUseTree<N> {
    root: N;
    children(node: N): readonly N[];
    id(node: N): string | null;
    href(node: N): string | null;
  }
  export function svgUseExpansion<N>(tree: SvgUseTree<N>, budget?: number, countCycles?: boolean): number;
}

declare module 'widget-sandbox/host/inline-engine' {
  export interface InlineVM {
    readonly memoryLimitBytes: number;
  }

  export function warmInlineEngine(): Promise<void>;
  export function prepareInlineVM(memoryLimitBytes?: number): Promise<InlineVM>;
}

declare module 'widget-sandbox/shared/gesture-policy' {
  /** Presses that start this close (CSS px) to the widget's leading edge take no claim: the system back gesture starts there. */
  export const EDGE_STRIP_PX: number;

  export interface GestureClaim {
    x: boolean;
    y: boolean;
    hold: boolean;
  }

  export type Gesture = 'press' | 'tap' | 'double-tap' | 'hold' | 'drag-x' | 'drag-y' | 'menu-click';
  export type BubbleAction = 'menu' | 'swipe' | 'scroll' | 'back';
}

declare module 'widget-sandbox/shared/layout-policy' {
  export const LAYOUT_BOXES: number;
  export const LAYOUT_BOXES_PER_NODE: number;
  export function layoutBudget(nodes: number): number;
  export function mayDisplayGrid(value: string): boolean;
  export function mayAllGrid(value: string): boolean;
  export function widenSelector(selector: string): string;
}

declare module 'widget-sandbox/shared/sdk-policy' {
  import type {ChatType, WidgetContext, WidgetViewer} from 'widget-sandbox/host/widget-host';

  export function checkLink(method: 'openLink' | 'openTelegramLink', url: unknown): string | null;
  export const WIDGET_MESSAGE_KINDS: Record<
    'private' | 'group' | 'via-bot' | 'no-queries' | 'live-copy' | 'copy' | 'preview',
    Required<Pick<WidgetContext, 'isCopy' | 'canQuery' | 'backgroundQuery' | 'chatType'>> & {preview?: boolean}
  >;
  export type WidgetMessageKind = keyof typeof WIDGET_MESSAGE_KINDS;
  export const CHAT_TYPES: readonly ChatType[];
  export function viewerFromList(list: string): WidgetViewer | null;
}

declare module 'widget-sandbox/host/suspend-kind' {
  export type SuspendKind = 'jspi' | 'asyncify';

  export function suspendKind(prefer?: SuspendKind | 'auto'): SuspendKind;
}

declare module 'widget-sandbox/host/engine-client' {
  import type {SuspendKind} from 'widget-sandbox/host/suspend-kind';

  export interface EngineSlot {
    readonly engine: unknown;
  }

  export interface EngineOptions {
    suspend: SuspendKind | 'auto';
    engines: number | 'auto';
  }

  export interface EngineInfo {
    kind: string;
    bootMs: number;
    widgets: number;
  }

  export function reserveEngine(): Promise<EngineSlot>;
  export function openEngineChannel(onMessage: (msg: {type: string}) => void, slot?: EngineSlot): {
    send(msg: {type: string, [key: string]: unknown}): void,
    close(): void
  };
  export function setEngineOptions(options: Partial<EngineOptions>): void;
  export function listEngines(): EngineInfo[];
}

declare module 'widget-sandbox/host/worker-pool' {
  export interface WorkerPoolOptions {
    limits?: {memoryLimitBytes?: number, cpuLimitMs?: number};
    canRefill?: () => boolean;
  }

  export class WorkerPool {
    readonly stats: {created: number, hits: number, misses: number};
    constructor(size: number, opts?: WorkerPoolOptions);
    prewarm(): Promise<void>;
    refill(): void;
    readonly warm: number;
    destroy(): void;
  }
}

declare module 'widget-sandbox/host/widget-host' {
  import type {BubbleAction, Gesture, GestureClaim} from 'widget-sandbox/shared/gesture-policy';
  import type {EngineSlot} from 'widget-sandbox/host/engine-client';
  import type {InlineVM} from 'widget-sandbox/host/inline-engine';
  import type {RendererFactory} from 'widget-sandbox/host/renderer';
  import type {WorkerPool} from 'widget-sandbox/host/worker-pool';

  export interface WidgetStats {
    jsMs: number,
    tasks: number,
    memoryBytes: number,
    ops: number,
    queries: number,
    queryMs: number,
    queryCacheHits: number,
    missedMutations: number,
    throttledTasks: number,
    cpuWindowMs: number,
    nodes: number
  }

  export type WidgetThemeKey = keyof import('@types').TelegramWebViewTheme | 'section_separator_color' | 'bottom_bar_bg_color';

  export interface WidgetButtonTokens {
    bg?: string;
    text?: string;
    radius?: string;
    font?: string;
    padding?: string;
    height?: string;
    pressedOpacity?: number;
    disabledOpacity?: number;
  }

  export interface WidgetTextTokens {
    fontSize?: number | string;
    lineHeight?: number | string;
    padding?: string;
  }

  export interface WidgetTheme {
    colorScheme: 'light' | 'dark';
    params?: Partial<Record<WidgetThemeKey, string>>;
    button?: WidgetButtonTokens;
    text?: WidgetTextTokens;
  }

  export type WidgetAction =
    | {kind: 'ready'}
    | {kind: 'openLink', url: string}
    | {kind: 'openTelegramLink', url: string}
    | {kind: 'haptic', haptic: 'impact' | 'notification' | 'selection', value?: string};

  export type ResizeAnchor = 'top' | 'bottom';

  export type ChatType = 'private' | 'group' | 'supergroup' | 'channel';

  export interface WidgetData {
    chatData?: string | null;
    publicData?: string | null;
  }

  export interface WidgetViewer {
    id: number;
    firstName?: string;
    lastName?: string;
    username?: string;
    isPremium?: boolean;
  }

  export interface WidgetContext {
    isCopy?: boolean;
    canQuery?: boolean;
    backgroundQuery?: boolean;
    chatType?: ChatType;
    viewer?: WidgetViewer;
    preview?: boolean;
    /** The client has Gram Wallet for this user (§2.18): the widget gets `TelegramWidget.wallet` where it may request. */
    wallet?: boolean;
  }

  export interface WidgetRequest {
    data: string;
    wallet?: boolean;
  }

  export interface WalletMessage {
    address: string;
    amount: string;
    payload?: string;
    stateInit?: string;
  }

  export interface WalletTransaction {
    valid_until?: number;
    network?: string;
    from?: string;
    messages: WalletMessage[];
  }

  export interface SignDataPayload {
    type: 'text' | 'binary' | 'cell';
    text?: string;
    bytes?: string;
    schema?: string;
    cell?: string;
    network?: string;
    from?: string;
  }

  export type WalletCall =
    | {method: 'sendTransaction', transaction: WalletTransaction, data: string}
    | {method: 'signData', payload: SignDataPayload, data: string};

  export interface WidgetRequestAnswer {
    result?: string | null;
  }

  export type RequestFailure = 'TIMEOUT' | 'RATE_LIMITED' | 'FAILED';
  export type WalletFailure = RequestFailure | 'REJECTED' | 'BAD_REQUEST';

  export interface BubbleGesture {
    action: BubbleAction;
    gesture: Gesture;
    x: number;
    y: number;
    edge: boolean;
  }

  export interface ContentSafeArea {
    top: number;
    right: number;
    bottom: number;
    left: number;
    cornerLeft: number;
    cornerRight: number;
  }

  export type WidgetStorageArea = 'local' | 'session';
  export type WidgetStorage = Partial<Record<WidgetStorageArea, Record<string, string>>>;

  export interface WidgetHostOptions {
    theme: 'light' | 'dark' | WidgetTheme;
    locale?: string;
    contentSafeArea?: Partial<ContentSafeArea>;
    isProtected?: boolean;
    reducedMotion?: boolean;
    storage?: WidgetStorage;
    memoryLimitBytes?: number;
    cpuLimitMs?: number;
    cpuQuotaMs?: number;
    cpuQuotaWindowMs?: number;
    cpuKillAfterMs?: number;
    /** The host's main-thread work for the widget per window (layout queries + 25 µs per op + 2 µs per canvas command); default 100 ms. */
    mainThreadQuotaMs?: number;
    maxTimers?: number;
    visible?: boolean;
    features?: string[];
    onLog?: (level: string, text: string) => void;
    onDiag?: (kind: string, detail: string) => void;
    onStats?: (stats: WidgetStats) => void;
    // The host validates action URLs, user activation and rate limits before invoking this callback.
    onAction?: (action: WidgetAction) => void;
    onStorageCommit?: (area: WidgetStorageArea, values: Record<string, string>) => void;
    onGestureClaim?: (claim: GestureClaim) => void;
    /**
     * The renderer plays the bubble: a press the widget does not claim is the bubble's, and the widget gets
     * `pointercancel` when the bubble takes it. `rtl`: the leading edge strip is on the right.
     */
    bubbleGestures?: boolean | {touch?: boolean, rtl?: boolean};
    onBubbleGesture?: (gesture: BubbleGesture) => void;
    onRelease?: () => void;
    onDead?: (reason: string) => void;
    onError?: (text: string) => void;
    stoppedLabel?: string;
    onLoaded?: () => void;
    onResize?: (height: number, anchor: ResizeAnchor) => void;
    /** tweb: the height is about to change (called just before the host sets it, `onResize` just after). */
    onBeforeResize?: (height: number, anchor: ResizeAnchor) => void;
    data?: WidgetData;
    /** Fixed for the host's life. Without `canQuery` every request is refused. */
    context?: WidgetContext;
    /** Sends a request to the bot; rejects with a `RequestFailure`. Without it every request is refused. */
    onRequest?: (request: WidgetRequest) => Promise<WidgetRequestAnswer> | WidgetRequestAnswer;
    /**
     * A wallet call (§2.18), only with `context.wallet`: the client's wallet window, then the outcome to the bot; resolves
     * with the bot's answer, rejects with a `WalletFailure`. Without it every call is refused.
     */
    onWallet?: (call: WalletCall) => Promise<WidgetRequestAnswer> | WidgetRequestAnswer;
    onCopyText?: (text: string) => void;
    /** The widget started or stopped watching its shared state (`watchPublicData`): poll it only while it watches. */
    onWatchPublicData?: (on: boolean) => void;
    rendererFactory?: RendererFactory;
    workerPool?: WorkerPool;
    syncTransport?: WidgetSyncTransport;
    frameUrl?: string;
    inlineVM?: InlineVM;
    engineSlot?: EngineSlot;
    hitTestable?: (x: number, y: number) => (() => void) | void;
  }

  /**
   * `sab`: the engine in a worker, blocking on a SharedArrayBuffer; `frame`: the engine in the renderer's frame;
   * `inline`: the engine in the page, on a shadow root; `worker`: the engine in the page's engine worker, on a shadow
   * root.
   */
  export type WidgetSyncTransport = 'sab' | 'frame' | 'inline' | 'worker';

  export function defaultSyncTransport(): WidgetSyncTransport;

  export class WidgetHost {
    readonly element: HTMLElement;
    readonly syncTransport: WidgetSyncTransport;
    constructor(container: HTMLElement, html: string, opts: WidgetHostOptions);
    setTheme(theme: WidgetHostOptions['theme']): void;
    setVisible(visible: boolean): void;
    setContentSafeArea(area: Partial<ContentSafeArea>): void;
    setProtected(isProtected: boolean): void;
    setReducedMotion(reduced: boolean): void;
    setBubbleGestures(mode: WidgetHostOptions['bubbleGestures']): void;
    readonly resizeAnchor: ResizeAnchor;
    readonly watchesPublicData: boolean;
    setData(data: WidgetData): void;
    suspend(): void;
    rebind(): void;
    destroy(): void;
  }
}
