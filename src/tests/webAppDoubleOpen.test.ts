/**
 * A mini app opened again while the first opening is on its way - its link asked for, its title and icon awaited (a
 * double click on Open) - is not opened twice: the second Open is the app on its way, as tdesktop's AttachWebView::open
 * activates the instance it has. Before, the page was looked for by its cacheKey before those waits and registered after
 * them, so the second click found none and made another copy of the app.
 */

import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import {setCurrentAccount} from '@lib/accounts/getCurrentAccount';

const mocks = vi.hoisted(() => ({
  // * each mini app made, with what it was made with and its title, which comes when a test says
  made: [] as {options: any, title: ReturnType<typeof import('@helpers/cancellablePromise').default<string>>, body: HTMLElement}[]
}));

vi.mock('@components/webApp', () => ({
  default: class {
    public cacheKey: string;
    private title: ReturnType<typeof deferredPromise<string>>;
    constructor(options: any) {
      this.cacheKey = options.cacheKey;
      this.title = deferredPromise<string>();
      mocks.made.push({options, title: this.title, body: this.body});
    }

    public getTitle() {
      return this.title;
    }

    // * what a page of the in-app browser is made of, once the title is there
    public body = document.createElement('div');
    public isConfirmationNeededOnClose = () => false;
    public onBackClick() {}
    public init() {}
    public getPeerId() {
      return 777 as PeerId;
    }

    public getMenuButtons(): any[] {
      return [];
    }

    public notifyVisible() {}
    public destroy() {}
  }
}));

// * its icon is there at once
vi.mock('@components/avatarNew', () => import('@/tests/mocks/avatarNew'));

// * a tab's title is measured on a canvas, which jsdom has not
vi.mock('@helpers/canvas/getTextWidth', () => ({default: () => 100}));

// * the import graph's worker bootstrap: nothing here talks to a worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let browser: typeof import('@components/browser');

beforeAll(async() => {
  stubBrowserGlobals();
  browser = await import('@components/browser');
}, 60_000);

beforeEach(() => {
  mocks.made.length = 0;
});

// * a launch through the guard against a second one (without it, every launch goes ahead)
const launchOnce = <T>(cacheKey: string, launch: (release: () => void) => Promise<T>) =>
  browser.launchWebAppOnce ? browser.launchWebAppOnce(cacheKey, launch) : launch(noop);
// * the app's page made, once its link is there (`link`: at once)
const mount = (cacheKey: string, link?: Promise<unknown>) => (release: () => void) => {
  const page = () => browser.openWebAppInAppBrowser({cacheKey, onClosing: release} as any);
  return link ? link.then(page) : page();
};
const open = (cacheKey: string) => launchOnce(cacheKey, mount(cacheKey));
// * every app made so far gets its title, its cacheKey: one made twice is not left waiting
const resolveTitles = () => mocks.made.forEach(({options, title}) => title.resolve(options.cacheKey));

test('a mini app opened again while it is opening is not opened twice, and shows its one page once it has it', async() => {
  const first = open('bot-6');
  const second = open('bot-6');
  expect(mocks.made).toHaveLength(1);
  resolveTitles();
  await Promise.all([first, second]);

  expect(mocks.made).toHaveLength(1);
  // * the browser shows it in one tab
  expect(document.querySelectorAll('[aria-label="bot-6"]')).toHaveLength(1);
});

// * the second Open of the first app does not bring its page over the one opened after it
test('a mini app opened twice does not take the place of another opened after it', async() => {
  const first = open('bot-7');
  const repeat = open('bot-7');
  const other = open('bot-8');
  resolveTitles();
  await Promise.all([first, repeat, other]);
  const [a, b] = ['bot-7', 'bot-8'].map((cacheKey) => mocks.made.find(({options}) => options.cacheKey === cacheKey));

  // * the page shown is the one opened last: a hidden page's box is `.hide`
  const shown = (body: HTMLElement) => !body.parentElement.classList.contains('hide');
  expect([shown(a.body), shown(b.body)]).toEqual([false, true]);
});

test('another mini app opens beside it', () => {
  void open('bot-2');
  void open('bot-3');
  expect(mocks.made).toHaveLength(2);
});

test('one on its way for an account the tab left holds up no opening on the next', () => {
  setCurrentAccount(1);
  void open('bot-4');
  setCurrentAccount(2);
  void open('bot-4');
  expect(mocks.made).toHaveLength(2);
});

// * an Open that came while it was opening is that opening: it does not open the app again once it closed
test('a mini app that closed while it was opening is not opened again by the Open that came meanwhile', async() => {
  const first = open('bot-5');
  const repeat = open('bot-5');
  mocks.made[0].options.forceHide(true);
  resolveTitles();
  await Promise.all([first, repeat]);

  expect(mocks.made).toHaveLength(1);
});

// * the second Open does not ask for a link of its own: one that came after the first page was up, and after another app
// * was opened, would bring the first one back over it
test('a mini app opened again while its link is asked for is launched once', async() => {
  const link = deferredPromise<void>();
  const launch = vi.fn(mount('bot-11', link));
  const first = launchOnce('bot-11', launch);
  const repeat = launchOnce('bot-11', launch);
  expect(launch).toHaveBeenCalledTimes(1); // * its link is asked for once
  link.resolve();
  await vi.waitFor(() => expect(mocks.made).toHaveLength(1));
  resolveTitles();
  await Promise.all([first, repeat]);
  expect(mocks.made).toHaveLength(1);
  expect(mocks.made[0].body.isConnected).toBe(true); // * its page is up
});

test('a mini app closed on its way opens anew when opened after that', async() => {
  const first = open('bot-12');
  await vi.waitFor(() => expect(mocks.made).toHaveLength(1));
  mocks.made[0].options.forceHide(true);
  const again = open('bot-12');
  await vi.waitFor(() => expect(mocks.made).toHaveLength(2));
  resolveTitles();
  await Promise.all([first, again]);

  // * the closed one never gets a page; the one opened after the close does
  expect(mocks.made.map(({body}) => body.isConnected)).toEqual([false, true]);
});

test('a mini app that failed to open opens when it is opened again', async() => {
  const first = open('bot-10');
  mocks.made[0].title.reject(new Error('no title'));
  await first.catch(noop);
  void open('bot-10');

  expect(mocks.made).toHaveLength(2);
});

// * the browser closed with its last app is still fading out: what is opened then opens anew, not the departing page
test('a mini app opened again while the browser closes with it opens anew', async() => {
  const first = open('bot-14');
  resolveTitles();
  await first;
  browser.closeInAppBrowser();

  void open('bot-14');
  expect(mocks.made).toHaveLength(2);
});
