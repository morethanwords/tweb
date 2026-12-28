/**
 * Never mentions `import.meta.hot`: worker code imports it too, and Vite's client cannot run in a worker. Its state
 * lives on `globalThis`, so an evaluation of this module after an edit of it finds the same.
 */

export type Values = () => Record<string, unknown>;
/** Its hash and the names it reads of what `Values` gives */
export type Code = [hash: string, deps: string[]];
type MethodsInfo = Record<string, Record<string, [...Code, whole?: string, /** the methods of its class it calls */ calls?: string[]]>>;
type Holder = {versions?: Record<string, number>, url: string, reason: (name: string) => string};
type Entry = {source: string, deps?: Values, value: unknown} & Holder;
type ClassEntry = {
  /** of the version the live instances were made by, when they were made again since the first one */
  shape?: string,
  staticData?: string,
  members: (string | symbol)[],
  statics: (string | symbol)[],
  staticCode?: Code,
  markup?: Record<string, string>
};
type ModuleState = {
  values: Map<string, Entry>,
  classes: Map<string, Function>,
  classEntries: WeakMap<Function, ClassEntry>,
  held?: {sources: Record<string, string>, deps?: Values} & Holder,
  methods?: {info: MethodsInfo} & Holder,
  classValues?: Values,
  namespaces?: string[],
  evaluations: number,
  statements: Map<string, Entry>,
  statementCount?: number,
  reloadAsked?: boolean,
  imports?: Record<string, () => Promise<unknown>>,
  forwarded: Forwarded,
  tables: Map<string, Record<string, unknown>[]>,
  forwardedClasses: Forwarded,
  exports?: () => Record<string, unknown>
};
/** What every evaluation but the latest one passes its calls on to: one object for all, so that none of them is kept for it */
type Forwarded = {next: Record<string, Function>, /** has the latest evaluation do so too */ set?: (next: Record<string, Function>) => void};
type FunctionInfo = {hash: string, deps: string[], /** of those, what it calls each time it runs */ calls?: string[], values?: Values, key?: string, forwards?: boolean, /** its content is a popup's, which opens again by itself (`renderHotOpened`) */ opens?: boolean};
/** Hashes of its constructor and fields, of it whole and of each member; `held`: what its code reads of `this` but for a call (scripts/hot-module-transform.mjs) */
type ClassCode = [shape: string, whole: string, held: string[], members: Record<string, string>, statics: Record<string, string>, hasPrivateNames?: number, staticData?: string];
type Family = {first: Function, later: WeakRef<Function>[], version: number, readers?: Map<Holder, string>};
type Registry = {
  modules: Map<string, ModuleState>,
  functions: WeakMap<Function, FunctionInfo>,
  construction: WeakMap<Function, string[]>,
  authored: WeakMap<Function, Set<string | symbol>>,
  /** of functions the dev server served, their code as it was before a bundler */
  sources: WeakMap<Function, string>,
  reads: WeakMap<Function, () => unknown[]>,
  /** by the key of a method */
  methodCalls: Map<string, string[]>,
  classCodes: WeakMap<Function, ClassCode>,
  families: WeakMap<Function, Family>,
  subclasses: WeakMap<Function, WeakRef<Function>[]>,
  sharedStateGetters: WeakSet<Function>,
  ids: WeakMap<object, number>,
  names: WeakMap<object, string>,
  /** by url and name, a function's or a class's code as it is now: what an earlier evaluation holds resolves to it */
  latest: Map<string, FunctionInfo>,
  changed: Set<string>,
  /** classes no live instance could take an edit of, whose work is to be made again */
  outdated: Set<string>,
  /** the elements a function that is no component made, by its url and name, or a class's method */
  made: Map<string, WeakRef<Node>[]>,
  onMade?: (node: Node) => void,
  onChange?: () => void,
  nextId: number,
  reloadRequested: boolean,
  onReload?: (path: string, reason: string) => void
};

const REGISTRY_KEY = Symbol.for('tweb.hotRegistry');
const registry: Registry = (globalThis as any)[REGISTRY_KEY] ??= {
  modules: new Map(),
  functions: new WeakMap(),
  construction: new WeakMap(),
  authored: new WeakMap(),
  sources: new WeakMap(),
  reads: new WeakMap(),
  methodCalls: new Map(),
  classCodes: new WeakMap(),
  families: new WeakMap(),
  subclasses: new WeakMap(),
  sharedStateGetters: new WeakSet(),
  ids: new WeakMap(),
  names: new WeakMap(),
  latest: new Map(),
  changed: new Set(),
  outdated: new Set(),
  made: new Map(),
  nextId: 0,
  reloadRequested: false
} satisfies Registry;

function moduleKey(url: string) {
  try {
    const parsed = new URL(url, 'http://localhost');
    parsed.searchParams.delete('t');
    return parsed.pathname + parsed.search;
  } catch{
    return url.replace(/[?&]t=\d+/, '');
  }
}

// an AudioWorklet's realm, which loads modules too, has neither timers nor queueMicrotask
function later(callback: () => void) {
  Promise.resolve().then(callback);
}

function retryLater(callback: () => void) {
  if(typeof(setTimeout) === 'function') setTimeout(callback, 50);
  else later(callback);
}

function moduleOf(url: string) {
  const key = moduleKey(url);
  let module = registry.modules.get(key);
  if(!module) registry.modules.set(key, module = {values: new Map(), classes: new Map(), classEntries: new WeakMap(), evaluations: 0, statements: new Map(), forwarded: {next: {}}, tables: new Map(), forwardedClasses: {next: {}}});
  return module;
}

// how the page asks the dev server for the reload, which @helpers/hotModule hands over through `globalThis`: this module
// must not mention `import.meta.hot` nor import Vite's client — worker code imports it, and the client cannot run there
const RELOAD_SENDER_KEY = Symbol.for('tweb.hotReloadSender');

/**
 * Reloads the page, for an edit the live page cannot take. Not `hot.invalidate()`: Vite answers that by running the
 * module's importers again, which then make new instances beside the live ones. The dev server's tweb-hot-reload
 * plugin reloads every page it serves and logs "page reload <path> (<reason>)"; a page that has not loaded
 * @helpers/hotModule yet reloads itself.
 */
export function reloadPage(url: string, reason: string) {
  const path = moduleKey(url);
  const module = registry.modules.get(path);
  if(module) {
    if(module.reloadAsked) return;
    module.reloadAsked = true;
  }

  if(registry.onReload) {
    registry.onReload(path, reason);
    return;
  }

  if(typeof(window) === 'undefined' || registry.reloadRequested) return;
  registry.reloadRequested = true;
  console.warn(`[hot] page reload ${path} (${reason})`);
  const send: (path: string, reason: string) => void = (globalThis as any)[RELOAD_SENDER_KEY];
  if(send) send(path, reason);
  else location.reload();
}

export function setReloadHandler(handler: Registry['onReload']) {
  registry.onReload = handler;
}

export function sourceOf(fn: Function) {
  return registry.sources.get(fn) ?? Function.prototype.toString.call(fn).replace(/[?&]t=\d+/g, '');
}

/** @param reads what it reads of other modules */
export function keepSource<T extends Function>(hash: string, fn: T, reads?: () => unknown[]): T {
  registry.sources.set(fn, hash);
  if(reads) registry.reads.set(fn, reads);
  return fn;
}

function idOf(value: object | symbol) {
  // a symbol cannot be a WeakMap key everywhere yet: by description (a kept one is the same symbol anyway)
  if(typeof(value) === 'symbol') return 'symbol:' + String(value.description);
  let id = registry.ids.get(value);
  if(id === undefined) registry.ids.set(value, id = ++registry.nextId);
  return id;
}

const isPlainObject = (value: object) => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

const MAX_NODES = 100000;

function hashString(text: string) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for(let i = 0; i < text.length; ++i) {
    const char = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ char, 2654435761);
    h2 = Math.imul(h2 ^ char, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

type Walk = {seen: Set<object>, memo: Map<Function, string>, data: Map<object, string>};
const newWalk = (): Walk => ({seen: new Set(), memo: new Map(), data: new Map()});

/** A function that is the same across evaluations whatever its code: a component's proxy, which always renders the latest */
export function nameFunction(fn: Function, name: string) {
  registry.names.set(fn, name);
}

export function fingerprint(value: unknown, walk: Walk = newWalk(), budget?: {nodes: number}): string {
  switch(typeof(value)) {
    case 'function': {
      const name = registry.names.get(value);
      if(name) return 'named:' + name;
      const family = registry.families.get(value);
      if(family) return 'class:' + idOf(family.first);
      // whoever holds it calls its latest version
      const info = registry.functions.get(value);
      if(info?.forwards || info?.key?.startsWith('class:')) return 'latest:' + info.key;
      return functionFingerprint(value, walk);
    }
    case 'symbol': return 'symbol:' + idOf(value);
    case 'object': break;
    case 'bigint': return 'bigint:' + value;
    default: return typeof(value) + ':' + String(value);
  }

  if(value === null) return 'null';
  const object = value as object;
  const table = registry.names.get(object);
  if(table) return 'named:' + table;
  if(object instanceof RegExp) return 'regexp:' + String(object);
  if(object instanceof Date) return 'date:' + object.getTime();
  const plain = Array.isArray(object) || object instanceof Map || object instanceof Set || isPlainObject(object);
  if(!plain) return 'object:' + idOf(object);
  const top = !budget;
  if(!budget) {
    const known = walk.data.get(object);
    if(known !== undefined) return known;
    budget = {nodes: MAX_NODES};
  }
  if(walk.seen.has(object)) return 'cycle';
  if(--budget.nodes < 0) return 'big:' + (object instanceof Map || object instanceof Set ? object.size : Reflect.ownKeys(object).length);
  walk.seen.add(object);
  let out: string;
  if(Array.isArray(object)) {
    out = '[' + object.map((item) => fingerprint(item, walk, budget)).join(',') + ']';
  } else if(object instanceof Map) {
    out = 'Map{' + [...object].map(([key, item]) => fingerprint(key, walk, budget) + '=>' + fingerprint(item, walk, budget)).join(',') + '}';
  } else if(object instanceof Set) {
    out = 'Set{' + [...object].map((item) => fingerprint(item, walk, budget)).join(',') + '}';
  } else {
    // not what a Solid store notes on the data it is given, by symbols of its own
    out = '{' + Reflect.ownKeys(object).filter((key) => typeof(key) === 'string' || Object.prototype.propertyIsEnumerable.call(object, key)).map((key) => {
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      const accessor = descriptor?.get ?? descriptor?.set;
      const item = !descriptor ? 'undefined' :
        'value' in descriptor ? fingerprint(descriptor.value, walk, budget) :
        'get:' + (accessor ? sourceOf(accessor) : '');
      return String(key) + ':' + item;
    }).join(',') + '}';
  }

  walk.seen.delete(object);
  const result = 'data#' + hashString(out);
  if(top) walk.data.set(object, result);
  return result;
}

/** Of what something is made with: `()name` is a function that was called for it, so its own code counts */
function madeWithFingerprint(name: string, value: unknown, walk: Walk) {
  const info = name.startsWith('()') && typeof(value) === 'function' ? registry.functions.get(value) : undefined;
  return info?.forwards ? 'called:' + info.hash : fingerprint(value, walk);
}

function functionFingerprint(fn: Function, walk: Walk): string {
  if(!registry.functions.has(fn)) return 'fn:' + hashString(sourceOf(fn)) + (registry.reads.get(fn)?.().map((value) => ',' + fingerprint(value, walk)).join('') ?? '');
  const known = walk.memo.get(fn);
  if(known !== undefined) return known;
  const parts = new Set<string>();
  const reached = new Set<Function>([fn]);
  const stack = [fn];
  while(stack.length) {
    const info = registry.functions.get(stack.pop()!);
    if(!info) continue;
    parts.add('code:' + info.hash);
    let values: Record<string, unknown> = {};
    try {
      values = info.values?.() ?? {};
    } catch{}
    // Include the dependency name in each edge so swapping two imports changes the fingerprint even when the reachable functions stay the same.
    for(const name of info.deps) {
      const value = values[name];
      const valueInfo = typeof(value) === 'function' && !registry.families.has(value) ? registry.functions.get(value) : undefined;
      if(typeof(value) === 'function' && valueInfo) {
        parts.add(info.hash + ':' + name + '->' + valueInfo.hash);
        if(!reached.has(value)) {
          reached.add(value);
          stack.push(value);
        }
      } else {
        parts.add(info.hash + ':' + name + '=' + fingerprint(value, walk));
      }
    }
  }

  const out = 'fn#' + hashString([...parts].sort().join('\n'));
  walk.memo.set(fn, out);
  return out;
}

function compareLater(url: string, previous: Values, next: Values, reason: (name: string) => string, holder?: Holder, onChange: (reason: string, name: string) => void = (reason) => reloadPage(url, reason)) {
  const run = (attempt: number) => {
    let before: Record<string, unknown>, after: Record<string, unknown>;
    try {
      before = previous();
      after = next();
    } catch(err) {
      // still in the temporal dead zone of a module that has not run yet
      if(err instanceof ReferenceError && attempt < 20) retryLater(() => run(attempt + 1));
      return;
    }

    const walk = newWalk();
    for(const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if(madeWithFingerprint(name, before[name], walk) !== madeWithFingerprint(name, after[name], walk)) {
        const own = name.replace(/^(\(\))+/, '');
        onChange(reason(own), own);
        return;
      }
    }

    // Both evaluations see the patched statics, so compare against the version captured when the holder was built.
    if(holder) {
      for(const name in after) {
        if(holder.versions && name in holder.versions && classVersion(after[name]) !== holder.versions[name]) {
          const own = name.replace(/^(\(\))+/, '');
          onChange(reason(own) + ' (its static methods)', own);
          return;
        }
      }
      recordVersions(holder, after);
    }
  };

  later(() => run(0));
}

function classVersion(value: unknown) {
  if(typeof(value) !== 'function' || !registry.authored.has(value)) return;
  return registry.families.get(value)?.version ?? 0;
}

function recordVersions(holder: Holder, values: Record<string, unknown>) {
  const versions = holder.versions = {...holder.versions};
  for(const name in values) {
    const value = values[name];
    if(classVersion(value) === undefined) continue;
    const family = familyFor(value as Function);
    versions[name] = family.version;
    (family.readers ??= new Map()).set(holder, name);
  }
}

function snapshotLater(holder: Holder, deps: Values) {
  const run = (attempt: number) => {
    try {
      recordVersions(holder, deps());
    } catch(err) {
      if(err instanceof ReferenceError && attempt < 20) retryLater(() => run(attempt + 1));
    }
  };

  later(() => run(0));
}

function changeCode(key: string, info: FunctionInfo) {
  const previous = registry.latest.get(key);
  registry.latest.set(key, info);
  if(!previous) return;
  if(previous.hash === info.hash) {
    // the same code may read another value of an import by now
    if(info.deps.length && previous.values && info.values) later(() => readsAnother(previous, info) && noteChanged(key));
    return;
  }

  noteChanged(key);
}

function noteChanged(key: string) {
  registry.changed.add(key);
  registry.onChange?.();
}

function readsAnother(previous: FunctionInfo, info: FunctionInfo) {
  try {
    const before = previous.values!(), after = info.values!(), walk = newWalk();
    return info.deps.some((name) => fingerprint(before[name], walk) !== fingerprint(after[name], walk));
  } catch{
    return false;
  }
}

function passOn(forwarded: Forwarded, latest: Record<string, Function>, set: Forwarded['set']) {
  const {next} = forwarded;
  for(const name in next) delete next[name];
  Object.assign(next, latest);
  forwarded.set?.(next);
  forwarded.set = set;
}

export function keepFunctions(
  url: string,
  functions: () => Record<string, Function>,
  infos: Record<string, [hash: string, deps: string[], forwards?: number, calls?: string[]]>,
  values?: Values,
  setNext?: (next: Record<string, Function>) => void
) {
  const module = moduleOf(url);
  const register = () => {
    const list = functions();
    for(const name in list) {
      if(typeof(list[name]) !== 'function') continue;
      const [hash, deps, forwards, calls] = infos[name];
      const key = moduleKey(url) + '#' + name;
      const info: FunctionInfo = {hash, deps, calls, values, key, forwards: !!(forwards && setNext), opens: forwards === 2};
      registry.functions.set(list[name], info);
      changeCode(key, info);
    }
    // renamed or gone, what it made is not to stay as it is
    for(const name in module.forwarded.next) if(!(name in list)) noteChanged(moduleKey(url) + '#' + name);
    passOn(module.forwarded, list, setNext);
  };

  try {
    register();
  } catch(err) {
    if(err instanceof ReferenceError) later(() => {
      try {
        register();
      } catch{}
    });
  }
}

/** A TypeScript namespace of functions: whoever holds the object of an earlier evaluation finds the latest functions in it */
export function keepTables(url: string, tables: Record<string, Record<string, unknown>>, infos: Record<string, Code>, values?: Values) {
  const module = moduleOf(url);
  for(const name in tables) {
    const key = moduleKey(url) + '#' + name;
    const objects = module.tables.get(name) ?? [];
    objects.forEach((object) => {
      for(const old of Object.keys(object)) if(!(old in tables[name])) delete object[old];
      Object.assign(object, tables[name]);
    });
    module.tables.set(name, [...objects, tables[name]]);
    registry.names.set(tables[name], key);
    changeCode(key, {hash: infos[name][0], deps: infos[name][1], values, key});
  }
}

/** The functions and classes whose code changed since it was last asked */
export function takeChangedCode() {
  const {changed} = registry;
  registry.changed = new Set();
  return changed;
}

/** Notes what the code of `key` made, if it is an element: most of what looks like making one is told by its name alone */
export function keepMade<T>(key: string, node: T): T {
  if(typeof(Node) === 'undefined' || !(node instanceof Node)) return node;
  let made = registry.made.get(key);
  if(!made) registry.made.set(key, made = []);
  // the ones collected go now and then, not each time
  if(made.length > 500 && !(made.length % 500)) registry.made.set(key, made = made.filter((ref) => ref.deref()));
  made.push(new WeakRef(node));
  registry.onMade?.(node);
  return node;
}

export function onMade(callback: (node: Node) => void) {
  registry.onMade = callback;
}

/** What was made by functions whose code is the same, but not what they call */
export function findMadeThrough(changed: Set<string>, depth: number) {
  const nodes: Node[] = [];
  registry.made.forEach((made, key) => {
    if(changed.has(key) || !reachesFunction(key, changed, depth)) return;
    made.forEach((ref) => {
      const node = ref.deref();
      if(node?.isConnected) nodes.push(node);
    });
  });
  return nodes;
}

/** Whether it was made by the function, or filled, since that was last asked for */
export const isMadeAgain = (key: string, node: Node) => !!registry.made.get(key)?.some((ref) => ref.deref() === node);

/** What a function's earlier code made that is still on the page */
export function takeMadeOnPage(key: string) {
  const made = registry.made.get(key);
  registry.made.delete(key);
  return (made ?? []).map((ref) => ref.deref()).filter((node): node is Node => !!node?.isConnected);
}

// how far down the calls of what made something once: a change further away is a reload no one can account for
const CALLS = 2;
function ranChanged(key: string, changed: Set<string>, depth = CALLS): boolean {
  if(changed.has(key)) return true;
  const info = registry.latest.get(key);
  if(!depth || !info?.calls?.length) return false;
  try {
    const values = info.values!();
    return info.calls.some((name) => {
      const next = codeBehind(values[name])?.[0];
      return !!next && !next.startsWith('class:') && ranChanged(next, changed, depth - 1);
    });
  } catch{
    return false;
  }
}

/** Something made once with a call of a function whose code changed, or of one that called such: only its own module makes it, when it runs */
export function findMadeWith(changed: Set<string>): {url: string, reason: string} | undefined {
  for(const {values, statements} of registry.modules.values()) {
    for(const entry of [...values.values(), ...statements.values()]) {
      if(!entry.deps) continue;
      let deps: Record<string, unknown>;
      try {
        deps = entry.deps();
      } catch{
        continue;
      }

      // an instance of a class is patched where it is
      const name = Object.keys(deps).find((name) => {
        const [key] = name.startsWith('()()') && codeBehind(deps[name]) || [];
        return key && !key.startsWith('class:') && ranChanged(key, changed);
      });
      if(name) return {url: entry.url, reason: entry.reason(name.replace(/^(\(\))+/, ''))};
    }
  }
}

export function takeOutdatedClasses() {
  const {outdated} = registry;
  registry.outdated = new Set();
  return outdated;
}

export const keyOfClass = (cls: Function) => registry.functions.get(cls)?.key;

export function onChangedCode(callback: () => void) {
  registry.onChange = callback;
}

function codeBehind(value: unknown): [key: string, info?: FunctionInfo] | undefined {
  if(!value || (typeof(value) !== 'function' && typeof(value) !== 'object')) return;
  const key = registry.names.get(value) ?? registry.functions.get(value as Function)?.key;
  return key ? [key, registry.latest.get(key)] : undefined;
}

/** Whether code that reads `names` of `values` comes to any of `changed`, through at most `depth` calls; of classes, with a depth, only to those it names itself: what they make is patched in place */
export function reachesCode(values: Values | undefined, names: string[], changed: Set<string>, depth = Infinity) {
  if(!changed.size) return false;
  const seen = new Set<string>();
  const read = new Map<Values, Record<string, unknown>>();
  let level: {values?: Values, deps: string[]}[] = [{values, deps: names}];
  for(let i = 0; i < depth && level.length; ++i) {
    const next: typeof level = [];
    for(const {values, deps} of level) {
      if(!values) continue;
      let all = read.get(values);
      if(!all) {
        try {
          all = values();
        } catch{
          all = {};
        }
        read.set(values, all);
      }
      for(const name of deps) {
        const found = codeBehind(all[name]);
        // a popup is no part of what opens it
        if(!found || seen.has(found[0]) || found[1]?.opens) continue;
        const isClass = depth !== Infinity && found[0].startsWith('class:');
        if(isClass && i) continue;
        if(changed.has(found[0])) return true;
        seen.add(found[0]);
        if(found[1] && !isClass) next.push(found[1]);
      }
    }
    level = next;
  }
  return false;
}

/** Whether a function, by its url and name, or what it calls changed; a method counts what its class calls */
export function reachesFunction(key: string, changed: Set<string>, depth?: number) {
  const info = registry.latest.get(key.startsWith('class:') ? key.replace(/(#[^.]+)\..*$/, '$1') : key);
  return changed.has(key) || !!info && reachesCode(info.values, info.deps, changed, depth) ||
    !!registry.methodCalls.get(key)?.some((name) => changed.has(key.replace(/[^.]+$/, name)));
}

/** Whether its module no longer has the function: what an earlier evaluation holds runs its own old code */
export function isGone(key: string) {
  const [url, name] = key.split('#');
  const module = registry.modules.get(url);
  return !!module && !key.startsWith('class:') && !(name in module.forwarded.next);
}

export function reachesClass(cls: Function, changed: Set<string>) {
  const [key] = codeBehind(cls) ?? [];
  return !!key && reachesFunction(key, changed);
}

export function keepNamespaces(url: string, names: string[]) {
  const module = moduleOf(url);
  if(module.namespaces) {
    reloadPage(url, `namespace ${names.join(', ')}: its state cannot be kept, and live code holds the previous one`);
    return;
  }

  module.namespaces = names;
}

export function beginEvaluation(url: string) {
  const module = moduleOf(url);
  module.reloadAsked = false;
  return module.evaluations++;
}

export function keepStatement(url: string, key: string, run: () => void, source: string, deps?: Values) {
  const module = moduleOf(url);
  const reason = (name: string) => `${key}: ${name}, which it acts with, changed`;
  const entry = module.statements.get(key);
  if(!entry) {
    if(module.evaluations > 1) {
      reloadPage(url, `${key}: a statement acting on kept state is new, and the state was made without it`);
      return;
    }

    const added: Entry = {source, deps, value: undefined, url, reason};
    module.statements.set(key, added);
    if(deps) snapshotLater(added, deps);
    run();
    return;
  }

  if(entry.source !== source) {
    reloadPage(url, `${key}: a statement acting on kept state changed`);
  } else if(entry.deps && deps) {
    compareLater(url, entry.deps, deps, reason, entry);
    entry.deps = deps;
  }
}

// Code retained across updates would import Vite's old stamped URLs. Resolve through the latest registry and keep specifiers old code still uses.
export function keepImports(url: string, imports: Record<string, () => Promise<unknown>>) {
  const module = moduleOf(url);
  module.imports = {...module.imports, ...imports};
}

export function latestImport(url: string, specifier: string) {
  return moduleOf(url).imports![specifier]();
}

export function endStatements(url: string, count: number) {
  const module = moduleOf(url);
  if(module.statementCount !== undefined && count < module.statementCount) {
    reloadPage(url, 'a statement acting on kept state was removed, and its effect is in the state');
    return;
  }

  module.statementCount = count;
}

export function keepValue<T>(url: string, key: string, create: () => T, source: string, deps?: Values): T {
  const module = moduleOf(url);
  const reason = (name: string) => `${key}: ${name}, which it was made with, changed`;
  const entry = module.values.get(key);
  if(!entry) {
    const value = create();
    const added: Entry = {source, deps, value, url, reason};
    module.values.set(key, added);
    if(deps) snapshotLater(added, deps);
    return value;
  }

  if(entry.source !== source) {
    reloadPage(url, `${key}: the code that made it changed`);
  } else if(entry.deps && deps) {
    compareLater(url, entry.deps, deps, reason, entry);
    entry.deps = deps;
  }

  return entry.value as T;
}

const isComment = (source: string, i: number) => source[i] === '/' && (source[i + 1] === '/' || source[i + 1] === '*');

const REG_EXP_AFTER = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);
const REG_EXP_AFTER_WORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case',
  'do', 'else', 'yield', 'await']);

function startsRegExp(source: string, i: number) {
  let j = i - 1;
  while(j >= 0 && /\s/.test(source[j])) --j;
  if(j < 0 || REG_EXP_AFTER.has(source[j])) return true;
  if(!/[\w$]/.test(source[j])) return false;
  let start = j;
  while(start > 0 && /[\w$]/.test(source[start - 1])) --start;
  return REG_EXP_AFTER_WORDS.has(source.slice(start, j + 1));
}

function skipRegExp(source: string, i: number) {
  let inClass = false;
  for(let j = i + 1; j < source.length; ++j) {
    const char = source[j];
    if(char === '\\') ++j;
    else if(char === '\n') return i + 1;
    else if(char === '[') inClass = true;
    else if(char === ']') inClass = false;
    else if(char === '/' && !inClass) {
      while(/[a-z]/i.test(source[j + 1] ?? '')) ++j;
      return j + 1;
    }
  }

  return source.length;
}

function skipLiteral(source: string, i: number): number {
  const char = source[i];
  if(isComment(source, i)) {
    const end = source[i + 1] === '/' ? source.indexOf('\n', i) : source.indexOf('*/', i + 2) + 1;
    return end > 0 ? end + 1 : source.length;
  }

  if(char === '/' && startsRegExp(source, i)) {
    return skipRegExp(source, i);
  }

  if(char === '\'' || char === '"' || char === '`') {
    for(let j = i + 1; j < source.length; ++j) {
      if(source[j] === '\\') ++j;
      else if(source[j] === char) return j + 1;
      else if(char === '`' && source[j] === '$' && source[j + 1] === '{') j = closingBrace(source, j + 1);
    }

    return source.length;
  }

  return i;
}

function closingBrace(source: string, open: number) {
  let depth = 0;
  for(let i = open; i < source.length; ++i) {
    const end = skipLiteral(source, i);
    if(end !== i) {
      i = end - 1;
      continue;
    }

    if(source[i] === '{') ++depth;
    else if(source[i] === '}' && !--depth) return i;
  }
  return source.length;
}

export function classShape(cls: Function) {
  const served = registry.classCodes.get(cls);
  if(served) return served[0];
  const source = sourceOf(cls);
  const parts: string[] = [];
  let member = '';
  let parens = 0;
  for(let i = source.indexOf('{') + 1; i < source.length && source[i] !== '}'; ++i) {
    const end = skipLiteral(source, i);
    if(end !== i) {
      if(!isComment(source, i)) member += source.slice(i, end);
      i = end - 1;
      continue;
    }

    const char = source[i];
    if(char === '(') ++parens;
    else if(char === ')') --parens;

    if(char === '{' && parens > 0) {
      const end = closingBrace(source, i);
      member += source.slice(i, end + 1);
      i = end;
    } else if(char === '{') {
      const end = closingBrace(source, i);
      if(/^\s*(constructor\s*\(|static\s*$|(static\s+)?[\w$#]+\s*=)/.test(member)) parts.push(member.trim() + source.slice(i, end + 1));
      member = '';
      parens = 0;
      i = end;
    } else if(char === ';') {
      if(member.trim()) parts.push(member.trim());
      member = '';
      parens = 0;
    } else {
      member += char;
    }
  }
  return parts.join('\n');
}

// The custom element registry captures these callbacks at define time, so patching the prototype cannot update them.
const ELEMENT_CALLBACKS = ['connectedCallback', 'disconnectedCallback', 'adoptedCallback', 'attributeChangedCallback',
  'connectedMoveCallback', 'formAssociatedCallback', 'formResetCallback', 'formDisabledCallback',
  'formStateRestoreCallback'];

const valueOf = (target: object, key: string) => Object.getOwnPropertyDescriptor(target, key)?.value;
const codeOf = (value: unknown) => typeof(value) === 'function' ? sourceOf(value) : value;

function heldNames(original: Function, next: Function) {
  const names = new Set<string>();
  const family = familyOf(original);
  const sources = new Set<Function>();
  // Scan the previous binding sites too. Removing a binding site leaves live instances holding the function it captured.
  for(const start of [next, family[family.length - 1]]) {
    for(let cls = start; cls && cls !== Function.prototype; cls = Object.getPrototypeOf(cls)) sources.add(cls);
  }
  subclassesOf(original).forEach((cls) => sources.add(cls));
  for(const cls of sources) {
    const served = registry.classCodes.get(cls);
    if(served) served[2].forEach((name) => names.add(name));
    else for(const match of codeOnly(sourceOf(cls)).matchAll(/this\.([\w$]+)(?![\w$])(?!\s*(\(|\?\.\())/g)) names.add(match[1]);
  }
  return names;
}

function resolvedCode(prototype: object, name: string) {
  for(let target = prototype; target; target = Object.getPrototypeOf(target)) {
    const descriptor = Object.getOwnPropertyDescriptor(target, name);
    if(!descriptor) continue;
    const authored = registry.authored.get(Object.getOwnPropertyDescriptor(target, 'constructor')?.value);
    if(authored && !authored.has(name)) continue;
    if('value' in descriptor) return codeOf(descriptor.value);
    return 'get:' + (descriptor.get ? sourceOf(descriptor.get) : '') + ' set:' + (descriptor.set ? sourceOf(descriptor.set) : '');
  }
}

function heldMethods(previous: Function, next: Function) {
  const held: string[] = [];
  for(const key of heldNames(previous, next)) {
    if(key === 'constructor') continue;
    const before = resolvedCode(previous.prototype, key);
    const after = resolvedCode(next.prototype, key);
    if((typeof(before) === 'string' || typeof(after) === 'string') && before !== after) held.push(key);
  }

  if(typeof(HTMLElement) !== 'undefined' && next.prototype instanceof HTMLElement) {
    for(const key of ELEMENT_CALLBACKS) {
      if(!held.includes(key) && codeOf(valueOf(previous.prototype, key)) !== codeOf(valueOf(next.prototype, key))) held.push(key);
    }

    const observed = (cls: Function) => {
      const descriptor = Object.getOwnPropertyDescriptor(cls, 'observedAttributes');
      return descriptor && (descriptor.get ? sourceOf(descriptor.get) : JSON.stringify(descriptor.value));
    };
    if(observed(previous) !== observed(next)) held.push('observedAttributes');
  }

  return held;
}

function codeOnly(source: string) {
  let out = '';
  for(let i = 0; i < source.length; ++i) {
    const end = skipLiteral(source, i);
    if(end !== i) {
      out += ' ';
      i = end - 1;
    } else {
      out += source[i];
    }
  }
  return out;
}

// a private name (`#x`) belongs to the class that declared it: a method copied from a later evaluation of the class
// cannot read it on an instance the first one made
const usesPrivateNames = (cls: Function) => registry.classCodes.has(cls) ? !!registry.classCodes.get(cls)![5] : /(^|[^\w$])#[A-Za-z_$]/.test(codeOnly(sourceOf(cls)));

function keepClassCode(cls: Function, code: ClassCode) {
  registry.classCodes.set(cls, code);
  registry.sources.set(cls, code[1]);
  [cls.prototype, cls].forEach((target, i) => {
    for(const [name, hash] of Object.entries(code[3 + i] as Record<string, string>)) {
      const [, kind, key] = /^(?:(get|set) )?(.+)$/.exec(name)!;
      const fn = Object.getOwnPropertyDescriptor(target, key)?.[(kind ?? 'value') as 'value'];
      if(typeof(fn) === 'function') registry.sources.set(fn, hash);
    }
  });
}

function changedAncestor(original: Function, next: Function): Function | undefined {
  let previous = Object.getPrototypeOf(original);
  let current = Object.getPrototypeOf(next);
  while(previous !== current) {
    if(!previous || !current) return current ?? previous;
    if(familyOf(previous).includes(current)) return;
    if(sourceOf(previous) !== sourceOf(current)) return current;
    joinFamily(previous, current);
    previous = Object.getPrototypeOf(previous);
    current = Object.getPrototypeOf(current);
  }
}

const isStaticState = (descriptor: PropertyDescriptor) => 'value' in descriptor && typeof(descriptor.value) !== 'function';

function copyMembers(target: object, source: object, skip: Set<string | symbol>, onlyCode?: boolean) {
  for(const key of Reflect.ownKeys(source)) {
    if(skip.has(key)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(source, key);
    if(!descriptor) continue;
    if(onlyCode && isStaticState(descriptor)) continue;
    if(descriptor.get && registry.sharedStateGetters.has(descriptor.get)) continue;
    Object.defineProperty(target, key, descriptor);
  }
}

// Patched methods close over the latest class, so its static reads and writes must still reach the original class's state.
function shareStaticState(original: Function, next: Function, authoredBefore: (string | symbol)[]) {
  for(const key of Reflect.ownKeys(original)) {
    if(SKIP_STATIC.has(key)) continue;
    const descriptor = Object.getOwnPropertyDescriptor(original, key);
    if(!descriptor) continue;
    const setAtRuntime = 'value' in descriptor && !Object.prototype.hasOwnProperty.call(next, key) && !authoredBefore.includes(key);
    if(!isStaticState(descriptor) && !setAtRuntime) continue;
    const get = () => (original as any)[key];
    registry.sharedStateGetters.add(get);
    Object.defineProperty(next, key, {
      get,
      set: (value) => (original as any)[key] = value,
      enumerable: true,
      configurable: true
    });
  }
}

const SKIP_PROTOTYPE = new Set<string | symbol>(['constructor']);
const SKIP_STATIC = new Set<string | symbol>(['prototype', 'name', 'length', Symbol.hasInstance]);

const plainHasInstance = Function.prototype[Symbol.hasInstance];
function hasInstanceOfFamily(this: Function, instance: unknown) {
  // `this` is the class on the right of instanceof: a subclass inherits this static and keeps its own answer
  return (registry.families.has(this) ? familyOf(this) : [this]).some((cls) => plainHasInstance.call(cls, instance));
}

function familyOf(cls: Function): Function[] {
  const family = registry.families.get(cls);
  if(!family) return [cls];
  const later = family.later.map((ref) => ref.deref()).filter((each): each is Function => !!each);
  if(later.length !== family.later.length) family.later = later.map((each) => new WeakRef(each));
  return [family.first, ...later];
}

function familyFor(cls: Function) {
  let family = registry.families.get(cls);
  if(!family) registry.families.set(cls, family = {first: cls, later: [], version: 0});
  return family;
}

function joinFamily(original: Function, next: Function) {
  const family = familyFor(original);
  if(!familyOf(original).includes(next)) family.later.push(new WeakRef(next));
  registry.families.set(next, family);
  for(const cls of [original, next]) {
    if(!Object.prototype.hasOwnProperty.call(cls, Symbol.hasInstance)) {
      Object.defineProperty(cls, Symbol.hasInstance, {value: hasInstanceOfFamily, configurable: true});
    }
  }
}

function recordSubclass(next: Function) {
  for(let ancestor = Object.getPrototypeOf(next); ancestor && ancestor !== Function.prototype; ancestor = Object.getPrototypeOf(ancestor)) {
    let list = registry.subclasses.get(ancestor);
    if(!list) registry.subclasses.set(ancestor, list = []);
    list.push(new WeakRef(next));
  }
}

function subclassesOf(cls: Function) {
  const out = new Set<Function>();
  for(const member of familyOf(cls)) {
    const list = registry.subclasses.get(member);
    if(!list) continue;
    const alive = list.map((ref) => ref.deref()).filter((each): each is Function => !!each);
    if(alive.length !== list.length) registry.subclasses.set(member, alive.map((each) => new WeakRef(each)));
    alive.forEach((each) => out.add(each));
  }
  return out;
}

// A copied method's super still resolves through its original class, whose private fields may have a different brand.
function privateAncestor(original: Function, next: Function) {
  let previous = Object.getPrototypeOf(original);
  let current = Object.getPrototypeOf(next);
  while(current && current !== Function.prototype) {
    if(previous !== current && usesPrivateNames(current)) return current;
    previous = previous && Object.getPrototypeOf(previous);
    current = Object.getPrototypeOf(current);
  }
}

function constructionNames(original: Function, next: Function) {
  const names = new Set<string>();
  const classes = new Set<Function>(subclassesOf(original));
  for(let cls = next; cls && cls !== Function.prototype; cls = Object.getPrototypeOf(cls)) classes.add(cls);
  for(const cls of classes) (registry.construction.get(cls) ?? []).forEach((key) => names.add(key));
  return names;
}

function changedConstructionMethod(original: Function, next: Function) {
  for(const key of constructionNames(original, next)) {
    if(resolvedCode(original.prototype, key) !== resolvedCode(next.prototype, key)) return key;
  }
}

/** Its methods cannot go onto the live instances: with the same code they stay with their own, which lead to the latest of all they call */
const isBranded = (original: Function, next: Function) => usesPrivateNames(next) || !!privateAncestor(original, next);

/** @param isChanged whether its code is, with what of its module it leads to */
function cannotPatch(name: string, original: Function, next: Function, isChanged: boolean, shape = classShape(original)) {
  if(shape !== classShape(next)) {
    return `${name}: its constructor or a field initializer changed, which the live instances cannot take`;
  }

  const construction = changedConstructionMethod(original, next);
  if(construction) {
    return `${name}: ${construction} runs as an instance is made, and the live instances were made by the previous one`;
  }

  const ancestor = changedAncestor(original, next);
  if(ancestor) {
    return `${name}: its superclass ${ancestor.name} changed, and the live instances still lead to the old one`;
  }

  const held = heldMethods(original, next);
  if(held.length) {
    return `${name}: ${held.join(', ')} changed, and the live instances hold the old function`;
  }

  if(isChanged && isBranded(original, next)) {
    return usesPrivateNames(next) ?
      `${name}: it has private members, which a method of another evaluation cannot read on a live instance` :
      `${name}: its superclass ${privateAncestor(original, next)!.name} has private members, which its methods cannot read on a live instance`;
  }
}

const hasOwnSubclasses = (cls: Function | undefined, module: ModuleState) => {
  const own = new Set(module.classes.values());
  return !!cls && [...subclassesOf(cls)].some((each) => !own.has(each) && !familyOf(each).some((version) => own.has(version)));
};

const classKey = (url: string, name: string) => 'class:' + moduleKey(url) + '#' + name;

export function keepClasses(
  url: string,
  classes: Record<string, Function>,
  heldSources?: Record<string, string>,
  heldDeps?: Values,
  construction?: Record<string, string[]>,
  methods?: MethodsInfo,
  methodValues?: Values,
  statics?: Record<string, Code>,
  markup?: Record<string, Record<string, string>>,
  codes?: Record<string, Code>,
  classCodes?: Record<string, ClassCode>,
  remade?: string[],
  setNext?: (next: Record<string, Function>) => void,
  heldByOthers?: string[]
) {
  const module = moduleOf(url);
  /** @returns whether the page is reloaded for it */
  const giveUp = (reason: string, name?: string, dep?: string) => {
    // `new` of a subclass goes on to the constructor it was declared over: all that lead to the changed one are to be made again
    const lead = name ? Object.keys(classes).filter((each) => each === name || classes[each].prototype instanceof classes[name]) : [];
    const isRemade = !!remade && !(dep !== undefined && heldByOthers?.includes(dep)) && (!name || (lead.length > 1 ? lead.filter((each) => each !== name) : lead).every((each) => remade.includes(each))) &&
      ![...remade, ...lead].some((each) => hasOwnSubclasses(module.classes.get(each), module));
    if(!isRemade) {
      reloadPage(url, reason);
      return true;
    }

    remade.forEach((name) => registry.outdated.add(classKey(url, name)));
    registry.onChange?.();
    return false;
  };
  if(setNext) passOn(module.forwardedClasses, classes, setNext);

  for(const name in classCodes) {
    if(typeof(classes[name]) === 'function') keepClassCode(classes[name], classCodes[name]);
  }
  const previousValues = module.classValues;
  const changed = new Set(Object.keys(classes));
  for(const name in codes) {
    const key = classKey(url, name);
    if(registry.latest.get(key)?.hash === codes[name][0]) changed.delete(name);
    const info: FunctionInfo = {hash: codes[name][0], deps: codes[name][1], values: methodValues, key};
    if(typeof(classes[name]) === 'function') registry.functions.set(classes[name], info);
    changeCode(key, info);
  }
  module.classValues = methodValues;
  const held = (name: string) => `${name} changed, and the live instances hold or were built with the previous one`;
  if(module.held && heldSources) {
    for(const name of new Set([...Object.keys(module.held.sources), ...Object.keys(heldSources)])) {
      if(module.held.sources[name] !== heldSources[name]) {
        if(giveUp(held(name), undefined, name)) return;
        break;
      }
    }

    if(module.held.deps && heldDeps) compareLater(url, module.held.deps, heldDeps, held, module.held, (reason, dep) => giveUp(reason, undefined, dep));
  }

  if(heldSources) {
    if(module.held) {
      module.held.sources = heldSources;
      module.held.deps = heldDeps;
    } else {
      module.held = {sources: heldSources, deps: heldDeps, url, reason: held};
      if(heldDeps) snapshotLater(module.held, heldDeps);
    }
  }

  const previousMethods = module.methods?.info;
  for(const name in methods) for(const member in methods[name]) {
    const key = `${classKey(url, name)}.${member}`, calls = methods[name][member][3];
    if(calls) registry.methodCalls.set(key, calls);
    else registry.methodCalls.delete(key);
  }
  if(module.methods && methods) {
    const previous = module.methods;
    const names = new Map<string, Set<string>>();
    const addName = (dep: string, className: string) => names.set(dep, (names.get(dep) ?? new Set()).add(className));
    for(const className in classes) {
      const before = previous.info[className] ?? {}, after = methods[className] ?? {};
      if(!Object.keys(before).length && !Object.keys(after).length) continue;
      const original = module.classes.get(className);
      if(!original) continue;
      for(const key of liveMethods(original, classes[className])) {
        const was = ownEntry(before, key), is = ownEntry(after, key);
        if(!was && !is) continue;
        if(was?.[0] !== is?.[0]) {
          if(giveUp(`${className}: ${key} is held by the live instances or made them, and a function it calls changed`, className)) return;
          break;
        }
        was?.[1].forEach((dep) => addName(dep, className));
        is?.[1].forEach((dep) => addName(dep, className));
      }
    }

    if(names.size && previousValues && methodValues) {
      compareLater(url, pickValues(previousValues, names.keys()), pickValues(methodValues, names.keys()), previous.reason, previous,
        (reason, dep) => [...names.get(dep) ?? []].some((className) => giveUp(reason, className)));
    }
  }

  let firstMethods: ModuleState['methods'];
  if(methods) {
    if(module.methods) {
      module.methods.info = methods;
    } else {
      const reason = (dep: string) => `${dep} changed, and a method the live instances hold or were made by reads the previous one`;
      firstMethods = module.methods = {info: methods, url, reason};
    }
  }

  for(const name in classes) {
    const original = module.classes.get(name);
    const next = classes[name];
    if(typeof(next) !== 'function' || !next.prototype) continue;
    if(construction?.[name]) registry.construction.set(next, construction[name]);
    const nextMembers = Reflect.ownKeys(next.prototype);
    registry.authored.set(next, new Set(nextMembers));
    recordSubclass(next);
    const nextStatics = Reflect.ownKeys(next).filter((key) => !SKIP_STATIC.has(key));
    if(!original) {
      module.classes.set(name, next);
      module.classEntries.set(next, {staticData: registry.classCodes.get(next)?.[6], members: nextMembers, statics: nextStatics, staticCode: statics?.[name], markup: markup?.[name]});
      continue;
    }

    if(original === next) {
      continue;
    }

    const entry = module.classEntries.get(original)!;
    const reason = cannotPatch(name, original, next, changed.has(name), entry.shape);
    if(reason && giveUp(reason, name)) return;
    if(remade?.includes(name)) {
      const staticData = registry.classCodes.get(next)?.[6];
      if(staticData !== entry.staticData) {
        reloadPage(url, `${name}: a static field changed, and the class keeps the one it was first evaluated with`);
        return;
      }

      const shape = classShape(next);
      if(shape !== (entry.shape ?? classShape(original))) registry.changed.add(`${classKey(url, name)}.constructor`);
      entry.shape = shape;
    }

    // Solid hoists templates out of method bodies, so a markup-only edit can leave the method source unchanged.
    const markupChanged = changedMarkup(entry.markup ?? {}, markup?.[name] ?? {}, original, next);
    if(markupChanged !== undefined) {
      if(giveUp(markupChanged ?
        `${name}: the markup ${markupChanged} makes changed, and it is held by the live instances or made them` :
        `${name}: the markup its constructor or a field initializer makes changed, which the live instances were built with`, name)) return;
    }
    const codeAt = (target: object, member: string) => {
      const {value, get, set} = Object.getOwnPropertyDescriptor(target, member) ?? {};
      return [value, get, set].map((code) => typeof(code) === 'function' && !registry.sharedStateGetters.has(code) ? sourceOf(code) : '').join('\n');
    };
    for(const [members, was, is] of [[nextMembers, original.prototype, next.prototype], [nextStatics, original, next]] as [(string | symbol)[], object, object][]) {
      for(const member of members) {
        if(typeof(member) !== 'string' || SKIP_PROTOTYPE.has(member) || !(member in was)) continue;
        if(codeAt(was, member) !== codeAt(is, member) || was !== original && (ownEntry(entry.markup ?? {}, member) !== ownEntry(markup?.[name] ?? {}, member) ||
          wholeOf(previousMethods, name, member) !== wholeOf(methods, name, member))) {
          registry.changed.add(`${classKey(url, name)}.${member}`);
        }
      }
    }
    for(const member of [...entry.members.filter((each) => !nextMembers.includes(each)), ...entry.statics.filter((each) => !nextStatics.includes(each))]) {
      if(typeof(member) === 'string') registry.changed.add(`${classKey(url, name)}.${member}`);
    }
    entry.markup = markup?.[name];
    const staticCode = (cls: Function, key: string | symbol) => {
      const descriptor = Object.getOwnPropertyDescriptor(cls, key);
      if(!descriptor || (descriptor.get && registry.sharedStateGetters.has(descriptor.get))) return;
      if('value' in descriptor) return typeof(descriptor.value) === 'function' ? sourceOf(descriptor.value) : undefined;
      return 'get:' + (descriptor.get ? sourceOf(descriptor.get) : '') + ' set:' + (descriptor.set ? sourceOf(descriptor.set) : '');
    };
    const staticsChanged = entry.staticCode?.[0] !== statics?.[name]?.[0] ||
      [...new Set([...entry.statics, ...nextStatics])].some((key) => staticCode(original, key) !== staticCode(next, key));
    const staticReads = new Set([...entry.staticCode?.[1] ?? [], ...statics?.[name]?.[1] ?? []]);
    const keepsOwn = isBranded(original, next);
    if(keepsOwn && previousValues && methodValues) {
      const read = new Set(codes?.[name]?.[1]);
      const readReason = (dep: string) => `${name}: it reads ${dep}, which changed, and it has private members`;
      compareLater(url, pickValues(previousValues, read), pickValues(methodValues, read), readReason, undefined, (reason) => giveUp(reason, name));
    }
    for(const cls of familyOf(original)) {
      if(cls === next || keepsOwn) continue;
      for(const key of entry.members) {
        if(!nextMembers.includes(key)) delete cls.prototype[key as keyof typeof cls.prototype];
      }
      for(const key of entry.statics) {
        if(!nextStatics.includes(key)) delete (cls as any)[key];
      }

      copyMembers(cls.prototype, next.prototype, SKIP_PROTOTYPE);
      copyMembers(cls, next, SKIP_STATIC, true);
      registry.authored.set(cls, new Set(nextMembers));
    }

    shareStaticState(original, next, entry.statics);
    joinFamily(original, next);
    entry.members = nextMembers;
    entry.statics = nextStatics;
    entry.staticCode = statics?.[name];
    const family = familyFor(original);
    // Reload from a static reader here because its module may never re-run when the updated class's module accepts its own update.
    const firstReader = family.readers?.entries().next().value;
    if(staticsChanged) {
      ++family.version;
      if(firstReader) {
        const [reader, read] = firstReader;
        reloadPage(reader.url, reader.reason(read) + ' (its static methods)');
        return;
      }
    } else if(firstReader && staticReads.size && previousValues && methodValues) {
      const [reader, read] = firstReader;
      compareLater(reader.url, pickValues(previousValues, staticReads), pickValues(methodValues, staticReads), (dep) => `${reader.reason(read)} (its static methods read ${dep})`);
    }
  }

  if(firstMethods && methodValues) {
    const methodsInfo = firstMethods.info;
    const names = new Set<string>();
    for(const className in methodsInfo) {
      const cls = module.classes.get(className);
      if(cls) liveMethods(cls, classes[className]).forEach((key) => ownEntry(methodsInfo[className], key)?.[1].forEach((dep) => names.add(dep)));
    }
    if(names.size) snapshotLater(firstMethods, pickValues(methodValues, names));
  }
}

function liveMethods(original: Function, next: Function) {
  const keys = new Set([...heldNames(original, next), ...constructionNames(original, next)]);
  if(typeof(HTMLElement) !== 'undefined' && next.prototype instanceof HTMLElement) ELEMENT_CALLBACKS.forEach((key) => keys.add(key));
  return keys;
}

function ownEntry<T>(record: Record<string, T>, key: string) {
  return Object.prototype.hasOwnProperty.call(record, key) ? record[key] : undefined;
}

function changedMarkup(before: Record<string, string>, after: Record<string, string>, original: Function, next: Function) {
  if(ownEntry(before, '') !== ownEntry(after, '')) return '';
  for(const key of liveMethods(original, next)) {
    if(ownEntry(before, key) !== ownEntry(after, key)) return key;
  }
}

/** A method's hash with the functions of its module it calls */
function wholeOf(methods: MethodsInfo | undefined, className: string, member: string) {
  const info = ownEntry(methods?.[className] ?? {}, member);
  return info?.[2] ?? info?.[0];
}

function pickValues(values: Values, names: Iterable<string>): Values {
  const picked = [...names];
  return () => {
    const all = values();
    return Object.fromEntries(picked.map((name) => [name, all[name]]));
  };
}

/** @param invalidate runs the importers again: they hold the previous value of an export that changed */
export function keepExports(url: string, exports: () => Record<string, unknown>, invalidate?: (reason: string) => void) {
  const module = moduleOf(url);
  const previous = module.exports;
  module.exports = exports;
  if(!previous) return;

  // a bundle has no code of its modules apart, to run the importers again by
  if('__rolldown_runtime__' in globalThis) invalidate = undefined;
  // who imports the whole of it by one name holds an object without the new ones
  if(invalidate) later(() => {
    try {
      const added = Object.keys(exports()).find((name) => !(name in previous()));
      if(added) invalidate!(`${added} is new, and the modules importing all of it have the previous exports`);
    } catch{}
  });
  compareLater(url, previous, () => pickValues(exports, Object.keys(previous()))(), (name) => `${name} changed, and the modules importing it hold the previous one`, undefined, invalidate);
}
