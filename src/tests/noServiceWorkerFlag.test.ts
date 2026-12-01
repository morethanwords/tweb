// * Running without a service worker: the switch Settings → Experimental keeps for the site takes this client's
// * registration away, and nothing else. The registrations are the origin's - every tab's, and the other client's
// * (/a/) among them - while ?noServiceWorker=1 is what any link can carry: a tab started by one registers none and
// * leaves the rest as it is.
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import pause from '@helpers/schedulers/pause';
import {setKeptFlags} from '@config/modes';

const makeRegistration = (path: string) => ({
  scope: location.origin + path,
  unregister: vi.fn(async() => true)
});

async function start(url: string) {
  const own = makeRegistration('/k/');
  const other = makeRegistration('/a/');
  const register = vi.fn((_url: string | URL, _options?: RegistrationOptions) => new Promise<ServiceWorkerRegistration>(() => {}));
  // * jsdom has none
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {register, getRegistrations: async() => [other, own], addEventListener() {}}
  });

  history.replaceState(null, '', url);
  vi.resetModules();
  await import('@lib/apiManagerProxy');
  await pause(0);
  return {own, other, register};
}

// * each test loads the app's proxy to the workers afresh, which takes long on a busy machine
describe('the noServiceWorker flag', {timeout: 60e3}, () => {
  const initial = location.href;

  beforeEach(() => {
    stubBrowserGlobals();
    // * the threaded workers' sources: nothing here answers
    vi.stubGlobal('fetch', () => new Promise(() => {}));
  });

  afterEach(() => {
    setKeptFlags(new Set());
    vi.unstubAllGlobals();
    history.replaceState(null, '', initial);
    delete (navigator as any).serviceWorker;
    vi.restoreAllMocks();
  });

  test('kept for the site, takes away this client\'s registration and leaves the other client\'s', async() => {
    setKeptFlags(new Set(['noServiceWorker']));
    const {own, other, register} = await start('/k/');
    expect(own.unregister).toHaveBeenCalledTimes(1);
    expect(other.unregister).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  test('in a URL, registers none and takes none away', async() => {
    const {own, other, register} = await start('/k/?noServiceWorker=1');
    expect(own.unregister).not.toHaveBeenCalled();
    expect(other.unregister).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  test('off, registers this client\'s own', async() => {
    const {own, other, register} = await start('/k/');
    expect(register).toHaveBeenCalledTimes(1);
    expect(register.mock.calls[0][1]).toMatchObject({scope: './'});
    expect(own.unregister).not.toHaveBeenCalled();
    expect(other.unregister).not.toHaveBeenCalled();
  });
});
