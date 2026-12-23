import '@/tests/helpers/cssHighlightMock';
import DictationTextEffect, {
  DICTATION_MAX_WORDS,
  getDictationStagger,
  getRewindPoint,
  getVolatileWord
} from '@components/chat/dictation/dictationTextEffect';
import DictationGlow, {DictationGlowModel, getNearestOutlinePosition, getOutlinePoint} from '@components/chat/dictation/dictationGlow';
import {getDictationPalette} from '@components/chat/dictation/dictationPalette';
import {textRevealStyles} from '@components/chat/textReveal';
import composerLightStyles from '@components/chat/composerLight.module.scss';
import liteMode from '@helpers/liteMode';
import {leaveWindows, tabAndWindow} from '@/tests/helpers/appWindowFrame';
import {setAppWindow} from '@helpers/appWindow';

vi.mock('@helpers/dom/textHighlight.scss?inline', () => ({default: '::highlight(tg-mask) {}'}));

describe('dictation text: what comes in, as iOS has it', () => {
  test('a change comes in from the start of the first word it changed', () => {
    expect(getRewindPoint('the cat', 'the cap')).toBe(4);
    expect(getRewindPoint('hel', 'hello')).toBe(0);
    expect(getRewindPoint('hello', 'hello there')).toBe(5);
    expect(getRewindPoint('one two', 'one two')).toBe(7);
    expect(getRewindPoint('', 'one')).toBe(0);
  });

  test('in a script written without spaces, only the word the change starts in comes in again, not the whole run', () => {
    expect(getRewindPoint('今天', '今天天气很好')).toBe(2);
    expect(getRewindPoint('今天天', '今天天气很好')).toBe(2);
    expect(getRewindPoint('สวัสดี', 'สวัสดีครับ')).toBe(6);
  });

  test('a burst within three quarters of a second, at most 60 ms apart; a single word at once', () => {
    expect(getDictationStagger(1)).toBe(0);
    expect(getDictationStagger(5)).toBe(60);
    expect(getDictationStagger(25)).toBe(30);
  });

  test('only the last word of the provisional tail is dimmed', () => {
    expect(getVolatileWord('one two three', 4)).toEqual({start: 8, end: 13});
    expect(getVolatileWord('one two three', 13)).toBeUndefined();
  });

  test('the palette falls back to Telegram blue for a colourless accent', () => {
    expect(getDictationPalette([255, 255, 255], true).base).toEqual([0x3e, 0x88, 0xf7]);
    expect(getDictationPalette([51, 144, 236], false).base).toEqual([51, 144, 236]);
  });
});

describe('dictation text: the words drawn coming in', () => {
  let level: number;
  let root: HTMLElement;
  let node: Text;
  const masked = () => [...(CSS.highlights.get('tg-mask') as unknown as Set<Range> || [])].map((range) => range.toString());
  const dimmed = () => [...(CSS.highlights.get('tg-volatile') as unknown as Set<Range> || [])].map((range) => range.toString());

  beforeEach(() => {
    level = 2;
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance']});
    vi.spyOn(liteMode, 'getAnimationLevel').mockImplementation(() => level as 0 | 1 | 2);
    const animation = () => ({finished: new Promise(() => {}), cancel: () => {}, currentTime: 0}) as unknown as Animation;
    Object.assign(Element.prototype, {animate: vi.fn(animation), getAnimations: () => [] as Animation[]});
    const rect = () => new DOMRect(10, 10, 30, 16);
    // * jsdom lays nothing out: every word is laid out, in sight
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => [rect()] as unknown as DOMRectList);
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(rect);
    root = document.createElement('div');
    root.getBoundingClientRect = () => new DOMRect(0, 0, 500, 200);
    node = document.createTextNode('');
    root.append(node);
    document.body.append(root);
  });

  afterEach(async() => {
    // * a frame asked for and not drawn would hold the next test's
    await vi.runOnlyPendingTimersAsync();
    root.remove();
    delete (Element.prototype as any).animate;
    delete (Element.prototype as any).getAnimations;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function mount(onIdle?: () => void) {
    const effect = new DictationTextEffect({
      root,
      getTextRanges: (start, end) => {
        const range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, end);
        return [range];
      }
    }, {onIdle});
    const write = (text: string, volatileFrom?: number) => {
      node.data = text;
      effect.update(text, {volatileFrom});
    };
    return {effect, write};
  }

  const groups = () => [...root.querySelectorAll<HTMLElement>(`.${textRevealStyles.group}`)];

  test('a new word is hidden at once, drawn in four pictures, its own glyphs back once it has come into focus (320 ms) and cooled (800 ms)', async() => {
    const idle = vi.fn();
    const {effect, write} = mount(idle);
    write('hello');
    expect(masked()).toEqual(['hello']);
    await vi.advanceTimersByTimeAsync(20);
    const [group] = groups();
    expect(group.querySelectorAll(`.${textRevealStyles.window}`)).toHaveLength(3);
    expect(group.querySelectorAll(`.${textRevealStyles.stray}`).length).toBeGreaterThan(0);
    expect(group.querySelector(`.${textRevealStyles.dictationWord}`)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1080);
    expect(masked()).toEqual(['hello']);
    expect(groups()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(40);
    expect(masked()).toEqual([]);
    expect(groups()).toHaveLength(0);
    expect(idle).toHaveBeenCalled();
    expect(effect.isBusy).toBe(false);
    effect.dispose();
  });

  test('in Document PiP, the tab under it hidden, the words are drawn in the PiP window\'s frames', async() => {
    const {windows, run} = tabAndWindow();
    setAppWindow(windows.other);
    onTestFinished(leaveWindows);
    const {effect, write} = mount();
    write('hello');
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()).toHaveLength(0);
    run.other();
    expect(groups()).toHaveLength(1);
    effect.dispose();
  });

  test('Chinese said on: the words written before are neither drawn nor measured again, only the new ones', async() => {
    const {effect, write} = mount();
    write('今天');
    await vi.advanceTimersByTimeAsync(20);
    const measured = vi.mocked(Range.prototype.getClientRects);
    measured.mockClear();
    write('今天天气很好');
    expect(masked().join('')).toBe('今天天气很好');
    await vi.advanceTimersByTimeAsync(20);
    const texts = measured.mock.contexts.map((range) => (range as Range).toString());
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.every((text) => !text.includes('今'))).toBe(true);
    effect.dispose();
  });

  test('a word of a joining script comes in whole, without stray letters', async() => {
    const {effect, write} = mount();
    write('مرحبا');
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()[0].querySelector(`.${textRevealStyles.stray}`)).toBeNull();
    expect(groups()[0].textContent).toBe('مرحبا'.repeat(4));
    effect.dispose();
  });

  test('each picture of a word\'s strip is the word\'s width, put by its left edge: a short right-to-left word is not cut', async() => {
    const {effect, write} = mount();
    write('שלום');
    await vi.advanceTimersByTimeAsync(20);
    const frames = [...groups()[0].querySelectorAll<HTMLElement>(`.${textRevealStyles.window} > .${textRevealStyles.picture} > .${textRevealStyles.picture}`)];
    expect(frames.length).toBeGreaterThan(3);
    for(const frame of frames) {
      expect(frame.style.width).toBe('30px');
      expect(frame.style.right).toBe('auto');
    }
    effect.dispose();
  });

  test('a revision replays from the word it changed; the words before it go on as they were', async() => {
    const {effect, write} = mount();
    write('the cat');
    await vi.advanceTimersByTimeAsync(20);
    const [the] = groups();
    write('the cap sat');
    expect(masked()).toEqual(expect.arrayContaining(['the', 'cap', 'sat']));
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()[0]).toBe(the);
    expect(groups()).toHaveLength(3);
    effect.dispose();
  });

  test('a text of both directions: a change may reorder the run before it, so the words in flight settle where they stand', async() => {
    const {effect, write} = mount();
    write('see שלום');
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()).toHaveLength(2);
    write('see שלום עולם');
    expect(masked()).toEqual(['עולם']);
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()).toHaveLength(1);
    write('one');
    await vi.advanceTimersByTimeAsync(20);
    write('one two');
    expect(masked()).toEqual(['one', 'two']);
    effect.dispose();
  });

  test('the provisional word dimmed, the glyphs and their copy alike; and not once it is final', async() => {
    const {effect, write} = mount();
    write('one two', 0);
    expect(dimmed()).toEqual(['two']);
    await vi.advanceTimersByTimeAsync(20);
    expect(groups().map((group) => group.classList.contains(textRevealStyles.volatile))).toEqual([false, true]);
    write('one two', 7);
    expect(dimmed()).toEqual([]);
    expect(groups().some((group) => group.classList.contains(textRevealStyles.volatile))).toBe(false);
    effect.dispose();
  });

  test('a cancel gives every glyph back at once; dispose leaves nothing', async() => {
    const {effect, write} = mount();
    write('one two three');
    await vi.advanceTimersByTimeAsync(20);
    expect(masked().length).toBe(3);
    effect.cancel();
    expect(masked()).toEqual([]);
    expect(groups()).toHaveLength(0);
    write('four');
    effect.dispose();
    expect(CSS.highlights.has('tg-mask')).toBe(false);
    expect(root.querySelector(`.${textRevealStyles.layer}`)).toBeNull();
  });

  test('a change of many words: the last DICTATION_MAX_WORDS in sight, all in by the batch\'s own stagger', async() => {
    level = 1;
    const {effect, write} = mount();
    write(Array.from({length: 200}, (_, i) => `w${i}`).join(' '));
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()).toHaveLength(DICTATION_MAX_WORDS);
    expect(groups()[0].textContent).toBe(`w${200 - DICTATION_MAX_WORDS}`);
    await vi.advanceTimersByTimeAsync((DICTATION_MAX_WORDS - 1) * Math.min(60, 750 / DICTATION_MAX_WORDS) + 150);
    expect(groups()).toHaveLength(0);
    expect(masked()).toEqual([]);
    effect.dispose();
  });

  test('results coming in before the last settled: never more than DICTATION_MAX_WORDS in flight, the oldest just there', async() => {
    level = 1;
    const {effect, write} = mount();
    const words = (from: number, to: number) => Array.from({length: to - from}, (_, i) => `w${from + i}`);
    write(words(0, 40).join(' '));
    await vi.advanceTimersByTimeAsync(20);
    write(words(0, 80).join(' '));
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()).toHaveLength(DICTATION_MAX_WORDS);
    expect(groups()[0].textContent).toBe(`w${80 - DICTATION_MAX_WORDS}`);
    expect(masked()).not.toContain('w0');
    effect.dispose();
  });

  test('reduced: a fade where it stands (150 ms); off: the words are just there', async() => {
    level = 1;
    const {effect, write} = mount();
    write('one');
    await vi.advanceTimersByTimeAsync(20);
    expect(groups()[0].querySelector(`.${textRevealStyles.stray}`)).toBeNull();
    await vi.advanceTimersByTimeAsync(150);
    expect(masked()).toEqual([]);
    level = 0;
    write('one two');
    expect(masked()).toEqual([]);
    effect.dispose();
  });

  test('the stop sweep crosses once, 1.15 s, 50 ms after; none below the full level', async() => {
    const {effect, write} = mount();
    write('one two');
    await vi.advanceTimersByTimeAsync(1200);
    const animate = vi.mocked(Element.prototype.animate);
    animate.mockClear();
    effect.sweep();
    expect(effect.isBusy).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    const crossing = animate.mock.calls.find(([, options]) => (options as KeyframeAnimationOptions).duration === 1150);
    expect(crossing).toBeDefined();
    expect(root.querySelector(`.${textRevealStyles.sweepBand}`)).not.toBeNull();
    effect.cancel();
    expect(root.querySelector(`.${textRevealStyles.sweepBand}`)).toBeNull();

    level = 1;
    effect.sweep();
    await vi.advanceTimersByTimeAsync(100);
    expect(root.querySelector(`.${textRevealStyles.sweepBand}`)).toBeNull();
    effect.dispose();
  });
});

describe('dictation light: iOS\'s model', () => {
  const rect = {x: 0, y: 0, width: 200, height: 40};

  test('the outline runs clockwise from the middle of the right edge', () => {
    expect(getOutlinePoint(rect, 20, 0)).toMatchObject({x: 200, y: 20, nx: 1, ny: 0});
    const bottom = getOutlinePoint(rect, 20, .25);
    expect(bottom.ny).toBeCloseTo(1);
    expect(bottom.y).toBeCloseTo(40);
    const left = getOutlinePoint(rect, 20, .5);
    expect(left.x).toBeCloseTo(0);
    expect(left.y).toBeCloseTo(20);
    expect(getNearestOutlinePosition(rect, 20, 260, 20)).toBe(0);
  });

  test('the voice rises at 14 a second and falls at 3.5; the light comes up at 5 and goes at 2.4', () => {
    const model = new DictationGlowModel();
    model.isListening = true;
    model.targetLevel = 1;
    model.advance(.05);
    expect(model.level).toBeCloseTo(.7);
    expect(model.presence).toBeCloseTo(.25);
    model.targetLevel = 0;
    model.advance(.1);
    expect(model.level).toBeCloseTo(.7 * .65);
    model.isListening = false;
    const presence = model.presence;
    model.advance(.1);
    expect(model.presence).toBeCloseTo(presence * .76);
  });

  test('three lights; the third appears after .9 s on the far side; the intro eases in over 180 ms', () => {
    const model = new DictationGlowModel();
    model.start({x: 0, y: 0}, 0);
    model.advance(.09);
    const lights = model.getLights(rect, 20);
    expect(lights[2]).toBeGreaterThan(0);
    expect(lights[2]).toBeLessThan(1 * (.78) * .51);
    expect(lights[10]).toBe(0);
    for(let i = 0; i < 10; ++i) model.advance(.1);
    expect(model.getLights(rect, 20)[10]).toBeGreaterThan(0);
  });

  test('the wave lasts .85 s', () => {
    const model = new DictationGlowModel();
    model.start({x: 0, y: 0}, 0);
    for(let i = 0; i < 4; ++i) model.advance(.1);
    model.advance(.025);
    expect(model.wave).toBeCloseTo(.5);
    for(let i = 0; i < 5; ++i) model.advance(.1);
    expect(model.wave).toBe(-1);
  });

  test('without WebGL: a plain halo, gone when stopped; nothing with animations off', async() => {
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
    const animation = () => ({finished: Promise.resolve(), cancel: () => {}, currentTime: 0}) as unknown as Animation;
    Object.assign(Element.prototype, {animate: animation, getAnimations: () => [] as Animation[]});
    const host = document.createElement('div');
    document.body.append(host);
    const glow = new DictationGlow(host, {shape: 'composer'});
    glow.start();
    expect(host.querySelectorAll(`.${composerLightStyles.halo}`)).toHaveLength(1);
    await glow.stop();
    expect(host.querySelectorAll(`.${composerLightStyles.halo}`)).toHaveLength(0);

    vi.mocked(liteMode.getAnimationLevel).mockReturnValue(0);
    const off = new DictationGlow(host, {shape: 'card'});
    off.start();
    expect(host.childElementCount).toBe(0);
    await off.stop();
    host.remove();
    delete (Element.prototype as any).animate;
    delete (Element.prototype as any).getAnimations;
    vi.restoreAllMocks();
  });
});
