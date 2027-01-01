// @vitest-environment ./src/tests/domEnv.ts
import type {LangPackDifference} from '@layer';
import {MARK_END, MARK_START, markParts, markString, readMark, readMarks as readMarksOf, stripMarks} from '@lib/langMarks/codec';

type LangPackModule = typeof import('@lib/langPack');

// * key ids live in the codec module: read what langPack marked with the copy langPack imported, not the one above
let readMarks = readMarksOf;

const PACK: LangPackDifference = {
  _: 'langPackDifference',
  lang_code: 'en',
  from_version: 0,
  version: 1,
  strings: [
    {_: 'langPackString', key: 'Cancel', value: 'Cancel'},
    {_: 'langPackString', key: 'Bold', value: 'Hello **%1$s** > [link](https://telegram.org)'},
    {_: 'langPackString', key: 'Outer', value: 'Delete %1$s?'},
    {_: 'langPackString', key: 'TelegramFaqUrl', value: 'https://telegram.org/faq'},
    {_: 'langPackString', key: 'SomeLink', value: 'http://example.com'},
    {_: 'langPackStringPluralized', key: 'Members', one_value: '%d member', other_value: '%d members'}
  ]
};

async function loadLangPack(search: string): Promise<LangPackModule> {
  vi.resetModules();
  history.replaceState(null, '', '/' + search);
  const module: LangPackModule = await import('@lib/langPack');
  const {default: rootScope} = await import('@lib/rootScope');
  vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {});
  module.I18n.setLangCode('en');
  module.I18n.applyLangPack(structuredClone(PACK));
  ({readMarks} = await import('@lib/langMarks/codec'));
  return module;
}

describe('lang marks codec', () => {
  test('a marked string reads back as its key and form, and strips to itself', () => {
    const s = markString('Members', 'few', '3 members');
    expect(stripMarks(s)).toBe('3 members');
    const [start, end] = readMarks(s);
    expect(start).toMatchObject({kind: 'start', key: 'Members', form: 'few', index: 0});
    expect(end).toMatchObject({kind: 'end', key: 'Members', form: 'few', code: start.code});
    expect(s.slice(start.length, end.index)).toBe('3 members');
  });

  test('every key and form gets a code of its own', () => {
    const codes = new Set<number>();
    for(const key of ['A', 'B', 'C', 'D', 'E']) {
      for(const form of [undefined, 'zero', 'one', 'two', 'few', 'many', 'other']) {
        const mark = readMark(markString(key, form, ''), 0);
        expect(mark).toMatchObject({key, form});
        codes.add(mark!.code);
      }
    }

    expect(codes.size).toBe(35);
  });

  test('nested marks come out in order', () => {
    const inner = markString('Inner', undefined, 'x');
    const outer = markString('Outer', undefined, `a ${inner} b`);
    expect(readMarks(outer).map((mark) => `${mark.kind}:${mark.key}`)).toEqual(['start:Outer', 'start:Inner', 'end:Inner', 'end:Outer']);
    expect(stripMarks(outer)).toBe('a x b');
  });

  test('parts are wrapped, not changed: the marks go into the strings at the edges, past their whitespace', () => {
    const node = document.createElement('b');
    const parts = markParts('Key', undefined, [' a', node]);
    expect(parts).toHaveLength(3);
    expect(parts[1]).toBe(node);
    expect((parts[0] as string).slice(0, 2)).toBe(' ' + MARK_START);
    expect(stripMarks(parts[0] as string)).toBe(' a');
    expect((parts[2] as string)[0]).toBe(MARK_END);

    const text = markParts('Key', undefined, ['a b '])[0] as string;
    expect(text.endsWith(' ')).toBe(true);
    expect(stripMarks(text)).toBe('a b ');
    expect(readMarks(text).map((mark) => mark.kind)).toEqual(['start', 'end']);
  });

  test('a code cut short is no mark, never a shorter one\'s', () => {
    for(let i = 0; i < 30; ++i) markString('Filler' + i, undefined, '');
    const s = markString('Long', 'other', 'x');
    const [start] = readMarks(s);
    for(let length = 2; length < start.length; ++length) {
      expect(readMark(s.slice(0, length), 0)).toBeUndefined();
    }
  });

  test('a mark without its code is no mark', () => {
    expect(readMark(MARK_START + 'abc', 0)).toBeUndefined();
    expect(readMark('abc', 0)).toBeUndefined();
  });
});

describe('format without the flag', () => {
  let I18n: LangPackModule['I18n'];
  beforeAll(async() => {
    ({I18n} = await loadLangPack(''));
  });

  test('plain output is the string itself', () => {
    expect(I18n.format('Cancel' as any, true)).toBe('Cancel');
    expect(I18n.format('Members' as any, true, [1])).toBe('1 member');
    expect(I18n.format('Members' as any, true, [5])).toBe('5 members');
    expect(I18n.format('NoSuchKey' as any, true)).toBe('NoSuchKey');
  });

  test('element output carries no marks', () => {
    const element = I18n.i18n('Bold' as any, ['you']);
    const expected = document.createElement('span');
    expected.append(...I18n.superFormatter('Hello **%1$s** > [link](https://telegram.org)', ['you']) as Node[]);
    expected.normalize();
    expect(element.innerHTML).toBe(expected.innerHTML);
    expect(stripMarks(element.textContent)).toBe(element.textContent);
  });
});

describe('format with ?langMarks=1', () => {
  let module: LangPackModule;
  beforeAll(async() => {
    module = await loadLangPack('?langMarks=1');
  });

  // * jsdom lays nothing out
  const getClientRects = Range.prototype.getClientRects;
  beforeAll(() => {
    Range.prototype.getClientRects ??= () => [] as any;
  });

  afterAll(() => {
    history.replaceState(null, '', '/');
    Range.prototype.getClientRects = getClientRects;
  });

  test('a plain string is wrapped in the marks of its key and plural form', () => {
    const s = module.I18n.format('Members' as any, true, [5]);
    expect(stripMarks(s)).toBe('5 members');
    expect(readMarks(s).map((mark) => [mark.kind, mark.key, mark.form])).toEqual([['start', 'Members', 'other'], ['end', 'Members', 'other']]);
    expect(readMarks(module.I18n.format('Members' as any, true, [1]))[0].form).toBe('one');
    expect(readMarks(module.I18n.format('Cancel' as any, true))[0]).toMatchObject({key: 'Cancel', form: undefined});
  });

  test('a key with no value is marked too', () => {
    const [start] = readMarks(module.I18n.format('NoSuchKey' as any, true));
    expect(start.key).toBe('NoSuchKey');
  });

  test('addresses are left alone', () => {
    expect(module.I18n.format('TelegramFaqUrl' as any, true)).toBe('https://telegram.org/faq');
    expect(module.I18n.format('SomeLink' as any, true)).toBe('http://example.com');
  });

  test('an element keeps its markup and gets its marks around it', () => {
    const element = module.i18n('Bold' as any, ['you']);
    expect(element.querySelector('b')!.textContent).toBe('you');
    expect(element.querySelector('a')!.getAttribute('href')).toBe('https://telegram.org');
    expect(element.querySelector('.inline-icon')).not.toBeNull();
    expect(element.textContent[0]).toBe(MARK_START);
    const expected = document.createElement('span');
    expected.append(...module.I18n.superFormatter('Hello **%1$s** > [link](https://telegram.org)', ['you']) as Node[]);
    expect(stripMarks(element.textContent)).toBe(expected.textContent);
  });

  test('the scanner finds keys in text, nested ones and attributes', async() => {
    const {default: scan} = await import('@lib/langMarks/scan');
    const root = document.createElement('div');
    const input = document.createElement('input');
    input.placeholder = module.I18n.format('Cancel' as any, true);
    root.append(
      module.i18n('Outer' as any, [module.i18n('Members' as any, [2])]),
      input
    );
    root.title = module.I18n.format('Outer' as any, true, [module.I18n.format('Cancel' as any, true)]);
    document.body.append(root);

    const occurrences = scan(root);
    root.remove();
    expect(occurrences.map(({key, kind, attr, text, parentKey, form}) => ({key, kind, attr, text, parentKey, form}))).toEqual([
      {key: 'Outer', kind: 'text', attr: undefined, text: 'Delete 2 members?', parentKey: undefined, form: undefined},
      {key: 'Members', kind: 'text', attr: undefined, text: '2 members', parentKey: 'Outer', form: 'other'},
      {key: 'Outer', kind: 'attr', attr: 'title', text: 'Delete Cancel?', parentKey: undefined, form: undefined},
      {key: 'Cancel', kind: 'attr', attr: 'title', text: 'Cancel', parentKey: 'Outer', form: undefined},
      {key: 'Cancel', kind: 'attr', attr: 'placeholder', text: 'Cancel', parentKey: undefined, form: undefined}
    ]);
  });

  test('a string cut short still ends where its element does', async() => {
    const {default: scan} = await import('@lib/langMarks/scan');
    const root = document.createElement('div');
    const a = document.createElement('span');
    a.textContent = module.I18n.format('Cancel' as any, true).slice(0, -2);
    const b = document.createElement('span');
    b.textContent = module.I18n.format('Members' as any, true, [1]);
    root.append(a, b);
    document.body.append(root);

    const occurrences = scan(root);
    root.remove();
    expect(occurrences.map(({key, text, parentKey}) => ({key, text, parentKey}))).toEqual([
      {key: 'Cancel', text: 'Cancel', parentKey: undefined},
      {key: 'Members', text: '1 member', parentKey: undefined}
    ]);
  });

  describe('the scanner measures', () => {
    // * jsdom lays nothing out: the boxes, the styles and the text's width (a letter is 8px) are given here
    type Spec = {x: number, y: number, w: number, h: number, sw?: number, sh?: number, css?: Record<string, string>};
    const LETTER = 8;
    const STYLE = {
      display: 'block', position: 'static', overflowX: 'visible', overflowY: 'visible', textOverflow: 'clip',
      transform: 'none', filter: 'none', contain: 'none', webkitLineClamp: 'none', whiteSpace: 'nowrap', direction: 'ltr',
      fontSize: '16px', lineHeight: '20px', fontFamily: 'x', fontWeight: '400', textTransform: 'none',
      paddingLeft: '0px', paddingRight: '0px', paddingTop: '0px', paddingBottom: '0px', opacity: '1'
    };
    const specs = new WeakMap<Element, Spec>();
    const rectOf = (x: number, y: number, w: number, h: number) => ({left: x, top: y, right: x + w, bottom: y + h, width: w, height: h}) as DOMRect;
    const el = (spec: Spec, ...children: (Node | string)[]) => {
      const element = document.createElement('div');
      specs.set(element, spec);
      element.append(...children);
      return element;
    };

    let scan: typeof import('@lib/langMarks/scan').default;
    let getClientRects: Range['getClientRects'];
    const spies: {mockRestore(): void}[] = [];
    beforeAll(async() => {
      ({default: scan} = await import('@lib/langMarks/scan'));
      getClientRects = Range.prototype.getClientRects;
      Range.prototype.getClientRects = function(this: Range) {
        const node = this.startContainer as Text;
        const spec = specs.get(node.parentElement!);
        const width = stripMarks(node.data.slice(this.startOffset, this.endOffset)).length * LETTER;
        return (spec && width ? [rectOf(spec.x, spec.y, width, 16)] : []) as any;
      };
      document.elementsFromPoint = () => [];
      spies.push(vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => ({...STYLE, ...specs.get(element)?.css}) as any));
      spies.push(vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
        const spec = specs.get(this);
        return spec ? rectOf(spec.x, spec.y, spec.w, spec.h) : rectOf(0, 0, 0, 0);
      }));
      const size = (name: 'clientWidth' | 'clientHeight' | 'scrollWidth' | 'scrollHeight', of: (spec: Spec) => number) => {
        spies.push(vi.spyOn(Element.prototype, name, 'get').mockImplementation(function(this: Element) {
          const spec = specs.get(this);
          return spec ? of(spec) : 0;
        }));
      };
      size('clientWidth', (spec) => spec.w);
      size('clientHeight', (spec) => spec.h);
      size('scrollWidth', (spec) => spec.sw ?? spec.w);
      size('scrollHeight', (spec) => spec.sh ?? spec.h);
    });

    afterAll(() => {
      spies.forEach((spy) => spy.mockRestore());
      Range.prototype.getClientRects = getClientRects;
      // @ts-ignore jsdom has none of its own
      delete document.elementsFromPoint;
    });

    const measure = (root: Element) => {
      document.body.append(root);
      const [occurrence] = scan(root);
      root.remove();
      return occurrence;
    };

    const CLIP = {overflowX: 'hidden', overflowY: 'hidden'};
    const members = () => module.I18n.format('Members' as any, true, [25]);

    test('a text past the end of its ellipsis box is cut, and has the box for room', () => {
      const cut = measure(el({x: 0, y: 0, w: 40, h: 20, sw: 80, css: {...CLIP, textOverflow: 'ellipsis'}}, members()));
      expect(cut).toMatchObject({text: '25 members', visible: true, truncated: true, truncation: 'ellipsis', overflowPx: 40});
      expect(cut.slot.availableWidth).toBe(40);

      const fits = measure(el({x: 0, y: 0, w: 200, h: 20, css: {...CLIP, textOverflow: 'ellipsis'}}, members()));
      expect(fits).toMatchObject({visible: true, truncated: false, truncation: undefined});
      expect(fits.slot.availableWidth).toBe(200);
    });

    test('a text scrolled out of a scroller is not cut', () => {
      const scroller = el({x: 0, y: 0, w: 300, h: 100, sh: 1000, css: {overflowX: 'hidden', overflowY: 'auto'}},
        el({x: 0, y: 500, w: 300, h: 20}, members()));
      expect(measure(scroller)).toMatchObject({visible: true, truncated: false});
    });

    test('a text for screen readers only, in a 1px box, is not seen and not cut', () => {
      const hidden = el({x: 10, y: 10, w: 1, h: 1, sw: 80, css: {...CLIP, position: 'absolute'}}, members());
      expect(measure(hidden)).toMatchObject({visible: false, truncated: false});
    });

    test('a text out of a box that only holds it overflows, unless a transform put it there', () => {
      const label = (css?: Record<string, string>) => el({x: 0, y: 0, w: 50, h: 50, sw: 230}, el({x: 150, y: 0, w: 80, h: 20, css}, members()));
      expect(measure(label())).toMatchObject({visible: true, truncated: true, truncation: 'overflow', overflowPx: 180});
      expect(measure(label({transform: 'matrix(1, 0, 0, 1, 150, 0)'}))).toMatchObject({visible: true, truncated: false});
    });

    test('a text pushed past the end of its line whole is cut; one out of sight any other way is hidden', () => {
      const row = (css?: Record<string, string>) => el({x: 0, y: 0, w: 100, h: 20, sw: 300, css: {...CLIP, textOverflow: 'ellipsis', position: 'relative'}},
        el({x: 200, y: 0, w: 80, h: 20, css: {display: 'inline-block', ...css}}, members()));
      expect(measure(row())).toMatchObject({visible: true, truncated: true, truncation: 'ellipsis', overflowPx: 180});
      expect(measure(row({position: 'absolute'}))).toMatchObject({visible: false, truncated: false});
    });
  });

  test('__langMarks applies a pack of its own over the local English', async() => {
    await vi.waitFor(() => expect((window as any).__langMarks).toBeDefined());
    const api = (window as any).__langMarks;
    await api.ready;
    const element = document.body.appendChild(module.i18n('Cancel' as any));
    await api.applyPack({lang_code: 'ar', strings: {Cancel: 'إلغاء', Members: {one: 'عضو %d', other: '%d أعضاء'}}});
    expect(api.strip(element.textContent)).toBe('إلغاء');
    expect(api.strip(module.I18n.format('Members' as any, true, [5]))).toBe('5 أعضاء');
    // * what the pack lacks falls back to English, isolated in a right-to-left language
    expect(api.strip(module.I18n.format('OK', true))).toBe('OK');
    expect(module.I18n.untranslatedKeys.has('OK')).toBe(true);
    expect(module.I18n.getIsRTL()).toBe(true);
    element.remove();
    module.I18n.applyDirection('en');
  });
});
