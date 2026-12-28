// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import {createSignal} from 'solid-js';
import {Message, Page, PageBlock, PageButton, PageCaption, RichMessage, RichText} from '@layer';
import {InstantViewBlocks, type InstantViewRichTextOptions} from '@components/instantView';
import {expandTextMatchDetails} from '@components/instantView/details';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import {ADDRESS_ENDING_IN_ANOTHER, blockquoteBlocks, callback, concat, details, linkButton, linkStyled, paragraph, textUrl} from '@/tests/helpers/richText';
import {RICH_TEXT_BUTTON_SELECTOR} from '@lib/richTextProcessor/richTextButtons';
import Modes from '@config/modes';
import {RichMessageBubble, isRichMessageButtonTarget, isRichMessageTarget} from '@components/chat/bubbles/richMessage';
import {
  getMaximumHeightMediaSize,
  getPageButtonClasses,
  instantViewStyles
} from '@components/instantViewFormatting';

const mocks = vi.hoisted(() => ({
  getRichMessage: vi.fn(),
  canEditMessage: vi.fn(async() => true),
  toggleRichMessageChecklist: vi.fn(async() => true),
  processMessageForTranslation: vi.fn(),
  translateRichMessage: vi.fn(),
  translationEnabled: vi.fn(() => false),
  translationLanguage: vi.fn(() => 'de'),
  openInstantViewInAppBrowser: vi.fn(),
  onMediaSpoilerClick: vi.fn(),
  showTooltip: vi.fn((_options: any) => ({close: vi.fn()})),
  pageButtonClick: vi.fn(),
  getRichPageButtonHandler: vi.fn((_options: any): any => ({
    as: 'button',
    classNames: [],
    refCallbacks: [],
    onClick: mocks.pageButtonClick
  })),
  documentProps: vi.fn((_props: any) => {}),
  customEmojiRendererAdds: vi.fn((_textColor: string | undefined, _docIds: string[]) => {}),
  wrapMediaSpoiler: vi.fn(async(_options: any) => {
    const element = document.createElement('div');
    element.className = 'media-spoiler-container';
    return element;
  })
}));

vi.hoisted(() => {
  class IntersectionObserverMock {
    constructor(private callback: IntersectionObserverCallback) {}

    disconnect() {}

    // Everything rendered by these tests is on screen, so report it the way a
    // real observer does: asynchronously, right after `observe`.
    observe(element: Element) {
      queueMicrotask(() => this.callback(
        [{isIntersecting: true, target: element} as IntersectionObserverEntry],
        this as unknown as IntersectionObserver
      ));
    }

    unobserve() {}
  }

  Object.defineProperty(window, 'IntersectionObserver', {
    configurable: true,
    value: IntersectionObserverMock
  });
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: (): null => null
  });
  Object.defineProperty(window, 'CSS', {
    configurable: true,
    value: {supports: () => false}
  });
});

vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({
    i18n: (key: string) => key,
    I18n: {format: (key: string) => key},
    rootScope: {
      managers: {
        appMessagesManager: {
          getRichMessage: mocks.getRichMessage,
          canEditMessage: mocks.canEditMessage,
          toggleRichMessageChecklist: mocks.toggleRichMessageChecklist
        },
        acknowledged: {
          appTranslationsManager: {
            translateRichMessage: mocks.translateRichMessage
          }
        }
      }
    },
    usePeerTranslation: () => ({
      enabled: mocks.translationEnabled,
      language: mocks.translationLanguage
    }),
    wrapEmojiText: (value: string) => value,
    Row: Object.assign((props: any) => props.children, {
      Title: (props: any) => props.children,
      Subtitle: (props: any) => props.children,
      Media: (props: any) => props.children
    }),
    PhotoTsx: (props: any) => {
      const element = document.createElement('div');
      element.style.width = '120px';
      element.style.height = '80px';
      props.ref?.(element);
      queueMicrotask(() => props.onResult?.());
      return element;
    },
    VideoTsx: (props: any) => {
      const element = document.createElement('div');
      element.style.width = '160px';
      element.style.height = '90px';
      props.ref?.(element);
      queueMicrotask(() => props.onResult?.());
      return element;
    },
    DocumentTsx: (props: any) => {
      mocks.documentProps(props);
      return document.createElement('div');
    }
  })
}));

vi.mock('@lib/customEmoji/renderer', () => ({
  CustomEmojiRendererElement: {
    create: (options: {textColor?: string}) => Object.assign(document.createElement('div'), {
      textColor: () => options?.textColor,
      add: ({addCustomEmojis}: {addCustomEmojis: Map<string, unknown>}) => {
        mocks.customEmojiRendererAdds(options?.textColor, [...addCustomEmojis.keys()]);
        return Promise.resolve();
      }
    })
  }
}));

vi.mock('@stores/peerLanguage', () => ({
  processMessageForTranslation: mocks.processMessageForTranslation
}));

vi.mock('@components/browser', () => ({
  openInstantViewInAppBrowser: mocks.openInstantViewInAppBrowser
}));

vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({
  default: class {},
  hotReloadGuard: {}
}));

vi.mock('@components/tooltip', () => ({
  default: mocks.showTooltip
}));

vi.mock('@components/wrappers/mediaSpoiler', () => ({
  default: mocks.wrapMediaSpoiler,
  captureVideoFocus: vi.fn(),
  onMediaSpoilerClick: mocks.onMediaSpoilerClick
}));

vi.mock('@components/wrappers/keyboardButton', () => ({
  getRichPageButtonHandler: mocks.getRichPageButtonHandler
}));

const text = (value: string): RichText => ({_: 'textPlain', text: value});
type MountOptions = {
  chat?: any,
  message?: Message.message,
  richTextOptions?: InstantViewRichTextOptions,
  unfoldQuotes?: boolean
};
const mountBlocks = (container: HTMLElement, blocks: Page.page['blocks'], options: MountOptions = {}) => render(() => (
  <InstantViewBlocks
    webPageId={0}
    page={page(blocks)}
    chat={options.chat}
    message={options.message}
    richTextOptions={options.richTextOptions}
    unfoldQuotes={options.unfoldQuotes}
    openNewPage={() => {}}
    collapse={() => {}}
  />
), container);
const page = (blocks: Page.page['blocks']): Page.page => ({
  _: 'page',
  pFlags: {},
  url: '',
  blocks,
  photos: [],
  documents: [],
  views: 0
});

describe('Instant View lists', () => {
  let container: HTMLDivElement;
  let dispose: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.translationEnabled.mockReturnValue(false);
    mocks.translationLanguage.mockReturnValue('de');
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    dispose?.();
    document.body.replaceChildren();
  });

  test('renders checklist controls for text and block list items without replacing ordered markers', () => {
    const page: Page.page = {
      _: 'page',
      pFlags: {},
      url: '',
      blocks: [
        {
          _: 'pageBlockList',
          items: [
            {_: 'pageListItemText', pFlags: {checkbox: true}, text: text('Text task')},
            {
              _: 'pageListItemBlocks',
              pFlags: {checkbox: true, checked: true},
              blocks: [{_: 'pageBlockParagraph', text: text('Block task')}]
            },
            {
              _: 'pageListItemBlocks',
              pFlags: {},
              blocks: [{_: 'pageBlockParagraph', text: text('Plain block')}]
            }
          ]
        },
        {
          _: 'pageBlockOrderedList',
          pFlags: {},
          items: [
            {
              _: 'pageListOrderedItemText',
              pFlags: {checkbox: true},
              num: 'A',
              text: text('Ordered text task')
            },
            {
              _: 'pageListOrderedItemBlocks',
              pFlags: {checkbox: true, checked: true},
              num: 'B',
              blocks: [{_: 'pageBlockParagraph', text: text('Ordered block task')}]
            }
          ]
        }
      ],
      photos: [],
      documents: [],
      views: 0
    };
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const items = Array.from(container.querySelectorAll('li'));
    const lists = Array.from(container.querySelectorAll('ul, ol'));
    const taskCheckboxSelector = `.${instantViewStyles.TaskCheckbox}`;

    expect(items).toHaveLength(5);
    expect(lists[0].classList.contains(instantViewStyles.ListChecklist)).toBe(false);
    expect(lists[1].classList.contains(instantViewStyles.ListChecklist)).toBe(true);
    expect(container.querySelectorAll(taskCheckboxSelector)).toHaveLength(4);
    expect(items.find((item) => item.textContent.includes('Text task'))?.querySelector(taskCheckboxSelector)).toBeTruthy();
    expect(items.find((item) => item.textContent.includes('Block task'))?.querySelector(taskCheckboxSelector)).toBeTruthy();
    expect(items.find((item) => item.textContent.includes('Plain block'))?.querySelector(taskCheckboxSelector)).toBeNull();

    const orderedItems = Array.from(container.querySelectorAll('ol > li'));
    expect(orderedItems[0].querySelector(`.${instantViewStyles.ListItemNumber}`)?.textContent).toBe('A. ');
    expect(orderedItems[1].querySelector(`.${instantViewStyles.ListItemNumber}`)?.textContent).toBe('B. ');
    expect(orderedItems.every((item) => !!item.querySelector(taskCheckboxSelector))).toBe(true);
  });

  test('an article with no date of publication names its author alone, not today', () => {
    dispose = mountBlocks(container, [{_: 'pageBlockAuthorDate', author: text('Author'), published_date: 0}]);
    expect(container.textContent!.trim()).toBe('Author');
  });

  test('an article with neither an author nor a date has no empty line for them', () => {
    dispose = mountBlocks(container, [{_: 'pageBlockAuthorDate', author: {_: 'textEmpty'}, published_date: 0}]);
    expect(container.querySelector('.secondary')).toBeNull();
  });

  test('the author given to an article later is shown', () => {
    const [shown, setShown] = createSignal(page([{_: 'pageBlockAuthorDate', author: {_: 'textEmpty'}, published_date: 0}]));
    dispose = render(() => <InstantViewBlocks webPageId={0} page={shown()} openNewPage={() => {}} collapse={() => {}} />, container);
    setShown(page([{_: 'pageBlockAuthorDate', author: text('Author'), published_date: 0}]));
    expect(container.textContent!.trim()).toBe('Author');
  });

  test('a post put into an article shows its caption, and no date when it has none', () => {
    dispose = mountBlocks(container, [{
      _: 'pageBlockEmbedPost',
      url: '',
      webpage_id: 0,
      author_photo_id: 0,
      author: 'Author',
      date: 0,
      blocks: [{_: 'pageBlockParagraph', text: text('The post')}],
      caption: {_: 'pageCaption', text: text('The caption'), credit: {_: 'textEmpty'}}
    }]);
    expect(container.textContent).toMatch(/^\s*Author\s*The post\s*The caption\s*$/);
  });

  test('uses the shared preformatted wrapper geometry for code headers', () => {
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([{
          _: 'pageBlockPreformatted',
          language: 'javascript',
          text: text('const answer = 42;')
        }])}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const wrapper = container.querySelector<HTMLElement>(
      `.${instantViewStyles.PreformattedWrapper}`
    );
    const header = wrapper?.querySelector<HTMLElement>('.code-header');
    expect(wrapper).not.toBeNull();
    expect(header).not.toBeNull();
    expect(header?.closest(`.${instantViewStyles.PreformattedWrapper}`)).toBe(wrapper);
  });

  test('reports the structural path of an interactive nested checklist item', () => {
    const onChecklistToggle = vi.fn();
    const nestedPage = page([{
      _: 'pageBlockDetails',
      pFlags: {open: true},
      title: text('Details'),
      blocks: [{
        _: 'pageBlockList',
        items: [{
          _: 'pageListItemBlocks',
          pFlags: {},
          blocks: [{
            _: 'pageBlockList',
            items: [{
              _: 'pageListItemText',
              pFlags: {checkbox: true},
              text: text('Nested task')
            }]
          }]
        }]
      }]
    }]);

    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={nestedPage}
        openNewPage={() => {}}
        collapse={() => {}}
        onChecklistToggle={onChecklistToggle}
      />
    ), container);

    const checkbox = container.querySelector<HTMLButtonElement>(
      `.${instantViewStyles.TaskCheckboxButton}`
    );
    expect(checkbox?.getAttribute('role')).toBe('checkbox');
    expect(checkbox?.getAttribute('aria-checked')).toBe('false');
    checkbox?.click();
    expect(onChecklistToggle).toHaveBeenCalledWith([0, 0, 0, 0, 0], true);
  });

  test('renders server-provided numeric markers and preserves ordered value/type attributes', () => {
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([{
          _: 'pageBlockOrderedList',
          pFlags: {reversed: true},
          start: 8,
          type: 'A',
          items: [
            {_: 'pageListOrderedItemText', pFlags: {}, num: '8', value: 8, type: 'i', text: text('Eight')},
            {_: 'pageListOrderedItemText', pFlags: {}, num: '7', value: 7, text: text('Seven')}
          ]
        }])}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const list = container.querySelector('ol')!;
    const items = Array.from(list.querySelectorAll('li'));
    const numberSelector = `.${instantViewStyles.ListItemNumber}`;
    expect(list.reversed).toBe(true);
    expect(list.start).toBe(8);
    expect(list.type).toBe('A');
    expect(items[0].value).toBe(8);
    expect(items[0].type).toBe('i');
    expect(items[0].querySelector(numberSelector)?.textContent).toBe('8. ');
    expect(items[1].querySelector(numberSelector)?.textContent).toBe('7. ');
  });
});

describe('Instant View rich rendering', () => {
  let container: HTMLDivElement;
  let dispose: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    dispose?.();
    document.body.replaceChildren();
    Modes.a11y = false;
  });

  test('chooses the media producing the tallest slideshow viewport', () => {
    expect(getMaximumHeightMediaSize([
      {height: 90, width: 160},
      {height: 80, width: 120}
    ])).toEqual({height: 80, width: 120});
  });

  test('renders an optimistic input map instead of an unsupported block', () => {
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([{
          _: 'inputPageBlockMap',
          geo: {_: 'inputGeoPoint', lat: 25.2, long: 55.3},
          zoom: 12,
          w: 320,
          h: 180,
          caption: {
            _: 'pageCaption',
            text: text('Map caption'),
            credit: {_: 'textEmpty'}
          }
        }])}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    expect(container.textContent).toContain('Map caption');
    expect(container.textContent).not.toContain('Unsupported');
    expect(container.querySelector<HTMLAnchorElement>('a')?.href).toContain('25.2,55.3');
  });

  test('uses the explicit targets of email and phone rich text and renders the new side of a diff', () => {
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([{
          _: 'pageBlockParagraph',
          text: {
            _: 'textConcat',
            texts: [
              {_: 'textEmail', email: 'real@example.com', text: text('Email us')},
              text(' '),
              {_: 'textPhone', phone: '+123456', text: text('Call us')},
              text(' '),
              {_: 'textDiff', text: text('new version'), old_text: text('old version')}
            ]
          }
        }])}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const links = Array.from(container.querySelectorAll('a'));
    expect(links[0].getAttribute('href')).toBe('mailto:real@example.com');
    expect(links[0].textContent).toBe('Email us');
    expect(links[1].getAttribute('href')).toBe('tel:+123456');
    expect(links[1].textContent).toBe('Call us');
    expect(container.textContent).toContain('new version');
    expect(container.textContent).not.toContain('old version');
  });

  test('renders both sides of rich textDiff in AI display mode', () => {
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([{
          _: 'pageBlockParagraph',
          text: {
            _: 'textDiff',
            text: {_: 'textBold', text: text('new version')},
            old_text: {_: 'textItalic', text: text('old version')}
          }
        }])}
        openNewPage={() => {}}
        collapse={() => {}}
        displayTextDiff
      />
    ), container);

    const deleted = container.querySelector('.markup-diff-delete');
    const inserted = container.querySelector('.markup-diff-insert');
    expect(deleted?.textContent).toBe('old version');
    expect(inserted?.textContent).toBe('new version');
    expect(deleted?.querySelector('em')).not.toBeNull();
    expect(inserted?.querySelector('strong')).not.toBeNull();
  });

  test('opens a tg-reference footnote in the existing tooltip instead of scrolling', () => {
    const scrollToElement = vi.fn();
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([
          {
            _: 'pageBlockParagraph',
            text: {_: 'textUrl', webpage_id: 0, url: '#fn-note', text: text('1')}
          },
          {
            _: 'pageBlockFooter',
            text: {_: 'textAnchor', name: 'fn-note', text: text('Footnote definition')}
          }
        ])}
        openNewPage={() => {}}
        collapse={() => {}}
        scrollToElement={scrollToElement}
      />
    ), container);

    const reference = container.querySelector('.tg-reference')!;
    expect(reference.id).not.toBe('fn-note');
    expect(reference.id.endsWith('fn-note')).toBe(true);
    expect(document.getElementById('fn-note')).toBeNull();

    const link = container.querySelector('a.anchor-url') as HTMLAnchorElement;
    link.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));

    expect(mocks.showTooltip).toHaveBeenCalledOnce();
    expect(mocks.showTooltip.mock.calls[0][0].textElement.textContent).toBe('Footnote definition');
    expect(scrollToElement).not.toHaveBeenCalled();
  });

  test('finds an anchor with a non-ASCII name by the percent-encoded fragment of a link', () => {
    const scrollToElement = vi.fn();
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([
          {
            _: 'pageBlockParagraph',
            text: {_: 'textUrl', webpage_id: 0, url: '#' + encodeURIComponent('раздел'), text: text('go')}
          },
          {_: 'pageBlockAnchor', name: 'раздел'}
        ])}
        openNewPage={() => {}}
        collapse={() => {}}
        scrollToElement={scrollToElement}
      />
    ), container);

    const link = container.querySelector('a.anchor-url') as HTMLAnchorElement;
    link.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));

    expect(scrollToElement).toHaveBeenCalledOnce();
  });

  test('makes details a keyboard-native disclosure with synchronized aria and inert state', () => {
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([details(text('More'), 'Hidden')])}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const button = container.querySelector(`.${instantViewStyles.DetailsSummary}`) as HTMLButtonElement;
    const content = document.getElementById(button.getAttribute('aria-controls')!) as HTMLDivElement;
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(content.getAttribute('role')).toBe('region');
    expect(content.getAttribute('aria-labelledby')).toBe(button.id);
    expect(content.getAttribute('aria-hidden')).toBe('true');
    expect(content.inert).toBe(true);
    expect(
      container.querySelector(`.${instantViewStyles.Details} > .${instantViewStyles.Border}`)
    ).toBeNull();

    button.click();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(content.getAttribute('aria-hidden')).toBe('false');
    expect(content.inert).toBe(false);
  });

  test('opens the collapsed details a highlighted match is in, laid out open as the call returns, and keeps them open', () => {
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([{
          _: 'pageBlockDetails',
          pFlags: {},
          title: text('Outer'),
          blocks: [{
            _: 'pageBlockDetails',
            pFlags: {},
            title: text('Inner'),
            blocks: [{_: 'pageBlockParagraph', text: text('Quoted words')}]
          }]
        }, {
          _: 'pageBlockDetails',
          pFlags: {},
          title: text('Other'),
          blocks: [{_: 'pageBlockParagraph', text: text('Elsewhere')}]
        }])}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>(`.${instantViewStyles.DetailsSummary}`));
    const contents = buttons.map((button) => document.getElementById(button.getAttribute('aria-controls')!)!);
    expect(expandTextMatchDetails(container, {type: 'quote', text: 'Quoted words'})).toBe(true);
    expect(buttons.map((button) => button.getAttribute('aria-expanded'))).toEqual(['true', 'true', 'false']);
    expect(contents.map((content) => content.classList.contains(instantViewStyles.DetailsContentOpen))).toEqual([true, true, false]);
    expect(contents.map((content) => content.inert)).toEqual([false, false, true]);
    expect(contents.map((content) => content.style.transition)).toEqual(['', '', '']);
  });

  test('unfolds the folded quote a highlighted match is in, the quote of blocks kept from before its flags too', async() => {
    dispose = mountBlocks(container, [
      blockquoteBlocks([paragraph(text('First')), paragraph(text('Quoted words'))], {collapsed: true}),
      {_: 'pageBlockBlockquoteBlocks', blocks: [paragraph(text('Older'))], caption: {_: 'textEmpty'}} as PageBlock
    ]);
    await Promise.resolve();

    const [folded, older] = Array.from(container.querySelectorAll('blockquote'));
    expect(older.textContent).toBe('Older');
    expect(older.classList.contains('quote-like-collapsable')).toBe(false);
    folded.classList.add('is-truncated');
    expect(expandTextMatchDetails(container, {type: 'quote', text: 'Quoted words'})).toBe(false);
    expect(folded.classList.contains('is-expanded')).toBe(true);
  });

  test.each([
    ['a chat\'s preview', {chat: {isPreview: true}}],
    ['a page shown without presses (the AI editor\'s preview)', {unfoldQuotes: true}]
  ])('shows a folded quote whole in %s, which takes no presses', async(_, options) => {
    dispose = mountBlocks(container, [blockquoteBlocks([paragraph(text('All of it'))], {collapsed: true})], options);
    await Promise.resolve();

    const quote = container.querySelector('blockquote')!;
    expect(quote.classList.contains('quote-like-collapsable')).toBe(false);
    expect(quote.querySelector('.quote-like-collapse')).toBeNull();
  });

  test('renders pullquotes with the same structural classes as the editor', () => {
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([{
          _: 'pageBlockPullquote',
          text: text('Quoted text'),
          caption: text('Author')
        }])}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const pullquote = container.querySelector<HTMLElement>(`.${instantViewStyles.Pullquote}`);
    const quote = pullquote?.querySelector<HTMLElement>(`.${instantViewStyles.PullquoteText}`);
    const author = pullquote?.querySelector<HTMLElement>(`.${instantViewStyles.PullquoteAuthor}`);
    expect(pullquote?.classList.contains('quote-like')).toBe(true);
    expect(quote?.textContent).toBe('Quoted text');
    expect(quote?.classList.contains('text-italic')).toBe(true);
    expect(author?.textContent).toBe('Author');
    expect(author?.classList.contains(instantViewStyles.BlockquoteCaption)).toBe(true);
    expect(author?.classList.contains('text-bold')).toBe(true);
    expect(pullquote?.hasAttribute('data-pullquote')).toBe(true);
    expect(quote?.hasAttribute('data-pullquote-text')).toBe(true);
    expect(author?.hasAttribute('data-pullquote-caption')).toBe(true);
  });

  test('keeps the source of every formula in the composer\'s markup', async() => {
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page([
          {_: 'pageBlockParagraph', text: {_: 'textConcat', texts: [text('Energy '), {_: 'textMath', source: 'E=mc^2'}]}},
          {_: 'pageBlockMath', source: '\\frac{a}{b}'}
        ])}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const block = container.querySelector<HTMLElement>('[data-block-math]');
    expect(block?.dataset.source).toBe('\\frac{a}{b}');
    await vi.waitFor(() => expect(container.querySelector<HTMLElement>('[data-inline-math]')?.dataset.source).toBe('E=mc^2'));
  });

  test('plays an audio of a rich message from that message, in a slot of its own', () => {
    const audio = {_: 'document', id: 7, type: 'audio', attributes: []} as any;
    const file = {_: 'document', id: 8, type: undefined as string | undefined, attributes: []} as any;
    const otherAudio = {_: 'document', id: 9, type: 'audio', attributes: []} as any;
    const caption = (): PageCaption => ({_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}});
    const blocks: Page.page['blocks'] = [
      {_: 'pageBlockAudio', audio_id: 7, caption: caption()},
      {_: 'pageBlockDocument', document_id: 8, caption: caption()},
      {_: 'pageBlockAudio', audio_id: 9, caption: caption()}
    ];
    const richMessage = {_: 'message', mid: 42, peerId: 10, pFlags: {}} as any as Message.message;
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={{...page(blocks), documents: [audio, file, otherAudio]}}
        message={richMessage}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const [audioProps, fileProps, otherAudioProps] = mocks.documentProps.mock.calls.map(([props]) => props);
    for(const [props, doc] of [[audioProps, audio], [otherAudioProps, otherAudio]]) {
      expect(props.message).toBe(richMessage);
      expect(props.doc).toBe(doc);
      expect(props.slot).toBeGreaterThan(0);
    }
    expect(otherAudioProps.slot).not.toBe(audioProps.slot);
    expect(fileProps.message).not.toBe(richMessage);
    expect(fileProps.message.media.document).toBe(file);
    expect(fileProps.slot).toBeUndefined();
    expect(audioProps.clickable).toBe(false);
    expect(fileProps.clickable).toBe(false);
  });

  test('downloads a file of a rich message by itself only as far as the chat\'s setting lets it', () => {
    const file = {_: 'document', id: 8, attributes: []} as any;
    const blocks: Page.page['blocks'] = [
      {_: 'pageBlockDocument', document_id: 8, caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}}
    ];
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={{...page(blocks), documents: [file]}}
        chat={{peerId: 10, autoDownload: {photo: 1, video: 2, file: 0}} as any}
        message={{_: 'message', mid: 42, peerId: 10, pFlags: {}} as any as Message.message}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    expect(mocks.documentProps).toHaveBeenCalledOnce();
    expect(mocks.documentProps.mock.calls[0][0].autoDownloadSize).toBe(0);
  });

  test('draws an empty paragraph of a message as an empty line, and leaves a page\'s alone', () => {
    const blocks: Page.page['blocks'] = [
      {_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'first'}},
      {_: 'pageBlockParagraph', text: {_: 'textEmpty'}},
      {_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'second'}}
    ];
    const emptyParagraph = () => container.querySelectorAll('p')[1];

    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page(blocks)}
        message={{_: 'message', mid: 42, peerId: 10, pFlags: {}} as any as Message.message}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    expect(emptyParagraph().querySelector('br')).not.toBeNull();
    expect(container.querySelectorAll('p')[0].querySelector('br')).toBeNull();

    dispose();
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={page(blocks)}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    expect(emptyParagraph().querySelector('br')).toBeNull();
  });

  test('gives a document row its hover on a page opened on its own', () => {
    const audio = {_: 'document', id: 7, type: 'audio', attributes: []} as any;
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={{
          ...page([
            {_: 'pageBlockAudio', audio_id: 7, caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}}
          ]),
          documents: [audio]
        }}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const calls = mocks.documentProps.mock.calls;
    expect(calls[calls.length - 1][0].clickable).toBe(true);
  });

  test('attaches the existing media spoiler to rich photos and videos', async() => {
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={{
          ...page([
            {
              _: 'pageBlockPhoto',
              pFlags: {spoiler: true},
              photo_id: 1,
              caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}
            },
            {
              _: 'pageBlockVideo',
              pFlags: {spoiler: true},
              video_id: 2,
              caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}
            },
            {
              _: 'pageBlockPhoto',
              pFlags: {},
              photo_id: 3,
              caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}
            }
          ]),
          photos: [
            {_: 'photo', id: 1, sizes: []} as any,
            {_: 'photo', id: 3, sizes: []} as any
          ],
          documents: [{_: 'document', id: 2, thumbs: []} as any]
        }}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    await vi.waitFor(() => expect(mocks.wrapMediaSpoiler).toHaveBeenCalledTimes(2));
    expect(mocks.wrapMediaSpoiler.mock.calls.map(([options]) => options.media.id)).toEqual([1, 2]);
    expect(container.querySelectorAll('.media-spoiler-container')).toHaveLength(2);
  });

  test('makes a photo or a video that opens the viewer a keyboard button', () => {
    Modes.a11y = true;
    dispose = render(() => (
      <InstantViewBlocks
        webPageId={0}
        page={{
          ...page([
            {_: 'pageBlockPhoto', pFlags: {}, photo_id: 1, caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}},
            {_: 'pageBlockVideo', pFlags: {}, video_id: 2, caption: {_: 'pageCaption', text: {_: 'textEmpty'}, credit: {_: 'textEmpty'}}}
          ]),
          photos: [{_: 'photo', id: 1, sizes: []} as any],
          documents: [{_: 'document', id: 2, thumbs: []} as any]
        }}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    const [photo, video] = Array.from(container.querySelectorAll<HTMLElement>('[role="button"]'));
    expect([photo.tabIndex, photo.getAttribute('aria-label')]).toEqual([0, 'AttachPhoto']);
    expect([video.tabIndex, video.getAttribute('aria-label')]).toEqual([0, 'AttachVideo']);
    const click = vi.fn();
    photo.addEventListener('click', click);
    photo.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    expect(click).toHaveBeenCalledTimes(1);
  });
});

describe('Instant View buttons (layer 229)', () => {
  const crown: RichText = {_: 'textCustomEmoji', document_id: '7', alt: '👑'};
  // * a pointer's click (detail 1): one with no detail is a keyboard's
  const click = (element: Element, detail = 1) => element.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail}));
  const inMessage = () => ({chat: {peerId: 1}, message: {_: 'message', mid: 5, peerId: 1} as Message.message});
  let container: HTMLDivElement;
  let dispose: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    dispose?.();
    document.body.replaceChildren();
  });

  const renderBlocks = (blocks: Page.page['blocks'], options?: MountOptions) => {
    dispose = mountBlocks(container, blocks, options);
  };

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  test('lays a row out with its alignment and each button with its style', () => {
    renderBlocks([{
      _: 'pageBlockButtonRow',
      pFlags: {align_center: true},
      buttons: [
        {
          _: 'pageButton',
          text: text('Site'),
          type: {_: 'inlineButtonTypeUrl', url: 'https://telegram.org'},
          style: {_: 'richButtonStyle', pFlags: {bg_primary: true}}
        },
        {_: 'pageButton', text: text('Soon'), type: {_: 'inlineButtonTypeDisabled'}},
        {_: 'pageButton', text: text('Press'), type: callback(1)}
      ]
    }]);

    const row = container.querySelector(`.${instantViewStyles.PageButtonRow}`)!;
    expect(row.classList.contains(instantViewStyles.PageButtonRowCenter)).toBe(true);
    const [site, soon, press] = Array.from(row.children) as HTMLElement[];
    expect(site.tagName).toBe('A');
    expect(site.getAttribute('href')).toBe('https://telegram.org');
    expect(site.classList.contains(instantViewStyles['PageButton-primary'])).toBe(true);
    expect(site.textContent).toContain('Site');
    expect((soon as HTMLButtonElement).disabled).toBe(true);
    expect((press as HTMLButtonElement).disabled).toBe(true);
  });

  test('a button with no text draws no pill', () => {
    renderBlocks([{
      _: 'pageBlockButtonRow',
      pFlags: {},
      buttons: [
        {_: 'pageButton', text: {_: 'textEmpty'}, type: {_: 'inlineButtonTypeUrl', url: 'https://telegram.org'}},
        {_: 'pageButton', text: text(' '), type: {_: 'inlineButtonTypeUrl', url: 'https://telegram.org'}},
        {_: 'pageButton', text: text('Site'), type: {_: 'inlineButtonTypeUrl', url: 'https://telegram.org'}}
      ]
    }]);

    const [empty, blank, site] = Array.from(container.querySelector(`.${instantViewStyles.PageButtonRow}`)!.children);
    expect(empty.classList.contains(instantViewStyles.PageButtonEmpty)).toBe(true);
    expect(blank.classList.contains(instantViewStyles.PageButtonEmpty)).toBe(true);
    expect(site.classList.contains(instantViewStyles.PageButtonEmpty)).toBe(false);
  });

  test('a coloured button inside the text paints its custom emoji in its own colour', async() => {
    renderBlocks([{
      _: 'pageBlockParagraph',
      text: {_: 'textConcat', texts: [
        {_: 'textCustomEmoji', document_id: '5', alt: '🙂'},
        text(' '),
        {
          _: 'textButton',
          text: {_: 'textConcat', texts: [crown, text(' Play')]},
          type: {_: 'inlineButtonTypeUrl', url: 'https://telegram.org'},
          style: {_: 'richButtonStyle', pFlags: {bg_primary: true}}
        }
      ]}
    }]);
    await flush();

    expect(mocks.customEmojiRendererAdds).toHaveBeenCalledWith('primary-text-color', ['5']);
    expect(mocks.customEmojiRendererAdds).toHaveBeenCalledWith('white', ['7']);
    const button = container.querySelector<HTMLElement>('[data-rich-button]')!;
    expect(button.querySelector(':scope > div:not(.c-ripple)')).not.toBeNull();
  });

  test('the buttons of all pages hold a limited number of custom emoji canvases between them', async() => {
    const style: PageButton['style'] = {_: 'richButtonStyle', pFlags: {bg_primary: true}};
    const type: PageButton['type'] = {_: 'inlineButtonTypeCopy', copy_text: 'x'};
    const blocks: Page.page['blocks'] = [
      {_: 'pageBlockParagraph', text: {_: 'textConcat', texts: new Array(150).fill({_: 'textButton', text: crown, type, style})}},
      {_: 'pageBlockButtonRow', pFlags: {}, buttons: new Array(10).fill({_: 'pageButton', text: crown, type, style})}
    ];
    const pages = [0, 1].map(() => {
      const host = document.createElement('div');
      container.append(host);
      return render(() => (
        <InstantViewBlocks webPageId={0} page={page(blocks)} openNewPage={() => {}} collapse={() => {}} />
      ), host);
    });
    await flush();

    const ownCanvases = () => mocks.customEmojiRendererAdds.mock.calls.filter(([textColor]) => textColor === 'white').length;
    expect(ownCanvases()).toBe(200);
    expect(mocks.customEmojiRendererAdds).toHaveBeenCalledWith('primary-text-color', ['7']);

    pages.forEach((dispose) => dispose());
    mocks.customEmojiRendererAdds.mockClear();
    renderBlocks(blocks);
    await flush();
    expect(ownCanvases()).toBe(160);
  });

  test('a block draws its custom emoji on a canvas of its own, laid over it', async() => {
    renderBlocks([
      {_: 'pageBlockParagraph', text: {_: 'textConcat', texts: [text('Go '), {_: 'textCustomEmoji', document_id: '5', alt: '🙂'}]}},
      {_: 'pageBlockParagraph', text: text('Plain')}
    ]);
    await flush();

    const [withEmoji, plain] = Array.from(container.querySelectorAll<HTMLElement>(`.${instantViewStyles.Paragraph}`));
    expect(withEmoji.classList.contains(instantViewStyles.EmojiCanvasHost)).toBe(true);
    expect(withEmoji.firstElementChild?.tagName).toBe('DIV');
    expect(plain.classList.contains(instantViewStyles.EmojiCanvasHost)).toBe(false);
    expect(mocks.customEmojiRendererAdds).toHaveBeenCalledWith('primary-text-color', ['5']);
  });

  test('a button the bot turns on in an edit is turned on', async() => {
    const row = (type: PageButton['type']): RichMessage.richMessage => ({
      _: 'richMessage',
      pFlags: {},
      blocks: [{_: 'pageBlockButtonRow', pFlags: {}, buttons: [{_: 'pageButton', text: text('Undo'), type}]}],
      photos: [],
      documents: []
    });
    const [displayed, setDisplayed] = createSignal<RichMessage>(row({_: 'inlineButtonTypeDisabled'}));
    dispose = render(() => (
      <RichMessageBubble
        message={{peerId: 10 as PeerId, mid: 42} as Message.message}
        chat={{peerId: 10 as PeerId} as any}
        richMessage={displayed}
        page={() => page(displayed().blocks)}
      />
    ), container);

    const button = container.querySelector<HTMLButtonElement>(`.${instantViewStyles.PageButton}`)!;
    expect(button.disabled).toBe(true);

    setDisplayed(row(callback(1)));
    await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>(`.${instantViewStyles.PageButton}`)!.disabled).toBe(false));
    expect(container.querySelector(`.${instantViewStyles.PageButton}`)!.classList.contains(instantViewStyles.PageButtonDisabled)).toBe(false);
  });

  test('a label of nothing but custom emoji is no text either', () => {
    const emoji: RichText = {_: 'textCustomEmoji', document_id: '1', alt: '♟'};
    const isEmpty = (label: RichText) => getPageButtonClasses(undefined, label).includes(instantViewStyles.PageButtonEmpty);
    expect(isEmpty(emoji)).toBe(true);
    expect(isEmpty({_: 'textConcat', texts: [emoji, text(' '), emoji]})).toBe(true);
    expect(isEmpty({_: 'textConcat', texts: [emoji, text(' New Game')]})).toBe(false);
  });

  test('a button inside the text is drawn in place and acts on click', async() => {
    const copy: RichText.textButton = {
      _: 'textButton',
      text: text('Copy'),
      type: {_: 'inlineButtonTypeCopy', copy_text: 'code'}
    };
    renderBlocks([{
      _: 'pageBlockParagraph',
      text: {_: 'textConcat', texts: [text('Press '), copy, text(' please')]}
    }]);

    const button = container.querySelector<HTMLElement>('[data-rich-button]')!;
    expect(button.textContent).toBe('Copy');
    expect(button.classList.contains(instantViewStyles.PageButtonInline)).toBe(true);
    expect(button.parentElement!.textContent).toBe('Press Copy please');

    simulateClickEvent(button);
    await flush();
    expect(mocks.getRichPageButtonHandler).toHaveBeenCalledWith(expect.objectContaining({
      button: copy,
      label: 'Copy',
      chat: undefined
    }));
    expect(mocks.pageButtonClick).toHaveBeenCalledTimes(1);
  });

  test('a link button inside the text opens its link from a press beside the label', async() => {
    renderBlocks([{
      _: 'pageBlockParagraph',
      text: {_: 'textButton', text: text('Site'), type: {_: 'inlineButtonTypeUrl', url: 'https://telegram.org'}}
    }]);

    const button = container.querySelector<HTMLElement>('[data-rich-button]')!;
    const link = button.querySelector('a')!;
    link.removeAttribute('onclick');
    const opened = vi.fn((e: Event) => e.preventDefault());
    link.addEventListener('click', opened);

    simulateClickEvent(button);
    await flush();
    expect(opened).toHaveBeenCalledTimes(1);
    expect(mocks.getRichPageButtonHandler).not.toHaveBeenCalled();
  });

  test('the label of a row\'s button has no link or button of its own', async() => {
    const address = ADDRESS_ENDING_IN_ANOTHER;
    const link = linkButton(address);
    const onEntitiesDisabled = vi.fn();
    renderBlocks([{
      _: 'pageBlockButtonRow',
      pFlags: {},
      buttons: [
        {_: 'pageButton', text: link, type: {_: 'inlineButtonTypeUrl', url: 'https://telegram.org/'}},
        {_: 'pageButton', text: link, type: {_: 'inlineButtonTypeDisabled'}},
        {_: 'pageButton', text: {_: 'textUrl', text: text(address), url: address, webpage_id: '0'}, type: {_: 'inlineButtonTypeCopy', copy_text: 'code'}}
      ]
    }], {richTextOptions: {onEntitiesDisabled}});
    await flush();

    const buttons = Array.from(container.querySelectorAll<HTMLElement>(`.${instantViewStyles.PageButtonRow} > *`));
    expect(buttons).toHaveLength(3);
    for(const button of buttons) {
      const label = button.querySelector(`.${instantViewStyles.PageButtonLabel}`)!;
      expect(label.textContent).toBe(address);
      expect(label.querySelector('a, [data-rich-button]')).toBeNull();
    }
    expect(buttons[0].getAttribute('href')).toBe('https://telegram.org/');
    expect(onEntitiesDisabled).not.toHaveBeenCalled();
  });

  test('inside a message a callback button answers through that message', async() => {
    const context = inMessage();
    renderBlocks([{
      _: 'pageBlockButtonRow',
      pFlags: {},
      buttons: [{_: 'pageButton', text: text('Press'), type: callback(1)}]
    }], context);

    const button = container.querySelector<HTMLButtonElement>(`.${instantViewStyles.PageButton}`)!;
    expect(button.disabled).toBe(false);
    button.click();
    await flush();
    expect(mocks.getRichPageButtonHandler).toHaveBeenCalledWith(expect.objectContaining(context));
    expect(mocks.pageButtonClick).toHaveBeenCalledTimes(1);
  });

  test('in a message a folded quote is left to the chat, which folds it on a touch screen\'s press', async() => {
    renderBlocks([blockquoteBlocks([paragraph(text('quote'))], {collapsed: true})], inMessage());
    await flush();

    const quote = container.querySelector('blockquote')!;
    quote.classList.add('is-expanded');
    quote.querySelector(`.${instantViewStyles.Paragraph}`)!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
    expect(quote.classList.contains('is-expanded')).toBe(true);
  });

  test('a callback button styled as a link is a link of the text, its emoji the text\'s; a disabled one is its label', async() => {
    renderBlocks([paragraph(concat(
      linkStyled(text('Press'), callback(1)),
      text(' '),
      linkStyled(crown, callback(2)),
      text(' '),
      linkStyled(text('Soon'), {_: 'inlineButtonTypeDisabled'}),
      text(' '),
      // * only a callback button can be a link: another keeps its pill
      linkStyled(text('Copy'), {_: 'inlineButtonTypeCopy', copy_text: 'x'})
    ))], inMessage());
    await flush();

    const [press, emoji, soon, copy] = Array.from(container.querySelectorAll<HTMLElement>(RICH_TEXT_BUTTON_SELECTOR));
    for(const element of [press, emoji]) {
      expect(element.classList.contains(instantViewStyles.PageButtonTextLink)).toBe(true);
      expect(element.classList.contains(instantViewStyles.PageButton)).toBe(false);
      expect(element.hasAttribute('data-text-link')).toBe(true);
      expect(element.getAttribute('role')).toBe('button');
      // * the chat leaves a button's presses to it, a double click's reply among them
      expect(isRichMessageButtonTarget(element)).toBe(true);
    }
    expect(isRichMessageButtonTarget(soon)).toBe(false);
    expect(emoji.querySelector('.custom-emoji-renderer, canvas')).toBeNull();
    expect(mocks.customEmojiRendererAdds).toHaveBeenCalledWith('primary-text-color', ['7']);
    expect(soon.classList.contains(instantViewStyles.PageButtonTextLink)).toBe(false);
    expect(soon.classList.contains(instantViewStyles.PageButtonInline)).toBe(false);
    expect(soon.hasAttribute('role')).toBe(false);
    expect(soon.hasAttribute('data-text-link')).toBe(false);
    expect(copy.classList.contains(instantViewStyles.PageButtonInline)).toBe(true);

    // * text that can be selected: pressed on its click, not on a touch device's mousedown, which starts a selection
    emoji.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, cancelable: true}));
    await flush();
    expect(mocks.pageButtonClick).not.toHaveBeenCalled();
    click(emoji);
    await flush();
    expect(mocks.getRichPageButtonHandler).toHaveBeenCalledWith(expect.objectContaining({
      button: expect.objectContaining({type: expect.objectContaining({data: new Uint8Array([2])})})
    }));
    expect(mocks.pageButtonClick).toHaveBeenCalledTimes(1);

    // * a press that ends a selection of its text only selects
    const selection = document.getSelection()!;
    selection.selectAllChildren(press);
    click(press);
    await flush();
    expect(mocks.pageButtonClick).toHaveBeenCalledTimes(1);
    // * a key presses it all the same
    click(press, 0);
    await flush();
    expect(mocks.pageButtonClick).toHaveBeenCalledTimes(2);
    // * a pill's text cannot be selected: a selection running across it does not keep it from being pressed
    selection.selectAllChildren(container);
    simulateClickEvent(copy);
    await flush();
    expect(mocks.pageButtonClick).toHaveBeenCalledTimes(3);
    selection.removeAllRanges();
  });

  test('a button\'s label holds no link of its own: the button takes the press, and Tab; what it reads keeps its direction', async() => {
    const label = concat(
      text('Mail '),
      {_: 'textEmail', text: text('me'), email: 'me@example.com'},
      text(' or '),
      {_: 'textPhone', text: text('+1 234'), phone: '+1234'},
      text(' or '),
      textUrl(text('read'), 'https://example.com/'),
      text(' '),
      {_: 'textMentionName', text: text('Ada'), user_id: 1},
      text(' '),
      {_: 'textAutoUrl', text: text('telegram.org')}
    );
    renderBlocks([paragraph(concat(
      linkStyled(label, callback(1)),
      text(' '),
      linkStyled(label, {_: 'inlineButtonTypeDisabled'}),
      text(' '),
      {_: 'textButton', text: label, type: callback(2)}
    ))], inMessage());
    await flush();

    const buttons = Array.from(container.querySelectorAll<HTMLElement>(RICH_TEXT_BUTTON_SELECTOR));
    expect(buttons).toHaveLength(3);
    for(const button of buttons) {
      expect(button.textContent).toBe('Mail me or +1 234 or read Ada telegram.org');
      expect(button.querySelector('a')).toBeNull();
      expect(Array.from(button.querySelectorAll('[dir="ltr"]'), (element) => element.textContent)).toContain('+1 234');
    }
  });
});

describe('Rich message clicks', () => {
  test('tells the bubble which clicks belong to the page', () => {
    const page = document.createElement('div');
    page.className = instantViewStyles.RichMessage;
    const photo = document.createElement('img');
    page.append(photo);
    const outside = document.createElement('img');
    document.body.append(page, outside);

    expect(isRichMessageTarget(photo)).toBe(true);
    expect(isRichMessageTarget(outside)).toBe(false);
    document.body.replaceChildren();
  });
});

describe('RichMessageBubble partial hydration', () => {
  let container: HTMLDivElement;
  let dispose: () => void;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.translationEnabled.mockReturnValue(false);
    mocks.translationLanguage.mockReturnValue('de');
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    dispose?.();
    document.body.replaceChildren();
  });

  test('optimistically toggles an editable original checklist and persists its path', async() => {
    const richMessage: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {},
      blocks: [{
        _: 'pageBlockList',
        items: [{
          _: 'pageListItemText',
          pFlags: {checkbox: true},
          text: text('Task')
        }]
      }],
      photos: [],
      documents: []
    };
    const message = {
      _: 'message',
      peerId: 10 as PeerId,
      mid: 42,
      pFlags: {}
    } as Message.message;

    dispose = render(() => (
      <RichMessageBubble
        message={message}
        richMessage={richMessage}
        page={page(richMessage.blocks)}
      />
    ), container);

    const selector = `.${instantViewStyles.TaskCheckboxButton}`;
    await vi.waitFor(() => expect(container.querySelector(selector)).toBeTruthy());
    const checkbox = container.querySelector<HTMLButtonElement>(selector)!;
    checkbox.click();

    expect(
      container.querySelector<HTMLButtonElement>(selector)?.getAttribute('aria-checked')
    ).toBe('true');
    expect(mocks.toggleRichMessageChecklist).toHaveBeenCalledWith({
      peerId: 10,
      mid: 42,
      path: [0, 0],
      checked: true,
      scheduled: false
    });
  });

  test('fetches the rest of a part when "Read more" is pressed and replaces its preview in place', async() => {
    const preview: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {part: true},
      blocks: [{_: 'pageBlockParagraph', text: text('Preview')}],
      photos: [],
      documents: []
    };
    const full: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {},
      blocks: [{_: 'pageBlockParagraph', text: text('Full message')}],
      photos: [],
      documents: []
    };
    mocks.getRichMessage.mockResolvedValue(full);

    dispose = render(() => (
      <RichMessageBubble
        message={{peerId: 10 as PeerId, mid: 42} as Message.message}
        richMessage={preview}
        page={page(preview.blocks)}
      />
    ), container);

    expect(container.textContent).toContain('Preview');
    const more = container.querySelector<HTMLButtonElement>(`.${instantViewStyles.RichMessageMore}`);
    expect(more).toBeTruthy();
    await Promise.resolve();
    expect(mocks.getRichMessage).not.toHaveBeenCalled();

    more!.click();
    await vi.waitFor(() => expect(container.textContent).toContain('Full message'));
    expect(container.textContent).not.toContain('Preview');
    expect(container.querySelector(`.${instantViewStyles.RichMessageMore}`)).toBeNull();
    expect(mocks.getRichMessage).toHaveBeenCalledOnce();
    expect(mocks.getRichMessage).toHaveBeenCalledWith(10, 42);
    expect(mocks.openInstantViewInAppBrowser).not.toHaveBeenCalled();
  });

  test('with the a11y layer, "Read more" hands the focus to where the part ended, not to the message\'s start', async() => {
    const a11y = Modes.a11y;
    Modes.a11y = true;
    const preview: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {part: true},
      blocks: [{_: 'pageBlockParagraph', text: text('Preview')}],
      photos: [],
      documents: []
    };
    const full: RichMessage.richMessage = {
      ...preview,
      pFlags: {},
      blocks: [...preview.blocks, {_: 'pageBlockParagraph', text: text('Full message')}]
    };
    mocks.getRichMessage.mockResolvedValue(full);

    dispose = render(() => (
      <RichMessageBubble
        message={{peerId: 10 as PeerId, mid: 42} as Message.message}
        richMessage={preview}
        page={page(preview.blocks)}
      />
    ), container);

    const more = container.querySelector<HTMLButtonElement>(`.${instantViewStyles.RichMessageMore}`)!;
    more.focus();
    more.click();
    await vi.waitFor(() => expect(document.activeElement?.textContent).toBe('Full message'));
    Modes.a11y = a11y;
  });

  test('a link to what a part does not show opens the rest, and goes there', async() => {
    const link: RichText = {_: 'textUrl', webpage_id: 0, url: '#later', text: text('to the end')};
    const preview: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {part: true},
      blocks: [{_: 'pageBlockParagraph', text: link}],
      photos: [],
      documents: []
    };
    const full: RichMessage.richMessage = {
      ...preview,
      pFlags: {},
      blocks: [...preview.blocks, {_: 'pageBlockAnchor', name: 'later'}, {_: 'pageBlockParagraph', text: text('The end')}]
    };
    mocks.getRichMessage.mockResolvedValue(full);
    const scrollToElement = vi.fn();

    dispose = render(() => (
      <RichMessageBubble
        message={{peerId: 10 as PeerId, mid: 42} as Message.message}
        richMessage={preview}
        page={page(preview.blocks)}
        scrollToElement={scrollToElement}
      />
    ), container);

    container.querySelector('a.anchor-url')!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
    expect(mocks.getRichMessage).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(scrollToElement).toHaveBeenCalledOnce());
    expect(container.textContent).toContain('The end');
  });

  test('a footnote whose text a part does not show opens over its mark once the rest is shown, as any footnote', async() => {
    const preview: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {part: true},
      blocks: [{_: 'pageBlockParagraph', text: {_: 'textUrl', webpage_id: 0, url: '#fn-note', text: text('1')}}],
      photos: [],
      documents: []
    };
    const full: RichMessage.richMessage = {
      ...preview,
      pFlags: {},
      blocks: [...preview.blocks, {_: 'pageBlockFooter', text: {_: 'textAnchor', name: 'fn-note', text: text('Footnote definition')}}]
    };
    mocks.getRichMessage.mockResolvedValue(full);
    const scrollToElement = vi.fn();

    dispose = render(() => (
      <RichMessageBubble
        message={{peerId: 10 as PeerId, mid: 42} as Message.message}
        richMessage={preview}
        page={page(preview.blocks)}
        scrollToElement={scrollToElement}
      />
    ), container);

    container.querySelector('a.anchor-url')!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
    await vi.waitFor(() => expect(mocks.showTooltip).toHaveBeenCalledOnce());
    expect(mocks.showTooltip.mock.calls[0][0].textElement.textContent).toBe('Footnote definition');
    expect(mocks.showTooltip.mock.calls[0][0].element.isConnected).toBe(true);
    expect(scrollToElement).not.toHaveBeenCalled();
  });

  test('reactively renders a translated rich page supplied by the message body without flattening its blocks', async() => {
    const original: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {},
      blocks: [{_: 'pageBlockHeading2', text: text('Original heading')}],
      photos: [],
      documents: []
    };
    const translated: RichMessage.richMessage = {
      _: 'richMessage',
      pFlags: {},
      blocks: [
        {_: 'pageBlockHeading2', text: text('Übersetzte Überschrift')},
        {
          _: 'pageBlockList',
          items: [{
            _: 'pageListItemText',
            pFlags: {checkbox: true},
            text: text('Aufgabe')
          }]
        }
      ],
      photos: [],
      documents: []
    };
    const [displayed, setDisplayed] = createSignal<RichMessage>(original);

    dispose = render(() => (
      <RichMessageBubble
        message={{peerId: 10 as PeerId, mid: 42} as Message.message}
        richMessage={displayed}
        page={() => page(displayed().blocks)}
        checklistsDisabled={true}
      />
    ), container);

    setDisplayed(translated);
    await vi.waitFor(() => expect(container.textContent).toContain('Übersetzte Überschrift'));
    expect(container.querySelector('h2')?.textContent).toBe('Übersetzte Überschrift');
    expect(container.querySelector(`.${instantViewStyles.TaskCheckbox}`)).toBeTruthy();
    expect(container.textContent).not.toContain('Original heading');
  });
});
