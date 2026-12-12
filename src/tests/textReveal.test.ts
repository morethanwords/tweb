import {DICTATION_WORD, getRevealLength, MAX_REVEAL_LETTERS, QUICK_WORD, revealFieldText, revealPiece, textRevealStyles} from '@components/chat/textReveal';

describe('revealFieldText: the letter work of a long text is bounded', () => {
  let input: HTMLElement;
  let root: HTMLElement;
  let letterReads: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    Object.assign(Element.prototype, {animate: vi.fn(() => ({finished: Promise.resolve()})), getAnimations: () => [] as Animation[]});
    letterReads = vi.fn(() => new DOMRect(0, 0, 8, 16));
    Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
    Range.prototype.getBoundingClientRect ??= () => new DOMRect();
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(() => [new DOMRect(0, 0, 80, 16)] as unknown as DOMRectList);
    vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(letterReads as any);
    root = document.createElement('div');
    input = document.createElement('div');
    root.append(input);
    document.body.append(root);
    root.getBoundingClientRect = input.getBoundingClientRect = () => new DOMRect(0, 0, 500, 2000);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    root.remove();
    delete (Element.prototype as any).animate;
  });

  const reveal = (words: number, length: number) => {
    input.textContent = Array.from({length: words}, () => 'a'.repeat(length)).join(' ');
    const result = revealFieldText(input, root, {level: 2, stagger: 20, maxWords: Infinity});
    return {...result, elements: result.layer.querySelectorAll('*').length};
  };

  test('48 words of 15 letters cost a fixed number of letters, not 720', () => {
    const {elements, layer} = reveal(48, 15);
    expect(letterReads.mock.calls.length).toBeLessThanOrEqual(MAX_REVEAL_LETTERS);
    expect(elements).toBeLessThan(1500);
    expect(layer.querySelectorAll(`.${textRevealStyles.stray}`).length).toBeGreaterThan(0);
    expect(layer.children.length).toBeGreaterThanOrEqual(48);
  });

  test('a longer text costs no more letters than that', () => {
    const a = reveal(48, 15);
    const readsA = letterReads.mock.calls.length;
    letterReads.mockClear();
    root.querySelector(`.${textRevealStyles.layer}`)?.remove();
    const b = reveal(96, 15);
    expect(letterReads.mock.calls.length).toBe(readsA);
    expect(b.elements).toBeLessThan(a.elements + 48 * 8);
  });

  test('a short text is drawn letter by letter as before', () => {
    const {layer, duration} = reveal(5, 6);
    expect(letterReads).toHaveBeenCalledTimes(30);
    expect(layer.querySelectorAll(`.${textRevealStyles.window}`)).toHaveLength(15);
    expect(duration).toBe(4 * 20 + 140 + 100);
  });
});

describe('revealPiece: the quick reveal has two frames', () => {
  const piece = (): any => ({
    text: 'word', left: 0, top: 0, width: 40, height: 16, node: null, start: 0, end: 4,
    style: {fontSize: '16px'},
    letters: [...'word'].map((text, i) => ({text, left: i * 10, width: 10, stray: ['x', 'y']}))
  });

  beforeEach(() => {
    Object.assign(Element.prototype, {animate: vi.fn(() => ({finished: Promise.resolve()})), getAnimations: () => [] as Animation[]});
  });

  afterEach(() => {
    delete (Element.prototype as any).animate;
  });

  test('quick: stray letters then the word, settled by 140 ms; dictation: four frames', () => {
    const quick = document.createElement('div');
    revealPiece(quick, piece(), 0, 2, QUICK_WORD);
    expect(quick.querySelectorAll(`.${textRevealStyles.window}`)).toHaveLength(3);
    const strips = quick.querySelectorAll(`.${textRevealStyles.window} > .${textRevealStyles.picture}`);
    strips.forEach((strip) => expect(strip.children.length).toBeLessThanOrEqual(2));
    expect(strips[0].children).toHaveLength(2);
    const own = quick.lastElementChild as HTMLElement;
    const keyframes = (own.animate as any).mock.calls[0][0];
    expect(keyframes.find((k: Keyframe) => k.opacity === 1).offset * getRevealLength(2, QUICK_WORD)).toBeCloseTo(140);

    const live = document.createElement('div');
    revealPiece(live, piece(), 0, 2, DICTATION_WORD);
    expect(live.querySelector(`.${textRevealStyles.window} > .${textRevealStyles.picture}`).children).toHaveLength(4);
  });
});
