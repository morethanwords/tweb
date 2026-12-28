// @vitest-environment ./src/tests/domEnv.ts
import {batch, createSignal, onMount} from 'solid-js';
import {createStore, reconcile} from 'solid-js/store';
import {render} from 'solid-js/web';
import {Message, Page, PageBlock, PageListOrderedItem, RichText} from '@layer';
import styles from '@components/instantViewStyles';
import type {MessageTextPhase, TextRevealFrameScheduler} from '@components/chat/bubbleParts/solidMessageText';
import onQuoteClick from '@helpers/dom/onQuoteClick';
import {RICH_QUOTE_SOURCE_ATTRIBUTE, getRichQuoteSource} from '@components/chat/richQuoteSources';
import {getRichQuoteNodes} from '@lib/richQuote';
import canSaveMessageMedia from '@appManagers/utils/messages/canSaveMessageMedia';
import type TelegramWebView from '@components/telegramWebView';
import {blockquoteBlocks, details, paragraph} from '@/tests/helpers/richText';
import {tabFrame} from '@/tests/helpers/animationFrames';

type WebViewOptions = ConstructorParameters<typeof TelegramWebView>[0];

const instantViewMocks = vi.hoisted(() => ({
  openMedia: vi.fn(),
  wrapTelegramRichText: vi.fn(),
  photoMounted: vi.fn(),
  loadTemml: vi.fn(),
  generateStandaloneMessage: vi.fn(),
  scrollSave: vi.fn(),
  scrollRestore: vi.fn(),
  webViewDestroyed: vi.fn(),
  webViews: [] as Array<{
    iframe: HTMLIFrameElement,
    options: WebViewOptions,
    emitResize: (height: number) => void
  }>
}));

let InstantViewBlocks: typeof import('@components/instantView')['InstantViewBlocks'];
let createMessageTextRevealCoordinator:
  typeof import('@components/chat/bubbleParts/solidMessageText').createMessageTextRevealCoordinator;

beforeAll(async() => {
  class IntersectionObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  class ResizeObserverMock {
    observe() {}
    unobserve() {}
    disconnect() {}
  }

  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  vi.stubGlobal('CSS', {supports: () => false, escape: (value: string) => value});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.doMock('@lib/customEmoji/renderer', () => ({
    CustomEmojiRendererElement: {
      create: () => document.createElement('span')
    }
  }));
  vi.doMock('@components/telegramWebView', () => ({
    default: class {
      public iframe = document.createElement('iframe');
      private resizeListener: (event: {height: number}) => void;

      constructor(public options: WebViewOptions) {
        instantViewMocks.webViews.push(this);
      }

      public addEventListener(type: string, listener: (event: {height: number}) => void) {
        if(type === 'resize_frame') this.resizeListener = listener;
      }

      public emitResize(height: number) {
        this.resizeListener?.({height});
      }

      public onMount() {}

      public destroy() {
        instantViewMocks.webViewDestroyed();
      }
    }
  }));
  vi.doMock('@helpers/scrollSaver', () => ({
    default: class {
      public save() {
        instantViewMocks.scrollSave();
      }

      public restore() {
        instantViewMocks.scrollRestore();
      }
    }
  }));
  vi.doMock('@lib/solidjs/hotReloadGuard', () => ({
    useHotReloadGuard: () => ({
      DocumentTsx: (props: {message?: {media?: {document?: {id?: string | number}}}}) => (
        <div data-document-id={'' + (props.message?.media?.document?.id ?? '')} />
      ),
      PhotoTsx: (props: {
        photo?: {id?: number},
        ref?: (element: HTMLDivElement) => void,
        onResult?: () => void,
        onClick?: () => void
      }) => {
        onMount(() => {
          instantViewMocks.photoMounted(props.photo?.id);
          props.onResult?.();
        });
        return (
          <div
            ref={(element) => {
              element.style.width = '100px';
              element.style.height = '100px';
              props.ref?.(element);
            }}
            data-photo-id={props.photo?.id}
            onClick={props.onClick}
          >
            <span />
          </div>
        );
      },
      wrapEmojiText: (value: string) => value,
      rootScope: {
        managers: {
          appMessagesManager: {
            generateStandaloneOutgoingMessage: instantViewMocks.generateStandaloneMessage
          }
        }
      },
      AppMediaViewer: class {
        public setSearchContext() {
          return this;
        }

        public openMedia(options: unknown) {
          instantViewMocks.openMedia(options);
          return this;
        }
      },
      I18n: {format: () => ''}
    })
  }));
  const wrapTelegramRichText = await vi.importActual<typeof import('@lib/richTextProcessor/wrapTelegramRichText')>(
    '@lib/richTextProcessor/wrapTelegramRichText'
  );
  vi.doMock('@lib/richTextProcessor/wrapTelegramRichText', () => ({
    default: (...args: Parameters<typeof wrapTelegramRichText.default>) => {
      instantViewMocks.wrapTelegramRichText(...args);
      return wrapTelegramRichText.default(...args);
    }
  }));
  instantViewMocks.loadTemml.mockResolvedValue(createTemmlRenderer());
  vi.doMock('@helpers/math/loadTemml', () => ({default: instantViewMocks.loadTemml}));
  ({createMessageTextRevealCoordinator} =
    await import('@components/chat/bubbleParts/solidMessageText'));
  ({InstantViewBlocks} = await import('@components/instantView'));
});

const text = (value: string): RichText => ({_: 'textPlain', text: value});
const caption = {
  _: 'pageCaption',
  text: {_: 'textEmpty'},
  credit: {_: 'textEmpty'}
} as const;

function photoBlock(id: number): PageBlock.pageBlockPhoto {
  return {_: 'pageBlockPhoto', pFlags: {}, photo_id: id, caption};
}

function makeMediaPage(ids: number[], collage = false): Page.page {
  const blocks = ids.map(photoBlock);
  return {
    _: 'page',
    pFlags: {},
    url: '',
    blocks: collage ? [{_: 'pageBlockCollage', items: blocks, caption}] : blocks,
    photos: ids.map((id) => ({_: 'photo', id, date: id}) as any),
    documents: [],
    views: 0
  };
}

function makeBlocksPage(blocks: PageBlock[], documents: Page.page['documents'] = []): Page.page {
  return {
    _: 'page',
    pFlags: {},
    url: '',
    blocks,
    photos: [],
    documents,
    views: 0
  };
}

function makePage(paragraph: string, detailsBody: string): Page.page {
  return {
    _: 'page',
    pFlags: {},
    url: '',
    blocks: [
      {_: 'pageBlockParagraph', text: text(paragraph)},
      details(text('Reasoning'), detailsBody)
    ],
    photos: [],
    documents: [],
    views: 0
  };
}

function findDetails(container: HTMLElement) {
  const title = Array.from(container.querySelectorAll('div'))
  .find((element) => element.textContent === 'Reasoning');
  return title!.parentElement!.parentElement!;
}

function createTemmlRenderer() {
  return {
    render: (source: string, element: HTMLElement) => element.append(source)
  };
}

function createDeferred<T>() {
  let resolve: (value: T) => void;
  const promise = new Promise<T>((resolvePromise) => resolve = resolvePromise);
  return {promise, resolve: resolve!};
}

function makeStandaloneMessage(): Message.message {
  return {
    _: 'message',
    pFlags: {},
    peer_id: {_: 'peerUser', user_id: 0},
    peerId: 0,
    id: 0,
    mid: 0,
    date: 0,
    message: ''
  };
}

const mathBlockCases: Array<[string, (source: string) => PageBlock]> = [
  ['pageBlockMath', (source) => ({_: 'pageBlockMath', source})],
  ['math preformatted block', (source) => ({
    _: 'pageBlockPreformatted',
    text: text(source),
    language: 'math'
  })]
];

class ManualFrameScheduler implements TextRevealFrameScheduler {
  private callbacks = new Map<number, FrameRequestCallback>();
  private nextId = 0;

  public request = (callback: FrameRequestCallback) => {
    const id = ++this.nextId;
    this.callbacks.set(id, callback);
    return id;
  };

  public cancel = (id: number) => {
    this.callbacks.delete(id);
  };

  public step(time: number) {
    const callbacks = [...this.callbacks.values()];
    this.callbacks.clear();
    callbacks.forEach((callback) => callback(time));
  }
}

describe('InstantViewBlocks streaming updates', () => {
  beforeEach(async() => {
    instantViewMocks.generateStandaloneMessage.mockImplementation(async() => makeStandaloneMessage());
    // * the formulas of the test before may have spent what a frame allows: the next one would wait for a frame
    await tabFrame();
  });

  afterEach(() => {
    instantViewMocks.openMedia.mockReset();
    instantViewMocks.wrapTelegramRichText.mockReset();
    instantViewMocks.photoMounted.mockReset();
    instantViewMocks.loadTemml.mockClear();
    instantViewMocks.generateStandaloneMessage.mockReset();
    instantViewMocks.scrollSave.mockReset();
    instantViewMocks.scrollRestore.mockReset();
    instantViewMocks.webViewDestroyed.mockReset();
    instantViewMocks.webViews.length = 0;
  });

  test('updates rich-text leaves without remounting the root, block or open details state', async() => {
    const [state, setState] = createStore({
      page: makePage('hel', 'step one'),
      revision: 1
    });
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={() => state.page}
        sourceRevision={() => state.revision}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    await Promise.resolve();
    const root = container.firstElementChild;
    const paragraph = container.querySelector('p')!;
    const inlineText = paragraph.firstElementChild!;
    const textNode = inlineText.firstChild;
    const details = findDetails(container);
    const summary = details.firstElementChild as HTMLElement;
    const detailsContent = details.querySelector<HTMLElement>('[role="region"]')!;

    summary.click();
    const openClass = detailsContent.className;

    batch(() => {
      setState('page', reconcile(makePage('hello', 'step one and two')));
      setState('revision', (revision) => revision + 1);
    });
    await Promise.resolve();

    expect(container.firstElementChild).toBe(root);
    expect(container.querySelector('p')).toBe(paragraph);
    expect(paragraph.firstElementChild).toBe(inlineText);
    expect(inlineText.firstChild).toBe(textNode);
    expect(findDetails(container)).toBe(details);
    expect(paragraph.textContent).toBe('hello');
    expect(details.textContent).toContain('step one and two');
    expect(detailsContent.className).toBe(openClass);

    summary.click();
    expect(detailsContent.className).not.toBe(openClass);

    dispose();
    container.remove();
  });

  test('preserves nested list owners and details state when one item streams', async() => {
    const makeListPage = (tail: string): Page.page => ({
      ...makePage('', ''),
      blocks: [{
        _: 'pageBlockList',
        items: [{
          _: 'pageListItemBlocks',
          pFlags: {},
          blocks: [{
            _: 'pageBlockDetails',
            pFlags: {},
            title: text('Reasoning'),
            blocks: [{_: 'pageBlockParagraph', text: text('stable details')}]
          }]
        }, {
          _: 'pageListItemText',
          pFlags: {},
          text: text(tail)
        }]
      }]
    });
    const [state, setState] = createStore({page: makeListPage('tail-a'), revision: 1});
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={() => state.page}
        sourceRevision={() => state.revision}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    await Promise.resolve();

    const items = container.querySelectorAll('li');
    const firstItem = items[0];
    const tailItem = items[1];
    const details = findDetails(container);
    const summary = details.firstElementChild as HTMLElement;
    const content = details.querySelector<HTMLElement>('[role="region"]')!;
    summary.click();
    const openClass = content.className;

    batch(() => {
      setState('page', reconcile(makeListPage('tail-b')));
      setState('revision', 2);
    });
    await Promise.resolve();

    const currentItems = container.querySelectorAll('li');
    expect(currentItems[0]).toBe(firstItem);
    expect(currentItems[1]).toBe(tailItem);
    expect(findDetails(container)).toBe(details);
    expect(content.className).toBe(openClass);
    expect(tailItem.textContent).toBe('tail-b');
    dispose();
    container.remove();
  });

  test('renders the layer 229 page blocks', async() => {
    const renderPage = (page: Page.page) => {
      const container = document.createElement('div');
      const dispose = render(() => (
        <InstantViewBlocks
          webPageId={1}
          page={() => page}
          sourceRevision={() => 1}
          openNewPage={() => {}}
          collapse={() => {}}
        />
      ), container);
      return {container, dispose};
    };

    const table = (compact?: true): PageBlock => ({
      _: 'pageBlockTable',
      pFlags: compact ? {compact} : {},
      title: text('Table'),
      rows: [{_: 'pageTableRow', cells: [{_: 'pageTableCell', pFlags: {}, text: text('cell')}]}]
    });

    const plain = renderPage(makeBlocksPage([table()]));
    const compact = renderPage(makeBlocksPage([table(true)]));
    await Promise.resolve();
    const plainWrapper = plain.container.querySelector('table')!.parentElement!.parentElement!;
    const compactWrapper = compact.container.querySelector('table')!.parentElement!.parentElement!;
    const plainClasses = plainWrapper.className.split(' ');
    const compactClasses = compactWrapper.className.split(' ');
    expect(compactClasses.length).toBe(plainClasses.length + 1);
    expect(plainClasses.every((name) => compactClasses.includes(name))).toBe(true);
    plain.dispose();
    compact.dispose();

    const quotes: Array<(pFlags: PageBlock.pageBlockBlockquoteBlocks['pFlags']) => PageBlock> = [
      (pFlags) => ({_: 'pageBlockBlockquote', pFlags, text: text('quote'), caption: {_: 'textEmpty'}}),
      (pFlags) => blockquoteBlocks([paragraph(text('quote')), paragraph(text('two'))], pFlags)
    ];
    for(const quote of quotes) {
      const openQuote = renderPage(makeBlocksPage([quote({})]));
      const collapsedQuote = renderPage(makeBlocksPage([quote({collapsed: true})]));
      await Promise.resolve();
      expect(openQuote.container.querySelector('blockquote')!.classList.contains('quote-like-collapsable')).toBe(false);
      expect(openQuote.container.querySelector('.quote-like-collapse')).toBeNull();
      const collapsedEl = collapsedQuote.container.querySelector('blockquote')!;
      expect(collapsedEl.classList.contains('quote-like-collapsable')).toBe(true);
      const collapseButton = collapsedEl.querySelector<HTMLButtonElement>(':scope > .quote-like-collapse')!;
      expect(collapseButton.tagName).toBe('BUTTON');
      expect(collapseButton.getAttribute('aria-label')).toBeTruthy();
      expect(collapseButton.getAttribute('aria-expanded')).toBe('false');
      collapsedEl.classList.add('is-truncated');
      expect(onQuoteClick(new MouseEvent('click', {cancelable: true}), collapsedEl)).toBe(true);
      expect(collapsedEl.classList.contains('is-expanded')).toBe(true);
      expect(collapseButton.getAttribute('aria-expanded')).toBe('true');
      expect(collapsedEl.textContent).toContain('quote');
      openQuote.dispose();
      collapsedQuote.dispose();
    }

    // * a control in an unfolded quote acts as itself, a press elsewhere in it folds it
    const withDetails = renderPage(makeBlocksPage([
      blockquoteBlocks([paragraph(text('quote')), details(text('More'))], {collapsed: true})
    ]));
    document.body.append(withDetails.container);
    await Promise.resolve();
    const unfolded = withDetails.container.querySelector('blockquote')!;
    unfolded.classList.add('is-expanded');
    const summary = unfolded.querySelector<HTMLButtonElement>(`.${styles.DetailsSummary}`)!;
    summary.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
    expect(summary.getAttribute('aria-expanded')).toBe('true');
    expect(unfolded.classList.contains('is-expanded')).toBe(true);
    unfolded.querySelector(`.${styles.Paragraph}`)!.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true}));
    expect(unfolded.classList.contains('is-expanded')).toBe(false);
    withDetails.dispose();
    withDetails.container.remove();

    const withDocument = renderPage(makeBlocksPage(
      [{_: 'pageBlockDocument', document_id: 77, caption}],
      [{_: 'document', id: 77} as any]
    ));
    const missingDocument = renderPage(makeBlocksPage(
      [{_: 'pageBlockDocument', document_id: 78, caption}]
    ));
    await Promise.resolve();
    expect(withDocument.container.querySelector('[data-document-id]')!.getAttribute('data-document-id')).toBe('77');
    expect(missingDocument.container.querySelector('[data-document-id]')).toBeNull();
    withDocument.dispose();
    missingDocument.dispose();
  });

  const renderStreamingPage = (state: {page: Page.page, revision: number}) => {
    const container = document.createElement('div');
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={() => state.page}
        sourceRevision={() => state.revision}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    return {container, dispose};
  };

  const renderRevealPage = <T extends {revision: number, phase: MessageTextPhase}>(
    snapshot: () => T,
    makeBlocks: (current: T) => PageBlock[],
    speed = 1000
  ) => {
    const scheduler = new ManualFrameScheduler();
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => {
      const coordinator = createMessageTextRevealCoordinator({
        sourceRevision: () => snapshot().revision,
        phase: () => snapshot().phase,
        frameScheduler: scheduler,
        graphemesPerSecond: speed,
        finalizingGraphemesPerSecond: speed,
        maxRevealFramesPerSecond: speed
      });
      return (
        <InstantViewBlocks
          webPageId={1}
          page={() => makeBlocksPage(makeBlocks(snapshot()))}
          sourceRevision={() => snapshot().revision}
          phase={() => snapshot().phase}
          revealCoordinator={coordinator}
          openNewPage={() => {}}
          collapse={() => {}}
        />
      );
    }, container);
    return {
      scheduler,
      container,
      dispose: () => {
        dispose();
        container.remove();
      }
    };
  };

  test('preserves table row and cell owners while cell text streams', async() => {
    const makeTablePage = (tail: string): Page.page => ({
      ...makePage('', ''),
      blocks: [{
        _: 'pageBlockTable',
        pFlags: {bordered: true},
        title: text('Table'),
        rows: [{
          _: 'pageTableRow',
          cells: [{_: 'pageTableCell', pFlags: {}, text: text('stable')}, {
            _: 'pageTableCell',
            pFlags: {align_right: true},
            text: text(tail)
          }]
        }, {
          _: 'pageTableRow',
          cells: [{_: 'pageTableCell', pFlags: {header: true}, text: text('footer')}]
        }]
      }]
    });
    const [state, setState] = createStore({page: makeTablePage('tail-a'), revision: 1});
    const {container, dispose} = renderStreamingPage(state);
    await Promise.resolve();

    const rows = Array.from(container.querySelectorAll('tr'));
    const cells = Array.from(container.querySelectorAll('td, th'));
    const tailText = cells[1].firstElementChild;

    batch(() => {
      setState('page', reconcile(makeTablePage('tail-b')));
      setState('revision', 2);
    });
    await Promise.resolve();

    expect(Array.from(container.querySelectorAll('tr'))).toEqual(rows);
    expect(Array.from(container.querySelectorAll('td, th'))).toEqual(cells);
    expect(cells[1].firstElementChild).toBe(tailText);
    expect(cells[1].textContent).toBe('tail-b');
    dispose();
  });

  test('gives every table cell its quote id at once, as the table grows too', async() => {
    const tablePage = (rows: number, columns: number): Page.page => ({
      ...makePage('', ''),
      blocks: [{
        _: 'pageBlockTable',
        pFlags: {},
        title: text('Table'),
        rows: Array.from({length: rows}, (_, row) => ({
          _: 'pageTableRow',
          cells: Array.from({length: columns}, (_, column) => ({_: 'pageTableCell', pFlags: {}, text: text(`${row}:${column}`)}))
        }))
      }]
    });
    const [state, setState] = createStore({page: tablePage(200, 20), revision: 1});
    const {container, dispose} = renderStreamingPage(state);
    await Promise.resolve();
    const ask = () => [...container.querySelectorAll(`[${RICH_QUOTE_SOURCE_ATTRIBUTE}]`)].map(getRichQuoteSource);

    const startedAt = performance.now();
    const ids = ask();
    expect(performance.now() - startedAt).toBeLessThan(1000);
    expect(ids).toEqual(getRichQuoteNodes(state.page.blocks).map((node) => node.id));
    expect(ids).toHaveLength(1 + 200 * 20);

    batch(() => {
      setState('page', reconcile(tablePage(201, 21)));
      setState('revision', 2);
    });
    await Promise.resolve();
    expect(ask()).toEqual(getRichQuoteNodes(state.page.blocks).map((node) => node.id));
    dispose();
  }, 60_000);

  test('renders an empty rich page safely and updates it in place', async() => {
    const [state, setState] = createStore({
      page: {...makePage('', ''), blocks: [] as PageBlock[]},
      revision: 1
    });
    const container = document.createElement('div');
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={state.page}
        sourceRevision={state.revision}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    await Promise.resolve();
    const root = container.firstElementChild;
    expect(root).toBeTruthy();
    expect(container.querySelector('p')).toBeNull();

    batch(() => {
      setState('page', reconcile(makePage('arrived', 'details')));
      setState('revision', (revision) => revision + 1);
    });
    await Promise.resolve();

    expect(container.firstElementChild).toBe(root);
    expect(container.querySelector('p')!.textContent).toBe('arrived');

    dispose();
  });

  test('syncs details open state until the user explicitly toggles it', async() => {
    const makeDetailsPage = (open: boolean, body: string): Page.page => {
      const page = makePage('', body);
      const block = page.blocks[1] as Page.page['blocks'][number] & {pFlags: {open?: true}};
      block.pFlags = open ? {open: true} : {};
      return {...page, blocks: [block]};
    };
    const [state, setState] = createStore({page: makeDetailsPage(false, 'one'), revision: 1});
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={() => state.page}
        sourceRevision={() => state.revision}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    await Promise.resolve();

    const details = findDetails(container);
    const summary = details.firstElementChild as HTMLElement;
    const content = details.querySelector<HTMLElement>('[role="region"]')!;
    const closedClass = content.className;

    batch(() => {
      setState('page', reconcile(makeDetailsPage(true, 'two')));
      setState('revision', 2);
    });
    await Promise.resolve();
    expect(content.className).not.toBe(closedClass);

    summary.click();
    expect(content.className).toBe(closedClass);
    batch(() => {
      setState('page', reconcile(makeDetailsPage(true, 'three')));
      setState('revision', 3);
    });
    await Promise.resolve();
    expect(content.className).toBe(closedClass);
    expect(details.textContent).toContain('three');
    dispose();
    container.remove();
  });

  test('keeps a preformatted owner stable while code streams', async() => {
    const makeCodePage = (code: string): Page.page => ({
      ...makePage('', ''),
      blocks: [{_: 'pageBlockPreformatted', text: text(code), language: 'typescript'}]
    });
    const [state, setState] = createStore({page: makeCodePage('const a'), revision: 1});
    const container = document.createElement('div');
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={() => state.page}
        sourceRevision={() => state.revision}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    await Promise.resolve();
    const owner = container.querySelector('div[data-source-revision]') as HTMLElement;
    expect(owner.textContent).toContain('const a');

    batch(() => {
      setState('page', reconcile(makeCodePage('const answer = 42')));
      setState('revision', 2);
    });
    await Promise.resolve();

    expect(container.querySelector('div[data-source-revision]')).toBe(owner);
    expect(owner.textContent).toContain('const answer = 42');
    dispose();
  });

  test.each(mathBlockCases)('reveals %s through the shared grapheme cursor and reports async layout', async(
    _,
    makeMathBlock
  ) => {
    const family = '👨‍👩‍👧‍👦';
    const [snapshot, setSnapshot] = createSignal<{
      source: string,
      revision: number,
      phase: 'streaming' | 'finalizing' | 'final'
    }>({
      source: `A${family}B`,
      revision: 1,
      phase: 'streaming'
    });
    const scheduler = new ManualFrameScheduler();
    const layouts: Array<{reason: string, revision: number}> = [];
    const finalized: string[] = [];
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => {
      const coordinator = createMessageTextRevealCoordinator({
        sourceRevision: () => snapshot().revision,
        phase: () => snapshot().phase,
        frameScheduler: scheduler,
        graphemesPerSecond: 1000,
        finalizingGraphemesPerSecond: 1000,
        maxRevealFramesPerSecond: 1000,
        onFinalized: ({phase}) => finalized.push(phase)
      });
      const page = (): Page.page => ({
        _: 'page',
        pFlags: {},
        url: '',
        blocks: [makeMathBlock(snapshot().source)],
        photos: [],
        documents: [],
        views: 0
      });
      return (
        <InstantViewBlocks
          webPageId={1}
          page={page}
          sourceRevision={() => snapshot().revision}
          phase={() => snapshot().phase}
          revealCoordinator={coordinator}
          onTextLayout={({reason, sourceRevision}) => layouts.push({reason, revision: sourceRevision})}
          openNewPage={() => {}}
          collapse={() => {}}
        />
      );
    }, container);

    await Promise.resolve();
    await Promise.resolve();
    const latex = container.querySelector<HTMLElement>('[data-source-revision="1"]')!;
    expect(latex.textContent).toBe('');

    scheduler.step(0);
    scheduler.step(2);
    await Promise.resolve();
    await Promise.resolve();
    expect(latex.textContent).toBe(`A${family}`);
    expect(instantViewMocks.loadTemml).not.toHaveBeenCalled();

    scheduler.step(4);
    await Promise.resolve();
    await Promise.resolve();
    expect(latex.textContent).toBe(`A${family}B`);
    expect(instantViewMocks.loadTemml).not.toHaveBeenCalled();

    setSnapshot({
      source: `A${family}Be\u0301`,
      revision: 2,
      phase: 'finalizing'
    });
    await Promise.resolve();
    expect(container.querySelector('[data-source-revision="2"]')).toBe(latex);
    scheduler.step(10);
    expect(latex.textContent).toBe(`A${family}B`);
    scheduler.step(11);
    await Promise.resolve();
    await Promise.resolve();

    expect(latex.textContent).toBe(`A${family}Be\u0301`);
    expect(finalized).toEqual(['final']);
    expect(instantViewMocks.loadTemml).toHaveBeenCalledOnce();
    expect(layouts).toContainEqual({reason: 'resources-ready', revision: 2});
    dispose();
    container.remove();
  });

  test('waits for the coordinator clamp before mutating rewritten block math', async() => {
    const [snapshot, setSnapshot] = createSignal({source: 'x', revision: 1});
    const scheduler = new ManualFrameScheduler();
    const layouts: string[] = [];
    const container = document.createElement('div');
    const dispose = render(() => {
      const coordinator = createMessageTextRevealCoordinator({
        sourceRevision: () => snapshot().revision,
        phase: () => 'streaming',
        frameScheduler: scheduler,
        graphemesPerSecond: 1000,
        maxRevealFramesPerSecond: 1000
      });
      const page = (): Page.page => ({
        _: 'page',
        pFlags: {},
        url: '',
        blocks: [{_: 'pageBlockMath', source: snapshot().source}],
        photos: [],
        documents: [],
        views: 0
      });
      return (
        <InstantViewBlocks
          webPageId={1}
          page={page}
          sourceRevision={() => snapshot().revision}
          phase="streaming"
          revealCoordinator={coordinator}
          onTextLayout={({reason}) => layouts.push(reason)}
          openNewPage={() => {}}
          collapse={() => {}}
        />
      );
    }, container);

    await Promise.resolve();
    scheduler.step(0);
    scheduler.step(2);
    await Promise.resolve();
    const latex = container.querySelector<HTMLElement>('[data-source-revision="1"]')!;
    expect(latex.textContent).toBe('x');
    layouts.length = 0;

    setSnapshot({source: 'y', revision: 2});
    // Assert before yielding because the coordinator publishes the zero-grapheme clamp in a microtask.
    expect(latex.textContent).toBe('x');
    expect(layouts).toEqual([]);

    await Promise.resolve();
    expect(latex.textContent).toBe('');
    expect(layouts).toEqual(['render']);
    scheduler.step(10);
    scheduler.step(12);
    await Promise.resolve();
    expect(latex.textContent).toBe('y');
    expect(layouts).toEqual(['render', 'render']);
    expect(instantViewMocks.loadTemml).not.toHaveBeenCalled();
    dispose();
  });

  test('typesets unchanged block math when a newer revision finalizes', async() => {
    const [snapshot, setSnapshot] = createSignal<{
      source: string,
      revision: number,
      phase: 'streaming' | 'finalizing'
    }>({source: 'x', revision: 1, phase: 'streaming'});
    const scheduler = new ManualFrameScheduler();
    const container = document.createElement('div');
    const dispose = render(() => {
      const coordinator = createMessageTextRevealCoordinator({
        sourceRevision: () => snapshot().revision,
        phase: () => snapshot().phase,
        frameScheduler: scheduler,
        graphemesPerSecond: 1000,
        finalizingGraphemesPerSecond: 1000,
        maxRevealFramesPerSecond: 1000
      });
      const page = (): Page.page => ({
        _: 'page',
        pFlags: {},
        url: '',
        blocks: [{_: 'pageBlockMath', source: snapshot().source}],
        photos: [],
        documents: [],
        views: 0
      });
      return (
        <InstantViewBlocks
          webPageId={1}
          page={page}
          sourceRevision={() => snapshot().revision}
          phase={() => snapshot().phase}
          revealCoordinator={coordinator}
          openNewPage={() => {}}
          collapse={() => {}}
        />
      );
    }, container);

    await Promise.resolve();
    scheduler.step(0);
    scheduler.step(2);
    await Promise.resolve();
    const latex = container.querySelector<HTMLElement>('[data-source-revision="1"]')!;
    expect(latex.textContent).toBe('x');
    expect(instantViewMocks.loadTemml).not.toHaveBeenCalled();

    setSnapshot({source: 'x', revision: 2, phase: 'finalizing'});
    await Promise.resolve();
    await Promise.resolve();
    expect(container.querySelector('[data-source-revision="2"]')).toBe(latex);
    expect(instantViewMocks.loadTemml).toHaveBeenCalledOnce();
    expect(latex.textContent).toBe('x');
    dispose();
  });

  test('keeps inactive streaming math raw and finalizes it from synchronized coordinator state', async() => {
    const [snapshot, setSnapshot] = createSignal<{
      source: string,
      revision: number,
      phase: 'streaming' | 'finalizing' | 'final'
    }>({source: 'x', revision: 1, phase: 'streaming'});
    const finalized: string[] = [];
    const container = document.createElement('div');
    let coordinator!: ReturnType<typeof createMessageTextRevealCoordinator>;
    const dispose = render(() => {
      coordinator = createMessageTextRevealCoordinator({
        sourceRevision: () => snapshot().revision,
        phase: () => snapshot().phase,
        active: () => false,
        onFinalized: ({phase}) => {
          finalized.push(phase);
          setSnapshot((current) => ({...current, phase: 'final'}));
        }
      });
      const page = (): Page.page => ({
        _: 'page',
        pFlags: {},
        url: '',
        blocks: [{_: 'pageBlockMath', source: snapshot().source}],
        photos: [],
        documents: [],
        views: 0
      });
      return (
        <InstantViewBlocks
          webPageId={1}
          page={page}
          sourceRevision={() => snapshot().revision}
          phase={() => snapshot().phase}
          revealCoordinator={coordinator}
          openNewPage={() => {}}
          collapse={() => {}}
        />
      );
    }, container);

    await Promise.resolve();
    await Promise.resolve();
    const latex = container.querySelector<HTMLElement>('[data-source-revision="1"]')!;
    expect(latex.textContent).toBe('x');
    expect(coordinator.phase()).toBe('streaming');
    expect(instantViewMocks.loadTemml).not.toHaveBeenCalled();

    setSnapshot({source: 'xy', revision: 2, phase: 'streaming'});
    await Promise.resolve();
    expect(container.querySelector('[data-source-revision="2"]')).toBe(latex);
    expect(latex.textContent).toBe('xy');
    expect(instantViewMocks.loadTemml).not.toHaveBeenCalled();

    setSnapshot({source: 'xy', revision: 3, phase: 'finalizing'});
    await Promise.resolve();
    await Promise.resolve();
    expect(finalized).toEqual(['final']);
    expect(coordinator.phase()).toBe('final');
    expect(container.querySelector('[data-source-revision="3"]')).toBe(latex);
    expect(instantViewMocks.loadTemml).toHaveBeenCalledOnce();
    expect(latex.textContent).toBe('xy');
    dispose();
  });

  test('keeps caught-up inline math raw while slow tokens stream and typesets once at final', async() => {
    const [snapshot, setSnapshot] = createSignal<{
      source: string,
      revision: number,
      phase: 'streaming' | 'finalizing'
    }>({source: 'x', revision: 1, phase: 'streaming'});
    const {scheduler, container, dispose} = renderRevealPage(
      snapshot,
      (current) => [{_: 'pageBlockParagraph', text: {_: 'textMath', source: current.source}}]
    );

    const revealCurrentToken = async(time: number) => {
      await Promise.resolve();
      scheduler.step(time);
      scheduler.step(time + 2);
      await Promise.resolve();
      await Promise.resolve();
    };

    await revealCurrentToken(0);
    const owner = container.querySelector('p')!.firstElementChild;
    expect(container.querySelector('p')!.textContent).toBe('x');
    expect(instantViewMocks.loadTemml).not.toHaveBeenCalled();

    setSnapshot({source: 'xy', revision: 2, phase: 'streaming'});
    await revealCurrentToken(10);
    expect(container.querySelector('p')!.textContent).toBe('xy');
    expect(instantViewMocks.loadTemml).not.toHaveBeenCalled();

    setSnapshot({source: 'xyz', revision: 3, phase: 'streaming'});
    await revealCurrentToken(20);
    expect(container.querySelector('p')!.textContent).toBe('xyz');
    expect(instantViewMocks.loadTemml).not.toHaveBeenCalled();

    setSnapshot({source: 'xyz', revision: 4, phase: 'finalizing'});
    await Promise.resolve();
    await Promise.resolve();
    expect(instantViewMocks.loadTemml).toHaveBeenCalledOnce();
    expect(container.querySelector('p')!.firstElementChild).toBe(owner);
    expect(container.querySelector('p')!.textContent).toBe('xyz');
    dispose();
    container.remove();
  });

  test('ignores a stale async math render after the source advances', async() => {
    const firstLoad = createDeferred<ReturnType<typeof createTemmlRenderer>>();
    const secondLoad = createDeferred<ReturnType<typeof createTemmlRenderer>>();
    instantViewMocks.loadTemml
    .mockImplementationOnce(() => firstLoad.promise)
    .mockImplementationOnce(() => secondLoad.promise);
    const [snapshot, setSnapshot] = createSignal({source: 'first', revision: 1});
    const resourcesReady: number[] = [];
    const container = document.createElement('div');
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={() => ({
          _: 'page',
          pFlags: {},
          url: '',
          blocks: [{_: 'pageBlockMath', source: snapshot().source}],
          photos: [],
          documents: [],
          views: 0
        })}
        sourceRevision={() => snapshot().revision}
        onTextLayout={({reason, sourceRevision}) => {
          if(reason === 'resources-ready') resourcesReady.push(sourceRevision);
        }}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    expect(instantViewMocks.loadTemml).toHaveBeenCalledOnce();
    setSnapshot({source: 'second', revision: 2});
    await Promise.resolve();
    expect(instantViewMocks.loadTemml).toHaveBeenCalledTimes(2);

    secondLoad.resolve(createTemmlRenderer());
    await Promise.resolve();
    await Promise.resolve();
    const latex = container.querySelector<HTMLElement>('[data-source-revision="2"]')!;
    expect(latex.textContent).toBe('second');
    expect(resourcesReady).toEqual([2]);

    firstLoad.resolve(createTemmlRenderer());
    await Promise.resolve();
    await Promise.resolve();
    expect(latex.textContent).toBe('second');
    expect(resourcesReady).toEqual([2]);
    dispose();
  });

  test('does not re-wrap unchanged prefix leaves on a tail-only revision', async() => {
    const makeLongPage = (last: string): Page.page => ({
      _: 'page',
      pFlags: {},
      url: '',
      blocks: [
        ...Array.from({length: 64}, (_, index) => ({
          _: 'pageBlockParagraph' as const,
          text: text(`stable-${index}`)
        })),
        {_: 'pageBlockParagraph', text: text(last)}
      ],
      photos: [],
      documents: [],
      views: 0
    });
    const [state, setState] = createStore({page: makeLongPage('tail-a'), revision: 1});
    const container = document.createElement('div');
    const dispose = render(() => {
      const coordinator = createMessageTextRevealCoordinator({
        sourceRevision: () => state.revision,
        phase: () => 'final'
      });
      return (
        <InstantViewBlocks
          webPageId={1}
          page={() => state.page}
          sourceRevision={() => state.revision}
          phase="final"
          revealCoordinator={coordinator}
          openNewPage={() => {}}
          collapse={() => {}}
        />
      );
    }, container);
    await Promise.resolve();
    await Promise.resolve();
    const prefix = Array.from(container.querySelectorAll('p')).slice(0, 64);
    const prefixText = prefix.map((element) => element.firstElementChild as HTMLElement);
    instantViewMocks.wrapTelegramRichText.mockClear();

    batch(() => {
      setState('page', reconcile(makeLongPage('tail-b')));
      setState('revision', 2);
    });
    await Promise.resolve();
    await Promise.resolve();

    expect(instantViewMocks.wrapTelegramRichText).toHaveBeenCalledTimes(1);
    const paragraphs = container.querySelectorAll('p');
    expect(paragraphs).toHaveLength(65);
    prefix.forEach((element, index) => expect(paragraphs[index]).toBe(element));
    prefixText.forEach((element) => expect(element.dataset.sourceRevision).toBe('1'));
    expect((paragraphs[64].firstElementChild as HTMLElement).dataset.sourceRevision).toBe('2');
    expect(paragraphs[64].textContent).toBe('tail-b');
    dispose();
  });

  test('reactively disables manual Instant View links without remounting their block', async() => {
    const page: Page.page = {
      ...makePage('', ''),
      blocks: [{
        _: 'pageBlockRelatedArticles',
        title: text('Related'),
        articles: [{
          _: 'pageRelatedArticle',
          url: 'https://example.com',
          webpage_id: 10,
          title: 'Example',
          description: '',
          author: '',
          published_date: 0
        }]
      }]
    };
    const [noLinks, setNoLinks] = createSignal(true);
    const container = document.createElement('div');
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={page}
        sourceRevision={1}
        richTextOptions={() => ({noLinks: noLinks()})}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    await Promise.resolve();
    const anchor = container.querySelector('a') as HTMLAnchorElement;
    expect(anchor.getAttribute('href')).toBeNull();
    expect(anchor.getAttribute('aria-disabled')).toBe('true');

    setNoLinks(false);
    await Promise.resolve();
    expect(container.querySelector('a')).toBe(anchor);
    expect(anchor.getAttribute('href')).toBeTruthy();
    expect(anchor.getAttribute('aria-disabled')).toBe('false');
    dispose();
  });

  test.each([
    ['with an Instant View opens in it', 10, 'tg_iv(this)', ''],
    ['without one asks about its address and opens in a tab of its own', '0', 'showMaskedAlert(this)', '_blank']
  ])('a related article %s', async(_, webpage_id, onclick, target) => {
    vi.stubGlobal('tg_iv', vi.fn());
    const {container, dispose} = renderPage([{
      _: 'pageBlockRelatedArticles',
      title: text('Related'),
      articles: [{_: 'pageRelatedArticle', url: 'https://example.com/a', webpage_id, title: 'Example'}]
    }]);

    await Promise.resolve();
    const anchor = container.querySelector('a') as HTMLAnchorElement;
    expect(anchor.getAttribute('href')).toBe('https://example.com/a');
    expect(anchor.getAttribute('onclick')).toBe(onclick);
    expect(anchor.target).toBe(target);
    dispose();
  });

  test('disables inline rich-text links when noNavigation is the only policy flag', async() => {
    const page: Page.page = {
      ...makePage('', ''),
      blocks: [{
        _: 'pageBlockParagraph',
        text: {
          _: 'textUrl',
          text: text('Inline link'),
          url: 'https://example.com',
          webpage_id: 0
        }
      }]
    };
    const [noNavigation, setNoNavigation] = createSignal(true);
    const container = document.createElement('div');
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={page}
        sourceRevision={1}
        richTextOptions={() => ({noNavigation: noNavigation()})}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    await Promise.resolve();
    expect(container.textContent).toContain('Inline link');
    expect(container.querySelector('a')).toBeNull();

    setNoNavigation(false);
    await Promise.resolve();
    expect(container.querySelector('a')?.getAttribute('href')).toBeTruthy();
    dispose();
  });

  test('points an embed\'s frame at a web page only, and lets it hold up no tab', async() => {
    const canonical = '<link rel="canonical" href="https://embed.example/x">';
    const frameOf = async(url: string, html?: string) => {
      instantViewMocks.webViews.length = 0;
      const container = document.createElement('div');
      const dispose = render(() => (
        <InstantViewBlocks
          webPageId={1}
          page={{...makePage('', ''), blocks: [{_: 'pageBlockEmbed', pFlags: {}, url, html, w: 16, h: 9, caption}]}}
          sourceRevision={1}
          openNewPage={() => {}}
          collapse={() => {}}
        />
      ), container);
      await Promise.resolve();
      const options = instantViewMocks.webViews[0]?.options;
      dispose();
      return options && {
        url: options.url,
        html: !!options.html,
        sameOrigin: options.sandbox!.split(' ').includes('allow-same-origin'),
        modals: options.sandbox!.split(' ').includes('allow-modals')
      };
    };

    expect(await frameOf('javascript:parent.document.title="x"')).toBeUndefined();
    expect(await frameOf('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(await frameOf('https://example.com/embed')).toEqual({url: 'https://example.com/embed', html: false, sameOrigin: true, modals: false});
    expect(await frameOf('javascript:alert(1)', canonical)).toEqual({url: 'https://embed.example/x', html: false, sameOrigin: true, modals: false});
    expect(await frameOf('javascript:alert(1)', '<p>embed</p>')).toEqual({url: undefined, html: true, sameOrigin: false, modals: false});
  });

  test('cancels delayed embed scroll restore when policy unmounts the webview', async() => {
    const [navigationDisabled, setNavigationDisabled] = createSignal(false);
    const page: Page.page = {
      ...makePage('', ''),
      blocks: [{
        _: 'pageBlockEmbed',
        pFlags: {},
        url: 'https://example.com/embed',
        w: 16,
        h: 9,
        caption
      }]
    };
    const container = document.createElement('div');
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={page}
        sourceRevision={1}
        richTextOptions={() => ({noNavigation: navigationDisabled()})}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    await Promise.resolve();

    expect(instantViewMocks.webViews).toHaveLength(1);
    instantViewMocks.webViews[0].emitResize(100);
    expect(instantViewMocks.scrollSave).toHaveBeenCalledOnce();
    setNavigationDisabled(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(instantViewMocks.scrollRestore).not.toHaveBeenCalled();
    expect(instantViewMocks.webViewDestroyed).toHaveBeenCalledOnce();

    setNavigationDisabled(false);
    await Promise.resolve();
    expect(instantViewMocks.webViews).toHaveLength(2);
    instantViewMocks.webViews[1].emitResize(120);
    await Promise.resolve();
    await Promise.resolve();
    expect(instantViewMocks.scrollSave).toHaveBeenCalledTimes(2);
    expect(instantViewMocks.scrollRestore).toHaveBeenCalledOnce();
    dispose();
  });

  async function openPagePhoto(
    page: Page.page,
    props: Partial<Parameters<typeof InstantViewBlocks>[0]> = {}
  ) {
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={page}
        sourceRevision={1}
        {...props}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    try {
      await Promise.resolve();
      (container.querySelector('[data-photo-id="1"]') as HTMLElement).click();
      await vi.waitFor(() => expect(instantViewMocks.openMedia).toHaveBeenCalledOnce());
      return instantViewMocks.openMedia.mock.calls[0][0] as {
        index: number,
        message: {message: string, totalEntities?: Array<{_: string}>}
      };
    } finally {
      dispose();
      container.remove();
    }
  }

  async function openCaptionedPhoto(
    captionText: RichText,
    richTextOptions?: Parameters<typeof InstantViewBlocks>[0]['richTextOptions']
  ) {
    const page = makeMediaPage([1]);
    (page.blocks[0] as PageBlock.pageBlockPhoto).caption = {_: 'pageCaption', text: captionText, credit: {_: 'textEmpty'}};
    return (await openPagePhoto(page, {richTextOptions})).message;
  }

  test('opens the media viewer when a block of the page names a photo the page does not carry', async() => {
    const page = makeMediaPage([1]);
    page.blocks.unshift(photoBlock(2));
    expect((await openPagePhoto(page)).index).toBe(0);
  });

  test.each([true, false])('the media viewer may save the photo of a translation only as its message allows (protected: %s)', async(noForwards) => {
    const {message} = await openPagePhoto(makeMediaPage([1]), {noForwards});
    expect(canSaveMessageMedia(message as any)).toBe(!noForwards);
  });

  test.each([true, false])('the media viewer may save the photo of a message only as the message allows (forwarding allowed: %s)', async(canForward) => {
    const {message} = await openPagePhoto(makeMediaPage([1]), {
      chat: {bubbles: {canForward: () => canForward, openFeedMedia: () => {}}} as any,
      message: makeStandaloneMessage()
    });
    expect(canSaveMessageMedia(message as any)).toBe(canForward);
  });

  test('keeps hidden caption links disabled inside the media viewer', async() => {
    const message = await openCaptionedPhoto({
      _: 'textUrl',
      text: text('hidden link'),
      url: 'https://example.com',
      webpage_id: 0
    }, {noNavigation: true});
    expect(message.totalEntities?.some((entity) => entity._ === 'messageEntityTextUrl')).toBe(false);
  });

  test('gives the media viewer a caption\'s anchor as its text only, never the server\'s name as an id', async() => {
    const message = await openCaptionedPhoto({
      _: 'textConcat',
      texts: [text('See '), {_: 'textAnchor', name: 'column-center', text: text('the note')}]
    });
    expect(message.message).toBe('See the note');
    expect(message.totalEntities?.some((entity) => entity._ === 'messageEntityAnchor')).toBe(false);
  });

  test('drops an in-flight media open after policy changes or its owner is disposed', async() => {
    const hiddenEntities = new Set(['messageEntityTextUrl'] as const);
    const request = createDeferred<Message.message>();
    instantViewMocks.generateStandaloneMessage.mockReturnValueOnce(request.promise);
    let navigationDisabled = false;
    const getPolicy = () => ({
      noNavigation: navigationDisabled,
      disabledEntities: hiddenEntities
    });
    const [richTextOptions, setRichTextOptions] = createSignal(getPolicy(), {equals: false});
    const refreshPolicy = () => setRichTextOptions(getPolicy());
    const page = makeMediaPage([1]);
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={page}
        sourceRevision={1}
        richTextOptions={richTextOptions}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    await Promise.resolve();

    (container.querySelector('[data-photo-id="1"]') as HTMLElement).click();
    navigationDisabled = true;
    refreshPolicy();
    request.resolve(makeStandaloneMessage());
    await Promise.resolve();
    await Promise.resolve();
    expect(instantViewMocks.openMedia).not.toHaveBeenCalled();

    const allowedRequest = createDeferred<Message.message>();
    instantViewMocks.generateStandaloneMessage.mockReturnValueOnce(allowedRequest.promise);
    navigationDisabled = false;
    refreshPolicy();
    await Promise.resolve();
    (container.querySelector('[data-photo-id="1"]') as HTMLElement).click();
    allowedRequest.resolve(makeStandaloneMessage());
    await vi.waitFor(() => expect(instantViewMocks.openMedia).toHaveBeenCalledOnce());

    const disposedRequest = createDeferred<Message.message>();
    instantViewMocks.generateStandaloneMessage.mockReturnValueOnce(disposedRequest.promise);
    (container.querySelector('[data-photo-id="1"]') as HTMLElement).click();
    dispose();
    disposedRequest.resolve(makeStandaloneMessage());
    await Promise.resolve();
    await Promise.resolve();
    expect(instantViewMocks.openMedia).toHaveBeenCalledOnce();
    container.remove();
  });

  test('drops an in-flight media open after its DOM target is detached', async() => {
    const request = createDeferred<Message.message>();
    instantViewMocks.generateStandaloneMessage.mockReturnValueOnce(request.promise);
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={makeMediaPage([1])}
        sourceRevision={1}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    await Promise.resolve();

    (container.querySelector('[data-photo-id="1"]') as HTMLElement).click();
    container.remove();
    request.resolve(makeStandaloneMessage());
    await Promise.resolve();
    await Promise.resolve();

    expect(instantViewMocks.openMedia).not.toHaveBeenCalled();
    dispose();
  });

  test('does not revisit or remount unchanged media for a text-only tail revision', async() => {
    const ids = Array.from({length: 24}, (_, index) => index + 1);
    const page = makeMediaPage(ids);
    page.blocks.push({_: 'pageBlockParagraph', text: text('tail-a')});
    const findPhoto = vi.spyOn(page.photos, 'find');
    const [state, setState] = createStore({page, revision: 1});
    const container = document.createElement('div');
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={() => state.page}
        sourceRevision={() => state.revision}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    await Promise.resolve();
    const stableMedia = Array.from(container.querySelectorAll('[data-photo-id]'));
    expect(stableMedia).toHaveLength(ids.length);
    findPhoto.mockClear();
    instantViewMocks.photoMounted.mockClear();

    batch(() => {
      setState('page', 'blocks', reconcile([
        ...ids.map(photoBlock),
        {_: 'pageBlockParagraph', text: text('tail-b')}
      ]));
      setState('revision', 2);
    });
    await Promise.resolve();

    expect(findPhoto).not.toHaveBeenCalled();
    expect(instantViewMocks.photoMounted).not.toHaveBeenCalled();
    const currentMedia = container.querySelectorAll('[data-photo-id]');
    stableMedia.forEach((element, index) => expect(currentMedia[index]).toBe(element));
    expect(container.querySelector('p')!.textContent).toBe('tail-b');
    findPhoto.mockRestore();
    dispose();
  });

  test('recalculates collage positions when stable media reorder without changing length', async() => {
    const [state, setState] = createStore({page: makeMediaPage([1, 2], true), revision: 1});
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={() => state.page}
        sourceRevision={() => state.revision}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);

    await vi.waitFor(() => {
      expect((container.querySelector('[data-photo-id="1"]')?.parentElement as HTMLElement).style.insetInlineStart).toBe('0%');
    });
    const firstPhoto = container.querySelector('[data-photo-id="1"]')!;
    const secondPhoto = container.querySelector('[data-photo-id="2"]')!;

    batch(() => {
      setState('page', reconcile(makeMediaPage([2, 1], true)));
      setState('revision', 2);
    });

    await vi.waitFor(() => {
      const photos = container.querySelectorAll('[data-photo-id]');
      expect(photos[0]).toBe(secondPhoto);
      expect(photos[1]).toBe(firstPhoto);
      expect((secondPhoto.parentElement as HTMLElement).style.insetInlineStart).toBe('0%');
      expect((firstPhoto.parentElement as HTMLElement).style.insetInlineStart).not.toBe('0%');
    });

    dispose();
    container.remove();
  });

  test('opens reordered stable media in current DOM order', async() => {
    const [state, setState] = createStore({page: makeMediaPage([1, 2]), revision: 1});
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={() => state.page}
        sourceRevision={() => state.revision}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    await Promise.resolve();
    const firstPhoto = container.querySelector('[data-photo-id="1"]');
    const secondPhoto = container.querySelector('[data-photo-id="2"]') as HTMLElement;

    batch(() => {
      setState('page', reconcile(makeMediaPage([2, 1])));
      setState('revision', 2);
    });
    await Promise.resolve();
    expect(container.querySelectorAll('[data-photo-id]')[0]).toBe(secondPhoto);

    secondPhoto.click();
    await vi.waitFor(() => expect(instantViewMocks.openMedia).toHaveBeenCalledOnce());
    const options = instantViewMocks.openMedia.mock.calls[0][0] as {
      message: {media: {photo: {id: number}}},
      prevTargets: Array<{message: {media: {photo: {id: number}}}}>,
      nextTargets: Array<{message: {media: {photo: {id: number}}}}>
    };
    expect(options.prevTargets).toHaveLength(0);
    expect(options.message.media.photo.id).toBe(2);
    expect(options.nextTargets.map((target) => target.message.media.photo.id)).toEqual([1]);
    expect(container.querySelectorAll('[data-photo-id]')[1]).toBe(firstPhoto);

    dispose();
    container.remove();
  });

  test('opens an album item with its place among the page media', async() => {
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={makeMediaPage([1, 2, 3], true)}
        sourceRevision={1}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    await Promise.resolve();

    (container.querySelector('[data-photo-id="2"]') as HTMLElement).click();
    await vi.waitFor(() => expect(instantViewMocks.openMedia).toHaveBeenCalledOnce());
    const options = instantViewMocks.openMedia.mock.calls[0][0] as {
      index: number,
      prevTargets: Array<{index: number}>,
      nextTargets: Array<{index: number}>
    };
    expect(options.index).toBe(1);
    expect(options.prevTargets.map((target) => target.index)).toEqual([0]);
    expect(options.nextTargets.map((target) => target.index)).toEqual([2]);

    dispose();
    container.remove();
  });

  const renderPage = (blocks: PageBlock[], extra: Partial<Page.page> = {}) => {
    const container = document.createElement('div');
    document.body.append(container);
    const startedAt = performance.now();
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={{_: 'page', pFlags: {}, url: '', blocks, photos: [], documents: [], views: 0, ...extra}}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    return {container, took: performance.now() - startedAt, dispose: () => (dispose(), container.remove())};
  };

  test('draws lists nested deep at once, each text knowing where it stands', async() => {
    const DEPTH = 10;
    const list = (level: number, ...inside: PageBlock[]): PageBlock => ({_: 'pageBlockList', items: [
      {_: 'pageListItemText', pFlags: {}, text: text(`item ${level}`)},
      {_: 'pageListItemBlocks', pFlags: {}, blocks: [{_: 'pageBlockParagraph', text: text(`level ${level}`)}, ...inside]}
    ]});
    let block: PageBlock = {_: 'pageBlockParagraph', text: text('deepest')};
    for(let level = DEPTH; level > 0; --level) block = list(level, block);
    const blocks: PageBlock[] = [{_: 'pageBlockParagraph', text: text('first')}, block];
    const flat = renderPage(Array.from({length: DEPTH}, (_, level) => list(level)));
    await Promise.resolve();
    flat.dispose();
    const {container, took, dispose} = renderPage(blocks);
    await Promise.resolve();
    // Compare against as many lists side by side in this run to account for machine load.
    expect(took).toBeLessThan(flat.took * 8 + 500);

    const drawn = [...container.querySelectorAll(`[${RICH_QUOTE_SOURCE_ATTRIBUTE}]`)].map(getRichQuoteSource);
    expect(drawn).toEqual(getRichQuoteNodes(blocks).map((node) => node.id));
    expect(drawn).toHaveLength(2 + DEPTH * 2);

    dispose();
  }, 60_000);

  test('numbers a long ordered list at once, by its start and the values its items carry', async() => {
    const list = (withOwnNumbers: boolean): PageBlock => ({_: 'pageBlockOrderedList', pFlags: {}, start: 7, items: Array.from({length: 2000}, (_, index): PageListOrderedItem => ({
      _: 'pageListOrderedItemText',
      pFlags: {},
      text: text('item'),
      ...(withOwnNumbers && index === 0 && {num: 'A'}),
      ...(index === 100 && {value: 500})
    }))});
    const plain = renderPage([list(false)]);
    await Promise.resolve();
    plain.dispose();
    const {container, took, dispose} = renderPage([list(true)]);
    await Promise.resolve();
    // Compare against the browser's own list numbering in this run to account for machine load.
    expect(took).toBeLessThan(plain.took * 3 + 500);
    const markers = [...container.querySelectorAll(`.${styles.ListItemNumber}`)].map((element) => element.textContent);
    expect([markers[0], markers[1], markers[99], markers[100], markers[101], markers[1999]])
    .toEqual(['A. ', '8. ', '106. ', '500. ', '501. ', '2399. ']);
    dispose();
  }, 60_000);

  test('lays a collage of more than an album out an album at a time, one under another, its caption under it', async() => {
    const ids = Array.from({length: 25}, (_, index) => index + 1);
    const page = makeMediaPage(ids, true);
    (page.blocks[0] as PageBlock.pageBlockCollage).caption = {_: 'pageCaption', text: text('the caption'), credit: {_: 'textEmpty'}};
    const {container, dispose} = renderPage(page.blocks, {photos: page.photos});
    const item = (id: number) => container.querySelector(`[data-photo-id="${id}"]`)!.parentElement as HTMLElement;
    await vi.waitFor(() => expect(item(25).style.top).not.toBe(''));

    expect(container.querySelectorAll(`.${styles.Collage}`)).toHaveLength(1);
    expect(container.querySelector(`.${styles.Collage}`)!.classList.contains(styles.CollageStacked)).toBe(true);
    const top = (id: number) => parseFloat(item(id).style.top);
    const bottom = (id: number) => top(id) + parseFloat(item(id).style.height);
    const part = (from: number, to: number) => ids.slice(from - 1, to);
    expect(Math.max(...part(1, 10).map(bottom))).toBeLessThanOrEqual(Math.min(...part(11, 20).map(top)));
    expect(Math.max(...part(11, 20).map(bottom))).toBeLessThanOrEqual(Math.min(...part(21, 25).map(top)));
    expect(container.textContent.split('the caption')).toHaveLength(2);
    const caption = [...container.querySelectorAll('*')].find((element) => !element.children.length && element.textContent === 'the caption')!;
    expect(container.querySelector(`.${styles.Collage}`)!.compareDocumentPosition(caption) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    dispose();
  });

  test('keeps the media of a collage\'s item that a change moves to another album of it', async() => {
    const ids = Array.from({length: 10}, (_, index) => index + 1);
    const [state, setState] = createStore({page: makeMediaPage(ids, true), revision: 1});
    const container = document.createElement('div');
    document.body.append(container);
    const dispose = render(() => (
      <InstantViewBlocks
        webPageId={1}
        page={() => state.page}
        sourceRevision={() => state.revision}
        openNewPage={() => {}}
        collapse={() => {}}
      />
    ), container);
    const photo = (id: number) => container.querySelector(`[data-photo-id="${id}"]`)!;
    await vi.waitFor(() => expect((photo(10).parentElement as HTMLElement).style.top).not.toBe(''));
    const photos = ids.map(photo);
    const collage = () => container.querySelector(`.${styles.Collage}`)!;
    expect(collage().classList.contains(styles.CollageStacked)).toBe(false);

    batch(() => {
      setState('page', reconcile(makeMediaPage([11, ...ids], true)));
      setState('revision', 2);
    });
    await vi.waitFor(() => expect(container.querySelectorAll('[data-photo-id]')).toHaveLength(11));

    expect(ids.map(photo)).toEqual(photos);
    expect(instantViewMocks.photoMounted.mock.calls.filter(([id]) => id === 10)).toHaveLength(1);
    await vi.waitFor(() => expect(collage().classList.contains(styles.CollageStacked)).toBe(true));
    dispose();
    container.remove();
  });

  test('draws a chain of covers as the block they cover', async() => {
    let block: PageBlock = {_: 'pageBlockParagraph', text: text('covered')};
    for(let level = 0; level < 2000; ++level) block = {_: 'pageBlockCover', cover: block};
    const {container, took, dispose} = renderPage([block]);
    await Promise.resolve();
    expect(took).toBeLessThan(1000);
    expect(container.querySelectorAll('p')).toHaveLength(1);
    expect(container.querySelector('p')!.textContent).toBe('covered');
    dispose();
  });

  test('gives each page anchors of its own', async() => {
    const anchor = (name: string): PageBlock => ({_: 'pageBlockParagraph', text: {_: 'textAnchor', text: text('here'), name}});
    const first = renderPage([anchor('3x')]);
    const second = renderPage([anchor('x')]);
    await Promise.resolve();
    const ids = [first, second].map(({container}) => container.querySelector('[id]')!.id);
    expect(ids[0]).not.toBe(ids[1]);
    expect(ids[0].endsWith('-3x') && ids[1].endsWith('-x')).toBe(true);
    expect(ids[0].slice(0, -'3x'.length)).not.toBe(ids[1].slice(0, -'x'.length));
    first.dispose();
    second.dispose();
  });

  test('does not duplicate ordered list markers when streaming adds items', async() => {
    const makeOrdered = (items: string[]): Page.page => makeBlocksPage([{
      _: 'pageBlockOrderedList',
      pFlags: {},
      items: items.map((value, index) => ({
        _: 'pageListOrderedItemText',
        pFlags: {},
        num: String(index + 1),
        text: text(value)
      }))
    }]);
    const [state, setState] = createStore({page: makeOrdered(['First']), revision: 1});
    const {container, dispose} = renderStreamingPage(state);
    await Promise.resolve();

    batch(() => {
      setState('page', reconcile(makeOrdered(['First', 'Second'])));
      setState('revision', 2);
    });
    await Promise.resolve();

    batch(() => {
      setState('page', reconcile(makeOrdered(['First', 'Second', 'Third'])));
      setState('revision', 3);
    });
    await Promise.resolve();

    const markers = [...container.querySelectorAll(`.${styles.ListItemNumber}`)].map((el) => el.textContent);
    expect(markers).toEqual(['1. ', '2. ', '3. ']);
    dispose();
  });

  test('hides unrevealed streaming list items, preserves visibility across class updates, and reveals blank paragraphs in order', async() => {
    const [snapshot, setSnapshot] = createSignal<{
      items: Array<{text: string, num?: string}>,
      withBlank: boolean,
      tail: string,
      revision: number,
      phase: MessageTextPhase
    }>({
      items: [{text: 'Alpha'}, {text: 'Beta'}],
      withBlank: true,
      tail: 'After',
      revision: 1,
      phase: 'streaming'
    });
    const {scheduler, container, dispose} = renderRevealPage(
      snapshot,
      (current) => [
        {
          _: 'pageBlockOrderedList',
          pFlags: {},
          items: current.items.map((item) => ({
            _: 'pageListOrderedItemText',
            pFlags: {},
            ...(item.num && {num: item.num}),
            text: text(item.text)
          }))
        },
        ...(current.withBlank ? [{_: 'pageBlockParagraph' as const, text: {_: 'textEmpty' as const}}] : []),
        {_: 'pageBlockParagraph', text: text(current.tail)}
      ],
      100
    );
    await Promise.resolve();

    const isHidden = (el: Element) => el.hasAttribute('data-reveal-hidden');
    const list = () => container.querySelector('ol')!;
    const items = () => [...container.querySelectorAll('li')];
    const paragraphs = () => [...container.querySelectorAll('p')];
    expect(isHidden(list())).toBe(true);
    expect(isHidden(items()[0])).toBe(true);
    expect(isHidden(items()[1])).toBe(true);
    expect(isHidden(paragraphs()[0])).toBe(true);
    expect(isHidden(paragraphs()[1])).toBe(true);

    // Turning on explicit `num` updates `li`'s reactive `class` binding before reveal; item 2 must stay hidden.
    setSnapshot((prev) => ({
      ...prev,
      items: [{text: 'Alpha', num: '1'}, {text: 'Beta', num: '2'}],
      revision: 2
    }));
    await Promise.resolve();
    expect(isHidden(items()[1])).toBe(true);

    // Reveal 2 graphemes inside item 1 ("Alpha"): item 1 and list unhide; item 2 and paragraphs stay hidden.
    scheduler.step(0);
    scheduler.step(20);
    await Promise.resolve();
    expect(isHidden(list())).toBe(false);
    expect(isHidden(items()[0])).toBe(false);
    expect(isHidden(items()[1])).toBe(true);
    expect(isHidden(paragraphs()[0])).toBe(true);
    expect(isHidden(paragraphs()[1])).toBe(true);

    // Reveal through item 2 ("Beta", 5 + 4 = 9 graphemes): item 2 and the authored blank paragraph reveal
    // before phase becomes 'final', while the trailing paragraph ("After") stays hidden until grapheme 10.
    scheduler.step(90);
    await Promise.resolve();
    expect(isHidden(items()[1])).toBe(false);
    expect(isHidden(paragraphs()[0])).toBe(false);
    expect(isHidden(paragraphs()[1])).toBe(true);

    // Finalizing reveals every remaining block.
    setSnapshot((prev) => ({...prev, phase: 'final'}));
    await Promise.resolve();
    expect(isHidden(paragraphs()[1])).toBe(false);
    dispose();

    // Already finalized rich messages skip reveal visibility tracking completely.
    const [finalSnap] = createSignal<{revision: number, phase: MessageTextPhase}>({revision: 1, phase: 'final'});
    const finalized = renderRevealPage(
      finalSnap,
      () => [{_: 'pageBlockParagraph', text: text('Done')}]
    );
    expect(finalized.container.querySelector('[data-reveal-hidden]')).toBeNull();
    finalized.dispose();
  });

  test('blocks in list items follow every change, not the first alone', async() => {
    const list = (value: string): PageBlock => ({_: 'pageBlockList', items: [
      {_: 'pageListItemBlocks', pFlags: {}, blocks: [paragraph(text(value))]}
    ]});
    const at = (revision: number) => ({
      blocks: [list('a' + revision), list('b' + revision)],
      revision,
      phase: 'final' as const
    });
    const [snapshot, setSnapshot] = createSignal(at(1));
    const {container, dispose} = renderRevealPage(snapshot, ({blocks}) => blocks);
    for(const revision of [2, 3, 4]) {
      setSnapshot(at(revision));
      await vi.waitFor(() => expect(container.textContent).toBe(`a${revision}b${revision}`));
    }
    dispose();
  });
});
