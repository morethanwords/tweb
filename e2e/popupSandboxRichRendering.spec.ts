import {expect, type Page} from '@playwright/test';
import {readFileSync} from 'fs';
import {resolve} from 'path';
import type {JSONContent} from '@tiptap/core';
import type {PageBlock, RichText} from '@layer';
import {test} from './workerContext';
import {preparePopupSandbox, trackBrowserErrors} from './popupSandbox.helpers';
import {ADDRESS_ENDING_IN_ANOTHER, concat, linkButton, paragraph, plain} from '../src/tests/helpers/richText';
import type {RichTableSurface, RichTablesHarness} from './fixtures/richTables';

declare global {
  interface Window {
    richTables: RichTablesHarness
  }
}

test.describe('rich button links', () => {
  test.beforeEach(async({page}) => {
    await preparePopupSandbox(page, false);
  });

  function mount(page: Page, blocks: PageBlock[], {rtl, noNavigation}: {rtl?: boolean, noNavigation?: boolean} = {}) {
    return page.evaluate(async({blocks, rtl, noNavigation}) => {
      const path = '/e2e/fixtures/richPage.ts';
      const {mountRichPage} = await window.e2eImport(path);
      mountRichPage(blocks, [], [], {pFlags: rtl ? {rtl: true} : {}, richTextOptions: {noNavigation}});
    }, {blocks, rtl, noNavigation});
  }

  function cutOff(page: Page, selector: string) {
    return page.evaluate((selector) => {
      const root = document.querySelector('[data-rich-page] [dir]')!;
      const box = root.getBoundingClientRect();
      const cut: string[] = [];
      document.querySelectorAll(`[data-rich-page] ${selector}`).forEach((element) => {
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for(let node = walker.nextNode(); node; node = walker.nextNode()) {
          const text = node.textContent!;
          for(let i = 0; i < text.length; ++i) {
            const range = document.createRange();
            range.setStart(node, i);
            range.setEnd(node, i + 1);
            const rect = range.getBoundingClientRect();
            if(rect.left < box.left - 1 || rect.right > box.right + 1) cut.push(text[i]);
          }
        }
      });
      return cut.join('');
    }, selector);
  }

  const paragraph = (...texts: RichText[]): PageBlock => ({_: 'pageBlockParagraph', text: concat(...texts)});

  for(const [rtl, address] of [
    [true, ADDRESS_ENDING_IN_ANOTHER],
    [false, 'https://telegram.org.' + 'a'.repeat(60) + '.evil.example/']
  ] as const) {
    test(`a link button labelled with its own address shows all of it (${rtl ? 'right to left' : 'left to right'})`, async({page}) => {
      await mount(page, [paragraph(plain('Sign in at '), linkButton(address))], {rtl});
      const link = page.locator('[data-rich-page] .rich-button-link');
      await expect(link).toHaveText(address);
      expect(await cutOff(page, '.rich-button-link')).toBe('');
    });
  }

  test('a button\'s label takes no more room than its text: empty parts do not carry the rest out of sight', async({page}) => {
    const anchors: RichText[] = Array.from({length: 600}, (_, i) => ({_: 'textAnchor', name: 'a' + i, text: {_: 'textEmpty'}}));
    await mount(page, [paragraph(
      plain('Code: '),
      {_: 'textButton', text: concat(...anchors, plain('.evil.example/')), type: {_: 'inlineButtonTypeCopy', copy_text: '-'}}
    )]);
    await expect(page.locator('[data-rich-page]')).toContainText('.evil.example/');
    expect(await cutOff(page, '[data-rich-button]')).toBe('');
  });

  for(const noNavigation of [true, false]) {
    test(`a press on a channel block's name ${noNavigation ? 'opens nothing while links are held back' : 'opens the channel'}`, async({page}) => {
      await page.evaluate(async(noNavigation) => {
        const {channelChat} = await window.e2eImport('/src/components/popupSandbox/fixtures.ts');
        const {mountRichPage} = await window.e2eImport('/e2e/fixtures/richPage.ts');
        mountRichPage([{_: 'pageBlockChannel', channel: channelChat}], [], [], {richTextOptions: {noNavigation}});
      }, noNavigation);
      const name = page.locator('[data-rich-page] .peer-title');
      await expect(name).toHaveText('Sandbox Channel');

      await page.evaluate(() => document.addEventListener('click', (e) => {
        (window as any).pressedPeerTitle = !!(e.target as Element).closest?.('.peer-title[data-peer-id]');
      }, {capture: true, once: true}));
      await name.click({force: true});
      expect(await page.evaluate(() => (window as any).pressedPeerTitle)).toBe(!noNavigation);
    });
  }
});

test('an article opened by the part a message carries is shown whole once the rest has come', async({page}) => {
  const article = (parts: string[], part?: true) => ({
    _: 'page',
    pFlags: {part},
    url: 'https://telegram.org/article',
    photos: [],
    documents: [],
    blocks: parts.map((text) => paragraph(plain(text)))
  });
  await preparePopupSandbox(page, false);
  await page.evaluate(async({part, whole}) => {
    const [{openInstantViewInAppBrowser}, {default: HotReloadGuard}, {createMockManagers}, {default: rootScope}] = await Promise.all([
      window.e2eImport('/src/components/browser.tsx'),
      window.e2eImport('/src/lib/solidjs/hotReloadGuardProvider.tsx'),
      window.e2eImport('/src/components/popupSandbox/mockManagers.ts'),
      window.e2eImport('/src/lib/rootScope.ts')
    ]);
    const {managers, override} = createMockManagers();
    override({appWebPagesManager: {
      getWebPage: () => new Promise((resolve) => {
        window.addEventListener('whole-article', () => resolve({_: 'webPage', id: '1', cached_page: whole}), {once: true});
      })
    }});
    rootScope.managers = managers;
    openInstantViewInAppBrowser({webPageId: '1', cachedPage: part, HotReloadGuardProvider: HotReloadGuard});
  }, {part: article(['The beginning'], true), whole: article(['The beginning', 'The middle', 'The end'])});
  await expect(page.getByText('The beginning', {exact: true})).toBeVisible();
  await expect(page.getByText('The end', {exact: true})).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('whole-article')));
  for(const text of ['The beginning', 'The middle', 'The end']) {
    await expect(page.getByText(text, {exact: true})).toBeVisible();
  }
});

test.describe('rich tables', () => {
  const SURFACES: RichTableSurface[] = ['editor', 'instant-view', 'message'];
  const UNBREAKABLE = [
    'Supercalifragilisticexpialidocious_and_some_more_unbreakable_text_here',
    '12312333333333333333333333333333333333333333333333',
    'https://example.com/some/very/long/path/that/goes/on/and/on'
  ];

  const paragraph = (text?: string): JSONContent => ({type: 'paragraph', content: text ? [{type: 'text', text}] : undefined});
  const cell = (text?: string, attrs?: Record<string, unknown>): JSONContent => ({type: 'tableCell', attrs, content: [paragraph(text)]});
  const codeCell = (text: string): JSONContent => ({type: 'tableCell', content: [
    {type: 'paragraph', content: [{type: 'text', text, marks: [{type: 'code'}]}]}
  ]});
  const header = (text?: string, attrs?: Record<string, unknown>): JSONContent => ({type: 'tableHeader', attrs, content: [paragraph(text)]});
  const table = (rows: JSONContent[][], attrs: Record<string, unknown> = {}): JSONContent => ({type: 'chatTableWrapper', content: [
    {type: 'chatTableTitle'},
    {type: 'table', attrs, content: rows.map((content) => ({type: 'tableRow', content}))}
  ]});

  async function setTable(page: Page, content: JSONContent) {
    expect(await page.evaluate((content) => window.richTables.setTable(content), content)).toBe(true);
  }

  const widths = (page: Page, surface: RichTableSurface, row = 0) => page.evaluate(
    ({surface, row}) => window.richTables.columnWidths(surface, row),
    {surface, row}
  );

  function expectEqual(values: number[], message: string) {
    expect(Math.max(...values) - Math.min(...values), `${message}: ${values.join(' / ')}`).toBeLessThanOrEqual(1);
  }

  function expectSame(actual: number[], expected: number[], message: string) {
    expect(actual, message).toHaveLength(expected.length);
    actual.forEach((value, index) => expect(Math.abs(value - expected[index]), `${message}: ${actual.join(' / ')} vs ${expected.join(' / ')}`).toBeLessThanOrEqual(1));
  }

  test.beforeEach(async({page}) => {
    await page.setViewportSize({width: 1440, height: 1000});
    await preparePopupSandbox(page, false);
    await page.evaluate(async() => {
      const path = '/e2e/fixtures/richTables.ts';
      const {mountRichTables} = await window.e2eImport(path);
      window.richTables = mountRichTables(420);
    });
    await expect.poll(() => page.evaluate(() => [...document.fonts]
    .filter((font) => font.status === 'loading').length)).toBe(0);
  });

  test('columns share the width equally whatever their text, in the composer and as sent', async({page}) => {
    await setTable(page, table([
      [header('13213'), header('3213'), header()],
      [cell('1231233333'), cell('123213'), cell()],
      [cell('a whole sentence that is long enough to wrap around inside its cell more than once'), cell(), cell('x')]
    ]));

    const editor = await widths(page, 'editor');
    expectEqual(editor, 'editor');
    for(const surface of SURFACES) {
      const columns = await widths(page, surface);
      expectEqual(columns, surface);
      expectSame(columns, editor, `${surface} against the editor`);
      for(const row of [1, 2]) expectSame(await widths(page, surface, row), columns, `${surface} row ${row}`);
      expect(await page.evaluate((surface) => window.richTables.overflows(surface), surface), surface).toBe(false);
    }
  });

  test('mobile message tables keep wider columns and scroll within the message', async({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    const message = page.locator('[data-rich-table-surface="message"]');
    await message.evaluate((element) => {
      element.style.width = '320px';
      element.style.flexBasis = '320px';
    });

    for(const compact of [false, true]) {
      await setTable(page, table([
        ['Product', 'Description', 'Quantity', 'Price'].map((label) => header(label))
      ], {compact}));

      const columns = await widths(page, 'message');
      expectEqual(columns, 'mobile message');
      expect(Math.min(...columns)).toBeGreaterThan(80);

      const scroller = message.locator('table').locator('..');
      const {viewportWidth, scrollLeft, maxScroll} = await scroller.evaluate((element) => {
        const maxScroll = element.scrollWidth - element.clientWidth;
        element.scrollLeft = element.scrollWidth;
        return {viewportWidth: element.clientWidth, scrollLeft: element.scrollLeft, maxScroll};
      });
      expect(viewportWidth).toBeLessThanOrEqual(320);
      expect(maxScroll).toBeGreaterThan(0);
      expect(scrollLeft).toBeCloseTo(maxScroll, 0);
    }
  });

  for(const monospace of [false, true]) test(`a long word, number or link${monospace ? ' in monospace' : ''} breaks inside its cell and moves no column`, async({page}) => {
    for(const text of UNBREAKABLE) {
      await setTable(page, table([
        [header('A'), header('B'), header('C')],
        [monospace ? codeCell(text) : cell(text), cell('x'), cell('y')]
      ]));

      const editor = await widths(page, 'editor', 1);
      expectEqual(editor, `editor, ${text}`);
      for(const surface of SURFACES) {
        expectSame(await widths(page, surface, 1), editor, `${surface} against the editor, ${text}`);
        expect(await page.evaluate((surface) => window.richTables.spills(surface), surface), `${surface} spills ${text}`).toBe(false);
        expect(await page.evaluate((surface) => window.richTables.overflows(surface), surface), `${surface} overflows with ${text}`).toBe(false);
      }
    }
  });

  test('a formula, which cannot break, widens its column, and a table that cannot fit then scrolls', async({page}) => {
    const formula = (source: string): JSONContent => ({type: 'tableCell', content: [
      {type: 'paragraph', content: [{type: 'inlineMath', attrs: {source}}]}
    ]});
    await setTable(page, table([
      [header('A'), header('B'), header('C')],
      [formula('a+b+c+d+e+f+g+h+i+j+k+l+m+n+o+p+q+r+s+t+u+v+w+x+y+z'), cell('x'), cell('y')]
    ]));

    for(const surface of SURFACES) {
      await expect.poll(() => page.evaluate((surface) => window.richTables.overflows(surface), surface), surface).toBe(true);
      const [wide, ...rest] = await widths(page, surface, 1);
      expect(wide, surface).toBeGreaterThan(rest[0] + 1);
      expectEqual(rest, `${surface} the other columns`);
    }
  });

  for(const count of [3, 6]) test(`typing into an empty table of ${count} columns moves no column and no row`, async({page}) => {
    const row = (make: typeof cell) => Array.from({length: count}, () => make());
    await setTable(page, table([row(header), row(cell), row(cell)]));
    const columns = await widths(page, 'editor');
    const rows = await page.evaluate(() => window.richTables.rowHeights('editor'));
    expectEqual(columns, 'empty');

    for(const [index, text] of [[0, 'a'], [0, '1321'], [count, '12312']] as const) {
      expect(await page.evaluate((index) => window.richTables.focusCell(index), index)).toBe(true);
      await page.keyboard.type(text);
      expectSame(await widths(page, 'editor'), columns, `after typing ${text}`);
      expectSame(await page.evaluate(() => window.richTables.rowHeights('editor')), rows, `rows after typing ${text}`);
    }
  });

  test('cells spanning columns and rows keep the shares of the grid', async({page}) => {
    await setTable(page, table([
      [header('A', {rowspan: 2}), header('B wide', {colspan: 2})],
      [cell('1231233333'), cell('x')],
      [cell('a'), cell('b'), cell('c')]
    ]));

    const editor = await widths(page, 'editor', 2);
    expectEqual(editor, 'editor');
    for(const surface of SURFACES) {
      expectSame(await widths(page, surface, 2), editor, surface);
    }
  });

  test('a compact table shares the width the same way, with half the padding', async({page}) => {
    const rows = [
      [header('13213'), header('3213'), header()],
      [cell('1231233333'), cell('123213'), cell()]
    ];
    await setTable(page, table(rows));
    const regular = await page.evaluate(() => window.richTables.cellStyle('message', 1, 0));
    await setTable(page, table(rows, {compact: true}));
    for(const surface of SURFACES) {
      expectEqual(await widths(page, surface), `${surface} compact`);
      const compact = await page.evaluate((surface) => window.richTables.cellStyle(surface, 1, 0), surface);
      expect(parseFloat(compact.paddingTop), surface).toBeCloseTo(parseFloat(regular.paddingTop) / 2, 0);
    }
  });

  test('a column added in the composer takes its share', async({page}) => {
    await setTable(page, table([
      [header('A'), header('B'), header('C')],
      [cell('1'), cell('2'), cell('3')]
    ]));
    const [three] = await widths(page, 'editor');
    expect(await page.evaluate(() => window.richTables.focusCell(0))).toBe(true);
    expect(await page.evaluate(() => window.richTables.addColumnAfter())).toBe(true);

    const four = await widths(page, 'editor');
    expect(four).toHaveLength(4);
    expectEqual(four, 'four columns');
    expect(four[0]).toBeLessThan(three - 1);
  });

  test('a table draws its header cells, stripes, border and alignment the way it is sent', async({page}) => {
    await setTable(page, table([
      [header('Name'), header('Count'), header('Total')],
      [cell('left'), cell('center', {align: 'center'}), cell('right', {align: 'right'})],
      [cell('a'), cell('b'), cell('c')]
    ], {bordered: true, striped: true}));

    for(const surface of SURFACES) {
      const styles = await page.evaluate((surface) => [0, 1, 2].map((row) => (
        [0, 1, 2].map((column) => window.richTables.cellStyle(surface, row, column))
      )), surface);
      for(const style of styles[0]) {
        expect(style.tag, surface).toBe('TH');
        expect(Number(style.fontWeight), surface).toBeGreaterThanOrEqual(500);
      }
      expect(styles[1][0].tag, surface).toBe('TD');
      expect(Number(styles[1][0].fontWeight), surface).toBeLessThan(500);
      expect(styles[1].map((style) => style.textAlign), surface).toEqual(['start', 'center', 'right']);
      expect(styles[2][0].background, surface).not.toBe(styles[1][0].background);
      expect(await page.evaluate((surface) => window.richTables.hasBorder(surface), surface), surface).toBe(true);
    }

    await setTable(page, table([[header('Name')], [cell('a')], [cell('b')]], {bordered: false}));
    for(const surface of SURFACES) {
      const [first, second] = await page.evaluate((surface) => [1, 2].map((row) => (
        window.richTables.cellStyle(surface, row, 0)
      )), surface);
      expect(second.background, `${surface} not striped`).toBe(first.background);
      expect(await page.evaluate((surface) => window.richTables.hasBorder(surface), surface), `${surface} not bordered`).toBe(false);
    }
  });
});

test.describe('rich text styles and fonts', () => {
  // Roboto Serif and Merriweather are shipped only with `$serif-fonts` on (src/scss/variables.scss)
  const SERIF_FONTS = /\$serif-fonts:\s*true\b/.test(
    readFileSync(resolve(__dirname, '..', 'src', 'scss', 'variables.scss'), 'utf8')
  );
  const SERIF_FAMILIES = ['Roboto Serif', 'Merriweather'];

  for(const options of [
    {fontSize: 16, width: 400, rtl: false, legacyHeadings: false},
    {fontSize: 20, width: 280, rtl: true, legacyHeadings: true}
  ]) test(`Instant View and rich messages use the editor content styles ${JSON.stringify(options)}`, async({page}) => {
    const errors = trackBrowserErrors(page);
    await page.setViewportSize({width: 1440, height: 1000});
    await preparePopupSandbox(page, false);
    const selectors = await page.evaluate(async options => {
      const path = '/e2e/fixtures/richTextStyles.ts';
      const {mountRichTextStyles} = await window.e2eImport(path);
      return mountRichTextStyles(options).selectors as Record<string, string>;
    }, options);
    await expect.poll(() => page.evaluate(() => [...document.fonts]
    .filter(font => font.status === 'loading')
    .map(font => font.family))).toEqual([]);
    await expect(page.locator('[data-rich-text-surface="message"] .code-code')).toHaveText('const value = 1;');
    const snapshots = await page.evaluate(selectors => {
      const properties = [
        'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'color',
        'padding-top', 'padding-bottom', 'padding-left', 'padding-right',
        'margin-top', 'margin-bottom', 'border-radius', 'border-top-width', 'border-top-color',
        'text-align', 'background-color'
      ];
      return Object.fromEntries(['editor', 'instant-view', 'message'].map(surface => {
        const root = document.querySelector(`[data-rich-text-surface="${surface}"]`)!;
        return [surface, Object.fromEntries(Object.entries(selectors).map(([name, selector]) => {
          const element = root.querySelector(selector);
          if(!element) return [name, null];
          const style = getComputedStyle(element);
          const bounds = element.getBoundingClientRect();
          return [name, {
            styles: Object.fromEntries(properties.map(property => [property, style.getPropertyValue(property)])),
            width: bounds.width,
            height: bounds.height
          }];
        }))];
      }));
    }, selectors);
    await page.screenshot({path: test.info().outputPath('shared-rich-text-styles.png'), fullPage: true});
    expect(errors).toEqual({pageErrors: [], renderErrors: []});
    for(const surface of ['instant-view', 'message']) for(const name of Object.keys(selectors)) {
      expect.soft(snapshots.editor[name], `editor: ${name}`).not.toBeNull();
      expect.soft(snapshots[surface][name], `${surface}: ${name}`).not.toBeNull();
      expect.soft(snapshots[surface][name]?.styles, `${surface}: ${name}`).toEqual(snapshots.editor[name]?.styles);
      expect.soft(snapshots[surface][name]?.width, `${surface}: ${name} width`).toBeCloseTo(snapshots.editor[name]?.width ?? NaN, 0);
      expect.soft(snapshots[surface][name]?.height, `${surface}: ${name} height`).toBeCloseTo(snapshots.editor[name]?.height ?? NaN, 0);
    }
  });

  test('Roboto Serif retains language ranges in compiled CSS and loads Cyrillic', async({page}) => {
    test.skip(!SERIF_FONTS, '$serif-fonts is off');
    await preparePopupSandbox(page, true);
    const result = await page.evaluate(async() => {
      const faces = [...document.fonts].filter(font => font.family.replace(/"/g, '') === 'Roboto Serif');
      await document.fonts.load('400 24px "Roboto Serif"', 'Привет');
      return {ranges: faces.map(font => font.unicodeRange), loaded: faces.filter(font => font.status === 'loaded').map(font => font.unicodeRange)};
    });
    expect(result.ranges).toHaveLength(18);
    expect(result.ranges).not.toContain('U+0-10FFFF');
    expect(result.loaded.some(range => /U\+0?400-0?45F/i.test(range))).toBe(true);
  });

  test('with $serif-fonts off, neither serif web font is shipped', async({page}) => {
    test.skip(SERIF_FONTS, '$serif-fonts is on');
    await preparePopupSandbox(page, true);
    expect(await page.evaluate((families) => [...document.fonts]
    .map((font) => font.family.replace(/"/g, ''))
    .filter((family) => families.includes(family)), SERIF_FAMILIES)).toEqual([]);
    expect(await page.evaluate(() => {
      const em = document.createElement('em');
      em.textContent = 'italic';
      document.body.append(em);
      const style = getComputedStyle(document.documentElement);
      const fonts = {
        italic: getComputedStyle(em).fontFamily,
        heading: style.getPropertyValue('--font-heading').trim(),
        regular: style.getPropertyValue('--font-regular').trim()
      };
      em.remove();
      return fonts;
    })).toEqual(expect.objectContaining({
      italic: expect.stringMatching(/^"?Roboto"?,/),
      heading: expect.stringMatching(/^"?Roboto"?,/)
    }));
  });
});
