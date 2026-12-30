// @vitest-environment ./src/tests/domEnv.ts
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferredPromise from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import {setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import rootScope from '@lib/rootScope';
import {applyCachedLangPack} from '@/tests/helpers/localLangPack';

const mocks = vi.hoisted(() => ({
  made: [] as {options: any, title: ReturnType<typeof import('@helpers/cancellablePromise').default<string>>, body: HTMLElement}[],
  pressedBack: vi.fn()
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

    public body = document.createElement('div');
    public isConfirmationNeededOnClose = () => false;
    public onBackClick = mocks.pressedBack;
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

vi.mock('@components/avatarNew', () => import('@/tests/mocks/avatarNew'));

// * a tab's title is measured on a canvas, which jsdom has not
vi.mock('@helpers/canvas/getTextWidth', () => ({default: (text: string) => text.length * 10}));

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
const mount = (cacheKey: string, link?: Promise<unknown>) => (release: () => void) => {
  const page = () => browser.openWebAppInAppBrowser({cacheKey, onClosing: release} as any);
  return link ? link.then(page) : page();
};
const open = (cacheKey: string) => launchOnce(cacheKey, mount(cacheKey));
const resolveTitles = () => mocks.made.forEach(({options, title}) => title.resolve(options.cacheKey));

test('a mini app opened again while it is opening is not opened twice, and shows its one page once it has it', async() => {
  const first = open('bot-6');
  const second = open('bot-6');
  expect(mocks.made).toHaveLength(1);
  resolveTitles();
  await Promise.all([first, second]);

  expect(mocks.made).toHaveLength(1);
  expect(document.querySelectorAll('[aria-label="bot-6"]')).toHaveLength(1);
});

test('a mini app opened twice does not take the place of another opened after it', async() => {
  const first = open('bot-7');
  const repeat = open('bot-7');
  const other = open('bot-8');
  resolveTitles();
  await Promise.all([first, repeat, other]);
  const [a, b] = ['bot-7', 'bot-8'].map((cacheKey) => mocks.made.find(({options}) => options.cacheKey === cacheKey));

  const shown = (body: HTMLElement) => !body.parentElement!.classList.contains('hide');
  expect([shown(a!.body), shown(b!.body)]).toEqual([false, true]);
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

test('a mini app that closed while it was opening is not opened again by the Open that came meanwhile', async() => {
  const first = open('bot-5');
  const repeat = open('bot-5');
  mocks.made[0].options.forceHide(true);
  resolveTitles();
  await Promise.all([first, repeat]);

  expect(mocks.made).toHaveLength(1);
});

test('a mini app opened again while its link is asked for is launched once', async() => {
  const link = deferredPromise<void>();
  const launch = vi.fn(mount('bot-11', link));
  const first = launchOnce('bot-11', launch);
  const repeat = launchOnce('bot-11', launch);
  expect(launch).toHaveBeenCalledTimes(1);
  link.resolve();
  await vi.waitFor(() => expect(mocks.made).toHaveLength(1));
  resolveTitles();
  await Promise.all([first, repeat]);
  expect(mocks.made).toHaveLength(1);
  expect(mocks.made[0].body.isConnected).toBe(true);
});

test('a mini app closed on its way opens anew when opened after that', async() => {
  const first = open('bot-12');
  await vi.waitFor(() => expect(mocks.made).toHaveLength(1));
  mocks.made[0].options.forceHide(true);
  const again = open('bot-12');
  await vi.waitFor(() => expect(mocks.made).toHaveLength(2));
  resolveTitles();
  await Promise.all([first, again]);

  expect(mocks.made.map(({body}) => body.isConnected)).toEqual([false, true]);
});

test('a mini app that failed to open opens when it is opened again', async() => {
  const first = open('bot-10');
  mocks.made[0].title.reject(new Error('no title'));
  await first.catch(noop);
  void open('bot-10');

  expect(mocks.made).toHaveLength(2);
});

test('a mini app opened again while the browser closes with it opens anew', async() => {
  const first = open('bot-14');
  resolveTitles();
  await first;
  browser.closeInAppBrowser();

  void open('bot-14');
  expect(mocks.made).toHaveLength(2);
});

describe('the catalogue of mini apps', () => {
  const previousManagers = rootScope.managers;

  beforeEach(() => {
    browser.closeInAppBrowser();
    mocks.pressedBack.mockClear();
    const never = () => new Promise(noop);
    rootScope.managers = {
      appUsersManager: {getTopPeers: never},
      appAttachMenuBotsManager: {getPopularAppBots: never}
    } as any;
  });

  afterEach(() => {
    browser.closeInAppBrowser();
    rootScope.managers = previousManagers;
  });

  const openApp = async(cacheKey: string) => {
    const opening = open(cacheKey);
    resolveTitles();
    await opening;
  };

  test('the open catalogue tab, its menu and the plus follow the language', async() => {
    const title = 'Открыть приложение';
    await applyCachedLangPack('ru', {'MiniApps.OpenApp': title});
    await browser.openCatalogueInAppBrowser();
    const tab = [...document.querySelectorAll<HTMLElement>('[data-page-id]')].pop()!;
    const checkTitle = (label: string) => {
      expect.soft(tab.textContent).toContain(label);
      expect.soft(tab.querySelector('button')?.getAttribute('aria-label')).toBe(label);
      expect.soft(tab.nextElementSibling?.getAttribute('aria-label')).toBe(label);
    };
    checkTitle(title);
    const width = tab.style.getPropertyValue('--text-width');
    expect(width).toBeTruthy();

    const arabic = 'فتح التطبيق';
    await applyCachedLangPack('ar', {'MiniApps.OpenApp': arabic});
    checkTitle(arabic);
    expect(tab.style.getPropertyValue('--text-width')).not.toBe(width);

    await openApp('bot-21');
    await applyCachedLangPack('en', {'MiniApps.OpenApp': 'Open App'});
    expect(tab.textContent).toContain('bot-21');
    expect(tab.querySelector('button')?.getAttribute('aria-label')).toBe('bot-21');
    expect(tab.nextElementSibling?.getAttribute('aria-label')).toBe('Open App');
  });

  test('an app opened from it gets the Back button it asks for', async() => {
    await browser.openCatalogueInAppBrowser();
    await openApp('bot-20');
    const [{options, body}] = mocks.made;
    const back = () => document.querySelector('.animated-close-icon.state-back');
    expect(back()).toBeNull();

    options.onBackStatus(true);
    expect(back()).not.toBeNull();
    back()!.closest('button')!.click();
    expect(mocks.pressedBack).toHaveBeenCalledTimes(1);
    expect(body.isConnected).toBe(true);

    options.onBackStatus(false);
    expect(back()).toBeNull();
  });
});
