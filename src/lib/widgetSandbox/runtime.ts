import {batch, createRoot, createSignal} from 'solid-js';
import type {EngineOptions, EngineSlot} from 'widget-sandbox/host/engine-client';
import type {InlineVM} from 'widget-sandbox/host/inline-engine';
import type {RendererFactory} from 'widget-sandbox/host/renderer';
import type {WidgetHost, WidgetHostOptions, WidgetSyncTransport, WidgetTheme} from 'widget-sandbox/host/widget-host';
import type {WorkerPool} from 'widget-sandbox/host/worker-pool';
import {suspendKind, type SuspendKind} from 'widget-sandbox/host/suspend-kind';
import I18n from '@lib/langPack';
import IS_WEB_ASSEMBLY_SUPPORTED from '@environment/webAssemblySupport';
import {readStoredChoice, storeChoice} from '@helpers/storedChoice';

export type WidgetRendererKind = 'iframe' | 'shadow';

export type WidgetTransportChoice = WidgetSyncTransport | 'auto';

export type WidgetSuspendChoice = SuspendKind | 'auto';

export type WidgetEngineCountChoice = 'auto' | '1' | '2';

export type WidgetEngine = EngineSlot | InlineVM;

export type WidgetHostInit = Omit<WidgetHostOptions, 'rendererFactory' | 'workerPool' | 'theme' | 'syncTransport' | 'features' | 'inlineVM' | 'engineSlot'> & {
  theme: WidgetTheme,
  renderer: WidgetRendererKind,
  transport: WidgetTransportChoice,
  engine?: WidgetEngine
};

export type WidgetRuntime = {
  createHost: (container: HTMLElement, html: string, init: WidgetHostInit) => WidgetHost,
  prepare: (transport: WidgetSyncTransport) => Promise<WidgetEngine | undefined>
};

const POOL_SIZE = 2;
const MAX_LIVE_WIDGETS = 8;
const FEATURES = ['webAnimations'];
const RENDERER_STORAGE_KEY = 'tweb-widget-renderer';
const TRANSPORT_STORAGE_KEY = 'tweb-widget-transport';
const SUSPEND_STORAGE_KEY = 'tweb-widget-suspend';
const ENGINES_STORAGE_KEY = 'tweb-widget-engines';

const [widgetRendererKind, setRendererKind] = createRoot(() => createSignal(readStoredChoice<WidgetRendererKind>(RENDERER_STORAGE_KEY, ['iframe', 'shadow'], 'iframe')));
const [widgetTransport, setTransport] = createRoot(() => createSignal(readStoredChoice<WidgetTransportChoice>(TRANSPORT_STORAGE_KEY, ['auto', 'worker', 'inline', 'sab', 'frame'], 'auto')));
const [widgetSuspend, setSuspend] = createRoot(() => createSignal(readStoredChoice<WidgetSuspendChoice>(SUSPEND_STORAGE_KEY, ['auto', 'jspi', 'asyncify'], 'auto')));
const [widgetEngineCount, setEngineCount] = createRoot(() => createSignal(readStoredChoice<WidgetEngineCountChoice>(ENGINES_STORAGE_KEY, ['auto', '1', '2'], 'auto')));
export {widgetRendererKind, widgetTransport, widgetSuspend, widgetEngineCount};

export function setWidgetRendererKind(kind: WidgetRendererKind) {
  storeChoice(RENDERER_STORAGE_KEY, kind);
  setRendererKind(kind);
}

export function setWidgetTransport(transport: WidgetTransportChoice) {
  storeChoice(TRANSPORT_STORAGE_KEY, transport);
  setTransport(transport);
}

export function resolveWidgetSuspend(choice: WidgetSuspendChoice = widgetSuspend()): SuspendKind {
  return suspendKind(choice);
}

function engineOptions(): EngineOptions {
  const count = widgetEngineCount();
  return {suspend: widgetSuspend(), engines: count === 'auto' ? 'auto' : +count};
}

let applyEngineOptions: (options: EngineOptions) => void;

export function setWidgetSuspend(choice: WidgetSuspendChoice) {
  setEngineOption(SUSPEND_STORAGE_KEY, setSuspend, choice);
}

export function setWidgetEngineCount(choice: WidgetEngineCountChoice) {
  setEngineOption(ENGINES_STORAGE_KEY, setEngineCount, choice);
}

function setEngineOption<T extends string>(key: string, set: (value: T) => void, value: T) {
  storeChoice(key, value);
  // the engines change before the widgets restart on them (the effects run after the batch)
  batch(() => {
    set(value);
    applyEngineOptions?.(engineOptions());
  });
}

export async function applyWidgetEngineOptions(options?: EngineOptions) {
  await loadWidgetRuntime();
  applyEngineOptions(options ?? engineOptions());
}

let dropBootedWorkers: () => void;

/**
 * The bench: the next widget starts cold, on engines as `options` say. Every engine worker kept goes — a change of the
 * options retires them, and the same options again would keep one the sandbox has warmed — and so do `sab`'s booted
 * workers.
 */
export async function startWidgetEnginesCold(options: EngineOptions) {
  await loadWidgetRuntime();
  applyEngineOptions({...options, engines: options.engines === 1 ? 2 : 1});
  applyEngineOptions(options);
  dropBootedWorkers();
}

function canShareMemory() {
  return typeof(SharedArrayBuffer) !== 'undefined' && !!self.crossOriginIsolated;
}

export function resolveWidgetTransport(choice: WidgetTransportChoice = widgetTransport()): WidgetSyncTransport {
  if(choice === 'sab') return canShareMemory() ? 'sab' : 'frame';
  if(choice === 'frame' || choice === 'inline') return choice;
  return typeof(Worker) !== 'undefined' ? 'worker' : 'inline';
}

export function getWidgetLocale() {
  const code = I18n.getLastRequestedLangCode() || 'en';
  try {
    return Intl.getCanonicalLocales(code.replace(/_/g, '-'))[0];
  } catch{
    return code.split(/[-_]/)[0];
  }
}

export function isWidgetSandboxSupported() {
  return IS_WEB_ASSEMBLY_SUPPORTED;
}

let runtimePromise: Promise<WidgetRuntime>;

export function loadWidgetRuntime(): Promise<WidgetRuntime> {
  return runtimePromise ??= Promise.all([
    import('widget-sandbox/host/widget-host'),
    import('widget-sandbox/host/engine-client'),
    import('widget-sandbox/host/inline-engine'),
    import('widget-sandbox/host/worker-pool'),
    import('widget-sandbox/host/iframe-renderer'),
    import('widget-sandbox/host/shadow-renderer'),
    import('@lib/widgetSandbox/emoji')
  ]).then(([{WidgetHost}, {reserveEngine, setEngineOptions}, {prepareInlineVM}, {WorkerPool}, {IframeRenderer}, {ShadowDomRenderer, setClientEmoji}, {splitWidgetEmoji}]): WidgetRuntime => {
    setClientEmoji(splitWidgetEmoji);
    // users never change them: the defaults stay put and no engine is retired for nothing
    const options = engineOptions();
    if(options.suspend !== 'auto' || options.engines !== 'auto') setEngineOptions(options);
    applyEngineOptions = setEngineOptions;

    const factories: Record<WidgetRendererKind, RendererFactory> = {
      iframe: IframeRenderer.factory,
      shadow: ShadowDomRenderer.factory
    };

    let pool: WorkerPool;
    dropBootedWorkers = () => {
      pool?.destroy();
      pool = undefined;
    };
    return {
      createHost: (container, html, {renderer, transport, engine, ...options}) => {
        const syncTransport = resolveWidgetTransport(transport);
        return new WidgetHost(container, html, {
          ...options,
          features: FEATURES,
          syncTransport,
          ...(syncTransport === 'inline' && {inlineVM: engine as InlineVM}),
          ...(syncTransport === 'worker' && {engineSlot: engine as EngineSlot}),
          // `frame` brings its own renderer and has no worker to pool
          ...(syncTransport === 'sab' && {rendererFactory: factories[renderer], workerPool: pool ??= new WorkerPool(POOL_SIZE)})
        });
      },
      prepare: (transport) => {
        if(transport === 'worker') return reserveEngine();
        return transport === 'inline' ? prepareInlineVM() : Promise.resolve(undefined);
      }
    };
  }).catch((err) => {
    runtimePromise = undefined;
    throw err;
  });
}

export type LiveWidget = {
  visible: boolean | undefined,
  lastVisibleAt: number,
  park: () => void
};

const liveWidgets = new Set<LiveWidget>();

/**
 * Parks the widgets hidden the longest while more than MAX_LIVE_WIDGETS keep an engine. One the chat has not yet
 * reported on (just inserted) is never parked: it may be the one on screen.
 */
export function checkLiveWidgets() {
  if(liveWidgets.size <= MAX_LIVE_WIDGETS) return;
  const parkable = [...liveWidgets]
  .filter((widget) => widget.visible === false)
  .sort((a, b) => a.lastVisibleAt - b.lastVisibleAt);
  while(liveWidgets.size > MAX_LIVE_WIDGETS && parkable.length) {
    const widget = parkable.shift();
    liveWidgets.delete(widget);
    widget.park();
  }
}

export function registerLiveWidget(widget: LiveWidget) {
  liveWidgets.add(widget);
  checkLiveWidgets();
  return () => {
    liveWidgets.delete(widget);
  };
}
