import openPdfInNewTab from '@components/pdfViewer/newTab';
import {
  PDF_TAB_CHANNEL, PDF_TAB_TOKEN_KEY,
  type PdfTabChannelEvents, type PdfTabMessage
} from '@components/pdfViewer/protocol';
import {isPdfTabUrl} from '@config/pdfTabPage';
import deferredPromise from '@helpers/cancellablePromise';
import {getAccountSession, setAccountSwitchingTo} from '@lib/accounts/getCurrentAccount';
import {createBroadcastChannelWrapper} from '@lib/broadcastChannelWrapper';
import rootScope from '@lib/rootScope';
import {SiteBroadcastChannel} from '@/tests/helpers/siteBroadcastChannel';

let locked = false;
vi.mock('@components/passcodeLock/passcodeLockScreenController', () => ({default: {getIsLocked: () => locked}}));
vi.mock('@lib/apiManagerProxy', () => ({default: {invokeVoid: vi.fn()}}));

const open = vi.fn<(url: URL, target: string) => unknown>();
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers({now: 0});
  vi.stubGlobal('BroadcastChannel', SiteBroadcastChannel);
  vi.stubGlobal('window', Object.assign(new EventTarget(), {open, location, setInterval, setTimeout}));
});

afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  vi.unstubAllGlobals();
  vi.useRealTimers();
  open.mockReset();
  setAccountSwitchingTo(undefined);
  locked = false;
});

function openViewer(name: string, fromMenu = false) {
  const download = deferredPromise<Blob>();
  const loadFile = vi.fn(() => download);
  const fallback = vi.fn();
  const info = {title: name + '.pdf', fileName: name + '-saved.pdf', ipRevealing: !fromMenu};
  const messages: PdfTabMessage[] = [];
  const tab = {
    document: {},
    location: new URL('about:blank'),
    [PDF_TAB_TOKEN_KEY]: '',
    closed: false,
    close: () => { tab.closed = true; },
    sessionStorage: {clear: vi.fn()},
    postMessage(message: PdfTabMessage, origin: string) {
      expect(origin).toBe(location.origin);
      messages.push(message);
    }
  };

  open.mockReturnValueOnce(tab);
  expect(openPdfInNewTab({
    ...info,
    session: getAccountSession(),
    loadFile,
    pressed: fromMenu ? undefined : download,
    onNotStarted: fromMenu ? undefined : fallback
  })).toBe(true);
  const [address, target] = open.mock.lastCall!;
  const url = new URL(address);
  expect(target).toBe('_blank');
  expect(url.origin).toBe(location.origin);
  expect(isPdfTabUrl(url.href)).toBe(true);
  const token = url.hash.slice(1);
  expect(token).toBeTruthy();

  const navigate = (to: URL) => {
    tab.document = {};
    tab.location = to;
    tab[PDF_TAB_TOKEN_KEY] = '';
  };
  const start = () => {
    navigate(url);
    tab[PDF_TAB_TOKEN_KEY] = token;
    const channel = createBroadcastChannelWrapper<PdfTabChannelEvents>(PDF_TAB_CHANNEL);
    channel.emit('up', token);
    channel.close();
    return flush();
  };
  const finish = () => {
    download.resolve(new Blob([name], {type: 'application/pdf'}));
    return flush();
  };
  const files = () => messages.filter(message => message.type === 'pdfTabFile');
  const expectFile = async() => {
    expect(files()).not.toEqual([]);
    for(const file of files()) {
      expect(file).toMatchObject({...info, token});
      expect(await file.data.text()).toBe(name);
    }
  };
  return {tab, token, start, navigate, finish, messages, files, expectFile, loadFile, fallback, download};
}

test('the menu download finishes first, but each viewer gets its own PDF', async() => {
  const press = openViewer('book');
  const menu = openViewer('invoice', true);
  expect(press.token).not.toBe(menu.token);
  await press.start();
  expect(menu.loadFile).not.toHaveBeenCalled();
  await menu.start();
  expect(press.loadFile).not.toHaveBeenCalled();
  expect(menu.loadFile).toHaveBeenCalled();
  await menu.finish();
  await menu.expectFile();
  expect(press.files()).toEqual([]);
  await press.finish();
  await press.expectFile();
});

test('a cached PDF waits for its viewer while another download fails', async() => {
  const cached = openViewer('cached');
  const failed = openViewer('interrupted');
  await cached.finish();
  await failed.start();
  failed.download.reject(new Error('offline'));
  await flush();
  expect(failed.messages).toContainEqual({type: 'pdfTabGone', token: failed.token});
  expect(cached.messages).toEqual([]);
  await cached.start();
  await cached.expectFile();
});

test.each(['close', 'navigate', 'reload', 'change origin'])('%s blocks delivery before the next timer tick', async(action) => {
  const viewer = openViewer('statement');
  await viewer.start();
  if(action === 'close') viewer.tab.closed = true;
  if(action === 'navigate') viewer.navigate(new URL('/other', location.origin));
  if(action === 'reload') await viewer.start();
  if(action === 'change origin') {
    viewer.navigate(new URL('https://other.example'));
    Object.defineProperty(viewer.tab, 'document', {
      get() { throw new DOMException('Cross-origin window', 'SecurityError'); }
    });
  }
  await viewer.finish();
  expect(viewer.files()).toEqual([]);
  expect(viewer.fallback).not.toHaveBeenCalled();
  if(action !== 'close') expect(viewer.tab.closed).toBe(false);
});

test('locking closes both PDFs and prevents pending or new handoffs', async() => {
  const shown = openViewer('shown');
  const pending = openViewer('pending');
  await shown.start();
  await pending.start();
  await shown.finish();
  await shown.expectFile();
  locked = true;
  rootScope.dispatchEventSingle('app_locked');
  expect(shown.tab.closed).toBe(true);
  expect(pending.tab.closed).toBe(true);
  await pending.finish();
  expect(pending.files()).toEqual([]);
  open.mockClear();
  const options = {title: 'again', fileName: 'again.pdf', loadFile: pending.loadFile, session: getAccountSession()};
  expect(openPdfInNewTab(options)).toBe(false);
  expect(open).not.toHaveBeenCalled();
});

test('switching accounts stops a pending download and a viewer just starting up', async() => {
  const pending = openViewer('report');
  const starting = openViewer('contract', true);
  await pending.start();
  setAccountSwitchingTo(2);
  await starting.start();
  await pending.finish();
  for(const viewer of [pending, starting]) {
    expect(viewer.messages).toContainEqual({type: 'pdfTabGone', token: viewer.token});
    expect(viewer.files()).toEqual([]);
  }
  expect(starting.loadFile).not.toHaveBeenCalled();
});

test('only the matching window, origin and token can request the PDF again', async() => {
  const first = openViewer('notes');
  const second = openViewer('map');
  await first.start();
  await second.start();
  await first.finish();
  await second.finish();
  await first.expectFile();
  first.messages.length = 0;
  second.messages.length = 0;
  const hello = (source: object, origin = location.origin) => {
    const data = {type: 'pdfTabHello', token: first.token};
    window.dispatchEvent(Object.assign(new Event('message'), {source, origin, data}));
  };
  hello(second.tab);
  hello(first.tab, 'https://other.example');
  await flush();
  expect(first.files()).toEqual([]);
  expect(second.files()).toEqual([]);
  hello(first.tab);
  await flush();
  await first.expectFile();
});
