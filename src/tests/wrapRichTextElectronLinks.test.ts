import {afterEach, describe, expect, test, vi} from 'vitest';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import withAppInFrame from '@/tests/helpers/appWindowFrame';
import {MessageEntity} from '@layer';

// wrapRichText reaches the worker proxy through langPack; none of that is needed to build a link
vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));

vi.hoisted(() => {
  class IntersectionObserverMock {
    public observe() {}
    public unobserve() {}
    public disconnect() {}
    public takeRecords(): IntersectionObserverEntry[] { return []; }
  }

  Object.defineProperty(globalThis, 'IntersectionObserver', {
    configurable: true,
    value: IntersectionObserverMock
  });

  Object.defineProperty(globalThis, 'Worker', {configurable: true, writable: true, value: class Worker {}});
  Object.defineProperty(globalThis, 'CSS', {configurable: true, value: {supports: () => true}});
});

// A URL that breaks out of a single-quoted JS string literal if it is ever interpolated into one.
const BREAKOUT_URL = 'https://example.invalid/\'+alert(document.domain)+\'';

function wrapUrlEntity(url: string) {
  const entities: MessageEntity[] = [{_: 'messageEntityUrl', offset: 0, length: url.length}];
  const fragment = wrapRichText(url, {entities, passMaskedLinks: true});
  return fragment.querySelector('a.anchor-url');
}

function wrapTextUrlEntity(text: string, url: string) {
  const entities: MessageEntity[] = [{_: 'messageEntityTextUrl', offset: 0, length: text.length, url}];
  const fragment = wrapRichText(text, {entities});
  return fragment.querySelector('a.anchor-url');
}

/** The Electron app's bridge, its opener a spy */
function stubElectronBridge() {
  const openExternal = vi.fn();
  vi.stubGlobal('electronHelpers', {openExternal});
  return openExternal;
}

/** A click on `element`, which says whether something took it from the browser */
function click(element: Element) {
  const event = new MouseEvent('click', {bubbles: true, cancelable: true});
  element.dispatchEvent(event);
  return event;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.textContent = '';
});

describe('wrapRichText external links', () => {
  test('a message cannot forge the Electron bridge by clobbering the global', () => {
    // Stage 1 of the report: LaTeX `\label{electronHelpers}` renders as an element carrying that
    // id, and a browser exposes every id on `window` — so a bare `typeof electronHelpers` sees an
    // element. jsdom does not implement those named properties, so bind the element by hand.
    vi.stubGlobal('electronHelpers', document.createElement('mtr'));

    const anchor = wrapUrlEntity(BREAKOUT_URL);
    expect(anchor.getAttribute('href')).toEqual(BREAKOUT_URL);
    expect(anchor.getAttribute('href').startsWith('javascript:')).toBe(false);
    expect(anchor.getAttribute('target')).toEqual('_blank');
  });

  test('the real Electron bridge gets the URL as data, never as markup', () => {
    const openExternal = stubElectronBridge();

    const anchor = wrapUrlEntity(BREAKOUT_URL);
    expect(anchor.getAttribute('href')).toEqual(BREAKOUT_URL);
    expect(anchor.getAttribute('href').startsWith('javascript:')).toBe(false);
    // opening happens through the bridge, so the link must not navigate the app window itself
    expect(anchor.getAttribute('target')).toBeNull();

    document.body.append(anchor);
    expect(click(anchor).defaultPrevented).toBe(true);
    expect(openExternal).toHaveBeenCalledWith(BREAKOUT_URL);
  });

  // the client moved into a Document PiP window takes its links there: a link pressed in it, or the one the question
  // before a masked link clicks in its own document as Open is pressed. A link button's hidden link is clicked in the
  // tab's document wherever the client is. Each goes to the system browser, once
  test('the real Electron bridge opens a link clicked in the window the client moved into, in the tab meanwhile, and back in the tab', () => {
    const openExternal = stubElectronBridge();
    const url = 'https://example.invalid/pip';
    const anchor = wrapUrlEntity(url);

    withAppInFrame((win) => {
      win.document.body.append(anchor);
      expect(click(anchor).defaultPrevented).toBe(true);
      expect(openExternal).toHaveBeenCalledTimes(1);
      expect(openExternal).toHaveBeenLastCalledWith(url);

      document.body.append(anchor);
      expect(click(anchor).defaultPrevented).toBe(true);
      expect(openExternal).toHaveBeenCalledTimes(2);
    });

    expect(click(anchor).defaultPrevented).toBe(true);
    expect(openExternal).toHaveBeenCalledTimes(3);
  });

  test('links open in a new tab when there is no bridge', () => {
    const anchor = wrapUrlEntity('https://example.invalid/plain');
    expect(anchor.getAttribute('href')).toEqual('https://example.invalid/plain');
    expect(anchor.getAttribute('target')).toEqual('_blank');
    expect(anchor.getAttribute('rel')).toEqual('noopener noreferrer');
  });

  test('a longer host beginning with t.me stays an external link', () => {
    vi.stubGlobal('im', vi.fn());

    const anchor = wrapUrlEntity('https://t.me.evil.com/durov');
    expect(anchor.getAttribute('href')).toEqual('https://t.me.evil.com/durov');
    expect(anchor.getAttribute('onclick')).toBeNull();
    expect(anchor.getAttribute('target')).toEqual('_blank');
    expect(anchor.getAttribute('rel')).toEqual('noopener noreferrer');
  });

  test('a concealed link on a longer host beginning with t.me keeps the external-link alert', () => {
    vi.stubGlobal('im', vi.fn());

    const anchor = wrapTextUrlEntity('t.me/durov', 'https://t.me.evil.com/durov');
    expect(anchor.getAttribute('href')).toEqual('https://t.me.evil.com/durov');
    expect(anchor.getAttribute('onclick')).toEqual('showMaskedAlert(this)');
    expect(anchor.getAttribute('target')).toEqual('_blank');
    expect(anchor.getAttribute('rel')).toEqual('noopener noreferrer');
  });

  test('an exact t.me host keeps its internal link handler', () => {
    vi.stubGlobal('im', vi.fn());

    const anchor = wrapUrlEntity('https://t.me/durov');
    expect(anchor.getAttribute('onclick')).toEqual('im(this)');
    expect(anchor.getAttribute('target')).toBeNull();
  });

  test('a link the URL parser rejects still renders as an external link', () => {
    vi.stubGlobal('im', vi.fn());

    // a port out of range parses nowhere. `wrapRichText` does not catch around `wrapUrl`, so this
    // used to throw straight out of the render and blank every message quoting such a link
    const url = 'https://t.me:99999/durov';
    let anchor: Element;
    expect(() => anchor = wrapUrlEntity(url)).not.toThrow();
    expect(anchor.getAttribute('onclick')).toBeNull();
    expect(anchor.getAttribute('target')).toEqual('_blank');
    expect(anchor.getAttribute('rel')).toEqual('noopener noreferrer');
  });
});
