import {afterEach, describe, expect, test, vi} from 'vitest';
import confirmOpenUrl from '@components/popups/confirmOpenUrl';

const mocks = vi.hoisted(() => ({showPeerPopup: vi.fn()}));
vi.mock('@components/popups/peer', () => ({default: mocks.showPeerPopup}));

/** What the question before a link shows for `href`, and the press of its Open. */
function ask(href: string) {
  const anchor = document.createElement('a');
  anchor.href = href;
  confirmOpenUrl(anchor);
  expect(mocks.showPeerPopup).toHaveBeenCalledTimes(1);
  const [, options] = mocks.showPeerPopup.mock.calls[0];
  const [address] = options.descriptionLangArgs as [HTMLElement];
  return {
    address,
    text: address.textContent,
    host: address.querySelector('b')?.textContent,
    options,
    open: () => options.buttons[0].callback()
  };
}

// * the characters that reorder or hide text around them
const BIDI_OR_INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\p{Cc}]/u;

describe('the question before a link opens', () => {
  afterEach(() => {
    mocks.showPeerPopup.mockClear();
    vi.restoreAllMocks();
  });

  test.each([
    'https://example.com/path?a=1#b',
    'https://login:password@example.com/',
    'tg://passport?bot_id=1',
    'https://example.com/' + 'a'.repeat(1000)
  ])('writes out an ordinary address whole: %s', (href) => {
    expect(ask(href).text).toBe(href);
  });

  test('writes the address as text, so that a press on it opens nothing', () => {
    const {address} = ask('https://example.com/');
    expect(address).not.toBeInstanceOf(HTMLAnchorElement);
    expect(address.querySelector('a')).toBeNull();
  });

  test('shows the host the link goes to, however much a login in front of it says', () => {
    const {text, host} = ask('https://telegram.org:' + 'AUTHENTICATION-'.repeat(50) + '@attacker.example/?to=https://telegram.org/');
    // * within the first lines of the question, where it is in sight as the question comes up
    expect(text.indexOf('attacker.example')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('attacker.example')).toBeLessThan(100);
    expect(host).toBe('attacker.example');
  });

  test('shows the host the link goes to behind a long password with no login', () => {
    const {text, host} = ask('https://:' + 'A'.repeat(1100) + '@attacker.example/');
    expect(text.indexOf('attacker.example')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('attacker.example')).toBeLessThan(100);
    expect(host).toBe('attacker.example');
  });

  // * `href` keeps a bare `?` or `#` at its end, which `search` and `hash` leave out
  test.each(['?', '#', '?#'])('shows the host of a long address that ends in a bare %s', (end) => {
    const {text, host} = ask('https://telegram.org:' + 'A'.repeat(1100) + '@attacker.example/' + end);
    expect(text.indexOf('attacker.example')).toBeGreaterThanOrEqual(0);
    expect(text.indexOf('attacker.example')).toBeLessThan(100);
    expect(host).toBe('attacker.example');
    expect(text.endsWith('/' + end)).toBe(true);
  });

  test('cuts an address too long to read, the host kept', () => {
    // * one unbroken word: laying out hundreds of thousands of characters of it blocks the tab for tens of seconds
    const {text, host} = ask('https://stickers@free-stickers.example/' + 'AV'.repeat(200000));
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(host).toBe('free-stickers.example');
  });

  test('writes an address the browser cannot parse in printable characters', () => {
    const {text} = ask('https://telegram.org\u202egro.elpmaxe\u202c/');
    expect(text).not.toMatch(BIDI_OR_INVISIBLE);
  });

  test('Open follows the link itself, in the document while it does', () => {
    const href = 'https://user@example.com/' + 'a'.repeat(5000);
    const clicked = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function(this: HTMLAnchorElement) {
      expect(this.href).toBe(href);
      expect(this.isConnected).toBe(true);
    });
    const {address, open} = ask(href);
    document.body.append(address);
    open();
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(address.parentElement.querySelector('a')).toBeNull();
    address.remove();
  });
});
