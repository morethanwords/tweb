// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, describe, expect, test, vi} from 'vitest';
import {makeTextUrlProbeBlock, renderTextUrlVerdict} from '@/tests/helpers/richLinkProbe';
import wrapUrl from '@lib/richTextProcessor/wrapUrl';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('wrapUrl contact links', () => {
  test('hands a contact link to its own handler', () => {
    vi.stubGlobal('contact', vi.fn());
    vi.stubGlobal('tg_contact', vi.fn());
    expect(wrapUrl('https://t.me/contact/AbCdEf?free=xyz').onclick).toBe('contact');
    expect(wrapUrl('tg://contact?token=AbCdEf&free=xyz').onclick).toBe('tg_contact');
  });
});

describe('wrapUrl Instant View links', () => {
  test.each([
    'https://a.example/r?to=https%3A%2F%2Fb.example%2F%3Fx%3D1%26y%3D2&z=100%25',
    'https://a.example/50%'
  ])('opens %s as it was written', (url) => {
    vi.stubGlobal('tg_iv', vi.fn());
    const wrapped = wrapUrl('tg://iv?url=' + encodeURIComponent(url), true);
    expect(wrapped.url).toBe(url);
    expect(wrapped.onclick).toBe('tg_iv');
  });
});

describe('wrapUrl Telegram links', () => {
  test.each([
    'https://t.me/durov',
    'https://telegram.me/durov',
    'https://durov.t.me/',
    'https://web.t.me/durov',
    'https://T.ME:443/durov?start=source#fragment',
    'https://t.me:8443/durov'
  ])('keeps the internal handler for the Telegram host %s', (url) => {
    vi.stubGlobal('im', vi.fn());
    expect(wrapUrl(url).onclick).toBe('im');
  });

  test.each([
    't.me.evil.com/durov',
    'https://t.me.evil.com/durov',
    'https://telegram.me.evil.com/durov',
    'https://durov.t.me.evil.com/',
    'https://t.me@evil.com/durov',
    'https://user@t.me/durov',
    'ftp://t.me/durov'
  ])('does not assign an internal handler to the untrusted URL %s', (url) => {
    vi.stubGlobal('im', vi.fn());
    expect(wrapUrl(url).onclick).toBeUndefined();
  });

  test('resolves the host a subdomain spells before deciding what the path means', () => {
    vi.stubGlobal('im', vi.fn());
    vi.stubGlobal('joinchat', vi.fn());

    expect(wrapUrl('https://k.t.me/+AbCdEf').onclick).toBe('joinchat');
    expect(wrapUrl('https://durov.t.me/+AbCdEf').onclick).toBe('im');
  });

  test.each([
    'https://telesco.pe/durov/123'
  ])('keeps the internal handler for the media mirror %s', (url) => {
    vi.stubGlobal('im', vi.fn());
    expect(wrapUrl(url).onclick).toBe('im');
  });

  test.each([
    'https://telesco.pe.evil.com/durov/123',
    'https://telesco.pe@evil.com/durov/123',
    'https://evil.com/telesco.pe/durov/123'
  ])('does not assign an internal handler to the media-mirror lookalike %s', (url) => {
    vi.stubGlobal('im', vi.fn());
    expect(wrapUrl(url).onclick).toBeUndefined();
  });

  test('does not treat tg: inside an external URL as a tg protocol link', () => {
    vi.stubGlobal('tg_resolve', vi.fn());
    expect(wrapUrl('https://evil.com/tg:resolve?domain=durov').onclick).toBeUndefined();
  });

  test('hands back a URL the parser rejects instead of throwing', () => {
    vi.stubGlobal('im', vi.fn());

    const url = 'https://t.me:99999/durov';
    expect(() => wrapUrl(url)).not.toThrow();
    expect(wrapUrl(url)).toEqual({url, onclick: undefined});
  });

  test('sends a contact token link to its own handler, not to a username', () => {
    vi.stubGlobal('im', vi.fn());
    vi.stubGlobal('contact', vi.fn());
    vi.stubGlobal('tg_contact', vi.fn());

    expect(wrapUrl('https://t.me/contact/AbC123_-').onclick).toBe('contact');
    expect(wrapUrl('tg://contact?token=AbC123').onclick).toBe('tg_contact');
    expect(wrapUrl('https://t.me/contact').onclick).toBe('im');
  });

  test('sends a bot invite link to its own handler, not to a username', () => {
    vi.stubGlobal('im', vi.fn());
    vi.stubGlobal('botinvite', vi.fn());
    vi.stubGlobal('tg_botinvite', vi.fn());

    expect(wrapUrl('https://t.me/botinvite/some_bot').onclick).toBe('botinvite');
    expect(wrapUrl('tg://botinvite?username=some_bot').onclick).toBe('tg_botinvite');
    expect(wrapUrl('https://t.me/botinvite').onclick).toBe('im');
  });

  const SECTIONS = ['m', 'addlist', 'botinvite', 'joinchat', 'addstickers', 'addemoji', 'call', 'invoice', 'nft', 'addstyle', 'contact', 'share', 'boost'];

  test.each([
    ['https://t.me/AddStickers/CatsPack', 'addstickers'],
    ['https://t.me/ADDEMOJI/CatsPack', 'addemoji'],
    ['https://t.me/JoinChat/AbCdEf', 'joinchat'],
    ['https://t.me/AddList/AbCdEf', 'addlist'],
    ['https://t.me/M/AbCdEf', 'm'],
    ['https://t.me/Share/url?url=https://example.com/Path', 'share'],
    ['https://t.me/share/?url=https://example.com/Path', 'share'],
    ['https://t.me/Boost/durov', 'boost'],
    ['https://t.me/nft/PlushPepe-1', 'nft']
  ])('reads the section of %s in any case and leaves the address as it is', (url, handler) => {
    ['im', ...SECTIONS].forEach((name) => vi.stubGlobal(name, vi.fn()));

    expect(wrapUrl(url)).toEqual({url, onclick: handler});
  });

  test.each([
    'https://t.me/Contact',
    'https://t.me/AddList/',
    'https://t.me/ContactMe/5'
  ])('keeps %s the link of a username', (url) => {
    ['im', ...SECTIONS].forEach((name) => vi.stubGlobal(name, vi.fn()));

    expect(wrapUrl(url).onclick).toBe('im');
  });
});

describe('wrapUrl t.me links with no screen here', () => {
  test.each([
    'https://t.me/iv?url=https%3A%2F%2Fexample.com%2Fpost&rhash=0123456789abcd',
    'https://t.me/iv/?url=https%3A%2F%2Fexample.com%2Fpost&rhash=0123456789abcd',
    'https://t.me/bg/Ab_-Cd?mode=blur',
    'https://t.me/bg/ffffff-000000?rotation=45',
    'https://t.me/addtheme/night',
    'https://t.me/setlanguage/pirate',
    'https://t.me/login/12345',
    'https://t.me/auction/gift',
    'https://t.me/newbot/manager_bot?name=Bot',
    'https://k.t.me/addtheme/night'
  ])('leaves %s to its page, not to a username', (url) => {
    vi.stubGlobal('im', vi.fn());
    expect(wrapUrl(url)).toEqual({url, onclick: undefined});
  });

  test.each([
    'https://t.me/auction',
    'https://t.me/auction/?start=x',
    'https://t.me/login?start=x',
    'https://t.me/bgbot/app',
    'https://t.me/ivan?start=x',
    'https://login.t.me/12345'
  ])('still reads %s as a username', (url) => {
    vi.stubGlobal('im', vi.fn());
    expect(wrapUrl(url).onclick).toBe('im');
  });
});

describe('wrapUrl unknown tg:// links', () => {
  test('hands a tg:// link no handler knows to the server-asking one', () => {
    vi.stubGlobal('unknownDeepLink', vi.fn());
    vi.stubGlobal('tg_resolve', vi.fn());

    expect(wrapUrl('tg://nothing_like_it?x=1').onclick).toBe('unknownDeepLink');
    expect(wrapUrl('tg://nothing/like/it').onclick).toBe('unknownDeepLink');
    expect(wrapUrl('tg://resolve?domain=durov').onclick).toBe('tg_resolve');
  });

  test('leaves a link plain where nothing asks the server', () => {
    expect(wrapUrl('tg://nothing_like_it').onclick).toBeUndefined();
  });

  test('keeps an unsafe Instant View link plain, and a web link without a handler too', () => {
    vi.stubGlobal('unknownDeepLink', vi.fn());
    vi.stubGlobal('tg_iv', vi.fn());

    expect(wrapUrl('tg://iv?url=' + encodeURIComponent('https://example.com/')).onclick).toBeUndefined();
    expect(wrapUrl('https://t.me/call/abc').onclick).toBeUndefined();
  });
});

describe('wrapUrl handlers are the app\'s own', () => {
  const shown: string[] = [];
  // * what a browser's window shows of the document by name - an element of that id, a frame, a form - lives
  // * on its prototype chain (jsdom has none of it), never on the window itself
  const showByName = (name: string, value: any) => {
    Object.defineProperty(Object.getPrototypeOf(window), name, {value, configurable: true});
    shown.push(name);
  };
  afterEach(() => {
    shown.splice(0).forEach((name) => delete Object.getPrototypeOf(window)[name]);
  });

  test.each([
    ['tg://x=alert(1)', 'tg_x=alert(1)'],
    ['tg:x=alert(document.domain)', 'tg_x=alert(document.domain)'],
    ['tg://a=fetch(1)//b', 'tg_a=fetch(1)']
  ])('never takes an element named as %s spells for its handler', (url, name) => {
    showByName(name, document.createElement('span'));
    expect(wrapUrl(url).onclick).toBeUndefined();

    vi.stubGlobal('unknownDeepLink', vi.fn());
    expect(wrapUrl(url).onclick).toBe('unknownDeepLink');
  });

  test('takes a handler only as a function set on the window itself', () => {
    showByName('tg_resolve', () => {});
    expect(wrapUrl('tg://resolve?domain=durov').onclick).toBeUndefined();

    vi.stubGlobal('tg_resolve', {});
    expect(wrapUrl('tg://resolve?domain=durov').onclick).toBeUndefined();
  });

  test('keeps t.me/sendgrams a username link with only an element of that id there', () => {
    vi.stubGlobal('im', vi.fn());
    showByName('sendgrams', document.createElement('span'));
    expect(wrapUrl('https://t.me/sendgrams?to=@durov&amount=1').onclick).toBe('im');
  });

  // * the name is spelled into an inline onclick: `tg_ton-connect(this)` subtracts, and throws on click
  test('never takes a function the inline code cannot call by its name', () => {
    vi.stubGlobal('unknownDeepLink', vi.fn());
    vi.stubGlobal('tg_ton-connect', vi.fn());
    vi.stubGlobal('tg_a.b', vi.fn());
    expect(wrapUrl('tg://ton-connect?v=2').onclick).toBe('unknownDeepLink');
    expect(wrapUrl('tg://a.b?x=1').onclick).toBe('unknownDeepLink');
  });

  test('asks no element named unknownDeepLink about a tg:// link', () => {
    showByName('unknownDeepLink', document.createElement('span'));
    expect(wrapUrl('tg://nothing_like_it?x=1').onclick).toBeUndefined();
  });
});

describe('wrapUrl wallet links', () => {
  test('sends t.me/sendgrams to the wallet and leaves the other one-segment links alone', () => {
    vi.stubGlobal('im', vi.fn());
    vi.stubGlobal('sendgrams', vi.fn());
    vi.stubGlobal('share', vi.fn());
    vi.stubGlobal('boost', vi.fn());
    expect(wrapUrl('https://t.me/sendgrams?to=@durov&amount=1').onclick).toBe('sendgrams');
    expect(wrapUrl('https://t.me/sendgrams/?to=@durov').onclick).toBe('sendgrams');
    expect(wrapUrl('https://t.me/SendGrams?to=@durov').onclick).toBe('sendgrams');
    expect(wrapUrl('https://t.me/sendgrams/x?to=@durov').onclick).not.toBe('sendgrams');
    expect(wrapUrl('https://t.me/share?url=https://x').onclick).toBe('im');
    expect(wrapUrl('https://t.me/boost?c=123').onclick).toBe('im');
    expect(wrapUrl('https://t.me/share/url?url=https://x').onclick).toBe('share');
  });

  test('keeps t.me/sendgrams a username link while the wallet has no handler, as before its release', () => {
    vi.stubGlobal('im', vi.fn());
    expect(wrapUrl('https://t.me/sendgrams?to=@durov&amount=1').onclick).toBe('im');
  });

  test('sends ton://transfer to the wallet', () => {
    vi.stubGlobal('ton_transfer', vi.fn());
    expect(wrapUrl('ton://transfer/UQA8RRt6mUoTcShtSDlxDvF1SX6Femu9dMCB-ZTK3uQ-aU_k?amount=1').onclick).toBe('ton_transfer');
  });
});

describe('wrapUrl iv branch re-validates the decoded URL', () => {
  const renderVerdict = (url: string, webpageId: string | number) => (
    renderTextUrlVerdict(makeTextUrlProbeBlock(url, webpageId))
  );

  test('a safe textUrl carrying javascript: never reaches href', () => {
    const verdict = renderVerdict('javascript:alert(document.domain)', '1');
    expect(verdict.safe).toBe(true);
    expect(verdict.href.startsWith('javascript:')).toBe(false);
  });

  test('a legitimate IV link is untouched', () => {
    const verdict = renderVerdict('https://telegram.org/blog', '1');
    expect(verdict.safe).toBe(true);
    expect(verdict.href).toBe('https://telegram.org/blog');
  });

  test('webpage_id 0 keeps the link out of the iv branch entirely', () => {
    const verdict = renderVerdict('javascript:alert(document.domain)', 0);
    expect(verdict.safe).toBe(false);
    expect(verdict.href.startsWith('javascript:')).toBe(false);
  });

  test('a stringified "0" webpage_id is not mistaken for a real webpage', () => {
    const verdict = renderVerdict('javascript:alert(document.domain)', '0');
    expect(verdict.safe).toBe(false);
    expect(verdict.href.startsWith('javascript:')).toBe(false);
  });
});
