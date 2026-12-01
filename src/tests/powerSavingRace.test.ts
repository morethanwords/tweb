import {createComponent, render} from 'solid-js/web';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

// * the tab and the settings it writes to
const setAppSettings = vi.fn();
const settings = {liteMode: {all: false, animations: false, motion: false}} as any;

vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [{container: document.createElement('div'), listenerSetter: new ListenerSetter()}]
}));
// * no workers
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@stores/appSettings', () => ({
  useAppSettings: () => [settings, (...args: any[]) => setAppSettings(...args)]
}));

// * Power saving: switching "all" on and straight off again must leave it off. Turning it on waits a moment (so the
// * switch shows) before it is written, and that write must not come after the write of the switch back.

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

  test('on and off again within the wait ends off', async() => {
    const all = host.querySelector<HTMLInputElement>('#input-power-saving-all');
    const form = host.querySelector('form');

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
