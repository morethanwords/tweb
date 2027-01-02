// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/appSearchSuperUi';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {Message, MessageEntity, MessageMedia, RichText} from '@layer';
import {getMiddleware} from '@helpers/middleware';
import wrapDocument from '@components/wrappers/document';
import {setAppStateSilent} from '@stores/appState';
import wrapMessageEntities from '@lib/richTextProcessor/wrapMessageEntities';
import {imageFile, richParagraph, richPhotoAndFile, richTextEmail, richTextUrl} from '@/tests/helpers/richMessages';

vi.mock('@components/searchGroup', () => ({}));
vi.mock('@components/lazyLoadQueue', () => ({default: class {}}));
vi.mock('@components/wrappers/sentTime', () => ({default: () => document.createElement('span')}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));

const HIDDEN_URL = 'https://example.com/login';
const WHITELISTED_URL = 'https://telegram.org/login';

const showMaskedAlert = vi.fn((_anchor: HTMLAnchorElement, e: Event) => e.preventDefault());

let processDocumentFilter: (options: any) => Promise<{message: Message.message}>;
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
  processDocumentFilter = (AppSearchSuper.prototype as any).processDocumentFilter.bind({showSender: false, copySearchContext: () => ({}), nextRates: {}});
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

const filterRow = (message: Message.message) => processUrlFilter({message, promises: [], middleware: getMiddleware().get()});

async function renderRow(message: Message.message) {
  return (await filterRow(message)).element as HTMLAnchorElement;
}

const textLink = (url: string, text = 'Log in once more'): MessageEntity[] =>
  [{_: 'messageEntityTextUrl', offset: 0, length: text.length, url}];

function press(element: Element) {
  return element.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
}

function printedAddress(row: HTMLElement) {
  const links = row.querySelectorAll<HTMLAnchorElement>('.row-subtitle a');
  return links[links.length - 1];
}

test('a row of the Files tab shows the file a rich message has among its blocks, not its photo', async() => {
  const message = richPhotoAndFile();
  await processDocumentFilter({message, inputFilter: 'inputMessagesFilterDocument', middleware: getMiddleware().get()}).catch(() => {});
  expect((vi.mocked(wrapDocument).mock.lastCall?.[0].message as Message.message | undefined)?.media).toMatchObject({document: imageFile});
});

describe('a row of the Links tab', () => {
  const makeSavedMessage = (text: string, entities?: MessageEntity[]) =>
    makeMessage(text, wrapMessageEntities(text, entities).totalEntities);

  test('a link the server did not mark keeps the query up to the closing bracket', async() => {
    const row = await renderRow(makeSavedMessage('See (https://example.com?q=(abc)).'));
    expect(row.href).toBe('https://example.com/?q=(abc)');
  });

  test.each([
    'Anna@example.com',
    'Ivan.Petrov@example.com',
    'JOHN@example.com',
    'anna+Work@example.com'
  ])('opens the whole e-mail address, capital letters included: %s', async(email) => {
    const text = 'Write to ' + email;
    const marked = await renderRow(makeSavedMessage(text, [{_: 'messageEntityEmail', offset: 9, length: email.length}]));
    const unmarked = await renderRow(makeSavedMessage(text));
    expect([marked.href, unmarked.href]).toEqual(['mailto:' + email, 'mailto:' + email]);
    const title = marked.querySelector('.row-title')!;
    expect(title.textContent).toBe('example.com');
    expect(press(title)).toBe(true);
  });

  test('opens the site of a message that has an e-mail address before it', async() => {
    const row = await renderRow(makeSavedMessage('Mail Anna@example.com or open https://example.com/page'));
    expect(row.href).toBe('https://example.com/page');
    const email = row.querySelector<HTMLAnchorElement>('.search-super-link-description a')!;
    expect(email.href).toBe('mailto:Anna@example.com');
  });

  test('an e-mail address alone in its message is not printed twice', async() => {
    const row = await renderRow(makeSavedMessage('Anna@example.com'));
    expect(row.querySelector('.search-super-link-description')).toBeNull();
    expect(printedAddress(row).textContent).toBe('mailto:Anna@example.com');
  });

  test('a word after a dot with no space before it is no link', async() => {
    expect(await filterRow(makeSavedMessage('See report.final and done.next'))).toBeUndefined();
  });

  test('asks for a preview the server did not mark safe', async() => {
    const row = await renderRow(makeMessage('Log in once more', textLink(HIDDEN_URL), makePreview(HIDDEN_URL)));
    expect(press(row.querySelector('.row-title')!)).toBe(false);
    expect(showMaskedAlert).toHaveBeenCalledTimes(1);
    expect(showMaskedAlert.mock.calls[0][0]).toBe(row);
    expect(row.dataset.callback).toBe('showMaskedAlert');
  });

  test('asks for a text link with no preview that hides its address', async() => {
    const row = await renderRow(makeMessage('Log in once more', textLink(HIDDEN_URL)));
    expect(row.href).toBe(HIDDEN_URL);
    expect(press(row.querySelector('.row-title')!)).toBe(false);
    expect(showMaskedAlert.mock.calls[0][0]).toBe(row);
  });

  test('opens what hides nothing, or what the server vouches for', async() => {
    const safe = await renderRow(makeMessage(HIDDEN_URL, [{_: 'messageEntityUrl', offset: 0, length: HIDDEN_URL.length}], makePreview(HIDDEN_URL, true)));
    expect(press(safe.querySelector('.row-title')!)).toBe(true);
    const plain = await renderRow(makeMessage(`see ${HIDDEN_URL}`, [{_: 'messageEntityUrl', offset: 4, length: HIDDEN_URL.length}]));
    expect(press(plain.querySelector('.row-title')!)).toBe(true);
    const whitelisted = await renderRow(makeMessage('such', textLink(WHITELISTED_URL, 'such'), makePreview(WHITELISTED_URL)));
    expect(press(whitelisted.querySelector('.row-title')!)).toBe(true);
    expect(showMaskedAlert).not.toHaveBeenCalled();
  });

  test.each([
    ['', 0],
    [' that opens as an instant view', '5']
  ])('shows the first link of an article%s', async(_, webpageId) => {
    const url = 'https://example.com/a?b=1&c=2';
    const row = await renderRow({...richTextUrl('Read about it', url, webpageId), date: 1790000000});
    expect(row.href).toBe(url);
    expect(row.querySelector('.search-super-link-description')!.textContent).toBe('Read about it');
    expect(press(row.querySelector('.row-title')!)).toBe(false);
    expect(showMaskedAlert.mock.calls[0][0]).toBe(row);
  });

  test.each(['a@example.com', 'a@example.com?subject=Hi'])('shows the e-mail address an article has under a text: %s', async(email) => {
    const row = await renderRow({...richTextEmail('Write to us', email), date: 1790000000});
    expect(row.href).toBe('mailto:' + email);
    expect(press(row.querySelector('.row-title')!)).toBe(false);
  });

  test('opens the e-mail address an article has under a text before a site', async() => {
    const email: RichText = {_: 'textEmail', text: {_: 'textPlain', text: 'Write to us'}, email: 'Anna@example.com'};
    const site: RichText = {_: 'textUrl', text: {_: 'textPlain', text: 'a site'}, url: 'https://example.com/page', webpage_id: 0};
    const row = await renderRow({...richParagraph({_: 'textConcat', texts: [email, site]}), date: 1790000000});
    expect(row.href).toBe('mailto:Anna@example.com');
  });

  test('hides what an article has under a spoiler, and asks before it opens a link hidden so', async() => {
    const link: RichText = {_: 'textUrl', text: {_: 'textPlain', text: 'a site'}, url: 'https://example.com/secret', webpage_id: 0};
    const said: RichText = {_: 'textSpoiler', text: {_: 'textPlain', text: 'It was John'}};
    const row = await renderRow({...richParagraph({_: 'textConcat', texts: [said, link]}), date: 1790000000});
    expect(row.textContent).toContain('a site');
    expect(row.textContent).not.toContain('John');

    const hidden = await renderRow({...richParagraph({_: 'textSpoiler', text: link}), date: 1790000000});
    expect(hidden.textContent).not.toContain('secret');
    expect(press(hidden.querySelector('.row-title')!)).toBe(false);
  });

  test('shows a link into the app that is written without slashes', async() => {
    const row = await renderRow({...richTextUrl('Durov', 'tg:resolve?domain=durov'), date: 1790000000});
    expect(row.textContent).toContain('Durov');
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
    expect(description!.getAttribute('dir')).toBe('auto');
    const address = printedAddress(row);
    expect(address.href).toBe(HIDDEN_URL);
    expect(description!.contains(address)).toBe(false);
  });

  const printAddress = async(url: string) => {
    const row = await renderRow(makeMessage(url, [{_: 'messageEntityUrl', offset: 0, length: url.length}]));
    return printedAddress(row).textContent;
  };

  test('hides what is under a spoiler in the message that stands for a description', async() => {
    const text = 'https://example.com it was John';
    const row = await renderRow(makeMessage(text, [
      {_: 'messageEntityUrl', offset: 0, length: 19},
      {_: 'messageEntitySpoiler', offset: 27, length: 4}
    ]));
    const description = row.querySelector('.search-super-link-description')!.textContent;
    expect(description).toContain('it was');
    expect(description).not.toContain('John');
  });

  test('does not print the address of a link that is under a spoiler itself', async() => {
    const row = await renderRow(makeMessage('see https://example.com/secret', [
      {_: 'messageEntitySpoiler', offset: 4, length: 26},
      {_: 'messageEntityUrl', offset: 4, length: 26}
    ]));
    expect(row.textContent).not.toContain('secret');
    expect(row.querySelector('.row-subtitle a')).toBeNull();
    expect(press(row.querySelector('.row-title')!)).toBe(false);
    expect(showMaskedAlert.mock.calls[0][0]).toBe(row);
  });

  test('does not print an e-mail address that is under a spoiler', async() => {
    const email = 'winner@example.com';
    const entities: MessageEntity[] = [{_: 'messageEntityEmail', offset: 4, length: email.length}];
    const shown = await renderRow(makeMessage('see ' + email, entities));
    expect(shown.textContent).toContain('winner');

    const hidden = await renderRow(makeMessage('see ' + email, [{_: 'messageEntitySpoiler', offset: 4, length: email.length}, ...entities]));
    expect(hidden.textContent).not.toContain('winner');
    expect(hidden.querySelector('.row-subtitle a')).toBeNull();
  });

  test('makes no link of its own out of an address half hidden by a spoiler', async() => {
    const row = await renderRow(makeMessage(`see ${WHITELISTED_URL}`, [
      {_: 'messageEntityUrl', offset: 4, length: WHITELISTED_URL.length},
      {_: 'messageEntitySpoiler', offset: 4 + 'https://telegram.org/'.length, length: WHITELISTED_URL.length - 'https://telegram.org/'.length}
    ]));
    expect(row.href).toBe(WHITELISTED_URL);
    expect(row.querySelector('.search-super-link-description a')).toBeNull();
  });

  test('prints the address decoded, but not the characters it is not drawn as', async() => {
    const text = await printAddress('https://x.test/%E2%81%A9%E2%80%8Fhttps://paypal.com/?%E2%80%8E%D0%BF%D1%80%D0%B8%D0%B2%D0%B5%D1%82');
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
