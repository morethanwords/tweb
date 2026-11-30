import {render} from 'solid-js/web';
import {addFilter, applyFilter, hasFilters, registerSlot, resetHooks} from '@/plugins/sdk/hooks';
import PluginSlot from '@/plugins/sdk/pluginSlot';

const message = {_: 'message', mid: 1, pFlags: {out: true}} as any;

describe('plugin SDK filters', () => {
  afterEach(() => resetHooks());

  test('with no filter registered the value passes through untouched', () => {
    const value = Promise.resolve({_: 'textWithEntities', text: 'hi', entities: []} as any);
    expect(applyFilter('translation.result', value, {kind: 'text', text: 'hi', lang: 'en'})).toBe(value);
    expect(applyFilter('translation.includeOutgoing', false, {message})).toBe(false);
    expect(hasFilters('translation.includeOutgoing')).toBe(false);
  });

  test('filters run by priority, then registration order', () => {
    const calls: string[] = [];
    addFilter('translation.includeOutgoing', (v) => (calls.push('b'), v), {priority: 10});
    addFilter('translation.includeOutgoing', (v) => (calls.push('a'), v), {priority: 1});
    addFilter('translation.includeOutgoing', (v) => (calls.push('c'), !v), {priority: 10});

    expect(applyFilter('translation.includeOutgoing', false, {message})).toBe(true);
    expect(calls).toEqual(['a', 'b', 'c']);
  });

  test('a filter receives the context core passes', () => {
    const fn = vi.fn((v: boolean) => v);
    addFilter('translation.includeOutgoing', fn);
    applyFilter('translation.includeOutgoing', false, {message});
    expect(fn).toHaveBeenCalledWith(false, {message});
  });

  test('a throwing filter is skipped and the chain continues', () => {
    addFilter('translation.includeOutgoing', () => {
      throw new Error('boom');
    });
    addFilter('translation.includeOutgoing', (v) => !v);
    expect(applyFilter('translation.includeOutgoing', false, {message})).toBe(true);
  });

  test('the disposer removes only its own filter', () => {
    const off = addFilter('translation.includeOutgoing', () => true);
    addFilter('translation.includeOutgoing', (v) => v);
    off();
    expect(applyFilter('translation.includeOutgoing', false, {message})).toBe(false);
    off(); // idempotent
    expect(hasFilters('translation.includeOutgoing')).toBe(true);
  });
});

describe('plugin SDK slots', () => {
  afterEach(() => resetHooks());

  test('PluginSlot renders nothing without plugins and reacts to (un)registration', () => {
    const host = document.createElement('div');
    const dispose = render(() => <PluginSlot name="settings.sections" />, host);
    expect(host.innerHTML).toBe('');

    const offB = registerSlot('settings.sections', () => <i>b</i>, {priority: 20});
    const offA = registerSlot('settings.sections', () => <b>a</b>, {priority: 5});
    expect(host.innerHTML).toBe('<b>a</b><i>b</i>');

    offA();
    expect(host.innerHTML).toBe('<i>b</i>');
    offB();
    expect(host.innerHTML).toBe('');
    dispose();
  });
});
