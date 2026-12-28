// @vitest-environment ./src/tests/domEnv.ts
import {createEffect, type JSX} from 'solid-js';
import type {Page} from '@layer';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {plain} from '@/tests/helpers/richText';

const mocks = vi.hoisted(() => ({
  anchors: [] as (string | undefined)[],
  getWebPage: vi.fn(async(): Promise<unknown> => undefined)
}));

// * the article itself: ready at once, it tells where it is asked to scroll
vi.mock('@components/instantView', () => ({
  InstantView: (props: {anchor?: string, onReady?: () => void}): HTMLElement => {
    createEffect(() => void mocks.anchors.push(props.anchor));
    props.onReady?.();
    return document.createElement('div');
  }
}));

// * the package comes with a Solid of its own, the server one under Node, which follows no changes: a closed browser would stay
vi.mock('@solid-primitives/refs', async() => {
  const {children} = await import('solid-js');
  const resolveElements = (fn: () => JSX.Element) => {
    const resolved = children(fn);
    return {toArray: () => resolved.toArray().filter((child): child is Element => child instanceof Element)};
  };
  const resolveFirst = (fn: () => JSX.Element) => {
    const {toArray} = resolveElements(fn);
    return () => toArray()[0];
  };
  return {resolveElements, resolveFirst};
});

// * where the browser can be minimized
vi.mock('@environment/touchSupport', () => ({default: false}));

// * a tab's title is measured on a canvas, which jsdom has not
vi.mock('@helpers/canvas/getTextWidth', () => ({default: () => 100}));

// * the import graph's worker bootstrap: nothing here talks to a worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let browser: typeof import('@components/browser');

beforeAll(async() => {
  stubBrowserGlobals();
  const {setAppSettingsSilent} = await import('@stores/appSettings');
  setAppSettingsSilent({instantView: {scale: 1}} as any);
  const {default: rootScope} = await import('@lib/rootScope');
  rootScope.managers = {appWebPagesManager: {getWebPage: mocks.getWebPage}} as any;
  browser = await import('@components/browser');
}, 60_000);

const getTabTitles = () => Array.from(
  document.querySelectorAll('[data-page-id]'),
  (tab) => tab.querySelector('button')!.getAttribute('aria-label')
);

afterEach(async() => {
  browser.closeInAppBrowser();
  await vi.waitFor(() => expect(getTabTitles()).toEqual([]));
  mocks.anchors.length = 0;
  mocks.getWebPage.mockReset().mockResolvedValue(undefined);
});

const makeArticle = (url: string, title: string): Page => ({
  _: 'page',
  pFlags: {},
  url,
  blocks: [{_: 'pageBlockTitle', text: plain(title)}],
  photos: [],
  documents: [],
  views: 1
});

const open = (cachedPage: Page | string) => browser.openInstantViewInAppBrowser({
  cachedPage,
  HotReloadGuardProvider: ((props: {children: any}) => props.children) as any
});

const openFirst = async(url: string) => {
  open(makeArticle(url, 'First'));
  await vi.waitFor(() => expect(getTabTitles()).toEqual(['First']));
};

const URL_1 = 'https://example.com/news.php?id=5';
const URL_2 = 'https://example.com/news.php?id=6';

test('an article opened again from its message brings its minimized tab back where it was read to', async() => {
  await openFirst(URL_1);
  document.querySelector<HTMLElement>('[data-browser-collapse]')!.click();
  expect(browser.isInAppBrowserShown()).toBe(false);
  const asked = mocks.anchors.length;

  open(makeArticle(URL_1, 'First'));
  expect(getTabTitles()).toEqual(['First']);
  expect(browser.isInAppBrowserShown()).toBe(true);
  expect(mocks.anchors).toHaveLength(asked);
});

test('a link to an article of the same path and another query opens that article', async() => {
  mocks.getWebPage.mockResolvedValue({_: 'webPage', id: 2, cached_page: makeArticle(URL_2, 'Second')});
  await openFirst(URL_1);

  open(URL_2);
  await vi.waitFor(() => expect(getTabTitles()).toEqual(['First', 'Second']));
  expect(mocks.getWebPage).toHaveBeenCalledWith(URL_2);
});

test('a link to an open article goes to its place in the tab it has, whichever is shown', async() => {
  await openFirst(URL_1);
  open(makeArticle(URL_2, 'Second'));
  await vi.waitFor(() => expect(getTabTitles()).toEqual(['First', 'Second']));

  open(URL_1 + '#part');
  expect(getTabTitles()).toEqual(['First', 'Second']);
  expect(mocks.anchors[mocks.anchors.length - 1]).toBe('#part');
  expect(mocks.getWebPage).not.toHaveBeenCalled();
});

test('an article that failed to load is loaded anew when it is opened again', async() => {
  await openFirst(URL_1);

  open(URL_2);
  await vi.waitFor(() => expect(getTabTitles()).toEqual(['First', 'Instant View']));
  open(URL_2);
  expect(mocks.getWebPage).toHaveBeenCalledTimes(2);
});

test('an article whose part was shown and whose whole did not come is loaded anew too', async() => {
  await openFirst(URL_1);
  const part = makeArticle(URL_2, 'Second');
  part.pFlags.part = true;

  open(part);
  await vi.waitFor(() => expect(mocks.getWebPage).toHaveBeenCalledOnce());
  await new Promise((resolve) => setTimeout(resolve));
  open(part);
  expect(mocks.getWebPage).toHaveBeenCalledTimes(2);
});

test('two Markdown files, which have no address, are two tabs', async() => {
  await openFirst('');
  open(makeArticle('', 'Second'));
  await vi.waitFor(() => expect(getTabTitles()).toEqual(['First', 'Second']));
});
