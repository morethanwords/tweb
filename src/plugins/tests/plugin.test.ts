import {applyFilter, resetHooks} from '@/plugins/sdk/hooks';
import {definePlugin, disposeAllPlugins, getInstalledPlugins, installPlugins} from '@/plugins/sdk/plugin';

const message = {_: 'message', pFlags: {out: true}} as any;

class Host {
  public run() {
    return 'core';
  }
}

describe('plugin lifecycle', () => {
  const originalRun = Host.prototype.run;
  afterEach(() => {
    disposeAllPlugins();
    resetHooks();
    Host.prototype.run = originalRun;
  });

  test('dispose undoes every filter, patch and onDispose callback the plugin registered', async() => {
    const onDispose = vi.fn();
    const [handle] = await installPlugins([definePlugin({
      id: 'a',
      name: 'A',
      setup(ctx) {
        ctx.addFilter('translation.includeOutgoing', () => true);
        ctx.patch(Host.prototype, 'run', {after: () => 'patched'});
        ctx.onDispose(onDispose);
      }
    })]);

    expect(applyFilter('translation.includeOutgoing', false, {message})).toBe(true);
    expect(new Host().run()).toBe('patched');

    handle.dispose();
    expect(applyFilter('translation.includeOutgoing', false, {message})).toBe(false);
    expect(new Host().run()).toBe('core');
    expect(onDispose).toHaveBeenCalledOnce();
    expect(getInstalledPlugins()).toEqual([]);
  });

  test('a plugin whose setup throws is rolled back and does not stop the others', async() => {
    const installed = await installPlugins([
      definePlugin({
        id: 'broken',
        name: 'Broken',
        setup(ctx) {
          ctx.addFilter('translation.includeOutgoing', () => true);
          // e.g. upstream renamed a method this plugin patches
          ctx.patch(Host.prototype, 'renamed', {});
        }
      }),
      definePlugin({id: 'fine', name: 'Fine', setup() {}})
    ]);

    expect(installed.map((p) => p.plugin.id)).toEqual(['fine']);
    expect(applyFilter('translation.includeOutgoing', false, {message})).toBe(false);
  });

  test('async setup is awaited', async() => {
    let done = false;
    await installPlugins([definePlugin({
      id: 'async',
      name: 'Async',
      async setup() {
        await Promise.resolve();
        done = true;
      }
    })]);
    expect(done).toBe(true);
  });

  test('duplicate ids are rejected before anything is installed', async() => {
    const p = definePlugin({id: 'dup', name: 'Dup', setup: vi.fn()});
    await expect(installPlugins([p, {...p}])).rejects.toThrow(/duplicate/);
    expect(p.setup).not.toHaveBeenCalled();
  });

  test('installing the same plugin twice is a no-op', async() => {
    const setup = vi.fn();
    const p = definePlugin({id: 'once', name: 'Once', setup});
    await installPlugins([p]);
    await installPlugins([p]);
    expect(setup).toHaveBeenCalledOnce();
  });
});
