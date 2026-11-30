import {createRoot, createEffect} from 'solid-js';

const setByKey = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('@lib/rootScope', () => ({
  default: {managers: {appStateManager: {setByKey}}}
}));

import {appSettings, setAppSettingsSilent} from '@stores/appSettings';
import {createPluginSettings} from '@/plugins/sdk/settings';
import {joinDeepPath} from '@helpers/object/setDeepProperty';

const defaults = {apiKey: '', count: 10, enabled: false};

describe('createPluginSettings', () => {
  beforeEach(() => {
    setByKey.mockClear();
    setAppSettingsSilent({plugins: undefined} as any);
  });

  test('reads defaults while nothing is stored', () => {
    const s = createPluginSettings('p', defaults);
    expect(s.isEmpty()).toBe(true);
    expect(s.get('count')).toBe(10);
    expect({...s.values}).toEqual(defaults);
  });

  test('first write creates settings.plugins.<id> and persists it', async() => {
    const s = createPluginSettings('p', defaults);
    await s.set('apiKey', 'k');

    expect((appSettings as any).plugins).toEqual({p: {apiKey: 'k'}});
    expect(s.get('apiKey')).toBe('k');
    expect(s.get('count')).toBe(10);
    expect(setByKey).toHaveBeenLastCalledWith(joinDeepPath('settings', 'plugins'), {p: {apiKey: 'k'}});
  });

  test('later writes go to the deep key and leave other plugins alone', async() => {
    const a = createPluginSettings('a', defaults);
    const b = createPluginSettings('b', defaults);
    await a.set('count', 1);
    await b.set('count', 2);
    await a.set('enabled', true);

    expect((appSettings as any).plugins).toEqual({a: {count: 1, enabled: true}, b: {count: 2}});
    expect(setByKey).toHaveBeenLastCalledWith(joinDeepPath('settings', 'plugins', 'a', 'enabled'), true);
  });

  test('values are reactive', async() => {
    const s = createPluginSettings('p', defaults);
    const seen: number[] = [];
    const dispose = createRoot((dispose) => {
      createEffect(() => seen.push(s.values.count));
      return dispose;
    });

    await s.set('count', 5);
    await s.set('count', 7);
    expect(seen).toEqual([10, 5, 7]);
    dispose();
  });

  test('values cannot be assigned directly', () => {
    const s = createPluginSettings('p', defaults);
    expect(() => {
      (s.values as any).count = 3;
    }).toThrow(/read-only/);
  });

  test('assign merges several keys', async() => {
    const s = createPluginSettings('p', defaults);
    await s.set('count', 1);
    await s.assign({apiKey: 'x', enabled: true});
    expect({...s.values}).toEqual({apiKey: 'x', count: 1, enabled: true});
  });
});
