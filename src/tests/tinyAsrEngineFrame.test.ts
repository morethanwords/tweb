import type {PageToWorker, WorkerToPage} from '@lib/dictation/tinyasr/protocol';
import type {PageToEngineFrame} from '@lib/dictation/tinyasr/engineFrameDocument';

vi.mock('@lib/rootScope', () => ({default: {addEventListener: () => {}, removeEventListener: () => {}}}));

class FakeWorker extends EventTarget {
  public static all: FakeWorker[] = [];
  public sent: PageToWorker[] = [];
  public terminated = false;
  constructor(public url: string | URL) {
    super();
    FakeWorker.all.push(this);
  }

  postMessage(message: PageToWorker) {
    this.sent.push(message);
  }

  terminate() {
    this.terminated = true;
  }
}

type Client = typeof import('@lib/dictation/tinyasr/engineClient');
let client: Client;
const opened: MessagePort[] = [];

const warm: PageToWorker = {type: 'warm', modelId: 'en-ru-uk'};
const file: PageToWorker = {type: 'file', id: 1, options: {modelId: 'en-ru-uk', languages: ['en']}, key: 1};
const frames = () => [...document.querySelectorAll('iframe')];

function connectOf(frame: HTMLIFrameElement) {
  const post = vi.spyOn(frame.contentWindow, 'postMessage').mockImplementation(() => {});
  frame.dispatchEvent(new Event('load'));
  expect(post).toHaveBeenCalledTimes(1);
  const [data, targetOrigin, transfer] = post.mock.calls[0] as unknown as [PageToEngineFrame, string, Transferable[]];
  opened.push(data.port, data.control);
  return {data, targetOrigin, transfer};
}

function hear(port: MessagePort) {
  const heard: PageToWorker[] = [];
  port.onmessage = (event) => heard.push(event.data);
  return heard;
}

function setCredentialless(on: boolean) {
  if(on) Object.defineProperty(HTMLIFrameElement.prototype, 'credentialless', {value: false, configurable: true});
  else delete (HTMLIFrameElement.prototype as any).credentialless;
}

function setIsolated(on: boolean) {
  Object.defineProperty(window, 'crossOriginIsolated', {value: on, configurable: true});
}

beforeEach(async() => {
  vi.resetModules();
  FakeWorker.all = [];
  vi.stubGlobal('Worker', FakeWorker);
  setCredentialless(true);
  setIsolated(false);
  client = await import('@lib/dictation/tinyasr/engineClient');
});

afterEach(() => {
  client.acquireEngine().discard();
  frames().forEach((frame) => frame.remove());
  opened.splice(0).forEach((port) => port.close());
  setCredentialless(false);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('a page that is not isolated opens one hidden frame of its own, out of reach, and waits for it', () => {
  const engine = client.acquireEngine();
  engine.worker.postMessage(warm);
  client.acquireEngine().release();

  expect(frames()).toHaveLength(1);
  const [frame] = frames();
  expect(new URL(frame.src).pathname).toBe('/tinyasr-engine.html');
  expect(new URL(frame.src).origin).toBe(location.origin);
  expect(frame.hidden).toBe(true);
  expect(frame.getAttribute('aria-hidden')).toBe('true');
  expect(frame.tabIndex).toBe(-1);
  expect(frame.hasAttribute('inert')).toBe(true);
  expect(FakeWorker.all).toHaveLength(0);
});

test('the frame is asked, by the same origin only, to start the worker from a URL of the app\'s own', () => {
  client.acquireEngine();
  const {data, targetOrigin, transfer} = connectOf(frames()[0]);
  expect(targetOrigin).toBe(location.origin);
  expect(data.type).toBe('tweb-tinyasr-connect');
  expect(new URL(data.url).origin).toBe(location.origin);
  expect(transfer).toEqual([data.port, data.control]);
});

test('an isolated frame: everything said meanwhile reaches the worker over the port, in order, and its answers come back', async() => {
  const engine = client.acquireEngine();
  engine.worker.postMessage(warm);
  engine.worker.postMessage(file);
  const {data} = connectOf(frames()[0]);
  const heard = hear(data.port);
  const replies: WorkerToPage[] = [];
  const errors: Event[] = [];
  client.listenToEngine(engine, (message) => replies.push(message), (event) => errors.push(event));

  data.control.postMessage({type: 'isolated', value: true});
  await vi.waitFor(() => expect(heard).toEqual([warm, file]));
  expect(FakeWorker.all).toHaveLength(0);

  engine.worker.postMessage({type: 'abort', id: 1});
  await vi.waitFor(() => expect(heard).toHaveLength(3));

  const reply: WorkerToPage = {type: 'fileError', id: 1, error: 'engine', message: 'the audio is not here'};
  data.port.postMessage(reply);
  await vi.waitFor(() => expect(replies).toEqual([reply]));

  data.control.postMessage({type: 'error', message: 'boom'});
  await vi.waitFor(() => expect(errors).toHaveLength(1));
});

test('the engine retired: its frame goes with it', async() => {
  const engine = client.acquireEngine();
  const {data} = connectOf(frames()[0]);
  const heard = hear(data.port);
  data.control.postMessage({type: 'isolated', value: true});
  engine.worker.postMessage(warm);
  await vi.waitFor(() => expect(heard).toEqual([warm]));
  engine.discard();
  expect(frames()).toHaveLength(0);
  expect(client.acquireEngine().worker).not.toBe(engine.worker);
});

async function expectFallBack(fail: (data: PageToEngineFrame) => void | Promise<void>) {
  const engine = client.acquireEngine();
  engine.worker.postMessage(warm);
  const {data} = connectOf(frames()[0]);
  const heard = hear(data.port);
  await fail(data);

  await vi.waitFor(() => expect(FakeWorker.all).toHaveLength(1));
  expect(FakeWorker.all[0].sent).toEqual([warm]);
  expect(frames()).toHaveLength(0);
  expect(heard).toEqual([]);

  engine.discard();
  client.acquireEngine().worker.postMessage(file);
  expect(frames()).toHaveLength(0);
  expect(FakeWorker.all).toHaveLength(2);
  expect(FakeWorker.all[1].sent).toEqual([file]);
}

test('a frame that is not isolated is dropped for the page\'s own worker, for the page\'s life', async() => {
  await expectFallBack((data) => data.control.postMessage({type: 'isolated', value: false}));
});

test('a frame that does not answer within 1.5 s is dropped the same way', async() => {
  vi.useFakeTimers();
  await expectFallBack(() => {
    vi.advanceTimersByTime(1499);
    expect(FakeWorker.all).toHaveLength(0);
    vi.advanceTimersByTime(1);
    vi.useRealTimers();
  });
});

test('an answer after the page gave up on the frame changes nothing', async() => {
  vi.useFakeTimers();
  client.acquireEngine();
  const {data} = connectOf(frames()[0]);
  vi.advanceTimersByTime(1500);
  vi.useRealTimers();
  data.control.postMessage({type: 'isolated', value: true});
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(FakeWorker.all).toHaveLength(1);
  client.acquireEngine().worker.postMessage(warm);
  expect(FakeWorker.all[0].sent).toEqual([warm]);
});

test('an isolated page starts the worker itself, without a frame', () => {
  setIsolated(true);
  client.acquireEngine().worker.postMessage(warm);
  expect(frames()).toHaveLength(0);
  expect(FakeWorker.all).toHaveLength(1);
  expect(FakeWorker.all[0].sent).toEqual([warm]);
});

test('a browser that cannot isolate a frame starts the worker itself, without trying one', () => {
  setCredentialless(false);
  client.acquireEngine().worker.postMessage(warm);
  expect(frames()).toHaveLength(0);
  expect(FakeWorker.all).toHaveLength(1);
  expect(FakeWorker.all[0].sent).toEqual([warm]);
});

test('the page\'s own worker hears and fails as before', async() => {
  setCredentialless(false);
  const engine = client.acquireEngine();
  const replies: WorkerToPage[] = [];
  const errors: Event[] = [];
  client.listenToEngine(engine, (message) => replies.push(message), (event) => errors.push(event));
  const reply: WorkerToPage = {type: 'ready', id: 1};
  FakeWorker.all[0].dispatchEvent(new MessageEvent('message', {data: reply}));
  FakeWorker.all[0].dispatchEvent(new Event('error'));
  expect(replies).toEqual([reply]);
  expect(errors).toHaveLength(1);
  engine.discard();
  expect(FakeWorker.all[0].terminated).toBe(true);
});

test('a worker that fails to load in the frame, before it said it runs, is dropped for the page\'s own worker, for the page\'s life', async() => {
  await expectFallBack((data) => data.control.postMessage({type: 'error', message: 'the module did not load'}));
});

describe('the frame\'s document', () => {
  async function runFrame() {
    const html = (await import('node:fs')).readFileSync('public/tinyasr-engine.html', 'utf8');
    const code = html.match(/<script>([\s\S]*?)<\/script>/)[1];
    const listeners: ((event: Partial<MessageEvent>) => void)[] = [];
    const parent = {};
    const worker = new FakeWorker('');
    const frame = {
      parent,
      self: {crossOriginIsolated: true},
      location: {href: location.href, origin: location.origin},
      addEventListener: (_: string, listener: (event: Partial<MessageEvent>) => void) => listeners.push(listener),
      removeEventListener: () => {},
      Worker: function() {
        return worker;
      }
    };
    new Function(...Object.keys(frame), code)(...Object.values(frame));

    const engine = new MessageChannel();
    const control = new MessageChannel();
    opened.push(engine.port1, engine.port2, control.port1, control.port2);
    const told: unknown[] = [];
    control.port1.onmessage = (event) => told.push(event.data);
    listeners.forEach((listener) => listener({
      source: parent as Window,
      origin: location.origin,
      data: {type: 'tweb-tinyasr-connect', url: '/worker.js', port: engine.port2, control: control.port2}
    }));
    return {worker, told};
  }

  test('says it is isolated only once its worker said it runs', async() => {
    const {worker, told} = await runFrame();
    expect(worker.sent).toEqual([expect.objectContaining({type: 'connect'})]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(told).toEqual([]);

    worker.dispatchEvent(new MessageEvent('message', {data: {type: 'connected'}}));
    await vi.waitFor(() => expect(told).toEqual([{type: 'isolated', value: true}]));
  });

  test('a worker that does not load is an error, and never isolated', async() => {
    const {worker, told} = await runFrame();
    worker.dispatchEvent(new ErrorEvent('error', {message: 'the module did not load'}));
    await vi.waitFor(() => expect(told).toEqual([{type: 'error', message: 'the module did not load'}]));
  });
});

describe('the service worker\'s answer for the frame', () => {
  const url = location.origin + '/tinyasr-engine.html';
  const navigation = {url, mode: 'navigate'} as Request;

  function stubCaches() {
    const kept = new Map<string, Response>();
    vi.stubGlobal('caches', {
      open: async() => ({put: async(key: string, response: Response) => {
        kept.set(key, response);
      }}),
      match: async(key: string) => kept.get(key)?.clone()
    });
    return kept;
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('an offline load gets the frame of the last load, isolated', async() => {
    const kept = stubCaches();
    vi.stubGlobal('fetch', async() => new Response('<p>frame</p>', {status: 200}));
    const online = await (await import('@lib/dictation/tinyasr/engineFrameDocument')).fetchEngineFrame(navigation, 'assets');
    expect(online.headers.get('Document-Isolation-Policy')).toBe('isolate-and-credentialless');
    await vi.waitFor(() => expect(kept.has(url)).toBe(true));

    vi.stubGlobal('fetch', async() => {
      throw new TypeError('Failed to fetch');
    });
    const offline = await (await import('@lib/dictation/tinyasr/engineFrameDocument')).fetchEngineFrame(navigation, 'assets');
    expect(offline.headers.get('Document-Isolation-Policy')).toBe('isolate-and-credentialless');
    expect(await offline.text()).toBe('<p>frame</p>');
  });

  test('a stalled network: the frame of the last load answers well before the page gives up, and the network\'s is kept when it comes', async() => {
    const kept = stubCaches();
    vi.stubGlobal('fetch', async() => new Response('<p>old</p>', {status: 200}));
    const {fetchEngineFrame, TINYASR_FRAME_NETWORK_WAIT, TINYASR_FRAME_TIMEOUT} = await import('@lib/dictation/tinyasr/engineFrameDocument');
    await fetchEngineFrame(navigation, 'assets');
    await vi.waitFor(() => expect(kept.has(url)).toBe(true));

    let answer: (response: Response) => void;
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => answer = resolve));
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    try {
      let response: Response;
      fetchEngineFrame(navigation, 'assets').then((value) => response = value);
      await vi.advanceTimersByTimeAsync(TINYASR_FRAME_NETWORK_WAIT);
      expect(TINYASR_FRAME_NETWORK_WAIT).toBeLessThan(TINYASR_FRAME_TIMEOUT);
      expect(response?.headers.get('Document-Isolation-Policy')).toBe('isolate-and-credentialless');
      expect(await response.text()).toBe('<p>old</p>');
    } finally {
      vi.useRealTimers();
    }

    answer(new Response('<p>new</p>', {status: 200}));
    await vi.waitFor(async() => expect(await kept.get(url)?.clone().text()).toBe('<p>new</p>'));
  });

  test('a server error answering at once: the frame of the last load, isolated; with nothing kept, the error as it came', async() => {
    const kept = stubCaches();
    const {fetchEngineFrame} = await import('@lib/dictation/tinyasr/engineFrameDocument');
    vi.stubGlobal('fetch', async() => new Response('busy', {status: 503}));
    expect((await fetchEngineFrame(navigation, 'assets')).status).toBe(503);

    vi.stubGlobal('fetch', async() => new Response('<p>frame</p>', {status: 200}));
    await fetchEngineFrame(navigation, 'assets');
    await vi.waitFor(() => expect(kept.has(url)).toBe(true));

    vi.stubGlobal('fetch', async() => new Response('busy', {status: 503}));
    const failed = await fetchEngineFrame(navigation, 'assets');
    expect(failed.status).toBe(200);
    expect(failed.headers.get('Document-Isolation-Policy')).toBe('isolate-and-credentialless');
    expect(await failed.text()).toBe('<p>frame</p>');
  });

  test('an offline load with nothing kept fails as the network did', async() => {
    stubCaches();
    vi.stubGlobal('fetch', async() => {
      throw new TypeError('Failed to fetch');
    });
    const {fetchEngineFrame} = await import('@lib/dictation/tinyasr/engineFrameDocument');
    await expect(fetchEngineFrame(navigation, 'assets')).rejects.toThrow('Failed to fetch');
  });
});
