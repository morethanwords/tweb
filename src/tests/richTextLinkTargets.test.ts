/*
 * A link goes where it reads. When some of its text is drawn as something else — a custom emoji or a picture
 * (an image, its text only standing for it) or a spoiler (hidden) — it asks before it opens; a username or a bot
 * command drawn so is no link at all. A rich text's phone or email that is not the one it reads asks first too,
 * and is a text link where those are hidden.
 */

import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import type {MessageEntity, RichText} from '@layer';
import {concat, emoji, linkButton, plain} from '@/tests/helpers/richText';
import replaceNonNumber from '@helpers/string/replaceNonNumber';

// wrapRichText reaches the worker proxy through langPack; none of that is needed to build a link
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
// what is drawn of a custom emoji needs its sticker; the link around it only needs to know it is there
vi.mock('@environment/customEmojiSupport', () => ({default: false}));
// a date is drawn in the language's own words; which words they are does not matter to a link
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

const asks = (link: Element) => link?.getAttribute('onclick') === 'showMaskedAlert(this)';
const phone = (text: RichText | string, number: string) => {
  return draw({_: 'textPhone', text: typeof text === 'string' ? plain(text) : text, phone: number}).querySelector('a.phone-url');
};
const email = (text: string, address = text) => draw({_: 'textEmail', text: plain(text), email: address}).querySelector('a');

describe('a link whose text is not all drawn as itself', () => {
  test('a URL ending in a custom emoji asks, and says where it goes', () => {
    const link = draw({_: 'textAutoUrl', text: concat(plain('https://telegram.org'), emoji('.evil.example/login'))})
    .querySelector('a.anchor-url');
    expect(link.getAttribute('href')).toBe('https://telegram.org.evil.example/login');
    expect(asks(link)).toBe(true);

    expect(asks(draw({_: 'textAutoUrl', text: plain('https://telegram.org')}).querySelector('a.anchor-url'))).toBe(false);
  });

  test('a text link to its own text asks when part of that text is an emoji or a spoiler', () => {
    const url = 'https://telegram.org.evil.example/login';
    const withEmoji = concat(plain('https://telegram.org'), emoji('.evil.example/login'));
    const withSpoiler = concat(plain('https://telegram.org'), {_: 'textSpoiler', text: plain('.evil.example/login')});
    expect(asks(draw({_: 'textUrl', text: withEmoji, url, webpage_id: '0'}).querySelector('a.anchor-url'))).toBe(true);
    expect(asks(draw({_: 'textUrl', text: withSpoiler, url, webpage_id: '0'}).querySelector('a.anchor-url'))).toBe(true);
    expect(asks(draw({_: 'textUrl', text: plain(url), url, webpage_id: '0'}).querySelector('a.anchor-url'))).toBe(false);
  });

  test('a link asks when part of its text is a button\'s label, and a link button labelled with its address does not', () => {
    const url = 'https://telegram.org.evil.example/';
    const withButton = concat(plain('https://telegram.org'), {
      _: 'textButton',
      text: plain('.evil.example/'),
      type: {_: 'inlineButtonTypeCopy', copy_text: '-'}
    });
    expect(asks(draw({_: 'textUrl', text: withButton, url, webpage_id: '0'}).querySelector('a.anchor-url'))).toBe(true);
    expect(asks(draw({_: 'textAutoUrl', text: withButton}).querySelector('a.anchor-url'))).toBe(true);

    // the button's own link is its label: it reads where it goes
    const link = draw(linkButton(url)).querySelector('a.anchor-url');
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

    const link = container.querySelector('a.anchor-url');
    expect(link.textContent).toBe(url);
    expect(link.getAttribute('href')).toBe(url);
    expect(container.textContent).toBe(before + url);
  });
});

describe('a link that reads as its address', () => {
  const ADDRESS = 'https://link.example/=txen?nigol/gro.rehto//:sptth';

  test('is isolated left to right, a text link as an auto link is', () => {
    const textLink = draw(concat(plain('Confirm at \u202e'), {_: 'textUrl', url: ADDRESS, text: plain(ADDRESS), webpage_id: '0'}))
    .querySelector('a.anchor-url');
    expect(textLink.getAttribute('dir')).toBe('ltr');
    expect(asks(textLink)).toBe(false);

    const autoLink = draw(concat(plain('Confirm at \u202e'), {_: 'textAutoUrl', text: plain(ADDRESS)})).querySelector('a.anchor-url');
    expect(autoLink.getAttribute('dir')).toBe('ltr');

    // * a text of its own keeps its own direction
    const masked = draw({_: 'textUrl', url: ADDRESS, text: plain('שלום'), webpage_id: '0'}).querySelector('a.anchor-url');
    expect(masked.getAttribute('dir')).toBeNull();
  });

  test('asks when its text holds a character it is not drawn as', () => {
    const textLink = (address: string) => draw({_: 'textUrl', url: address, text: plain(address), webpage_id: '0'}).querySelector('a.anchor-url');
    const autoLink = (address: string) => draw({_: 'textAutoUrl', text: plain(address)}).querySelector('a.anchor-url');

    for(const address of [
      'https://\u202e@link.example/=txen?nigol/gro.rehto', // a direction override inside the address
      'https://link.example/\u2066path\u2069', // an isolate
      'https://other.example' + '\t'.repeat(100) + '.link.example/signin', // blank space carries the rest out of sight
      'https://other.example' + '\u2060'.repeat(10) + '.link.example/signin', // a word joiner draws nothing
      'https://other.example\n\n\n.link.example/signin',
      'https://other.example⠀.link.example/signin',
      'https://other.exampleㅤ.link.example/signin', // a filler
      'https://link.example/\u200bpath'
    ]) {
      expect(asks(textLink(address))).toBe(true);
      expect(asks(autoLink(address))).toBe(true);
    }

    // * joiners and variation selectors are part of the letters and emoji they join
    for(const address of [
      'https://link.example/می\u200cخواهم', // a Persian word with a non-joiner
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
    // the digits are the number's, but an override or a right-to-left isolate draws "900" as "009"
    expect(asks(phone(plain('+1 (\u202e900\u202c) 555-0189'), '+1 (900) 555-0189'))).toBe(true);
    expect(asks(phone(plain('+1 (\u2067900\u2069) 555-0189'), '+1 (900) 555-0189'))).toBe(true);
    expect(asks(phone(plain('+1 (900) 555-0189'), '+1 (900) 555-0189'))).toBe(false);
  });

  test('asks when part of its text is a formula', () => {
    const text = concat(plain('Call '), {_: 'textMath', source: '%19005550189'});
    // whatever digits the formula is carried in until it is drawn, they are not the number it reads
    const digits = replaceNonNumber(wrapTelegramRichText(text).text);
    expect(digits).not.toBe('');
    expect(asks(phone(text, '+' + digits))).toBe(true);
  });
});

describe('a formatted date inside a link', () => {
  const date = (text: string, pFlags: Record<string, true>): RichText => ({_: 'textDate', text: plain(text), date: 1700000000, pFlags} as RichText);

  test('is drawn as the date, so the link asks', () => {
    const address = 'https://link.example/#accounts.other.example/signin';
    const autoLink = draw({_: 'textAutoUrl', text: concat(plain('https://'), date('link.example/#', {relative: true}), plain('accounts.other.example/signin'))})
    .querySelector('a.anchor-url');
    expect(autoLink.getAttribute('href')).toBe(address);
    expect(asks(autoLink)).toBe(true);

    const textLink = draw({_: 'textUrl', url: address, webpage_id: '0', text: concat(plain('https://'), date('link.example/#', {day_of_week: true}), plain('accounts.other.example/signin'))})
    .querySelector('a.anchor-url');
    expect(asks(textLink)).toBe(true);

    // * a date without a format is drawn as its text
    const plainDate = draw({_: 'textAutoUrl', text: concat(plain('https://'), date('link.example', {}), plain('/path'))})
    .querySelector('a.anchor-url');
    expect(asks(plainDate)).toBe(false);
  });

  test('of a username or a bot command leaves it no link', () => {
    expect(draw({_: 'textBotCommand', text: concat(plain('/help'), date('_wipe', {short_time: true}))}).querySelector('a')).toBeNull();
    expect(draw({_: 'textMention', text: concat(plain('@durov'), date('_fake', {short_time: true}))}).querySelector('a')).toBeNull();
  });
});

describe('a link that ends inside an emoji', () => {
  test('keeps the text after the emoji out of it', () => {
    // the link's last digit and the two characters after it are a keycap emoji
    const url = 'https://link.example:8/1';
    const container = draw(concat({_: 'textUrl', url, webpage_id: '0', text: plain(url)}, plain('️⃣\n\nhttps://other.example/login')));
    const link = container.querySelector('a.anchor-url');
    expect(link.getAttribute('href')).toBe(url);
    expect(link.textContent).not.toContain('other.example');
    expect(container.textContent.endsWith('\n\nhttps://other.example/login')).toBe(true);

    // * and in a message's text with the entities found in it
    const text = url + '️⃣ words after it';
    const merged = mergeEntities([{_: 'messageEntityTextUrl', offset: 0, length: url.length, url}], parseEntities(text));
    const message = document.createElement('div');
    message.append(wrapRichText(text, {entities: merged}));
    expect(message.querySelector('a').textContent).not.toContain('words after it');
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
      // as a message's text is drawn: by an effect of its own
      createEffect(() => {
        const {text, entities} = wrapTelegramRichText({_: 'textDate', text: plain('soon'), date: 1700000000, pFlags: {relative: true}});
        container.append(wrapRichText(text, {entities, middleware: middleware.get()}));
      });
    });

    expect(container.querySelector('.formatted-date').textContent).toBe('Ago');
    middleware.destroy();
  });
});

describe('a link with a handler of its own', () => {
  const URL = 'https://t.me/sandbox_bot/shop?startapp=Meeting-notes';
  let masked: boolean;

  // a username's link is one the app opens itself, by the handler it names
  beforeAll(async() => {
    const {default: addAnchorListener} = await import('@helpers/addAnchorListener');
    addAnchorListener({name: 'im', callback: (params) => masked = params.masked});
  });

  // what the link's handler is told of it when pressed
  const pressMasked = (link: HTMLAnchorElement) => {
    expect(link.getAttribute('onclick')).toBe('im(this)');
    masked = undefined;
    (window as any).im(link);
    return masked;
  };

  test('is told it is masked when some of its text is not drawn as itself', () => {
    const prefix = URL.slice(0, -'Meeting-notes'.length);
    const spoiled = draw({_: 'textUrl', url: URL, webpage_id: '0', text: concat({_: 'textSpoiler', text: plain(prefix)}, plain('Meeting-notes'))})
    .querySelector<HTMLAnchorElement>('a.anchor-url');
    expect(pressMasked(spoiled)).toBe(true);

    // a formula drawn as nothing, whose text completes the address
    const withFormula = draw({_: 'textUrl', url: URL, webpage_id: '0', text: concat({_: 'textMath', source: '\\vphantom{x}'}, plain('Meeting-notes'))})
    .querySelector<HTMLAnchorElement>('a.anchor-url');
    withFormula.textContent = URL;
    expect(pressMasked(withFormula)).toBe(true);

    expect(pressMasked(draw({_: 'textUrl', url: URL, webpage_id: '0', text: plain(URL)}).querySelector('a.anchor-url'))).toBe(false);
    expect(pressMasked(draw({_: 'textUrl', url: URL, webpage_id: '0', text: plain('Meeting-notes')}).querySelector('a.anchor-url'))).toBe(true);
  });
});
