import type {BroadcastEventsListeners, RootScope} from '@lib/rootScope';
import {getAppWindow} from '@helpers/appWindow';

export type HotContext = NonNullable<ImportMeta['hot']>;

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
  return (ownerPath !== undefined ? hmrClient?.ctxToListenersMap?.get(ownerPath) : undefined) ?? hot;
}

// Sweep after every hot update because an edit that deletes the last setup call leaves nobody in the module to clean up its old effects.
export function sweepHotEffects() {
  for(const effects of effectRegistry) {
    if(effects.cleanups.length && effects.token !== latestEvaluation(effects.hot)) {
      effects.cleanups.splice(0).forEach((cleanup) => cleanup());
    }
  }
}

const SENDER_KEY = 'tweb.hotReloadSender';

/** Reloads the page, for an edit it cannot take */
export const hotReload = (path: string, reason: string, err?: unknown) => {
  if(err) console.error('[hot]', err);
  console.warn(`[hot] page reload ${path} (${reason})`);
  (globalThis as any)[Symbol.for(SENDER_KEY)]?.(path, reason);
};

if(import.meta.hot) {
  import.meta.hot.on?.('vite:afterUpdate', sweepHotEffects);
  // how @helpers/hotRegistry, which cannot reach Vite's client, asks the dev server for a page reload
  // (scripts/hot-reload-plugin.mjs)
  const hot = import.meta.hot;
  (globalThis as any)[Symbol.for(SENDER_KEY)] = (path: string, reason: string) => hot.send?.('tweb:reload', {path, reason});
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

const PLAIN_REF = Symbol.for('tweb.hotPlainRef');

/** A ref that is only kept, or does all it has to each time it is called: a hot update needs no more than calling it again. Pass it to JSX by a name, as Solid hides a call behind a function of its own */
export function hotRef<T extends (...args: any[]) => void>(ref: T) {
  if(import.meta.hot) (ref as any)[PLAIN_REF] = true;
  return ref;
}

export const isPlainHotRef = (ref: any) => !!ref?.[PLAIN_REF];

export type HotHost = {
  rerender: () => void,
  /** put together by hand inside too: any component in it that changes builds it all again */
  whole?: boolean,
  /** its own component does more than return its content: a change of it builds the host again */
  filled?: boolean,
  /** the last resort: only for what cannot run again where it stands */
  last?: boolean,
  /** the component around all of it: run again alone, it would fill what was made for it once more */
  shell?: string,
  /** too much to build again for a change of what the makers of its elements call: that shows as they are made next */
  own?: boolean
};

type HotBuilder = {
  selector: string,
  builder: Function,
  /** its own code alone counts: what its imports do, its live instances call the latest of */
  own?: boolean,
  /** the hosts to build again when a live instance cannot take the change (its constructor's), if not the same */
  remake?: string,
  /** its methods that each instance has called once, to set itself up: a change of one is as of the constructor */
  once?: string[]
};

/**
 * The call of a function that opens something (a popup, a tooltip, a window), made again when its code changes. The one
 * who made the first call keeps what that returned, so what the later ones return is handed on through it.
 */
export type HotOpener = {
  /** the url and name of the function */
  code: string,
  open: () => unknown,
  /** whether this is the caller's side: `result` is what to return, the content is made by the call inside */
  isCaller?: boolean,
  result?: unknown,
  runs: number,
  /** the latest call has opened something, itself or by another: what is called from it since then comes of a press there, which no new call of it repeats */
  isOpen?: boolean,
  /** it has been called again */
  isAgain?: boolean,
  /** what the latest call returned, or its promise was resolved with */
  value?: unknown,
  /** the caller used the handle it was given: it may have set up what it took out of it, or shown what was opened hidden */
  isTakenApart?: boolean,
  settle?: {resolve: (value: unknown) => void, reject: (reason: unknown) => void},
  /** the function it was called from, which opens by it: made again instead when what this one returned was set up there */
  outer?: HotOpener
};

type Opened = {opener: HotOpener, close: () => void, /** the calls it was opened by in one go, itself first */ go: HotOpener[], /** the one of the calls it was opened by whose code changed */ changed?: HotOpener};

type HotState = {
  of: WeakMap<Node, HotHost>,
  pending: Set<HotHost>,
  current?: HotHost,
  builders: Map<string, HotBuilder>,
  opened: Map<HotHost, Opened>,
  /** a host is being built again: what it was built of is given back to it */
  isRebuilding?: boolean,
  /** the call being made is this one's, not a new one */
  opening?: HotOpener,
  outer?: HotOpener
};

const STATE_KEY = 'tweb.hotHosts';
const hosts: HotState = import.meta.hot && ((globalThis as any)[Symbol.for(STATE_KEY)] ??= {
  of: new WeakMap(),
  pending: new Set(),
  builders: new Map(),
  opened: new Map()
} satisfies HotState);

/** What code that is no component built: how to build `element` again when a component in it, or that code, changes */
export function hotHost(hot: HotContext | undefined, element: HTMLElement, host: HotHost) {
  if(hot) hosts.of.set(element, host);
}

/** Renders a component that fills its host by hand: with nothing of its own in it, the host could not be told by where it stands */
export function renderInHotHost<T>(host: HotHost, render: () => T): T {
  const previous = hosts.current;
  hosts.current = host;
  try {
    return render();
  } finally {
    hosts.current = previous;
  }
}

export const getCurrentHotHost = () => hosts.current;
export const isRebuildingHotHost = () => !!hosts.isRebuilding;

export function findHotHost(node: Node | null | undefined): HotHost | undefined {
  for(; node; node = node.parentNode ?? (node as ShadowRoot).host) {
    const host = hosts.of.get(node);
    if(host) return host;
  }
}

export function rerenderHotHost(host: HotHost) {
  if(!hosts.pending.size) setTimeout(() => {
    const pending = [...hosts.pending];
    hosts.pending.clear();
    pending.forEach((host) => {
      hosts.isRebuilding = true;
      const giveUp = (err: unknown) => hotReload('', 'what was built by hand could not be built again', err);
      try {
        const done: unknown = host.rerender();
        if(done instanceof Promise) done.catch(giveUp);
      } catch(err) {
        giveUp(err);
      } finally {
        hosts.isRebuilding = false;
      }
    });
  }, 0);
  hosts.pending.add(host);
}

const isPlainPromise = (value: unknown): value is Promise<unknown> => value instanceof Promise && !Object.keys(value).length;
const isHandle = (value: any) => !!value && typeof(value) === 'object' && Object.getPrototypeOf(value) === Object.prototype &&
  Object.values(Object.getOwnPropertyDescriptors(value)).every((member) => member.get || typeof(member.value) === 'function');
const isDeferred = (value: any): value is Promise<unknown> & NonNullable<HotOpener['settle']> =>
  value instanceof Promise && typeof((value as any).resolve) === 'function' && typeof((value as any).reject) === 'function';
const canTakeOver = ({value, isTakenApart}: HotOpener) => !value || typeof(value) !== 'object' ||
  isPlainPromise(value) || isDeferred(value) || 'listeners' in value || isHandle(value) && !isTakenApart;

/** The latest value goes on under the first one, which the caller holds */
function takeOver(opener: HotOpener, next: any) {
  const held = opener.value as any;
  if(!held || !next || typeof(held) !== 'object' || !('listeners' in held) || !('listeners' in next)) {
    opener.value = next;
    return;
  }

  // the caller's listeners are on the first one
  next.listeners = held.listeners;
  Object.defineProperties(held, Object.getOwnPropertyDescriptors(next));
}

/** What the caller is given for a value: whatever it does with it reaches the latest one */
function heldValue(opener: HotOpener, value: any) {
  if(typeof(value) === 'function') return (...args: unknown[]) => (opener.value as Function)(...args);
  if(!isHandle(value)) return value;
  const handle = {};
  for(const [key, {get, enumerable}] of Object.entries(Object.getOwnPropertyDescriptors(value))) {
    Object.defineProperty(handle, key, get ? {configurable: true, enumerable, get: () => {
      opener.isTakenApart = true;
      return (opener.value as any)[key];
    }} : {configurable: true, enumerable, writable: true, value: (...args: unknown[]) => {
      // `show()` may be how it was opened in the end
      opener.isTakenApart = true;
      return (opener.value as any)[key](...args);
    }});
  }
  return handle;
}

const NOT_OPENED = 'what it opens could not be opened again';

function handOn(opener: HotOpener, returned: unknown) {
  const run = ++opener.runs;
  if(isPlainPromise(returned)) {
    const isLatest = () => run === opener.runs;
    const result = opener.settle ? undefined : new Promise((resolve, reject) => opener.settle = {resolve, reject});
    returned.then((value) => {
      if(!isLatest()) return;
      takeOver(opener, value);
      opener.settle!.resolve(heldValue(opener, value));
    }, (err) => {
      if(!isLatest()) return;
      if(run > 1 && !opener.isOpen) hotReload(opener.code.split('#')[0], NOT_OPENED, err);
      else opener.settle!.reject(err);
    });
    return result;
  }

  if(isDeferred(returned) && isDeferred(opener.value)) {
    const isLatest = () => run === opener.runs, held = opener.value;
    returned.then((value) => isLatest() && held.resolve(value), (err) => isLatest() && held.reject(err));
    return;
  }

  takeOver(opener, returned);
  return heldValue(opener, returned);
}

/** At the start of a function that opens something, `call` being the same call of it. The dev server writes it (scripts/hot-module-transform.mjs) */
export function hotOpening(code: string, call: () => unknown): HotOpener {
  const {opening} = hosts;
  if(opening?.code === code) {
    hosts.opening = undefined;
    return opening;
  }

  const opener: HotOpener = {code, runs: 0, outer: hosts.outer, open: () => {
    hosts.opening = opener;
    try {
      return handOn(opener, call());
    } finally {
      hosts.opening = undefined;
    }
  }};
  return {...opener, isCaller: true, result: opener.open()};
}

/** Calls `open` from `outer`, a function that opens by it. The dev server writes it too */
export const hotWithin = <F extends (...args: any[]) => unknown>(outer: HotOpener, open: F) => ((...args) => {
  const previous = hosts.outer;
  hosts.outer = outer;
  try {
    return open(...args);
  } finally {
    hosts.outer = previous;
  }
}) as F;

const outers = (opener: HotOpener) => {
  const out: HotOpener[] = [];
  for(let each: HotOpener | undefined = opener; each; each = each.outer) out.push(each);
  return out;
};

function openedHost(opener: HotOpener, close: () => void): HotHost {
  const host: HotHost = {last: true, shell: 'PopupElement', rerender: () => {
    const opened = hosts.opened.get(host);
    if(!opened) return;
    const from = outers(opener);
    // which of them made what is to be made again is not known when none has changed: the outermost of one go does it all
    const again = opened.changed ? from.slice(from.indexOf(opened.changed)).find(canTakeOver) : [...opened.go].reverse().find(canTakeOver);
    if(!again) {
      hotReload(opener.code.split('#')[0], 'whoever opened it holds what that returned');
      return;
    }

    hosts.opened.forEach((opened, host) => {
      if(!outers(opened.opener).includes(again)) return;
      hosts.opened.delete(host);
      opened.close();
    });
    again.isOpen = false;
    again.isAgain = true;
    try {
      again.open();
    } catch(err) {
      hotReload(again.code.split('#')[0], NOT_OPENED, err);
    }
  }};
  const from = outers(opener), end = from.findIndex((each, i) => i && each.isOpen);
  hosts.opened.set(host, {opener, close, go: end === -1 ? from : from.slice(0, end)});
  from.forEach((each) => each.isOpen = true);
  return host;
}

/** Renders what `opener` opened, to be opened anew when its code changes. `close` ends it at once */
export function renderHotOpened(opener: HotOpener, close: () => void, render: () => void): () => void {
  const host = openedHost(opener, close), {isRebuilding} = hosts;
  // an async one is over the turn of its rebuilding by now
  hosts.isRebuilding ||= outers(opener).some(({isAgain}) => isAgain);
  try {
    renderInHotHost(host, render);
  } catch(err) {
    hosts.opened.delete(host);
    outers(opener).forEach((each) => each.isOpen = false);
    throw err;
  } finally {
    hosts.isRebuilding = isRebuilding;
  }
  return () => hosts.opened.delete(host);
}

/**
 * In a top-level function that opens something other than a popup: a change of its code closes that with `close`, at once,
 * and makes the same call again. The function must only read before it opens. Returns what to call once that is closed.
 * @param opener passed by the dev server alone
 */
export function hotReopen(hot: HotContext | undefined, close: () => void, element?: HTMLElement, opener?: HotOpener): () => void {
  if(!hot || !opener) return () => {};
  const host = openedHost(opener, close);
  if(element) hosts.of.set(element, host);
  return () => hosts.opened.delete(host);
}

/** The hosts of what is open for whose code, or that of a function it was opened by, `isChanged` */
export const hotOpenedBy = (isChanged: (code: string) => boolean) =>
  [...hosts.opened].filter(([, opened]) => {
    // the outermost one: it makes the others again
    opened.changed = outers(opened.opener).filter(({code}) => isChanged(code)).pop();
    return !!opened.changed;
  }).map(([host]) => host);

/** What a function makes once for its caller to keep (`{container, destroy}`): made again in its place when its code changes. The caller holds what this returns, not a part of it */
export function hotPiece<T extends {container: HTMLElement, destroy: () => void}>(hot: HotContext | undefined, make: () => T): T {
  if(!import.meta.hot || !hot) return make();
  const piece = make();
  const host: HotHost = {whole: true, rerender: () => {
    let next: T;
    try {
      next = make();
    } catch(err) {
      console.error('[hot] left as it was, for the next edit:', err);
      return;
    }

    const {destroy} = piece;
    // before the end of it, which may take its container away
    piece.container.replaceWith(next.container);
    destroy.call(piece);
    Object.defineProperties(piece, Object.getOwnPropertyDescriptors(next));
    hosts.of.set(piece.container, host);
  }};
  hosts.of.set(piece.container, host);
  return piece;
}

/** What matches `selector` is made by `builder`, a class: the host it is, or stands in, is built again when its code changes, its imports' included. The dev server reads the class off this call: a changed constructor of one takes no reload */
export function hotHostsBy(hot: HotContext | undefined, selector: string, builder: Function, options?: Pick<HotBuilder, 'own' | 'remake' | 'once'>) {
  if(hot) hosts.builders.set(builder.name, {selector, builder, ...options});
}

export const getHotBuilders = () => [...hosts.builders.values()];

export function rerenderHotHosts(selector: string) {
  getAppWindow().document.querySelectorAll(selector).forEach((element) => {
    const host = findHotHost(element);
    if(host) rerenderHotHost(host);
  });
}
