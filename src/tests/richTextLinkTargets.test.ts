// @vitest-environment ./src/tests/domEnv.ts
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import type {MessageEntity, RichText} from '@layer';
import {concat, emoji, linkButton, plain} from '@/tests/helpers/richText';
import replaceNonNumber from '@helpers/string/replaceNonNumber';

// wrapRichText reaches the worker proxy through langPack; none of that is needed to build a link
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
// what is drawn of a custom emoji needs its sticker; the link around it only needs to know it is there
vi.mock('@environment/customEmojiSupport', () => ({default: false}));
vi.mock('@helpers/date/formatFormattedDate', () => ({default: () => 'Monday'}));
vi.mock('@helpers/date/formatRelativeTime', () => ({default: () => ({key: 'Ago', args: [] as unknown[], updateInterval: 60e3})}));

let wrapRichText: typeof import('@lib/richTextProcessor/wrapRichText').default;
let wrapTelegramRichText: typeof import('@lib/richTextProcessor/wrapTelegramRichText').default;
let filterDisabledEntities: typeof import('@lib/richTextProcessor/filterDisabledEntities').default;
let MESSAGE_LINK_ENTITY_TYPES: ReadonlySet<MessageEntity['_']>;
let mergeEntities: typeof import('@lib/richTextProcessor/mergeEntities').default;
let parseEntities: typeof import('@lib/richTextProcessor/parseEntities').default;

beforeAll(async() => {
  stubBrowserGlobals();
  wrapRichText = (await import('@lib/richTextProcessor/wrapRichText')).default;
  wrapTelegramRichText = (await import('@lib/richTextProcessor/wrapTelegramRichText')).default;
  const filter = await import('@lib/richTextProcessor/filterDisabledEntities');
  filterDisabledEntities = filter.default;
  MESSAGE_LINK_ENTITY_TYPES = filter.MESSAGE_LINK_ENTITY_TYPES;
  mergeEntities = (await import('@lib/richTextProcessor/mergeEntities')).default;
  parseEntities = (await import('@lib/richTextProcessor/parseEntities')).default;
});


function draw(richText: RichText) {
  const {text, entities} = wrapTelegramRichText(richText);
  const container = document.createElement('div');
  container.append(wrapRichText(text, {entities, passEntities: {messageEntityBotCommand: true}}));
  return container;
}

const linkIn = (container: ParentNode) => {
  const link = container.querySelector<HTMLAnchorElement>('a.anchor-url');
  expect(link).not.toBeNull();
  return link!;
};
const drawLink = (richText: RichText) => linkIn(draw(richText));

const asks = (link: Element) => link.getAttribute('onclick') === 'showMaskedAlert(this)';
const phone = (text: RichText | string, number: string) => {
  const link = draw({_: 'textPhone', text: typeof text === 'string' ? plain(text) : text, phone: number}).querySelector('a.phone-url');
  expect(link).not.toBeNull();
  return link!;
};
const email = (text: string, address = text) => {
  const link = draw({_: 'textEmail', text: plain(text), email: address}).querySelector('a');
  expect(link).not.toBeNull();
  return link!;
};

describe('links found in plain text', () => {
  test.each(['anna+work@example.com', 'anna_smith@example.com', 'a.b-c+work@example.com'])('keeps the whole mailbox %s', (address) => {
    const link = wrapRichText('Email: ' + address).querySelector('a');
    expect([link?.textContent, link?.href]).toEqual([address, 'mailto:' + address]);
  });

  test.each([
    'https://anna+work@example.com/path',
    'https://anna..smith@example.com/path',
    'https://duckduckgo.com?q=telegram',
    'http://test.com#a',
    'https://example.com:8080?x=1&y=2',
    'https://example.com/' + 'a'.repeat(300) + '/file',
    'https://example.com?q=' + 'a'.repeat(300) + '&page=2',
    'https://example.com#' + 'a'.repeat(300)
  ])('links the whole URL %s', (url) => {
    const link = linkIn(wrapRichText('See (' + url + ').'));
    expect([link.textContent, link.href]).toEqual([url, new URL(url).href]);
  });

  test('keeps balanced brackets in the address and punctuation around it in the text', () => {
    const text = '«https://example.com?q=(abc)» (example.com#news!) example.com?q=1? [example.com?x[]=2]';
    const links = wrapRichText(text).querySelectorAll('a');
    expect(Array.from(links, (link) => link.textContent)).toEqual([
      'https://example.com?q=(abc)', 'example.com#news', 'example.com?q=1', 'example.com?x[]=2'
    ]);
  });

  test('leaves a question mark, an empty fragment and a separate hashtag outside the link', () => {
    const text = 'example.com? example.com# (example.com?) (example.com#) example.com #news';
    const links = wrapRichText(text).querySelectorAll('a');
    expect(Array.from(links, (link) => link.textContent)).toEqual([
      'example.com', 'example.com', 'example.com', 'example.com', 'example.com', '#news'
    ]);
  });

  test('keeps a mailbox clickable as email next to punctuation', () => {
    const links = wrapRichText('Email (anna+work@example.com?) ...anna.smith@example.com').querySelectorAll('a');
    expect(Array.from(links, (link) => link.href)).toEqual(['mailto:anna+work@example.com', 'mailto:anna.smith@example.com']);
  });

  test.each([
    ['Contact me...', 'anna@example.com'],
    ['mail..', 'anna.smith@example.com'],
    ['Почта...', 'anna@example.com']
  ])('leaves a word and the dots after it outside the mailbox: %s%s', (before, address) => {
    const links = wrapRichText(before + address).querySelectorAll('a');
    expect(Array.from(links, (link) => [link.textContent, link.href])).toEqual([[address, 'mailto:' + address]]);
  });

  test('keeps the whole login of a site with two dots in it', () => {
    const url = 'anna..smith@example.com:8080/files';
    expect(linkIn(wrapRichText('See ' + url)).textContent).toBe(url);
  });
});

describe('a link whose text is not all drawn as itself', () => {
  test('a URL ending in a custom emoji asks, and says where it goes', () => {
    const link = drawLink({_: 'textAutoUrl', text: concat(plain('https://telegram.org'), emoji('.evil.example/login'))});
    expect(link.getAttribute('href')).toBe('https://telegram.org.evil.example/login');
    expect(asks(link)).toBe(true);

    expect(asks(drawLink({_: 'textAutoUrl', text: plain('https://telegram.org')}))).toBe(false);
  });

  test('a text link to its own text asks when part of that text is an emoji or a spoiler', () => {
    const url = 'https://telegram.org.evil.example/login';
    const withEmoji = concat(plain('https://telegram.org'), emoji('.evil.example/login'));
    const withSpoiler = concat(plain('https://telegram.org'), {_: 'textSpoiler', text: plain('.evil.example/login')});
    expect(asks(drawLink({_: 'textUrl', text: withEmoji, url, webpage_id: '0'}))).toBe(true);
    expect(asks(drawLink({_: 'textUrl', text: withSpoiler, url, webpage_id: '0'}))).toBe(true);
    expect(asks(drawLink({_: 'textUrl', text: plain(url), url, webpage_id: '0'}))).toBe(false);
  });

  test('a link asks when part of its text is a button\'s label, and a link button labelled with its address does not', () => {
    const url = 'https://telegram.org.evil.example/';
    const withButton = concat(plain('https://telegram.org'), {
      _: 'textButton',
      text: plain('.evil.example/'),
      type: {_: 'inlineButtonTypeCopy', copy_text: '-'}
    });
    expect(asks(drawLink({_: 'textUrl', text: withButton, url, webpage_id: '0'}))).toBe(true);
    expect(asks(drawLink({_: 'textAutoUrl', text: withButton}))).toBe(true);

    const link = drawLink(linkButton(url));
    expect(link.getAttribute('href')).toBe(url);
    expect(asks(link)).toBe(false);
  });

  test('a username or a bot command partly drawn as an emoji is no link', () => {
    expect(draw({_: 'textMention', text: concat(plain('@durov'), emoji('_fake'))}).querySelector('a')).toBeNull();
    expect(draw({_: 'textMention', text: plain('@durov')}).querySelector('a.mention')).not.toBeNull();
    expect(draw({_: 'textBotCommand', text: concat(plain('/start'), emoji('_evil'))}).querySelector('a')).toBeNull();
    expect(draw({_: 'textBotCommand', text: plain('/start')}).querySelector('a')).not.toBeNull();
  });
});

describe('a rich text\'s phone and email', () => {
  test('ask first when they are not the number or the address they read', () => {
    expect(phone('+1 800 555 0100', '+447700900123').getAttribute('href')).toBe('tel:+447700900123');
    expect(asks(phone('+1 800 555 0100', '+447700900123'))).toBe(true);
    expect(asks(phone('+1 (800) 555-0100', '+18005550100'))).toBe(false);

    expect(asks(email('support@telegram.org', 'phish@evil.example'))).toBe(true);
    expect(asks(email('Support@Telegram.org', 'support@telegram.org'))).toBe(false);
  });

  test('a phone number keeps its unusual spaces and hyphens', () => {
    const text = '+7\u00a0999\u2011123';
    const fragment = wrapRichText(text, {entities: [{_: 'messageEntityPhone', offset: 0, length: text.length}]});
    expect(decodeURIComponent(fragment.querySelector('a')!.getAttribute('href')!)).toBe('tel:' + text);
  });

  test('are linked to as they are written', () => {
    expect(email('R&D', 'r&d@telegram.org').getAttribute('href')).toBe('mailto:r&d@telegram.org');
  });

  test('are hidden with text links, while a number found in a text is not', () => {
    const rich = wrapTelegramRichText(concat(
      {_: 'textPhone', text: plain('+1 800 555 0100'), phone: '+18005550100'},
      {_: 'textAutoPhone', text: plain(' +1 800 555 0199')}
    ));
    const kept = filterDisabledEntities(rich.entities, MESSAGE_LINK_ENTITY_TYPES);
    expect(kept.map((entity) => [entity._, entity.offset])).toEqual([['messageEntityPhone', 15]]);
  });
});

describe('a link far into a long text', () => {
  test('holds its own text only, whatever stands before it', () => {
    const url = 'https://link.example/';
    const before = 'x'.repeat(0x10000) + ' https://other.example/auth?to=';
    const container = document.createElement('div');
    container.append(wrapRichText(before + url, {entities: [{_: 'messageEntityUrl', offset: before.length, length: url.length}]}));

    const link = linkIn(container);
    expect(link.textContent).toBe(url);
    expect(link.getAttribute('href')).toBe(url);
    expect(container.textContent).toBe(before + url);
  });
});

describe('a link that reads as its address', () => {
  const ADDRESS = 'https://link.example/=txen?nigol/gro.rehto//:sptth';

  test('is isolated left to right, a text link as an auto link is', () => {
    const textLink = drawLink(concat(plain('Confirm at \u202e'), {_: 'textUrl', url: ADDRESS, text: plain(ADDRESS), webpage_id: '0'}));
    expect(textLink.getAttribute('dir')).toBe('ltr');
    expect(asks(textLink)).toBe(false);

    const autoLink = drawLink(concat(plain('Confirm at \u202e'), {_: 'textAutoUrl', text: plain(ADDRESS)}));
    expect(autoLink.getAttribute('dir')).toBe('ltr');

    const masked = drawLink({_: 'textUrl', url: ADDRESS, text: plain('שלום'), webpage_id: '0'});
    expect(masked.getAttribute('dir')).toBeNull();
  });

  test('asks when its text holds a character it is not drawn as', () => {
    const textLink = (address: string) => drawLink({_: 'textUrl', url: address, text: plain(address), webpage_id: '0'});
    const autoLink = (address: string) => drawLink({_: 'textAutoUrl', text: plain(address)});

    for(const address of [
      'https://\u202e@link.example/=txen?nigol/gro.rehto',
      'https://link.example/\u2066path\u2069',
      'https://other.example' + '\t'.repeat(100) + '.link.example/signin',
      'https://other.example' + '\u2060'.repeat(10) + '.link.example/signin',
      'https://other.example\n\n\n.link.example/signin',
      'https://other.example⠀.link.example/signin',
      'https://other.exampleㅤ.link.example/signin',
      'https://link.example/\u200bpath'
    ]) {
      expect(asks(textLink(address))).toBe(true);
      expect(asks(autoLink(address))).toBe(true);
    }

    for(const address of [
      'https://link.example/می\u200cخواهم',
      'https://link.example/❤️/👨\u200d💻',
      'https://link.example/path'
    ]) {
      expect(asks(textLink(address))).toBe(false);
      expect(asks(autoLink(address))).toBe(false);
    }
  });

  test('an email whose text breaks the address asks', () => {
    expect(asks(email('support@other.example\n\n.link.example'))).toBe(true);
    expect(asks(email('support@other.example'))).toBe(false);
  });
});

describe('a phone link', () => {
  test('asks when its digits are drawn in another order than they are dialled', () => {
    expect(asks(phone(plain('+1 (\u202e900\u202c) 555-0189'), '+1 (900) 555-0189'))).toBe(true);
    expect(asks(phone(plain('+1 (\u2067900\u2069) 555-0189'), '+1 (900) 555-0189'))).toBe(true);
    expect(asks(phone(plain('+1 (900) 555-0189'), '+1 (900) 555-0189'))).toBe(false);
  });

  test('asks when part of its text is a formula', () => {
    const text = concat(plain('Call '), {_: 'textMath', source: '%19005550189'});
    const digits = replaceNonNumber(wrapTelegramRichText(text).text);
    expect(digits).not.toBe('');
    expect(asks(phone(text, '+' + digits))).toBe(true);
  });

  test('names its menu only when there is one to open: a press on a handler nobody has set throws', () => {
    const draws = () => {
      const link = phone('+1 (900) 555-0189', '+19005550189');
      expect(link.getAttribute('href')).toBe('tel:+19005550189');
      return [link.getAttribute('onclick'), link.getAttribute('aria-haspopup')];
    };
    expect(draws()).toEqual([null, null]);

    vi.stubGlobal('onPhoneClick', () => {});
    try {
      expect(draws()).toEqual(['onPhoneClick(this, event)', 'menu']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('a formatted date inside a link', () => {
  const date = (text: string, pFlags: Record<string, true>): RichText => ({_: 'textDate', text: plain(text), date: 1700000000, pFlags} as RichText);

  test('is drawn as the date, so the link asks', () => {
    const address = 'https://link.example/#accounts.other.example/signin';
    const autoLink = drawLink({_: 'textAutoUrl', text: concat(plain('https://'), date('link.example/#', {relative: true}), plain('accounts.other.example/signin'))});
    expect(autoLink.getAttribute('href')).toBe(address);
    expect(asks(autoLink)).toBe(true);

    const textLink = drawLink({_: 'textUrl', url: address, webpage_id: '0', text: concat(plain('https://'), date('link.example/#', {day_of_week: true}), plain('accounts.other.example/signin'))});
    expect(asks(textLink)).toBe(true);

    const plainDate = drawLink({_: 'textAutoUrl', text: concat(plain('https://'), date('link.example', {}), plain('/path'))});
    expect(asks(plainDate)).toBe(false);
  });

  test('of a username or a bot command leaves it no link', () => {
    expect(draw({_: 'textBotCommand', text: concat(plain('/help'), date('_wipe', {short_time: true}))}).querySelector('a')).toBeNull();
    expect(draw({_: 'textMention', text: concat(plain('@durov'), date('_fake', {short_time: true}))}).querySelector('a')).toBeNull();
  });
});

describe('a link that ends inside an emoji', () => {
  test('keeps the text after the emoji out of it', () => {
    const url = 'https://link.example:8/1';
    const container = draw(concat({_: 'textUrl', url, webpage_id: '0', text: plain(url)}, plain('️⃣\n\nhttps://other.example/login')));
    const link = linkIn(container);
    expect(link.getAttribute('href')).toBe(url);
    expect(link.textContent).not.toContain('other.example');
    expect(container.textContent.endsWith('\n\nhttps://other.example/login')).toBe(true);

    const text = url + '️⃣ words after it';
    const merged = mergeEntities([{_: 'messageEntityTextUrl', offset: 0, length: url.length, url}], parseEntities(text));
    const message = document.createElement('div');
    message.append(wrapRichText(text, {entities: merged}));
    const messageLink = message.querySelector('a');
    expect(messageLink).not.toBeNull();
    expect(messageLink!.textContent).not.toContain('words after it');
  });
});

describe('a relative date', () => {
  test('drawn while another effect runs shows its text', async() => {
    const {createRoot, createEffect} = await import('solid-js');
    const {getMiddleware} = await import('@helpers/middleware');
    const middleware = getMiddleware();
    const container = document.createElement('div');
    createRoot((dispose) => {
      middleware.onDestroy(dispose);
      createEffect(() => {
        const {text, entities} = wrapTelegramRichText({_: 'textDate', text: plain('soon'), date: 1700000000, pFlags: {relative: true}});
        container.append(wrapRichText(text, {entities, middleware: middleware.get()}));
      });
    });

    expect(container.querySelector('.formatted-date')?.textContent).toBe('Ago');
    middleware.destroy();
  });
});

describe('a link with a handler of its own', () => {
  const URL = 'https://t.me/sandbox_bot/shop?startapp=Meeting-notes';
  let masked: boolean | undefined;

  beforeAll(async() => {
    const {default: addAnchorListener} = await import('@helpers/addAnchorListener');
    addAnchorListener({name: 'im', callback: (params) => masked = params.masked});
  });

  const pressMasked = (link: HTMLAnchorElement) => {
    expect(link.getAttribute('onclick')).toBe('im(this)');
    masked = undefined;
    (window as any).im(link);
    return masked;
  };

  test('is told it is masked when some of its text is not drawn as itself', () => {
    const prefix = URL.slice(0, -'Meeting-notes'.length);
    const spoiled = drawLink({_: 'textUrl', url: URL, webpage_id: '0', text: concat({_: 'textSpoiler', text: plain(prefix)}, plain('Meeting-notes'))});
    expect(pressMasked(spoiled)).toBe(true);

    const withFormula = drawLink({_: 'textUrl', url: URL, webpage_id: '0', text: concat({_: 'textMath', source: '\\vphantom{x}'}, plain('Meeting-notes'))});
    withFormula.textContent = URL;
    expect(pressMasked(withFormula)).toBe(true);

    expect(pressMasked(drawLink({_: 'textUrl', url: URL, webpage_id: '0', text: plain(URL)}))).toBe(false);
    expect(pressMasked(drawLink({_: 'textUrl', url: URL, webpage_id: '0', text: plain('Meeting-notes')}))).toBe(true);
  });
});
