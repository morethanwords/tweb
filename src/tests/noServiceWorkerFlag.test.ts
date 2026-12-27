// @vitest-environment ./src/tests/domEnv.ts
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import pause from '@helpers/schedulers/pause';
import {setKeptFlags} from '@config/modes';

const makeRegistration = (path: string) => ({
  scope: location.origin + path,
  unregister: vi.fn(async() => true)
});

async function start(url: string, registered: Promise<Partial<ServiceWorkerRegistration>> = new Promise(() => {})) {
  const own = makeRegistration('/k/');
  const other = makeRegistration('/a/');
  const register = vi.fn((_url: string | URL, _options?: RegistrationOptions) => registered);
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: {register, getRegistrations: async() => [other, own], addEventListener() {}}
  });

  history.replaceState(null, '', url);
  vi.resetModules();
  const {default: apiManagerProxy} = await import('@lib/apiManagerProxy');
  await pause(0);
  return {own, other, register, apiManagerProxy};
}

// * each test loads the app's proxy to the workers afresh, which takes long on a busy machine
describe('the noServiceWorker flag', {timeout: 60e3}, () => {
  const initial = location.href;

  beforeEach(() => {
    stubBrowserGlobals();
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

  test('a service worker that does not control the page is not online: a video is downloaded, not asked of it', async() => {
    // the last of the reloads that try to get a controller
    const {apiManagerProxy} = await start('/k/?swfix=3', Promise.resolve({active: {} as ServiceWorker}));
    expect(apiManagerProxy.isServiceWorkerOnline()).toBe(false);
  });
});
