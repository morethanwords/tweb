/*
 * Plugin SDK — filters.
 *
 * A filter is a named value that core code passes through on its way to being
 * used. With no plugin registered for it, `applyFilter` hands the value back
 * untouched, so a hook point costs core nothing when no plugin is installed.
 *
 * Every hook point is one call in a core file, applied at build time from
 * `corePatches.ts`; `src/plugins/tests/corePatches.test.ts` fails when an
 * upstream merge moves the code one is anchored to.
 */

import type {Message, RichMessage, TextWithEntities} from '@layer';
import type {MyMessage} from '@appManagers/appMessagesManager';
import {createSignal, Accessor} from 'solid-js';
import {logger} from '@lib/logger';

const log = logger('PLUGINS');

/**
 * Filter name → the value passed through it and the context core supplies.
 * Plugins may add their own filters with declaration merging:
 *
 *   declare module '@/plugins/sdk/hooks' {
 *     interface FilterMap { 'my.filter': {value: number, ctx: {}} }
 *   }
 */
export interface FilterMap {
  /**
   * Whether an outgoing message may be translated. Core only translates
   * incoming messages; a plugin returning `true` lifts that for the bubble
   * text, the reply preview, and hides "Quote" while the chat is translated.
   */
  'translation.includeOutgoing': {
    value: boolean,
    ctx: {message: Message | MyMessage}
  },
  /**
   * The result of a Telegram translation, before it is rendered. `value` may
   * be a promise; return one to replace or post-process the result.
   */
  'translation.result': {
    value: MaybePromise<TextWithEntities | RichMessage>,
    ctx: {
      kind: 'text' | 'rich' | 'summary',
      /** The original text that was sent for translation. */
      text: string,
      lang: string,
      /** The caller only wants a cached result and will ask again otherwise. */
      onlyCache?: boolean
    }
  }
}

export type FilterName = keyof FilterMap;
export type FilterValue<K extends FilterName> = FilterMap[K]['value'];
export type FilterContext<K extends FilterName> = FilterMap[K]['ctx'];
export type FilterFn<K extends FilterName> = (value: FilterValue<K>, ctx: FilterContext<K>) => FilterValue<K>;

type FilterEntry = {fn: FilterFn<any>, priority: number, owner: string};

const filters = new Map<FilterName, FilterEntry[]>();

/**
 * Register a filter. Lower `priority` runs first (default 10). Returns a
 * function that removes it.
 */
export function addFilter<K extends FilterName>(
  name: K,
  fn: FilterFn<K>,
  options: {priority?: number, owner?: string} = {}
): () => void {
  const entry: FilterEntry = {fn, priority: options.priority ?? 10, owner: options.owner ?? 'anonymous'};
  const list = filters.get(name) ?? [];
  list.push(entry);
  // stable: equal priorities keep registration order
  list.sort((a, b) => a.priority - b.priority);
  filters.set(name, list);

  return () => {
    const current = filters.get(name);
    const idx = current?.indexOf(entry) ?? -1;
    if(idx !== -1) current.splice(idx, 1);
  };
}

/**
 * Called by core. Runs every registered filter in order; a filter that
 * throws is logged and skipped, so a broken plugin cannot break core.
 */
export function applyFilter<K extends FilterName, V extends FilterValue<K>>(
  name: K,
  value: V,
  ctx: FilterContext<K>
): V {
  const list = filters.get(name);
  if(!list?.length) return value;

  let current: FilterValue<K> = value;
  for(const entry of list.slice()) {
    try {
      current = entry.fn(current, ctx);
    } catch(err) {
      log.error(`filter "${name}" from "${entry.owner}" threw`, err);
    }
  }

  return current as V;
}

export function hasFilters(name: FilterName) {
  return !!filters.get(name)?.length;
}

/*
 * Slots — places in core UI where plugins render their own components.
 */

/** Slot name → the props core passes to every component in it. */
export interface SlotMap {
  /** Sections appended to the main Settings screen, before Premium. */
  'settings.sections': Record<never, never>
}

export type SlotName = keyof SlotMap;
export type SlotComponent<K extends SlotName> = (props: SlotMap[K]) => any;

type SlotEntry = {component: SlotComponent<any>, priority: number, owner: string};

const slotSignals = new Map<SlotName, ReturnType<typeof createSignal<SlotEntry[]>>>();

function getSlotSignal(name: SlotName) {
  let signal = slotSignals.get(name);
  if(!signal) {
    signal = createSignal<SlotEntry[]>([], {equals: false});
    slotSignals.set(name, signal);
  }

  return signal;
}

export function registerSlot<K extends SlotName>(
  name: K,
  component: SlotComponent<K>,
  options: {priority?: number, owner?: string} = {}
): () => void {
  const [get, set] = getSlotSignal(name);
  const entry: SlotEntry = {component, priority: options.priority ?? 10, owner: options.owner ?? 'anonymous'};
  set([...get(), entry].sort((a, b) => a.priority - b.priority));
  return () => set(get().filter((e) => e !== entry));
}

/** Reactive list of the components registered for a slot. */
export function getSlotComponents<K extends SlotName>(name: K): Accessor<SlotComponent<K>[]> {
  const [get] = getSlotSignal(name);
  return () => get().map((entry) => entry.component);
}

/** Test helper: forget every filter and slot. */
export function resetHooks() {
  filters.clear();
  slotSignals.forEach(([, set]) => set([]));
}
