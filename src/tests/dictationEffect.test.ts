import '@/tests/helpers/cssHighlightMock';
import {useChatInputEditorHarness} from '@/tests/helpers/chatInputEditorHarness';
import DictationEffect from '@components/chat/dictation/dictationEffect';
import DictationWriter from '@components/chat/dictation/dictationWriter';
import liteMode from '@helpers/liteMode';
import {textRevealStyles} from '@components/chat/textReveal';
import composerLightStyles from '@components/chat/composerLight.module.scss';

vi.mock('@helpers/dom/textHighlight.scss?inline', () => ({default: '::highlight(tg-mask) {}'}));
const resizes = vi.hoisted(() => ({callbacks: [] as ((entry: {contentRect: {width: number}}) => void)[]}));
vi.mock('@components/resizeObserver', () => ({
  observeResize: (_element: Element, callback: (entry: {contentRect: {width: number}}) => void) => {
    resizes.callbacks.push(callback);
    return () => resizes.callbacks.splice(resizes.callbacks.indexOf(callback), 1);
  }
}));
const resize = (width: number) => [...resizes.callbacks].forEach((callback) => callback({contentRect: {width}}));

describe('dictation: the glyphs hidden under the words coming in', () => {
  const {mountEditor} = useChatInputEditorHarness();
  let cleanup: (() => void)[] = [];

  beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance']});
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
    const animation = () => ({finished: new Promise(() => {}), cancel: () => {}, currentTime: 0}) as unknown as Animation;
    Object.assign(Element.prototype, {animate: animation, getAnimations: () => [] as Animation[]});
    const rect = () => new DOMRect(10, 10, 30, 16);
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => [rect()] as unknown as DOMRectList);
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(rect);
  });

  afterEach(() => {
    cleanup.forEach((callback) => callback());
    cleanup = [];
    delete (Element.prototype as any).animate;
    delete (Element.prototype as any).getAnimations;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const masked = () => [...(CSS.highlights.get('tg-mask') as unknown as Set<Range> || [])].map((range) => range.toString());

  function mount() {
    const {editor, input} = mountEditor();
    const field = document.createElement('div');
    field.append(input);
    document.body.append(field);
    input.getBoundingClientRect = () => new DOMRect(0, 0, 500, 200);
    const effect = new DictationEffect({
      field,
      textBox: field,
      input,
      holdHeight: () => {}
    });
    cleanup.push(() => {
      effect.dispose();
      field.remove();
    });
    effect.start();
    const writer = new DictationWriter(editor, undefined, (write) => effect.write(write));
    const said: string[] = [];
    const say = (words: string) => {
      said.push(words);
      writer.update(editor, '', said.join(' '));
      for(const text of masked()) expect(said.join(' ').split(' ')).toContain(text);
    };
    return {effect, say, field, editor};
  }

  test('the words the bin takes out fade where they stood; with animations off nothing is drawn', () => {
    const {effect, field, editor} = mount();
    const node = document.createTextNode('hello there');
    editor.input.append(node);
    const range = document.createRange();
    range.selectNodeContents(node);
    const animate = vi.spyOn(Element.prototype, 'animate');
    const layers = () => [...field.querySelectorAll(`.${textRevealStyles.layer}`)];
    const before = layers().length;

    effect.fadeOutWords([range]);
    const layer = layers()[before];
    expect(layer.textContent).toBe('hello there');
    expect(layer.getAttribute('aria-hidden')).toBe('true');
    const [call] = animate.mock.calls;
    expect(animate.mock.contexts[0]).toBe(layer);
    expect(call[0]).toEqual([{opacity: 1}, {opacity: 0}]);
    expect(call[1]).toMatchObject({duration: 240, easing: 'cubic-bezier(0, 0, .58, 1)'});

    vi.mocked(liteMode.getAnimationLevel).mockReturnValue(0);
    effect.fadeOutWords([range]);
    expect(layers()).toHaveLength(before + 1);
  });

  test('fast writes of several words each leave nothing hidden once the words have come in', async() => {
    const {say} = mount();
    for(let i = 0; i < 6; ++i) {
      say(`a${i}1 b${i}2 c${i}3 d${i}4`);
      await vi.advanceTimersByTimeAsync(120);
      expect(masked().length).toBeGreaterThan(0);
    }

    await vi.advanceTimersByTimeAsync(1500);
    expect(masked()).toEqual([]);
  });

  test('a long change (a language picked anew, the whole dictation rewritten): the text read once, only the words in sight measured', async() => {
    const {DICTATION_MAX_WORDS} = await import('@components/chat/dictation/dictationTextEffect');
    const {editor, say} = mount();
    const reader = vi.spyOn(editor, 'getDocumentTextRangeReader');
    const rects = vi.mocked(Range.prototype.getClientRects);
    say(Array.from({length: 400}, (_, i) => 'w' + i).join(' '));
    expect(reader).toHaveBeenCalledTimes(1);
    reader.mockClear();
    rects.mockClear();
    await vi.advanceTimersByTimeAsync(20);
    expect(reader).toHaveBeenCalledTimes(0);
    expect(rects.mock.calls.length).toBeLessThanOrEqual(DICTATION_MAX_WORDS);
    expect(masked()).toHaveLength(DICTATION_MAX_WORDS);
    expect(masked()[DICTATION_MAX_WORDS - 1]).toBe('w399');
  });

  test('the Stop sends a sheen across the written text once, even as the Stop\'s controls change the field\'s width', async() => {
    const {effect, say, field} = mount();
    const sweeps = () => field.querySelectorAll(`.${textRevealStyles.sweepBand}`).length;
    resize(400);
    say('hello there');
    await vi.advanceTimersByTimeAsync(1200);
    effect.fade();
    resize(360);
    await vi.advanceTimersByTimeAsync(100);
    expect(sweeps()).toBe(1);
    expect(field.querySelectorAll(`.${textRevealStyles.sweepWindow}`)).toHaveLength(3);
  });

  test('a width changed while words come in puts them in place at once; no sheen is drawn without a Stop', async() => {
    const {say, field} = mount();
    resize(400);
    say('hello there');
    await vi.advanceTimersByTimeAsync(20);
    expect(masked().length).toBeGreaterThan(0);
    resize(360);
    expect(masked()).toEqual([]);
    await vi.advanceTimersByTimeAsync(100);
    expect(field.querySelectorAll(`.${textRevealStyles.sweepBand}`)).toHaveLength(0);
  });

  test('restarts within the fade leave one light at most, none after the end', async() => {
    const {effect, field} = mount();
    const lights = () => field.querySelectorAll(`.${composerLightStyles.halo}`).length;
    for(let i = 0; i < 3; ++i) {
      effect.fade();
      await vi.advanceTimersByTimeAsync(50);
      effect.start();
      expect(lights()).toBeLessThanOrEqual(1);
    }

    effect.dispose();
    expect(lights()).toBe(0);
  });

  test('let go of, or gone, nothing is hidden at once', async() => {
    const {effect, say} = mount();
    say('one two three');
    await vi.advanceTimersByTimeAsync(20);
    say('four five six');
    await vi.advanceTimersByTimeAsync(20);
    expect(masked().length).toBeGreaterThan(0);
    effect.settle();
    expect(masked()).toEqual([]);

    say('seven eight');
    await vi.advanceTimersByTimeAsync(20);
    expect(masked().length).toBeGreaterThan(0);
    effect.dispose();
    expect(CSS.highlights.has('tg-mask')).toBe(false);
  });

  test('a style changed between two writes is drawn by the second write\'s copies', async() => {
    let fontSize = '16px';
    vi.spyOn(window, 'getComputedStyle').mockImplementation(() => ({fontSize, color: 'red', direction: 'ltr'}) as CSSStyleDeclaration);
    const {say, field} = mount();
    const sizes = () => [...field.querySelectorAll<HTMLElement>('span')].map((span) => span.style.fontSize).filter(Boolean);
    say('one two');
    await vi.advanceTimersByTimeAsync(300);
    expect(sizes()).toContain('16px');

    fontSize = '24px';
    say('three four');
    await vi.advanceTimersByTimeAsync(300);
    expect(sizes()).toContain('24px');
  });

  test('past the expanded composer\'s height, the caret is scrolled clear of its bottom toolbar', async() => {
    const {editor, input} = mountEditor();
    const field = document.createElement('div');
    field.className = 'new-message-wrapper is-expanded';
    const toolbar = document.createElement('div');
    toolbar.className = 'message-input-editor-toolbar-bottom';
    field.append(input, toolbar);
    document.body.append(field);
    input.getBoundingClientRect = () => new DOMRect(0, 0, 500, 300);
    toolbar.getBoundingClientRect = () => new DOMRect(0, 244, 500, 56);
    let scrollTop = 0;
    Object.defineProperties(input, {
      scrollHeight: {get: () => 1000},
      clientHeight: {get: () => 300},
      scrollTop: {get: () => scrollTop, set: (value: number) => scrollTop = value}
    });
    editor.getCaretCoords = () => ({top: 250, bottom: 270});
    const effect = new DictationEffect({
      field,
      textBox: field,
      input,
      holdHeight: () => {}
    });
    cleanup.push(() => {
      effect.dispose();
      field.remove();
    });
    effect.start();
    new DictationWriter(editor, undefined, (write) => effect.write(write)).update(editor, '', 'one two');
    await vi.advanceTimersByTimeAsync(50);
    expect(scrollTop).toBe(26);
  });
});
