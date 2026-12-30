// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import ChatInput from '@components/chat/input';
import createChatInputEditor from '@components/chat/inputEditor';
import {mountChatInputEditor} from '@/tests/helpers/chatInputEditor';
import {draftMessage} from '@/tests/helpers/drafts';
import referencePhoto from '@/tests/helpers/referencePhoto';
import CheckboxField from '@components/checkboxField';
import {openCreateLinkPopupForEditor} from '@components/popups/createLinkForInput';
import EditorToolbar from '@components/richMessageInput/toolbar';
import deferredPromise from '@helpers/cancellablePromise';
import type {CreateLinkPopupResult} from '@components/popups/createLink';
import type {WebPage} from '@layer';
import parseEntities from '@lib/richTextProcessor/parseEntities';

const mocks = vi.hoisted(() => ({link: vi.fn()}));
vi.mock('@components/popups/createLink', () => ({default: mocks.link}));
vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

let mounted: ReturnType<typeof mountChatInputEditor>;
beforeEach(() => {mounted = mountChatInputEditor(); mocks.link.mockReset();});
afterEach(() => {mounted.editor.destroy(); mounted.input.remove();});

test('opens the link form from the selection without accessing clipboard or permissions', async() => {
  const {editor} = mounted;
  editor.setTextWithEntities('Selected text');
  editor.restoreSelection({from: 1, to: 14}, false);
  const access = vi.fn(() => {throw new Error('Unexpected clipboard or permission access');});
  const properties = ['clipboard', 'permissions'] as const;
  const descriptors = properties.map((name) => Object.getOwnPropertyDescriptor(navigator, name));
  properties.forEach((name) => Object.defineProperty(navigator, name, {configurable: true, get: access}));
  mocks.link.mockResolvedValue(undefined);
  const toolbar = new EditorToolbar({getEditor: () => editor, captureContext: () => () => true});
  try {
    await toolbar.insertLink();
    expect(mocks.link).toHaveBeenCalledWith({editing: false, text: 'Selected text', url: ''});
    expect(access).not.toHaveBeenCalled();
  } finally {
    toolbar.destroy();
    properties.forEach((name, index) => {
      if(descriptors[index]) Object.defineProperty(navigator, name, descriptors[index]);
      else delete navigator[name];
    });
  }
});

test('adding a link keeps the selected words and their formatting, replacing a mention', async() => {
  const {editor} = mounted;
  const url = 'https://example.com';
  const bold = {_: 'messageEntityBold', offset: 0, length: 4} as const;
  const spoiler = {_: 'messageEntitySpoiler', offset: 5, length: 4} as const;
  editor.setTextWithEntities('Read more here', [
    bold, spoiler, {_: 'messageEntityMentionName', offset: 0, length: 4, user_id: 42}
  ]);
  editor.restoreSelection({from: 1, to: 10}, false);
  mocks.link.mockResolvedValue({text: 'Read more', url});

  expect(await openCreateLinkPopupForEditor(editor)).toBe(true);
  const {value, entities} = editor.getRichValue();
  expect(value).toBe('Read more here');
  expect(entities).toEqual(expect.arrayContaining([bold, spoiler, {_: 'messageEntityTextUrl', offset: 0, length: 9, url}]));
  expect(entities).toHaveLength(3);
  expect(editor.captureSelection()).toEqual({from: 10, to: 10});
});

test.each(['none', 'document', 'destroy', 'detach', 'remount'] as const)(
  'applies the link form only to the original document (%s)', async(interruption) => {
    const {editor, input} = mounted;
    editor.setTextWithEntities('Old draft');
    editor.restoreSelection({from: 1, to: 10}, false);
    const result = deferredPromise<CreateLinkPopupResult>();
    mocks.link.mockReturnValue(result);
    const pending = openCreateLinkPopupForEditor(editor);
    await vi.waitFor(() => expect(mocks.link).toHaveBeenCalled());
    if(interruption === 'document') editor.setTextWithEntities('New draft');
    if(interruption === 'destroy' || interruption === 'remount') editor.destroy();
    if(interruption === 'detach') input.remove();
    if(interruption === 'remount') {
      mounted.editor = createChatInputEditor(input);
      mounted.editor.setTextWithEntities('New draft');
    }
    result.resolve({text: 'Old link', url: 'https://example.com'});
    expect(await pending).toBe(interruption === 'none');
    if(interruption === 'none') expect(editor.getRichValue().value).toBe('Old link');
    if(interruption === 'document' || interruption === 'remount') expect(mounted.editor.getRichValue().value).toBe('New draft');
  }
);

function previewHost(page: Partial<WebPage.webPage> = {}) {
  const webpage = {_: 'webPage', pFlags: {}, id: '1', url: 'https://example.com', ...page};
  const getWebPage = vi.fn(async() => webpage);
  const getWebPagePreview = vi.fn().mockResolvedValue({webpage});
  const host = {
    messageInputEditor: mounted.editor,
    editMessage: undefined as undefined,
    noWebPage: false as boolean | undefined,
    lastUrl: '',
    getWebPagePromise: undefined as Promise<unknown> | undefined,
    willSendWebPage: null as unknown,
    managers: {appWebPagesManager: {getWebPage, getWebPagePreview}},
    chat: {canSend: async() => true},
    setTopInfo: vi.fn(() => document.createElement('div')),
    setCurrentHover: vi.fn(),
    clearHelper: vi.fn(),
    dropWebPagePreview: (ChatInput.prototype as any).dropWebPagePreview,
    // * the user's own refusal of the preview
    onHelperCancel: vi.fn((): void => {
      host.willSendWebPage = null;
      host.noWebPage = true;
    })
  };
  const process = () => (ChatInput.prototype as any).processWebPage.call(host, 'https://example.com', [
    {_: 'messageEntityUrl', offset: 0, length: 19}
  ]);
  const type = async(text: string) => {
    mounted.editor.setTextWithEntities(text);
    (ChatInput.prototype as any).processWebPage.call(host, text, parseEntities(text));
    await host.getWebPagePromise;
  };
  return {host, getWebPage, getWebPagePreview, process, type};
}

test.each(['telegram.org', 'telegram.org/faq', 'telegram.org?lang=en', 'telegram.org#news'])('can close the preview of %s', async(url) => {
  const {host, type, getWebPagePreview} = previewHost({url: 'https://' + url});
  await type(url);
  expect(getWebPagePreview).toHaveBeenCalledExactlyOnceWith(url);
  expect(host.willSendWebPage).toMatchObject({url: 'https://' + url});
  host.onHelperCancel();
  await type(url + ' and more');
  expect(host.noWebPage).toBe(true);
  expect(getWebPagePreview).toHaveBeenCalledOnce();
});

test('offers links in order even when only the second one has a preview', async() => {
  const first = 't.me/telegram', second = 'https://telegram.org/blog';
  const {host, type, getWebPagePreview} = previewHost({url: second});
  getWebPagePreview.mockResolvedValueOnce(undefined);
  await type(first);
  expect(host.willSendWebPage).toBeNull();
  await type(`${first} and ${second}`);
  expect(getWebPagePreview).toHaveBeenLastCalledWith(`${first} ${second}`);
  expect(host.willSendWebPage).toMatchObject({url: second});
});

test.each([
  ['Local News', 'Museum reopens', 'Local News', 'Museum reopens'],
  [undefined, 'Museum reopens', 'Museum reopens', 'Read more'],
  ['Local News', undefined, 'Local News', 'Read more']
])('the link preview for site %s and title %s identifies the page', async(site, title, first, second) => {
  const {host, type} = previewHost({site_name: site, title, description: 'Read more'});
  await type('https://example.com');
  expect(host.setTopInfo).toHaveBeenCalledWith(expect.objectContaining({title: first, subtitle: second}));
});

test.each([false, true])('the preview menu uses a thumbnail unless the draft enlarges the article photo: %s', async(enlarged) => {
  const url = 'https://example.com';
  const {host, type} = previewHost({
    type: 'article', title: 'Museum reopens', description: 'Read more',
    pFlags: {has_large_media: true}, photo: referencePhoto('2', [1])
  });
  const below = {checkboxField: new CheckboxField({asRadio: true, name: 'position'})};
  const larger = {checkboxField: new CheckboxField({asRadio: true, name: 'size', checked: true})};
  const smaller = {checkboxField: new CheckboxField({asRadio: true, name: 'size'})};
  const webPageElements = {below, smaller, larger};
  const menu = document.createElement('form');
  menu.append(larger.checkboxField.input, smaller.checkboxField.input);
  const processingDraftMessage = enlarged ? draftMessage({
    message: url, media: {_: 'inputMediaWebPage', pFlags: {force_large_media: true}, url}
  }) : undefined;
  Object.assign(host, {webPageElements, processingDraftMessage});
  await type(url);
  expect(smaller.checkboxField.checked).toBe(!enlarged);
  expect(larger.checkboxField.checked).toBe(enlarged);
  expect(host).toHaveProperty('webPageOptions', enlarged ? {optional: true, largeMedia: true} : {optional: true});
});

describe('a preview gone by itself is not refused for the message', () => {
  test('as the link grew into one without a page', async() => {
    const {host, getWebPage, type} = previewHost();
    await type('https://example.com');
    expect(host.willSendWebPage).toBeTruthy();
    getWebPage.mockResolvedValueOnce({_: 'webPageEmpty', id: '2'} as any);
    await type('https://example.com/page');
    expect(host.willSendWebPage).toBeNull();
    expect(host.noWebPage).toBeUndefined();
  });
});

test('a preview refused for a link comes back with another one, or once the text has no link', async() => {
  const {host, getWebPage, type} = previewHost();
  await type('https://example.com');
  host.onHelperCancel();
  await type('https://example.com and more');
  expect(host.noWebPage).toBe(true);
  expect(getWebPage).toHaveBeenCalledOnce();

  // * the page is not here yet, and the message could go before it
  void type('https://telegram.org');
  expect(host.noWebPage).toBeUndefined();

  host.onHelperCancel();
  await type('no link');
  expect(host.noWebPage).toBeUndefined();
});

describe('the preview of an edited message', () => {
  const SENT = 'https://example.com';
  const PAGE = 'https://www.example.com/';
  const edit = () => {
    const composer = previewHost();
    composer.host.editMessage = {
      _: 'message',
      pFlags: {},
      message: SENT,
      entities: parseEntities(SENT),
      media: {_: 'messageMediaWebPage', pFlags: {force_small_media: true}, webpage: {_: 'webPage', url: PAGE}}
    } as any;
    return {...composer, host: composer.host as any};
  };

  test('stays while its link does', async() => {
    const {host, getWebPage, type} = edit();
    await type(SENT + ' and more');
    expect(getWebPage).toHaveBeenCalledExactlyOnceWith(PAGE);
    expect(host.webPageOptions.smallMedia).toBe(true);
  });

  test('is of the new link once the link is replaced', async() => {
    const {host, getWebPage, type} = edit();
    await type('https://telegram.org');
    expect(getWebPage).toHaveBeenCalledExactlyOnceWith('https://telegram.org');
    expect(host.webPageOptions.smallMedia).toBeUndefined();
  });

  test('comes back with its link', async() => {
    const {host, getWebPage, type} = edit();
    await type(SENT);
    await type('no link');
    expect(host.willSendWebPage).toBeNull();
    await type(SENT);
    expect(getWebPage).toHaveBeenLastCalledWith(PAGE);
    expect(host.willSendWebPage).toBeTruthy();
    expect(host.noWebPage).toBeUndefined();
  });
});

describe('an edited message sent without a preview', () => {
  const edit = (message: string) => {
    const composer = previewHost();
    composer.host.editMessage = {_: 'message', pFlags: {}, message, entities: parseEntities(message)} as any;
    return composer;
  };

  test.each([
    ['its text changed', 'https://example.com', 'https://example.com fixed'],
    ['its link has no protocol, which the server previews by itself', 'example.com', 'example.com fixed'],
    ['another link put after its own', 'https://example.com', 'https://example.com https://telegram.org'],
    ['another link put before its own', 'https://example.com', 'https://telegram.org https://example.com'],
    ['its link corrected', 'https://exmaple.com', 'https://example.com']
  ])('stays without one: %s', async(_, sent, edited) => {
    const {host, getWebPage, type} = edit(sent);
    await type(edited);
    expect(getWebPage).not.toHaveBeenCalled();
    expect(host.noWebPage).toBe(true);
  });

  test('gets one for its first link', async() => {
    const {host, getWebPage, type} = edit('no link');
    await type('https://telegram.org');
    expect(getWebPage).toHaveBeenCalledExactlyOnceWith('https://telegram.org');
    expect(host.willSendWebPage).toBeTruthy();
    expect(host.noWebPage).toBeUndefined();
  });
});

test('the reply under a preview comes back when rich content suppresses the preview', async() => {
  const {editor} = mounted;
  const {host, process} = previewHost();
  editor.setTextWithEntities('https://example.com');
  process();
  await host.getWebPagePromise;
  const showReply = vi.fn();
  Object.assign(host, {helperType: 'reply', helperFunc: showReply});
  editor.setExpanded(true);
  editor.toggleHeading(1);
  process();
  expect(host.willSendWebPage).toBeNull();
  expect(showReply).toHaveBeenCalledOnce();
  expect(host.clearHelper).not.toHaveBeenCalled();
});

test('plain URLs retain previews, rich content suppresses them, and returning to plain restores them', async() => {
  const {editor} = mounted;
  const {host, getWebPage, process} = previewHost();
  editor.setTextWithEntities('https://example.com');
  expect(editor.getMode()).toBe('plain');
  process();
  await host.getWebPagePromise;
  expect(getWebPage).toHaveBeenCalledTimes(1);
  expect(host.willSendWebPage).toBeTruthy();
  expect(host.noWebPage).toBeUndefined();
  editor.setExpanded(true);
  editor.toggleHeading(1);
  expect(editor.getMode()).toBe('rich');
  process();
  expect(host.willSendWebPage).toBeNull();
  expect(host.noWebPage).toBe(true);
  expect(getWebPage).toHaveBeenCalledTimes(1);
  editor.setExpanded(false);
  editor.setTextWithEntities('https://example.com');
  process();
  await host.getWebPagePromise;
  expect(getWebPage).toHaveBeenCalledTimes(2);
  expect(host.noWebPage).toBeUndefined();
});

test('a cancelled preview cannot win against a fresh request for the same URL', async() => {
  const {editor} = mounted;
  const {host, getWebPage, process} = previewHost();
  const old = deferredPromise<any>();
  const fresh = deferredPromise<any>();
  getWebPage.mockReturnValueOnce(old).mockReturnValueOnce(fresh);
  editor.setTextWithEntities('https://example.com');
  process();
  const oldRequest = host.getWebPagePromise;
  editor.setExpanded(true);
  editor.toggleHeading(1);
  process();
  editor.setExpanded(false);
  editor.setTextWithEntities('https://example.com');
  process();
  const freshRequest = host.getWebPagePromise;
  old.resolve({_: 'webPage', pFlags: {}, title: 'Old'});
  await oldRequest;
  expect(host.setTopInfo).not.toHaveBeenCalled();
  fresh.resolve({_: 'webPage', pFlags: {}, title: 'Fresh'});
  await freshRequest;
  expect(host.setTopInfo).toHaveBeenCalledWith(expect.objectContaining({title: 'Fresh'}));
});
