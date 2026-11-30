/*
 * Plugin SDK — plugin definition and lifecycle.
 *
 * A plugin is `definePlugin({id, name, setup})`. `setup` receives a context
 * whose registration helpers remember what they registered, so `dispose()`
 * undoes all of it. A plugin whose setup throws is rolled back and logged;
 * the app and the other plugins carry on.
 */

import {logger} from '@lib/logger';
import {addFilter, FilterFn, FilterName, registerSlot, SlotComponent, SlotName} from '@/plugins/sdk/hooks';
import {MethodPatch, patchMethod} from '@/plugins/sdk/patch';
import {createPluginSettings, PluginSettings} from '@/plugins/sdk/settings';

export type PluginContext = {
  readonly id: string,
  readonly log: ReturnType<typeof logger>,
  addFilter<K extends FilterName>(name: K, fn: FilterFn<K>, priority?: number): () => void,
  registerSlot<K extends SlotName>(name: K, component: SlotComponent<K>, priority?: number): () => void,
  patch<Self = any, Args extends any[] = any[], Result = any>(
    target: object,
    key: string,
    patch: MethodPatch<Self, Args, Result>,
    label?: string
  ): () => void,
  settings<T extends object>(defaults: T): PluginSettings<T>,
  onDispose(fn: () => void): void
};

export type Plugin = {
  /** Stable id — also the settings key, so never rename a shipped one. */
  id: string,
  name: string,
  setup(ctx: PluginContext): void | Promise<void>
};

export type InstalledPlugin = {
  plugin: Plugin,
  dispose(): void
};

export function definePlugin(plugin: Plugin): Plugin {
  return plugin;
}

function createContext(plugin: Plugin) {
  const disposers: (() => void)[] = [];
  const track = (dispose: () => void) => {
    disposers.push(dispose);
    return dispose;
  };

  const ctx: PluginContext = {
    id: plugin.id,
    log: logger(`PLUGIN:${plugin.id}`),
    addFilter: (name, fn, priority) => track(addFilter(name, fn, {priority, owner: plugin.id})),
    registerSlot: (name, component, priority) => track(registerSlot(name, component, {priority, owner: plugin.id})),
    patch: (target, key, patch, label) => track(patchMethod(target, key, patch, {owner: plugin.id, label})),
    settings: (defaults) => createPluginSettings(plugin.id, defaults),
    onDispose: (fn) => void track(fn)
  };

  const dispose = () => {
    // reverse order, so stacked patches unwind cleanly
    for(const fn of disposers.splice(0).reverse()) {
      try {
        fn();
      } catch(err) {
        ctx.log.error('dispose failed', err);
      }
    }
  };

  return {ctx, dispose};
}

const installed = new Map<string, InstalledPlugin>();

export async function installPlugin(plugin: Plugin): Promise<InstalledPlugin | undefined> {
  if(installed.has(plugin.id)) return installed.get(plugin.id);

  const {ctx, dispose} = createContext(plugin);
  try {
    await plugin.setup(ctx);
  } catch(err) {
    ctx.log.error('setup failed, plugin disabled', err);
    dispose();
    return;
  }

  const handle: InstalledPlugin = {
    plugin,
    dispose: () => {
      installed.delete(plugin.id);
      dispose();
    }
  };
  installed.set(plugin.id, handle);
  return handle;
}

/** Installs in order; a failing plugin is skipped, never fatal. */
export async function installPlugins(plugins: Plugin[]): Promise<InstalledPlugin[]> {
  const ids = new Set<string>();
  for(const plugin of plugins) {
    if(ids.has(plugin.id)) throw new Error(`duplicate plugin id "${plugin.id}"`);
    ids.add(plugin.id);
  }

  const result: InstalledPlugin[] = [];
  for(const plugin of plugins) {
    const handle = await installPlugin(plugin);
    if(handle) result.push(handle);
  }

  return result;
}

export function getInstalledPlugins() {
  return [...installed.values()];
}

/** Uninstalls everything (tests, and the HMR swap in src/plugins/index.ts). */
export function disposeAllPlugins() {
  for(const handle of [...installed.values()]) handle.dispose();
}
