import type {BroadcastEventsListeners, RootScope} from '@lib/rootScope';

type HotContext = NonNullable<ImportMeta['hot']>;

type Effects = {token: unknown, hot: HotContext, cleanups: (() => void)[]};

const effectRegistry = new Set<Effects>();

/**
 * The setup a module did on its previous evaluation, undone before this one sets up its own. Vite makes a new hot
 * context for every evaluation of a module and keeps `data` across them — and a module that runs again only because
 * a boundary above it re-imports it gets no dispose call, so the context's identity is what tells.
 */
function effectsOf(hot: HotContext) {
  // a setup made late, through an earlier evaluation's code (a function another module still holds), belongs to the
  // latest one all the same: it is not undone until the module runs again
  const token = latestEvaluation(hot);
  const effects: Effects = hot.data.effects ??= {token, hot, cleanups: []};
  effectRegistry.add(effects);
  effects.hot = hot;
  if(effects.token !== token) {
    effects.cleanups.splice(0).forEach((cleanup) => cleanup());
    effects.token = token;
  }

  hot.prune?.(() => {
    effects.cleanups.splice(0).forEach((cleanup) => cleanup());
    effectRegistry.delete(effects);
  });

  return effects.cleanups;
}

function latestEvaluation(hot: HotContext): unknown {
  const {hmrClient, ownerPath} = hot as unknown as {hmrClient?: {ctxToListenersMap?: Map<string, unknown>}, ownerPath?: string};
  return hmrClient?.ctxToListenersMap?.get(ownerPath) ?? hot;
}

// Sweep after every hot update because an edit that deletes the last setup call leaves nobody in the module to clean up its old effects.
export function sweepHotEffects() {
  for(const effects of effectRegistry) {
    if(effects.cleanups.length && effects.token !== latestEvaluation(effects.hot)) {
      effects.cleanups.splice(0).forEach((cleanup) => cleanup());
    }
  }
}

if(import.meta.hot) {
  import.meta.hot.on?.('vite:afterUpdate', sweepHotEffects);
  // how @helpers/hotRegistry, which cannot reach Vite's client, asks the dev server for a page reload
  // (scripts/hot-reload-plugin.mjs)
  const hot = import.meta.hot;
  (globalThis as any)[Symbol.for('tweb.hotReloadSender')] = (path: string, reason: string) => hot.send?.('tweb:reload', {path, reason});
}

export function hotEffect(hot: HotContext | undefined, setup: () => () => void) {
  // vitest hands modules a hot context without the data Vite keeps across evaluations
  const cleanups = hot?.data ? effectsOf(hot) : undefined;
  const cleanup = setup();
  cleanups?.push(cleanup);
}

type Listenable<N, C> = {
  addEventListener(name: N, callback: C): unknown,
  removeEventListener(name: N, callback: C): unknown
};

export function hotListen<K extends keyof BroadcastEventsListeners>(hot: HotContext | undefined, target: RootScope, name: K, callback: BroadcastEventsListeners[K]): void;
export function hotListen<N, C>(hot: HotContext | undefined, target: Listenable<N, C>, name: N, callback: C): void;
export function hotListen(hot: HotContext | undefined, target: Listenable<any, any>, name: any, callback: any) {
  hotEffect(hot, () => {
    target.addEventListener(name, callback);
    return () => target.removeEventListener(name, callback);
  });
}
