/*
 * A row of the Links tab is one link to the message's address: its title, picture and description (the site's or the
 * sender's to write) open it, and the address is printed under the description. So:
 * - a message that hides its address asks in the row as it does in the chat: a preview the server did not mark safe, a
 *   text link that does not read as its address (unless the host is whitelisted);
 * - the description is a few lines at most, apart from the address, which it cannot push out of sight;
 * - the address is printed decoded for reading, but not its invisible characters: a direction control would make it
 *   read as another;
 * - the row opens the whole address, not the part of it that a search for links in it finds.
 */

import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {Message, MessageEntity, MessageMedia} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import {setAppStateSilent} from '@stores/appState';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
// the time a message was sent at needs a language pack, and is not what is tested
vi.mock('@components/wrappers/sentTime', () => ({default: () => document.createElement('span')}));

const HIDDEN_URL = 'https://example.com/login';
const WHITELISTED_URL = 'https://telegram.org/login';

// * the question itself is the link processor's: here it is enough that the row asks for it, and it cancels the click
const showMaskedAlert = vi.fn((_anchor: HTMLAnchorElement, e: Event) => e.preventDefault());

let processUrlFilter: (options: {message: Message.message, promises: Promise<any>[], middleware: ReturnType<ReturnType<typeof getMiddleware>['get']>}) => Promise<{element: HTMLElement}>;

beforeAll(async() => {
  stubBrowserGlobals();
  // * jsdom lays nothing out and has no `innerText`, which the row is written and read by
  Object.defineProperty(HTMLElement.prototype, 'innerText', {
    configurable: true,
    get() {
      return this.textContent;
    },
    set(value: string) {
      this.textContent = value;
    }
  });
  const AppSearchSuper = (await import('@components/appSearchSuper')).default;
  processUrlFilter = (AppSearchSuper.prototype as any).processUrlFilter.bind({showSender: false});
});

afterAll(() => {
  delete (HTMLElement.prototype as any).innerText;
});

beforeEach(() => {
  setAppStateSilent('appConfig', {whitelisted_domains: ['telegram.org']});
  showMaskedAlert.mockClear();
  (window as any).showMaskedAlert = showMaskedAlert;
});

afterEach(() => {
  delete (window as any).showMaskedAlert;
});

function makeMessage(text: string, entities: MessageEntity[], media?: MessageMedia.messageMediaWebPage) {
  return {
    _: 'message',
    pFlags: {},
    id: 5,
    date: 1790000000,
    message: text,
    entities,
    totalEntities: entities,
    media
  } as any as Message.message;
}

function makePreview(url: string, safe?: true, description = 'Log in to see it'): MessageMedia.messageMediaWebPage {
  return {
    _: 'messageMediaWebPage',
    pFlags: {safe},
    webpage: {
      _: 'webPage',
      pFlags: {},
      id: '77',
      url,
      display_url: url.replace('https://', ''),
      hash: 0,
      title: 'A bank',
      description
    }
  };
}

async function renderRow(message: Message.message) {
  const result = await processUrlFilter({message, promises: [], middleware: getMiddleware().get()});
  return result.element as HTMLAnchorElement;
}

const textLink = (url: string, text = 'Log in once more'): MessageEntity[] =>
  [{_: 'messageEntityTextUrl', offset: 0, length: text.length, url}];

/** Presses `element`; whether the press was left to open its link, nothing asked first. */
function press(element: Element) {
  return element.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
}

/** The address the row prints: the last link of its subtitle */
function printedAddress(row: HTMLElement) {
  const links = row.querySelectorAll<HTMLAnchorElement>('.row-subtitle a');
  return links[links.length - 1];
}

describe('a row of the Links tab', () => {
  test('asks for a preview the server did not mark safe', async() => {
    const row = await renderRow(makeMessage('Log in once more', textLink(HIDDEN_URL), makePreview(HIDDEN_URL)));
    expect(press(row.querySelector('.row-title'))).toBe(false);
    expect(showMaskedAlert).toHaveBeenCalledTimes(1);
    expect(showMaskedAlert.mock.calls[0][0]).toBe(row);
    // * a middle click is answered by this name
    expect(row.dataset.callback).toBe('showMaskedAlert');
  });

  test('asks for a text link with no preview that hides its address', async() => {
    const row = await renderRow(makeMessage('Log in once more', textLink(HIDDEN_URL)));
    expect(row.href).toBe(HIDDEN_URL);
    expect(press(row.querySelector('.row-title'))).toBe(false);
    expect(showMaskedAlert.mock.calls[0][0]).toBe(row);
  });

  test('opens what hides nothing, or what the server vouches for', async() => {
    const safe = await renderRow(makeMessage(HIDDEN_URL, [{_: 'messageEntityUrl', offset: 0, length: HIDDEN_URL.length}], makePreview(HIDDEN_URL, true)));
    expect(press(safe.querySelector('.row-title'))).toBe(true);
    const plain = await renderRow(makeMessage(`see ${HIDDEN_URL}`, [{_: 'messageEntityUrl', offset: 4, length: HIDDEN_URL.length}]));
    expect(press(plain.querySelector('.row-title'))).toBe(true);
    const whitelisted = await renderRow(makeMessage('such', textLink(WHITELISTED_URL, 'such'), makePreview(WHITELISTED_URL)));
    expect(press(whitelisted.querySelector('.row-title'))).toBe(true);
    expect(showMaskedAlert).not.toHaveBeenCalled();
  });

  test('leaves a link nested in the row to itself', async() => {
    const row = await renderRow(makeMessage('Log in once more', textLink(HIDDEN_URL), makePreview(HIDDEN_URL, undefined, WHITELISTED_URL)));
    const nested = Array.from(row.querySelectorAll<HTMLAnchorElement>('.row-subtitle a'));
    expect(nested.map((a) => a.href)).toEqual([WHITELISTED_URL, HIDDEN_URL]);
    nested.forEach((a) => expect(press(a)).toBe(true));
    expect(showMaskedAlert).not.toHaveBeenCalled();
  });

  test('keeps the description apart from the address, which it cannot push out of sight', async() => {
    const row = await renderRow(makeMessage('Log in once more' + '\n'.repeat(130) + '.', textLink(HIDDEN_URL)));
    const description = row.querySelector('.search-super-link-description');
    expect(description?.textContent).toContain('Log in once more');
    // * its own text's direction, whatever the interface's
    expect(description.getAttribute('dir')).toBe('auto');
    const address = printedAddress(row);
    expect(address.href).toBe(HIDDEN_URL);
    expect(description.contains(address)).toBe(false);
  });

  const printAddress = async(url: string) => {
    const row = await renderRow(makeMessage(url, [{_: 'messageEntityUrl', offset: 0, length: url.length}]));
    return printedAddress(row).textContent;
  };

  test('prints the address decoded, but not the characters it is not drawn as', async() => {
    const text = await printAddress('https://x.test/%E2%81%A9%E2%80%8Fhttps://paypal.com/?%E2%80%8E%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82');
    // * the isolates, embeddings and overrides: the printed address is isolated left to right, and one of them would end
    // * that or turn it around (a mark only orders what is around it, which nothing inside the isolation is)
    expect(text).not.toMatch(/[⁦-⁩‪-‮]/);
    expect(text).toContain('привет');
    expect(text.startsWith('https://x.test/')).toBe(true);
  });

  test('prints the rest of an address decoded past an escape that is not one', async() => {
    expect(await printAddress('https://x.test/%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82%zz')).toBe('https://x.test/привет%zz');
  });

  test.each([
    ['a scheme in capitals', 'HTTPS://example.com/path', 'https://example.com/path'],
    ['a login with a dot', 'https://evil.example@good.com/login', 'https://evil.example@good.com/login'],
    ['an e-mail address with a dot', 'a.b@good.com', 'mailto:a.b@good.com']
  ])('opens the whole address of %s', async(_, url, href) => {
    const row = await renderRow(makeMessage('Sign in', textLink(url, 'Sign in')));
    expect(row.href).toBe(href);
  });
});
