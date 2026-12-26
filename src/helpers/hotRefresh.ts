/**
 * Hot updates of Solid components, dev only: scripts/hot-reload-plugin.mjs serves it as solid-refresh's runtime.
 *
 * solid-refresh runs a changed component again and leaves the rest to Solid, which is enough only for output Solid
 * itself put in place. Much here is put together by hand: an element taken out of a component and appended, a ref wired
 * once, a message built by a class. So an instance knows whose code made it and whether Solid follows its output, and
 * what runs again is the nearest piece that puts everything back: the instance itself, the component that wired it, or
 * the host it stands in (`hotHost` of @helpers/hotModule).
 */
import {$PROXY, createComponent, createMemo, createRoot, createSignal, getListener, getOwner, JSX, onCleanup, untrack} from 'solid-js';
import {Code, findMadeThrough, findMadeWith, fingerprint, isGone, isMadeAgain, keyOfClass, nameFunction, onChangedCode, onMade, reachesClass, reachesCode, reachesFunction, reloadPage, takeChangedCode, takeMadeOnPage, takeOutdatedClasses, Values} from '@helpers/hotRegistry';
import {findHotHost, getCurrentHotHost, getHotBuilders, HotContext, HotHost, hotOpenedBy, isPlainHotRef, isRebuildingHotHost, rerenderHotHost, rerenderHotHosts} from '@helpers/hotModule';
import {unwrapSolidElement} from '@helpers/solid/wrapSolidComponent';
import WeakRefSet from '@helpers/weakRefSet';

type HotComponent = (props: any, self?: Instance) => unknown;
type OwnerNode = {owner?: OwnerNode | null, component?: unknown, observers?: unknown[] | null};
type Cell = {
  id: string,
  component: HotComponent,
  proxy?: Function,
  instances: WeakRefSet<Instance>,
  code?: Code,
  values?: Values,
  /** returns no JSX: a function whose name only looks like a component's */
  plain?: boolean
};
type Entry = {cell: Cell};
type Registry = {components: Map<string, Entry>, contexts: Map<string, any>, updated?: boolean};
type Attributes = Map<string, string>;
type Instance = {
  cell: Cell,
  props: any,
  node?: OwnerNode,
  parent?: Instance,
  host?: HotHost,
  output: () => unknown,
  rerun: () => void,
  made: WeakMap<Element, Attributes>,
  /** what the caller of a function that makes an object with its elements in it holds (`avatarNew`) */
  controller?: Record<string, unknown>,
  isDisposed?: boolean,
  /** called as a function by a computation, which reads its signals and runs again for it */
  isTracked?: boolean,
  /** stands where the output was while there is none, or the next output would have no place */
  placeholder?: Comment
};
type Update = {url: string, live: Cell, code?: Code, values?: Values, component: HotComponent};
type State = {
  modules: Map<string, Registry>,
  creators: WeakMap<object, Instance>,
  /** the owner of what an instance made holds it, and so does its element: many are made with nobody to dispose of them, and those go with their element */
  instances: WeakMap<OwnerNode, Instance>,
  elements: WeakMap<Element, Set<Instance>>,
  /** the component a getter of whose props is being read: what is made there is its maker's, not its own */
  reading?: Instance,
  updates: Update[],
  orphans: Set<Instance>,
  scheduled: boolean,
  rerunning: boolean,
  fragments: WeakMap<DocumentFragment, ChildNode[]>,
  replaced: WeakMap<Node, ChildNode>,
  /** the component in which a function that is none made an element */
  makers: WeakMap<Node, Instance>,
  /** what stands for a component's output, where production has the output itself */
  outputs: WeakSet<object>
};

const STATE_KEY = Symbol.for('tweb.hotRefresh');
const known: State | undefined = (globalThis as any)[STATE_KEY];
const state: State = (globalThis as any)[STATE_KEY] ??= {
  modules: new Map(),
  creators: new WeakMap(),
  instances: new WeakMap(),
  elements: new WeakMap(),
  updates: [],
  orphans: new Set(),
  scheduled: false,
  rerunning: false,
  fragments: new WeakMap(),
  replaced: new WeakMap(),
  makers: new WeakMap(),
  outputs: new WeakSet()
} satisfies State;

/**
 * A fragment is empty once it is inserted, so a component run again with the text it was given in one, or a tooltip opened
 * again with it, would lose it: it gets back the nodes it came with.
 */
function keepFragments() {
  const append = DocumentFragment.prototype.append;
  const keep = (node: unknown) => {
    if(!(node instanceof DocumentFragment) || node instanceof ShadowRoot) return;
    if(node.firstChild) state.fragments.set(node, Array.from(node.childNodes));
    else if(state.rerunning || isRebuildingHotHost()) append.apply(node, state.fragments.get(node) ?? []);
  };

  const patch = (prototype: any, names: string[]) => names.forEach((name) => {
    const native = prototype[name];
    prototype[name] = function(...args: unknown[]) {
      args.forEach(keep);
      return native.apply(this, args);
    };
  });

  patch(Node.prototype, ['appendChild', 'insertBefore', 'replaceChild']);
  patch(DocumentFragment.prototype, ['append', 'prepend', 'replaceChildren']);
  patch(Element.prototype, ['append', 'prepend', 'replaceChildren', 'before', 'after', 'replaceWith']);
  patch(CharacterData.prototype, ['before', 'after', 'replaceWith']);
}
if(!known) keepFragments();

const isJSX = (value: unknown): boolean => value === null || typeof(value) !== 'object' || value instanceof Node ||
  (Array.isArray(value) && value.every(isJSX));

const hasAccessor = (value: unknown): boolean => typeof(value) === 'function' || (Array.isArray(value) && value.some(hasAccessor));

/** What production has where another component's output is handed on as one's own */
function ownOutput(value: unknown): unknown {
  if(Array.isArray(value)) return value.some(hasAccessor) ? value.map(ownOutput) : value;
  return typeof(value) === 'function' && state.outputs.has(value) ? ownOutput(untrack(value as () => unknown)) : value;
}

/** The elements of an object that is no JSX: what a function like `avatarNew` hands to its caller */
const partsOf = (value: any): [string, Element][] => !value || Object.getPrototypeOf(value) !== Object.prototype ? [] :
  Object.keys(value).map((key) => [key, value[key]] as [string, Element]).filter(([, part]) => part instanceof Element);

function latest(node: ChildNode) {
  for(let next: ChildNode | undefined; next = state.replaced.get(node);) node = next;
  return node;
}

function nodesOf(value: unknown, out: ChildNode[] = []) {
  value = unwrapSolidElement(value as JSX.Element);
  if(value instanceof DocumentFragment) out.push(...(state.fragments.get(value) ?? []).map(latest));
  else if(value instanceof Node) out.push(latest(value as ChildNode));
  else if(Array.isArray(value)) value.forEach((item) => nodesOf(item, out));
  return out;
}

function outputNodes(instance: Instance) {
  if(instance.placeholder) return [instance.placeholder];
  if(instance.controller) return [...new Set(partsOf(instance.controller).map(([, part]) => part as ChildNode))];
  try {
    return untrack(() => nodesOf(instance.output()));
  } catch{
    return [];
  }
}

const attributesOf = (element: Element): Attributes => new Map(Array.from(element.attributes).map(({name, value}) => [name, value]));

function instancesOf(cell: Cell) {
  const out: Instance[] = [];
  cell.instances.forEachLive((instance) => out.push(instance));
  return out;
}

function holdBy(element: Element, instance: Instance) {
  let instances = state.elements.get(element);
  if(!instances) state.elements.set(element, instances = new Set());
  instances.add(instance);
}

function noteMade(instance: Instance, element: Element) {
  instance.made.set(element, attributesOf(element));
  holdBy(element, instance);
}

function nearestInstance(owner: OwnerNode | null | undefined) {
  for(let node = owner; node; node = node.owner) {
    const instance = state.instances.get(node);
    if(instance) return instance;
  }
}

onMade((node) => {
  const instance = nearestInstance(getOwner() as OwnerNode | null);
  if(instance) state.makers.set(node, instance);
});

function markReading(instance: Instance) {
  // a store's own getters read through its proxy
  if($PROXY in instance.props) return;
  for(const [key, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(instance.props))) {
    const {get} = descriptor;
    if(!get || !descriptor.configurable) continue;
    Object.defineProperty(instance.props, key, {...descriptor, get() {
      const previous = state.reading;
      state.reading = instance;
      try {
        return get.call(this);
      } finally {
        state.reading = previous;
      }
    }});
  }
}

function mount(cell: Cell, props: any, fromJSX: boolean) {
  const owner = getOwner() as OwnerNode | null;
  const isTracked = !fromJSX && !!getListener();
  const [version, setVersion] = createSignal(0);
  const creator = state.creators.get(props);
  const nearest = nearestInstance(owner);
  const instance: Instance = {
    cell,
    props: props ?? {},
    parent: creator ?? (nearest && nearest === state.reading ? nearest.parent : nearest),
    output: () => undefined,
    rerun: () => setVersion((value) => value + 1),
    made: new WeakMap(),
    isTracked
  };
  // what a portal renders comes once the call that opened it is over
  if(!instance.parent) instance.host = getCurrentHotHost() ?? nearest?.host;
  if(!creator && fromJSX) markReading(instance);

  const make = () => {
    const {reading} = state;
    state.reading = undefined;
    let output: unknown;
    try {
      output = isTracked ? cell.component(props, instance) : untrack(() => cell.component(props, instance));
    } finally {
      state.reading = reading;
    }

    if(output instanceof Element) noteMade(instance, output);
    else if(Array.isArray(output)) output.forEach((item) => item instanceof Element && noteMade(instance, item));
    else if(!isJSX(output)) partsOf(output).forEach(([, part]) => noteMade(instance, part));
    return output;
  };

  const run = () => createMemo((previous: unknown) => {
    const again = version() > 0;
    if(!again) {
      instance.node = getOwner() as OwnerNode;
      state.instances.set(instance.node, instance);
    }

    try {
      return make();
    } catch(err) {
      if(!again) throw err;
      // what was there stays till an edit that works
      console.error(`[hot] ${cell.id} failed when run again`, err);
      return previous;
    }
  }, undefined, {name: `[hot]${cell.id}`});

  const runTracked = () => {
    version();
    try {
      const output = make();
      return () => output;
    } catch(err) {
      // what ran before is over with its computation: nothing would be there for the next edit
      if(state.rerunning) reloadPage(cell.id, 'it failed when run again');
      throw err;
    }
  };

  // called with no owner, it has nobody to dispose of it, as without hot updates
  const output = instance.output = isTracked ? runTracked() : owner ? run() : createRoot((_dispose) => run());
  state.outputs.add(output);
  const first = untrack(output);
  const isController = !isJSX(first) && !!partsOf(first).length;
  // a text, too, is only seen by whoever called for it
  if(!isJSX(first) && !isController || !fromJSX && (typeof(first) === 'string' || typeof(first) === 'number')) {
    cell.plain = true;
    return first;
  }

  if(isController) instance.controller = first as Instance['controller'];
  // a call that made nothing may have been made for what it does
  if(fromJSX || typeof(first) === 'object' && first || typeof(first) === 'function') {
    if(!(first instanceof Element)) outputNodes(instance).forEach((node) => node instanceof Element && noteMade(instance, node));
    const ref = cell.instances.track(instance);
    if(owner) onCleanup(() => {
      cell.instances.delete(ref);
      const instance = ref.deref();
      if(instance) instance.isDisposed = true;
    });
  }
  if(isController) return first;
  if(fromJSX) {
    // taken for an element by hand, it is put on the page as text
    output.toString = () => {
      console.error(`[hot] <${cell.id}> is used as an element: it needs unwrapSolidElement`);
      return '';
    };
    return output;
  }
  // a caller of the function expects the element it returns in production; a reader of an accessor can as well read this one
  const own = ownOutput(first);
  return hasAccessor(own) ? output : own;
}

export function $$registry(): Registry {
  return {components: new Map(), contexts: new Map()};
}

export function $$component(registry: Registry, id: string, component: HotComponent) {
  const cell: Cell = {id, component, instances: new WeakRefSet()};
  const entry: Entry = {cell};
  registry.components.set(id, entry);
  const HotComponent = (props?: any) => mount(entry.cell, props, (getOwner() as OwnerNode | null)?.component === proxy);
  const proxy: any = cell.proxy = new Proxy(HotComponent, {
    get: (_, key) => key === 'name' ? id : (entry.cell.component as any)[key],
    set: (_, key, value) => {
      (entry.cell.component as any)[key] = value;
      return true;
    },
    has: (_, key) => key in entry.cell.component
  });
  return proxy;
}

export function $$context(registry: Registry, id: string, context: any) {
  registry.contexts.set(id, context);
  return context;
}

/** How a component's code makes another one, as served (scripts/hot-module-transform.mjs): whoever renders it, that code wires it */
export function $$create(creator: Instance, component: any, props: any): JSX.Element {
  if(props) state.creators.set(props, creator);
  return createComponent(component, props);
}

/** `@refresh reload` */
export function $$decline(_type: string, hot: HotContext) {
  hot.accept(() => reloadPage((hot as unknown as {ownerPath: string}).ownerPath, '@refresh reload'));
}

/** solid-refresh's registration: `$$update` at the end of the module does it, unless the module could not be rewritten */
export function $$refresh(_type: string, hot: HotContext, registry: Registry) {
  queueMicrotask(() => {
    if(registry.updated) return;
    $$update((hot as unknown as {ownerPath: string}).ownerPath, registry, {}, () => ({}));
  });
}

/** The end of a served module: its components take over from those its previous evaluation made */
export function $$update(url: string, registry: Registry, codes: Record<string, Code>, values: Values) {
  registry.updated = true;
  const previous = state.modules.get(url);
  if(!previous) state.modules.set(url, registry);
  registry.components.forEach((entry, id) => {
    const {cell} = entry;
    nameFunction(cell.proxy!, url + '#' + id);
    const live = previous?.components.get(id)?.cell;
    if(!live) {
      cell.code = codes[id];
      cell.values = values;
      previous?.components.set(id, entry);
      return;
    }

    entry.cell = live;
    state.updates.push({url, live, code: codes[id], values, component: cell.component});
  });

  if(!previous) return;
  previous.components.forEach(({cell}, id) => {
    if(registry.components.has(id)) return;
    previous.components.delete(id);
    instancesOf(cell).forEach(({parent}) => parent && state.orphans.add(parent));
  });
  registry.contexts.forEach((context, id) => {
    const live = previous.contexts.get(id);
    if(!live) {
      previous.contexts.set(id, context);
      return;
    }
    live.defaultValue = context.defaultValue;
    context.id = live.id;
    context.Provider = live.Provider;
  });
  schedule();
}

function schedule() {
  if(state.scheduled) return;
  state.scheduled = true;
  // an update brings several modules, each evaluated on its own
  setTimeout(() => {
    state.scheduled = false;
    flush();
  }, 0);
}

function isChanged({live, code, values}: Update) {
  if(!live.code || !code || live.code[0] !== code[0]) return true;
  const before = live.values?.() ?? {};
  const after = values?.() ?? {};
  return [...new Set([...live.code[1], ...code[1]])].some((name) => fingerprint(before[name]) !== fingerprint(after[name]));
}

// how far from a component a function may be for its output to be taken as made with it: beyond that, an edit would
// start half of the page over, and what runs later calls the new code anyway
const REACH = 2;
// a message, a tab or a chat is built again within it, what it loads aside
const REBUILD_TIME = 3000;

const isShown = (node: Node) => {
  const element = node instanceof Element ? node : node.parentElement;
  return node.isConnected && !!element && (element.checkVisibility?.() ?? true);
};

function flush() {
  const instances = new Set(state.orphans);
  const code = takeChangedCode();
  const kept = code.size ? findMadeWith(code) : undefined;
  if(kept) {
    reloadPage(kept.url, kept.reason);
    return;
  }
  const gone = [...code].find((key) => isGone(key) && hotOpenedBy((each) => each === key).length);
  if(gone) {
    const [url, name] = gone.split('#');
    reloadPage(url, `${name} is gone, and what it opened is still open`);
    return;
  }

  state.orphans.clear();
  for(const update of state.updates.splice(0)) {
    const {url, live, code: next, values, component} = update;
    const isNew = isChanged(update);
    Object.assign(live, {component, code: next, values});
    if(!isNew) continue;
    if(live.plain) code.add(url + '#' + live.id);
    instancesOf(live).forEach((instance) => instances.add(instance));
  }

  state.modules.forEach(({components}) => components.forEach(({cell}) => {
    if(cell.instances.size && cell.code && reachesCode(cell.values, cell.code[1], code, REACH)) {
      instancesOf(cell).forEach((instance) => instances.add(instance));
    }
  }));
  const outdated = takeOutdatedClasses();
  getHotBuilders().forEach(({selector, builder, own, remake = selector, once}) => {
    const key = keyOfClass(builder);
    if(key && (outdated.has(key) || once?.some((name) => code.has(`${key}.${name}`)))) rerenderHotHosts(remake);
    else if(own ? key && code.has(key) : reachesClass(builder, code)) rerenderHotHosts(selector);
  });
  const hosts = new Set(hotOpenedBy((key) => reachesFunction(key, code, REACH)));
  const made = new Map<string, Node[]>([...code].map((key) => [key, takeMadeOnPage(key)]));
  const through = findMadeThrough(code, REACH);
  [...made.values(), through].forEach((nodes) => nodes.forEach((node) => {
    const host = findHotHost(node), maker = state.makers.get(node);
    // made in a ref or an effect of a component, for a place outside of it: that of the host
    const isMakers = maker && (!host || outputNodes(maker).some((output) => output.contains(node)));
    if(isMakers && !host?.whole) instances.add(maker);
    else if(host && !(host.own && nodes === through)) hosts.add(host);
  }));
  rerun(instances, hosts).forEach((instance) => {
    const key = '#' + instance.cell.id;
    made.set(key, [...made.get(key) ?? [], ...outputNodes(instance)]);
  });

  // whatever built these again has put other elements in their place by then: the page shows an edit everywhere or starts over
  setTimeout(() => made.forEach((all, key) => {
    const nodes = all.filter((node) => !isMadeAgain(key, node));
    const [url, name] = key.replace(/^class:/, '').split('#');
    const startOver = () => reloadPage(url || name, `${name}: what it made is still on the page, and nothing builds it again`);
    if(nodes.some(isShown)) startOver();
    else whenShown(nodes, startOver);
  }), REBUILD_TIME);
}

/** What is hidden now (a player's plate, a closed panel) would come up as the earlier code made it */
function whenShown(nodes: Node[], callback: () => void) {
  const elements = nodes.filter((node): node is Element => node instanceof Element && node.isConnected);
  if(!elements.length || typeof(IntersectionObserver) === 'undefined') return;
  const observer = new IntersectionObserver((entries) => {
    if(!entries.some(({isIntersecting}) => isIntersecting)) return;
    observer.disconnect();
    callback();
  });
  elements.forEach((element) => observer.observe(element));
}
onChangedCode(schedule);

const REF = /(^r|R)ef$/;
function handsOutRef(props: any): boolean {
  return untrack(() => Object.keys(props).some((key) => {
    if(REF.test(key)) return !!props[key] && !isPlainHotRef(props[key]);
    if(!key.endsWith('Props')) return false;
    const value = props[key];
    return !!value && typeof(value) === 'object' && handsOutRef(value);
  }));
}

const topOf = (instance: Instance) => {
  while(instance.parent) instance = instance.parent;
  return instance;
};

/** What has to run again for a changed instance to stand where it stood, wired as it was; nothing when nobody can wire it again */
function pieceOf(instance: Instance): Instance | HotHost | undefined {
  for(let current = instance; ; current = current.parent) {
    const node = outputNodes(current).find((node) => node.isConnected);
    const around = findHotHost(node), found = current.host ?? around, opened = topOf(current).host;
    if(found?.whole) return found;
    if(opened?.shell === current.cell.id) return opened;
    const handsOut = handsOutRef(current.props);
    // taken out of the component by hand, or handed to code that ran once
    const isWired = !current.isTracked && !current.node?.observers?.length || handsOut;
    if(isWired && current.parent) {
      const outer = outputNodes(current.parent).find((node) => node.isConnected);
      // made in a ref or an effect of another component, for a place outside of it: whoever fills that place is nearer
      const isElsewhere = outer ? findHotHost(outer) !== around && !outer.contains(node!) : current.parent.isDisposed;
      if(around && !around.last && isElsewhere) return around;
      continue;
    }
    if(!current.parent && found && (isWired || found.filled)) return found;
    return handsOut && node ? found : current;
  }
}

/** @returns the instances left to the hosts they stand in */
function rerun(changed: Set<Instance>, hosts: Set<HotHost>) {
  const instances = new Set<Instance>();
  const left = new Set<Instance>();
  let shells = 0;
  changed.forEach((instance) => {
    const piece = pieceOf(instance);
    if(piece && 'rerender' in piece && piece.shell === instance.cell.id) ++shells;
    if(!piece) reloadPage(instance.cell.id, 'its refs are wired by code that runs once: give what builds it a hotHost');
    else if('rerender' in piece) hosts.add(piece), left.add(instance);
    else instances.add(piece);
  });

  if(shells > 1) {
    reloadPage([...changed][0].cell.id, 'the popups open over one another would not come back in their order');
    return left;
  }

  if(instances.size || hosts.size) {
    const names = new Map<string, number>();
    instances.forEach(({cell}) => names.set(cell.id, (names.get(cell.id) ?? 0) + 1));
    console.debug('[hot] run again:', [...names].map(([name, count]) => count > 1 ? `${name} ×${count}` : name).join(', ') || 'nothing',
      hosts.size ? `and ${hosts.size} built by hand, for ${[...new Set([...changed].map(({cell}) => cell.id))].join(', ')}` : '');
  }
  hosts.forEach(rerenderHotHost);
  const inHost = (instance: Instance) => {
    const top = topOf(instance);
    return !!top.host && hosts.has(top.host) || outputNodes(instance).some((node) => {
      const host = findHotHost(node);
      return !!host && hosts.has(host);
    });
  };
  const hasRerunOwner = (instance: Instance) => {
    for(let node = instance.node?.owner; node; node = node.owner) {
      const owner = state.instances.get(node);
      if(owner && instances.has(owner)) return true;
    }
    return false;
  };
  [...instances].filter((instance) => !inHost(instance) && !hasRerunOwner(instance)).forEach(rerunInPlace);
  return left;
}

function rerunInPlace(instance: Instance) {
  const before = outputNodes(instance);
  const parents = before.map((node) => node.parentNode);
  state.rerunning = true;
  try {
    instance.rerun();
  } catch(err) {
    console.error(`[hot] ${instance.cell.id} failed when run again`, err);
  } finally {
    state.rerunning = false;
  }

  if(instance.controller) {
    replaceController(instance);
    return;
  }

  // its computation has put another in place, but may leave the one there was as well
  if(instance.isTracked) {
    const isTaken = (node: Node) => [...state.elements.get(node as Element) ?? []].some((each) => each !== instance && each.cell === instance.cell && !each.isDisposed);
    before.forEach((node, i) => node.parentNode && node.parentNode === parents[i] && !isTaken(node) && node.remove());
    return;
  }

  instance.placeholder = undefined;
  const after = outputNodes(instance);
  // Solid did not take the previous output away: it was moved from where Solid put it, or Solid never had it
  const left = before.filter((node, i) => node.parentNode && node.parentNode === parents[i] && !after.includes(node));
  if(!left.length) return;
  if(!after.length) after.push(instance.placeholder = document.createComment(instance.cell.id));
  left[0].replaceWith(...after);
  left.slice(1).forEach((node) => node.remove());
  // one that a component inside made, for the next time
  if(after[0] instanceof Element && !instance.made.has(after[0])) noteMade(instance, after[0]);
  carryAttributes(instance, left[0], after[0]);
}

function replaceController(instance: Instance) {
  const controller = instance.controller!;
  const next = untrack(instance.output) as typeof controller;
  if(!next || next === controller) return;
  const parts = new Map(partsOf(next));
  for(const [key, part] of partsOf(controller)) {
    const replacement = parts.get(key);
    if(!replacement || replacement === part || state.replaced.has(part)) continue;
    part.replaceWith(replacement);
    state.replaced.set(part, replacement);
    carryAttributes(instance, part, replacement);
  }
  Object.defineProperties(controller, Object.getOwnPropertyDescriptors(next));
}

/** What was changed from outside on an element the component made: the new one has it as it was made */
function carryAttributes({made}: Instance, from: ChildNode, to: ChildNode) {
  if(!(from instanceof Element) || !(to instanceof Element)) return;
  const original = made.get(from);
  if(!original) return;
  const words = (value?: string | null) => new Set((value ?? '').split(/\s+/).filter(Boolean));
  const madeClasses = words(original.get('class'));
  const classes = words(from.getAttribute('class'));
  classes.forEach((name) => !madeClasses.has(name) && to.classList.add(name));
  madeClasses.forEach((name) => !classes.has(name) && to.classList.remove(name));
  const current = attributesOf(from);
  for(const name of new Set([...original.keys(), ...current.keys()])) {
    if(name === 'class' || current.get(name) === original.get(name) || (to.getAttribute(name) ?? undefined) !== original.get(name)) continue;
    const value = current.get(name);
    if(value === undefined) to.removeAttribute(name);
    else to.setAttribute(name, value);
  }
}
