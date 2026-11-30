/*
 * Plugin SDK — persisted settings.
 *
 * Each plugin's settings live at `settings.plugins.<id>` in the app state, so
 * they are persisted through the same path as every other setting, without a field in core's `StateSettings`/`SETTINGS_INIT`.
 * That works because state loading only *adds* missing default keys — it
 * never strips unknown ones — and `setDeepProperty` creates missing paths.
 *
 * Values are read through the app settings store, so reads are reactive.
 */

import {appSettings, setAppSettings} from '@stores/appSettings';

type PluginsBag = Record<string, Record<string, unknown>>;

const getBag = () => (appSettings as unknown as {plugins?: PluginsBag}).plugins;
const set = setAppSettings as unknown as (...args: any[]) => Promise<void>;

export type PluginSettings<T extends object> = {
  /** Reactive, read-only view: stored value, or the default when unset. */
  readonly values: Readonly<T>,
  get<K extends keyof T>(key: K): T[K],
  set<K extends keyof T>(key: K, value: T[K]): Promise<void>,
  /** Whether anything has been stored for this plugin yet. */
  isEmpty(): boolean,
  /** Store several values at once (e.g. a migration). */
  assign(values: Partial<T>): Promise<void>
};

export function createPluginSettings<T extends object>(id: string, defaults: T): PluginSettings<T> {
  const stored = () => getBag()?.[id] as Partial<T> | undefined;

  const get = <K extends keyof T>(key: K): T[K] => {
    const value = stored()?.[key];
    return value === undefined ? defaults[key] : value as T[K];
  };

  const values = new Proxy({} as T, {
    get: (_, key) => get(key as keyof T),
    has: (_, key) => key in defaults,
    ownKeys: () => Reflect.ownKeys(defaults),
    getOwnPropertyDescriptor: (_, key) => key in defaults ?
      {enumerable: true, configurable: true, value: get(key as keyof T)} :
      undefined,
    set: () => {
      throw new Error(`plugin "${id}" settings are read-only; use settings.set()`);
    }
  });

  const assign = (patch: Partial<T>): Promise<void> => {
    const bag = getBag();
    // Solid's store setter cannot walk through a missing intermediate object,
    // so create the deepest missing level in one write.
    if(!bag) return set('plugins', {[id]: {...patch}});
    // creates the plugin's object when missing, shallow-merges otherwise
    return set('plugins', id, {...patch});
  };

  return {
    values,
    get,
    set: (key, value) => {
      const bag = getBag();
      if(!bag?.[id]) return assign({[key]: value} as unknown as Partial<T>);
      return set('plugins', id, key, value);
    },
    isEmpty: () => !stored(),
    assign
  };
}
