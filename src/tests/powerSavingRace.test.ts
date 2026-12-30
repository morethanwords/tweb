// @vitest-environment ./src/tests/domEnv.ts
import {createComponent, render} from 'solid-js/web';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const setAppSettings = vi.fn();
const settings = {liteMode: {all: false, animations: false, motion: false}} as any;

vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [{container: document.createElement('div'), listenerSetter: new ListenerSetter()}]
}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@stores/appSettings', () => ({
  useAppSettings: () => [settings, (...args: any[]) => setAppSettings(...args)]
}));

describe('power saving switch', () => {
  let dispose: () => void;
  let host: HTMLElement;

  let PowerSaving: typeof import('@components/sidebarLeft/tabs/powerSaving').default;

  beforeAll(async() => {
    // * the tab's graph probes the browser as it is imported
    stubBrowserGlobals();
    PowerSaving = (await import('@components/sidebarLeft/tabs/powerSaving')).default;
  });

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.append(host);
    dispose = render(() => createComponent(PowerSaving, {}), host);
  });

  afterEach(() => {
    dispose();
    host.remove();
    vi.useRealTimers();
    setAppSettings.mockClear();
  });

  test('the group switch changes every sticker setting once and the title only expands the group', () => {
    const input = host.querySelector<HTMLInputElement>('#input-power-saving-stickers')!;
    const row = input.closest('.accordion-toggler')!;
    const counter = row.querySelector('.accordion-counter')!;
    expect(counter.textContent).toBe('3/3');

    input.click();
    expect(counter.textContent).toBe('0/3');
    expect(setAppSettings).toHaveBeenCalledExactlyOnceWith('liteMode', expect.objectContaining({
      stickers_panel: true, stickers_chat: true, emoji_appear: true
    }));

    row.querySelector<HTMLElement>('.row-title')!.click();
    expect(row.nextElementSibling!.classList).toContain('is-expanded');
    expect(counter.textContent).toBe('0/3');
    row.querySelector<HTMLElement>('.checkbox-toggle')!.click();
    expect(counter.textContent).toBe('3/3');
    expect(setAppSettings).toHaveBeenCalledTimes(2);
  });

  test('the group switch turns off the remaining animations in one press', () => {
    const group = host.querySelector<HTMLInputElement>('#input-power-saving-stickers')!;
    host.querySelector<HTMLInputElement>('#input-power-saving-stickers_chat')!.click();
    expect(group.checked).toBe(true);
    expect(group.closest('.accordion-toggler')!.querySelector('.accordion-counter')!.textContent).toBe('2/3');
    group.click();
    expect(setAppSettings).toHaveBeenCalledTimes(2);
    expect(setAppSettings).toHaveBeenLastCalledWith('liteMode', expect.objectContaining({
      stickers_panel: true, stickers_chat: true, emoji_appear: true
    }));
  });

  test('power saving locks the group switch without changing the saved selection', async() => {
    const all = host.querySelector<HTMLInputElement>('#input-power-saving-all')!;
    const group = host.querySelector<HTMLInputElement>('#input-power-saving-stickers')!;
    all.click();
    await vi.advanceTimersByTimeAsync(200);
    group.click();
    expect(group.checked).toBe(true);
    expect(setAppSettings).toHaveBeenCalledTimes(1);
    all.click();
    expect(group.disabled).toBe(false);
    expect(group.closest('.accordion-toggler')!.querySelector('.accordion-counter')!.textContent).toBe('3/3');
  });

  test('on and off again within the wait ends off', async() => {
    const all = host.querySelector<HTMLInputElement>('#input-power-saving-all')!;
    const form = host.querySelector('form')!;

    all.checked = true;
    form.dispatchEvent(new Event('change'));
    all.checked = false;
    form.dispatchEvent(new Event('change'));
    await vi.advanceTimersByTimeAsync(500);

    const last = setAppSettings.mock.calls[setAppSettings.mock.calls.length - 1];
    expect(last[0]).toBe('liteMode');
    expect(last[1].all).toBe(false);
  });
});
