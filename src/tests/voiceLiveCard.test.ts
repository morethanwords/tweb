import {installLocalStrings} from '@/tests/helpers/localLangPack';
import liteMode, {type AnimationLevel} from '@helpers/liteMode';
import pause from '@helpers/schedulers/pause';
import {leaveWindows, tabAndWindow} from '@/tests/helpers/appWindowFrame';
import {setAppWindow} from '@helpers/appWindow';
import I18n from '@lib/langPack';
import {CLICK_EVENT_NAME} from '@helpers/dom/clickEvent';
import {playLiveDrop, simulateLiveDrop} from '@components/chat/dictation/liveTextDrop';
import LiveTextSend, {createWaveGlyph, iosSpringCurve, peakToVoiceLevel, SILENCE_HOLD, UNIT_REM} from '@components/chat/dictation/liveTextSend';
import cardStyles from '@components/chat/dictation/liveTextCard.module.scss';

vi.mock('@components/buttonMenu', () => ({
  isButtonMenuItemDisabled: () => false,
  default: async() => document.createElement('div')
}));
vi.mock('@lib/dictation/tinyasr', () => ({
  getTinyAsrVariants: (): string[] => [],
  getTinyAsrModels: (): unknown[] => [],
  getInstalledTinyAsrModels: async(): Promise<string[]> => []
}));
vi.mock('@lib/dictation/dictationEngine', () => ({
  getDictationModel: (): unknown => undefined,
  getModelServedLanguages: (): string[] => [],
  getDictationModelLanguages: vi.fn((): string[] => [])
}));
const effects = vi.hoisted(() => ({effects: [] as any[], glows: [] as any[]}));
vi.mock('@components/chat/dictation/dictationTextEffect', () => ({
  default: vi.fn(function() {
    const effect = {update: vi.fn(), sweep: vi.fn(), cancel: vi.fn(), relayout: vi.fn(), dispose: vi.fn(), isBusy: false};
    effects.effects.push(effect);
    return effect;
  })
}));
vi.mock('@components/chat/dictation/dictationGlow', () => ({
  default: vi.fn(function() {
    const glow = {setLevel: vi.fn(), setListening: vi.fn(), setProcessing: vi.fn(), start: vi.fn(), stop: vi.fn(async() => {}), dispose: vi.fn()};
    effects.glows.push(glow);
    return glow;
  })
}));

const settledAnimation = () => ({finished: Promise.resolve(), cancel() {}});

// * the iOS card is laid out in points of a 40-point one-line field; here one point is 1.2 px (a 48 px field)
const PT = 1.2;

describe('the drop the live card comes up out of the composer as', () => {
  const card = {width: 300, height: 40 * PT, gap: 8 * PT, pt: PT, maxRadius: 20 * PT};

  test('it swells out of the middle of the composer\'s top edge, below the card', () => {
    const {frames} = simulateLiveDrop(card);
    const first = frames[0];
    expect(first.t).toBe(0);
    expect(first.x + first.width / 2).toBeCloseTo(card.width / 2);
    expect(first.width).toBeCloseTo(12 * PT);
    expect(first.y + first.height / 2).toBeCloseTo(card.height + card.gap + 3 * PT);
  });

  test('it is thrown up a little past the card\'s middle, then opens out into the card exactly, within iOS\'s 1.6 s', () => {
    const path = simulateLiveDrop(card);
    const {frames, openAt, duration} = path;
    expect(openAt).toBeGreaterThan(.1);
    expect(openAt).toBeLessThan(.6);
    expect(duration).toBeGreaterThan(openAt);
    expect(duration).toBeLessThanOrEqual(1.6);
    expect(Math.min(...frames.map((frame) => frame.y))).toBeLessThan(0);
    const last = frames[frames.length - 1];
    expect(last).toMatchObject({t: duration, x: 0, y: 0, width: card.width, height: card.height});
    for(let i = 0; i < frames.length; ++i) {
      expect(frames[i].radius).toBeLessThanOrEqual(card.maxRadius + 1e-9);
      if(i) expect(frames[i].t).toBeGreaterThanOrEqual(frames[i - 1].t);
    }
  });

  test('a swell from where the recording\'s controls are stays within the card\'s ends', () => {
    const {frames} = simulateLiveDrop({...card, originX: 2});
    expect(frames[0].x + frames[0].width / 2).toBeCloseTo(24 * PT);
  });

  test('played as keyframes of the shape a layer of glass is cut to, ending on the card', () => {
    const drop = document.createElement('div');
    const animate = vi.fn((keyframes: Keyframe[], options: KeyframeAnimationOptions) => ({finished: Promise.resolve(), keyframes, options}));
    (drop as any).animate = animate;
    const path = simulateLiveDrop(card);
    playLiveDrop(drop, path);
    const [keyframes, options] = animate.mock.calls[0];
    expect(options).toMatchObject({duration: path.duration * 1000, easing: 'linear', fill: 'both'});
    const offsets = keyframes.map((keyframe) => keyframe.offset as number);
    expect(offsets[0]).toBe(0);
    expect(offsets[offsets.length - 1]).toBe(1);
    expect([...offsets].sort((a, b) => a - b)).toEqual(offsets);
    const top = parseFloat(drop.style.top);
    expect(top).toBeLessThan(0);
    expect(keyframes[keyframes.length - 1].clipPath).toMatch(new RegExp(`^inset\\(${(-top).toFixed(2)}px `));
  });
});

describe('the live card\'s Send (iOS\'s send button with the voice\'s lines)', () => {
  let now = 0;
  let frames: FrameRequestCallback[] = [];

  beforeAll(() => {
    installLocalStrings();
  });

  beforeEach(() => {
    now = 1000;
    frames = [];
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    Element.prototype.animate = settledAnimation as any;
  });

  afterEach(() => {
    delete (Element.prototype as any).animate;
    vi.restoreAllMocks();
  });

  function run(send: LiveTextSend, seconds: number, level?: number) {
    for(let t = 0; t < seconds; t += 1 / 60) {
      now += 1000 / 60;
      if(level !== undefined) send.setLevel(level);
      const pending = frames;
      frames = [];
      pending.forEach((callback) => callback(now));
    }
  }

  const plane = (send: LiveTextSend) => send.element.querySelector<HTMLElement>('.tgico');
  const wave = (send: LiveTextSend) => send.element.querySelector<SVGElement>('svg');

  test('the voice\'s level is iOS\'s recorder level: −50…−10 dBFS as 0…1', () => {
    expect(peakToVoiceLevel(0)).toBe(0);
    expect(peakToVoiceLevel(10 ** (-50 / 20))).toBeCloseTo(0);
    expect(peakToVoiceLevel(.1)).toBeCloseTo(.75);
    expect(peakToVoiceLevel(1)).toBe(1);
  });

  test('iOS\'s spring curve: from 0 to 1, a strong ease out with no overshoot', () => {
    expect(iosSpringCurve(0)).toBe(0);
    expect(iosSpringCurve(1)).toBe(1);
    expect(iosSpringCurve(.25)).toBeGreaterThan(.6);
    let previous = 0;
    for(let t = 0; t <= 1; t += .05) {
      const value = iosSpringCurve(t);
      expect(value).toBeGreaterThanOrEqual(previous);
      expect(value).toBeLessThanOrEqual(1);
      previous = value;
    }
  });

  test('out of sight it takes no press and is no tab stop; shown, a press sends', () => {
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
    const onSend = vi.fn();
    const send = new LiveTextSend(onSend);
    document.body.append(send.element);
    expect(send.element.hidden).toBe(true);
    expect(send.element.getAttribute('aria-label')).toBe('Send');
    send.element.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));
    expect(onSend).not.toHaveBeenCalled();
    send.setShown(true);
    expect(send.element.hidden).toBe(false);
    send.element.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true}));
    expect(onSend).toHaveBeenCalledTimes(1);
    send.setShown(false);
    expect(send.element.hidden).toBe(true);
    expect(send.element.inert).toBe(true);
    send.element.remove();
  });

  test('the lines while the voice is heard, gathering into the plane once it has been quiet for .7 s, and back', () => {
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
    const send = new LiveTextSend(() => {});
    send.setShown(true);
    run(send, .1, .8);
    expect(+wave(send).style.opacity).toBe(0);
    run(send, .5, .8);
    expect(+wave(send).style.opacity).toBe(1);
    expect(+plane(send).style.opacity).toBe(0);
    run(send, SILENCE_HOLD - .05, 0);
    expect(+plane(send).style.opacity).toBe(0);
    run(send, .65, 0);
    expect(+plane(send).style.opacity).toBe(1);
    expect(+wave(send).style.opacity).toBe(0);
    expect(plane(send).style.transform).toBe('');
    expect(frames).toHaveLength(0);
    run(send, .4, .9);
    expect(+wave(send).style.opacity).toBeGreaterThan(.99);
    expect(+plane(send).style.opacity).toBe(0);
    send.dispose();
  });

  test('a quiet voice is no speech: the plane comes all the same', () => {
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
    const send = new LiveTextSend(() => {});
    send.setShown(true);
    run(send, 1.4, .2);
    expect(+plane(send).style.opacity).toBe(1);
    send.dispose();
  });

  test('not listened to any more: the plane for good', () => {
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
    const send = new LiveTextSend(() => {});
    send.setShown(true);
    run(send, .5, 1);
    send.setListening(false);
    run(send, .6, 1);
    expect(+plane(send).style.opacity).toBe(1);
    expect(frames).toHaveLength(0);
    send.dispose();
  });

  test('the level dropping while a frame waits: the next frame settles on the still face', () => {
    const level = vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
    const send = new LiveTextSend(() => {});
    send.setShown(true);
    run(send, .2, .9);
    expect(frames.length).toBeGreaterThan(0);
    level.mockReturnValue(1);
    run(send, 1 / 60);
    expect(frames).toHaveLength(0);
    expect(wave(send).style.opacity).toBe('1');
    expect(plane(send).style.opacity).toBe('0');
    send.dispose();
  });

  test('below the full level nothing moves by itself: a still face of the lines or the plane', () => {
    const level = vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(1);
    const send = new LiveTextSend(() => {});
    send.setShown(true);
    send.setLevel(.9);
    expect(frames).toHaveLength(0);
    expect(wave(send).style.opacity).toBe('1');
    expect(plane(send).style.opacity).toBe('0');
    now += (SILENCE_HOLD + .1) * 1000;
    send.setLevel(0);
    expect(wave(send).style.opacity).toBe('0');
    expect(plane(send).style.opacity).toBe('1');
    level.mockReturnValue(0);
    send.setListening(false);
    expect(plane(send).style.opacity).toBe('1');
    expect(frames).toHaveLength(0);
    send.dispose();
  });

  test('it comes in as the composer\'s does once the first letter is typed: faded in out of a blur, the plane flying in from below and the line\'s start', () => {
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(2);
    for(const rtl of [false, true]) {
      vi.spyOn(I18n, 'getIsRTL').mockReturnValue(rtl);
      const send = new LiveTextSend(() => {});
      const animations: {element: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions}[] = [];
      for(const element of [send.element, plane(send)]) {
        (element as any).animate = (keyframes: Keyframe[], options: KeyframeAnimationOptions) => {
          animations.push({element, keyframes, options});
          return settledAnimation();
        };
      }

      send.setListening(false);
      send.setShown(true);
      const own = animations.filter(({element}) => element === send.element);
      expect(own.map(({options}) => options.duration).sort()).toEqual([180, 200]);
      expect(own.find(({options}) => options.duration === 180).keyframes[0].filter).toMatch(/^blur\(/);
      const flight = animations.find(({element}) => element === plane(send));
      expect(flight.options.duration).toBe(400);
      const x = (rtl ? 22 : -22) * UNIT_REM, y = 18 * UNIT_REM;
      expect(flight.keyframes[0].translate).toBe(`${x.toFixed(4)}rem ${y.toFixed(4)}rem`);
      send.dispose();
    }
  });
});

describe('the live card (iOS\'s live field)', () => {
  let container: HTMLElement;
  const options = () => ({onSend: vi.fn(), onEdit: vi.fn(), onSettings: vi.fn(), onPickLanguage: vi.fn(), onAutoDetect: vi.fn()});

  beforeAll(() => {
    installLocalStrings();
  });

  beforeEach(() => {
    effects.effects = [];
    effects.glows = [];
    container = document.createElement('div');
    document.body.append(container);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    container.remove();
  });

  async function make(level: AnimationLevel) {
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(level);
    const {default: LiveTextCard} = await import('@components/chat/dictation/liveTextCard');
    const card = new LiveTextCard(options());
    return card;
  }

  const send = (card: {element: HTMLElement}) => card.element.querySelector<HTMLElement>('[aria-label="Send"]');
  const caret = (card: {element: HTMLElement}) => card.element.querySelector<HTMLElement>('[dir="auto"] > [aria-hidden="true"]');

  test('its words go to the dictation\'s effect; Send stands in its corner once there are some', async() => {
    const card = await make(0);
    card.mount(container);
    card.setLit(true);
    expect(send(card).hidden).toBe(true);
    card.setText('Hello', 0);
    expect(effects.effects[0].update).toHaveBeenLastCalledWith('Hello', {volatileFrom: 0});
    expect(send(card).hidden).toBe(false);
    expect(caret(card).previousSibling.textContent).toBe('Hello');
    card.remove(true);
  });

  test('the same words made final: the effect is told, so the last of them is no longer provisional', async() => {
    const card = await make(0);
    card.mount(container);
    card.setLit(true);
    card.setText('Hello world', 6);
    expect(effects.effects[0].update).toHaveBeenLastCalledWith('Hello world', {volatileFrom: 6});
    card.setText('Hello world');
    expect(effects.effects[0].update).toHaveBeenLastCalledWith('Hello world', {volatileFrom: 11});
    const calls = vi.mocked(effects.effects[0].update).mock.calls.length;
    card.setText('Hello world');
    expect(effects.effects[0].update).toHaveBeenCalledTimes(calls);
    card.remove(true);
  });

  test('its light comes with the listening and follows the voice; paused, it goes', async() => {
    const card = await make(0);
    card.mount(container);
    card.setLit(true);
    const glow = effects.glows[0];
    expect(glow.start).toHaveBeenCalled();
    card.setLevel(.5);
    expect(glow.setLevel).toHaveBeenLastCalledWith(.5);
    card.setLit(false);
    expect(glow.stop).toHaveBeenCalled();
    card.remove(true);
    expect(glow.dispose).toHaveBeenCalled();
  });

  test('the light is the card\'s shape of the dictation\'s; the stop sweeps the text once; Enhance\'s work lights it again', async() => {
    const {default: DictationGlow} = await import('@components/chat/dictation/dictationGlow');
    const card = await make(0);
    card.mount(container);
    card.setLit(true);
    expect(DictationGlow).toHaveBeenLastCalledWith(expect.any(HTMLElement), {shape: 'card'});
    card.setText('Hello world');
    card.setLit(false);
    expect(effects.effects[0].sweep).toHaveBeenCalledTimes(1);
    card.setBusy(true, 'Enhancing…');
    const glow = effects.glows[1];
    expect(glow.start).toHaveBeenCalled();
    expect(glow.setProcessing).toHaveBeenLastCalledWith(true);
    card.setBusy(false);
    expect(glow.stop).toHaveBeenCalled();
    expect(effects.effects[0].sweep).toHaveBeenCalledTimes(1);
    card.remove(true);
  });

  test('the caret blinks while the voice is heard, holding still as words come; not with animations off, nor paused', async() => {
    const card = await make(1);
    const animate = vi.fn(() => ({cancel: vi.fn(), finished: Promise.resolve()}));
    const element = caret(card);
    (element as any).animate = animate;
    (element as any).getAnimations = (): Animation[] => [];
    card.setLit(true);
    expect(animate).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({duration: 1000, iterations: Infinity, delay: 0}));
    card.setText('Hi');
    expect(animate).toHaveBeenLastCalledWith(expect.any(Array), expect.objectContaining({delay: 500}));
    animate.mockClear();
    card.setLit(false);
    expect(animate).not.toHaveBeenCalled();
    card.remove(true);
  });

  // * a card at the full level whose field is laid out (300 × 48): jsdom has no animations, the card's are only noted,
  // * the drop's settling is the test's (`landed`)
  async function makeRising() {
    const card = await make(2);
    const settling: (() => void)[] = [];
    const landed = () => settling.forEach((resolve) => resolve());
    const animations: {element: Element, options: KeyframeAnimationOptions}[] = [];
    const had = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    Element.prototype.animate = function(this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      animations.push({element: this, options});
      const finished = (keyframes[0] as any)?.clipPath ? new Promise((resolve) => settling.push(() => resolve(undefined))) : Promise.resolve();
      return {finished, cancel: vi.fn()} as any;
    } as any;
    onTestFinished(() => {
      if(had) Object.defineProperty(Element.prototype, 'animate', had);
      else delete (Element.prototype as any).animate;
    });
    const field = card.element.querySelector<HTMLElement>('[role="group"] > div:nth-of-type(2)') ?? (card.element.children[1] as HTMLElement);
    vi.spyOn(field, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 48));
    const getComputedStyle = window.getComputedStyle;
    vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => element === field ? {minHeight: '48px'} as CSSStyleDeclaration : getComputedStyle(element));
    return {card, landed, animations, field};
  }

  test('in Document PiP, the tab under it hidden, it comes up in the PiP window\'s frames, and Send with it', async() => {
    const {card, landed, animations} = await makeRising();
    const {windows, run} = tabAndWindow();
    setAppWindow(windows.other);
    onTestFinished(leaveWindows);
    card.mount(container);
    card.setText('I will be late.');
    await pause(0);
    expect(animations.some(({options}) => options.fill === 'both')).toBe(false);
    run.other();
    expect(animations.some(({options}) => options.fill === 'both')).toBe(true);
    landed();
    await pause(0);
    expect(send(card).hidden).toBe(false);
    card.remove(true);
  });

  test('Document PiP closed while it comes up there: it lands back in the tab at once, and Send with it', async() => {
    const {card, animations} = await makeRising();
    const {windows, run} = tabAndWindow();
    setAppWindow(windows.other);
    onTestFinished(leaveWindows);
    card.mount(container);
    card.setText('I will be late.');
    run.other();
    const drop = animations.find(({options}) => options.fill === 'both');
    expect(drop).toBeDefined();
    expect(send(card).hidden).toBe(true);
    setAppWindow(windows.tab);
    await pause(0);
    expect(send(card).hidden).toBe(false);
    expect(drop.element.isConnected).toBe(false);
    card.remove(true);
  });

  test('at the full level it comes up out of the composer as a drop of its glass; Send comes once it has settled', async() => {
    const {card, landed, animations, field} = await makeRising();
    card.mount(container);
    card.setText('I will be late.');
    expect(send(card).hidden).toBe(true);
    await pause(50);
    const drop = animations.find(({options}) => options.fill === 'both');
    expect(drop.element.parentElement).toBe(card.element);
    expect(drop.element.nextElementSibling).not.toBeNull();
    expect(animations.filter(({options}) => options.fill === 'both').map(({element}) => element)).toContain(field);
    const reveals = animations.filter(({options}) => options.delay > 0);
    expect(reveals.length).toBeGreaterThan(0);
    expect(send(card).hidden).toBe(true);
    landed();
    await pause(0);
    expect(send(card).hidden).toBe(false);
    expect(drop.element.isConnected).toBe(false);
    card.remove(true);
  });

  test('the first lines out of sight fade out under its top edge', async() => {
    const card = await make(0);
    card.mount(container);
    const scroller = card.element.querySelector<HTMLElement>('[dir="auto"]').parentElement;
    const className = scroller.className;
    scroller.scrollTop = 30;
    scroller.dispatchEvent(new Event('scroll'));
    expect(scroller.className).not.toBe(className);
    scroller.scrollTop = 0;
    scroller.dispatchEvent(new Event('scroll'));
    expect(scroller.className).toBe(className);
    card.remove(true);
  });

  test('with the a11y layer, the language pill going while it holds the focus (the listening fell behind): the focus goes to ⚙, the card staying', async() => {
    const {default: Modes} = await import('@config/modes');
    const a11y = Modes.a11y;
    Modes.a11y = true;
    try {
      vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
      const {default: LiveTextCard} = await import('@components/chat/dictation/liveTextCard');
      const remove = document.createElement('button');
      container.append(remove);
      const card = new LiveTextCard({...options(), getFocusFallbacks: () => [remove]});
      card.mount(container);
      card.setLit(true);
      const [settings, pill] = card.element.querySelectorAll<HTMLElement>('button');
      // * laid out (jsdom lays out nothing)
      for(const control of [settings, remove]) vi.spyOn(control, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
      pill.focus();
      expect(document.activeElement).toBe(pill);
      card.setLit(false);
      expect(pill.hidden).toBe(true);
      expect(document.activeElement).toBe(settings);

      Modes.a11y = false;
      card.setLit(true);
      pill.focus();
      card.setLit(false);
      expect(document.activeElement).not.toBe(settings);
      card.remove(true);
    } finally {
      Modes.a11y = a11y;
    }
  });

  test('with the a11y layer, Edit is described by what the card says while it has no text ("Listening…"), then by the text', async() => {
    const {default: Modes} = await import('@config/modes');
    const a11y = Modes.a11y;
    Modes.a11y = true;
    try {
      vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
      const {default: LiveTextCard} = await import('@components/chat/dictation/liveTextCard');
      const card = new LiveTextCard(options());
      card.mount(container);
      const edit = card.element.querySelector<HTMLElement>('[role="button"][aria-label="Edit"]');
      const description = () => edit.getAttribute('aria-describedby').split(' ')
      .map((id) => document.getElementById(id).textContent).join(' ');
      card.setStatus();
      expect(description()).toContain('Listening…');
      card.setText('hello');
      expect(description()).toBe('hello');
      card.remove(true);
    } finally {
      Modes.a11y = a11y;
    }
  });

  test('the language pill or Enhance going with its menu open: the menu goes first, while what opened it is still shown', async() => {
    const {default: contextMenuController} = await import('@helpers/contextMenuController');
    const card = await make(0);
    card.mount(container);
    card.setLit(true);
    const pill: HTMLElement = (card as any).pill.element;
    const enhance = document.createElement('button');
    card.setEnhance(enhance, false);
    card.setEnhance(undefined, true);
    const closed: [HTMLElement, boolean][] = [];
    vi.spyOn(contextMenuController, 'closeIfOpenedFrom').mockImplementation((opener) => {
      closed.push([opener, !!opener.hidden]);
    });
    card.setLit(false);
    expect(pill.hidden).toBe(true);
    expect(closed).toContainEqual([pill, false]);
    const slot = enhance.parentElement;
    closed.length = 0;
    card.setEnhance(undefined, false);
    expect(slot.hidden).toBe(true);
    expect(closed).toContainEqual([slot, false]);
    card.remove(true);
  });

  test('Enhance shown again after it has gone: in sight and pressable, the exit\'s fill and inertness cleared', async() => {
    const exits: {cancel: ReturnType<typeof vi.fn>}[] = [];
    const had = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
    Element.prototype.animate = function(this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
      const animation = {finished: Promise.resolve(), cancel: vi.fn()};
      if(options?.fill === 'forwards') exits.push(animation);
      return animation as any;
    };
    try {
      const card = await make(2);
      card.mount(container);
      const enhance = document.createElement('button');
      card.setEnhance(enhance, true);
      const slot = enhance.parentElement;
      for(let i = 0; i < 2; ++i) {
        card.setEnhance(undefined, false);
        await pause(0);
        expect(slot.hidden).toBe(true);
        card.setEnhance(undefined, true);
        expect(slot.hidden).toBe(false);
        expect(slot.inert).toBe(false);
        expect(slot.style.pointerEvents).toBe('');
        expect(exits[i].cancel).toHaveBeenCalled();
      }
      card.remove(true);
    } finally {
      if(had) Object.defineProperty(Element.prototype, 'animate', had);
      else delete (Element.prototype as any).animate;
    }
  });

  test('paused while its language menu is still being made: the menu never comes up', async() => {
    const {default: contextMenuController} = await import('@helpers/contextMenuController');
    const {getDictationModelLanguages} = await import('@lib/dictation/dictationEngine');
    const card = await make(0);
    card.mount(container);
    card.setLit(true);
    const pill: HTMLElement = (card as any).pill.element;
    const openBtnMenu = vi.spyOn(contextMenuController, 'openBtnMenu').mockImplementation(() => {});
    const press = () => {
      vi.mocked(getDictationModelLanguages).mockReturnValueOnce(['en']);
      pill.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {bubbles: true, cancelable: true, detail: 1}));
    };
    press();
    await vi.waitFor(() => expect(openBtnMenu).toHaveBeenCalledOnce());
    openBtnMenu.mockClear();
    vi.spyOn(contextMenuController, 'closeIfOpenedFrom').mockImplementation(() => {});
    press();
    card.setLit(false);
    await pause(50);
    expect(openBtnMenu).not.toHaveBeenCalled();
    card.remove(true);
  });

  test('with the a11y layer, going while its language menu holds the focus: the menu goes first, its focus given back to the pill and handed over from there', async() => {
    const {default: Modes} = await import('@config/modes');
    const {default: contextMenuController} = await import('@helpers/contextMenuController');
    const a11y = Modes.a11y;
    Modes.a11y = true;
    try {
      vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
      const {default: LiveTextCard} = await import('@components/chat/dictation/liveTextCard');
      const remove = document.createElement('button');
      vi.spyOn(remove, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
      container.append(remove);
      const card = new LiveTextCard({...options(), getFocusFallbacks: () => [remove]});
      card.mount(container);
      card.setLit(true);
      const pill: HTMLElement = (card as any).pill.element;
      const item = document.createElement('button');
      document.body.append(item);
      item.focus();
      vi.spyOn(contextMenuController, 'closeIfOpenedFrom').mockImplementation((opener) => {
        if(opener === pill && item.isConnected) {
          item.remove();
          pill.focus();
        }
      });
      card.remove(true);
      expect(item.isConnected).toBe(false);
      expect(document.activeElement).toBe(remove);
    } finally {
      Modes.a11y = a11y;
    }
  });

  test('with the a11y layer, Enhance going while it holds the focus (the recording resumed): the focus goes to the pill, the card staying', async() => {
    const {default: Modes} = await import('@config/modes');
    const a11y = Modes.a11y;
    Modes.a11y = true;
    try {
      vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
      const {default: LiveTextCard} = await import('@components/chat/dictation/liveTextCard');
      const card = new LiveTextCard(options());
      card.mount(container);
      card.setLit(true);
      const enhance = document.createElement('button');
      card.setEnhance(enhance, true);
      const [, pill] = card.element.querySelectorAll<HTMLElement>('button');
      // * laid out (jsdom lays out nothing)
      vi.spyOn(pill, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
      enhance.focus();
      expect(document.activeElement).toBe(enhance);
      card.setEnhance(undefined, false);
      expect(enhance.closest('[hidden]')).not.toBeNull();
      expect(document.activeElement).toBe(pill);
      card.remove(true);
    } finally {
      Modes.a11y = a11y;
    }
  });

  test('with the a11y layer, going while it holds the focus: the focus goes to the first recording control shown', async() => {
    const {default: Modes} = await import('@config/modes');
    const a11y = Modes.a11y;
    Modes.a11y = true;
    try {
      vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
      const {default: LiveTextCard} = await import('@components/chat/dictation/liveTextCard');
      const bar = document.createElement('div');
      const [hiddenSend, remove] = ['Send', 'Delete'].map((label) => {
        const button = document.createElement('button');
        button.setAttribute('aria-label', label);
        bar.append(button);
        return button;
      });
      hiddenSend.hidden = true;
      // * laid out (jsdom lays out nothing)
      vi.spyOn(remove, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
      container.append(bar);
      const card = new LiveTextCard({...options(), getFocusFallbacks: () => [hiddenSend, remove]});
      card.mount(container);
      card.element.querySelector<HTMLElement>('button').focus();
      expect(card.element.contains(document.activeElement)).toBe(true);
      card.remove();
      expect(document.activeElement).toBe(remove);

      const other = new LiveTextCard({...options(), getFocusFallbacks: () => [remove]});
      other.mount(container);
      hiddenSend.hidden = false;
      hiddenSend.focus();
      other.remove(true);
      expect(document.activeElement).toBe(hiddenSend);
    } finally {
      Modes.a11y = a11y;
    }
  });

  test('with the a11y layer, Enter on Edit with the text selected takes it to the composer; a pointer ending a selection does not', async() => {
    const {default: Modes} = await import('@config/modes');
    const a11y = Modes.a11y;
    Modes.a11y = true;
    try {
      vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
      const {default: LiveTextCard} = await import('@components/chat/dictation/liveTextCard');
      const onEdit = vi.fn();
      const card = new LiveTextCard({...options(), onEdit});
      card.mount(container);
      card.setText('Hello world');
      const text = card.element.querySelector<HTMLElement>('[dir="auto"]');
      const edit = text.parentElement;
      expect(edit.getAttribute('role')).toBe('button');
      document.getSelection().selectAllChildren(text);
      edit.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1}));
      expect(onEdit).not.toHaveBeenCalled();
      edit.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
      expect(onEdit).toHaveBeenCalledOnce();
      edit.dispatchEvent(new KeyboardEvent('keydown', {key: ' ', bubbles: true, cancelable: true}));
      edit.dispatchEvent(new KeyboardEvent('keyup', {key: ' ', bubbles: true, cancelable: true}));
      expect(onEdit).toHaveBeenCalledTimes(2);
      document.getSelection().removeAllRanges();
      card.remove(true);
    } finally {
      Modes.a11y = a11y;
    }
  });

  test('a drag over the text whose selection the new words took away is no tap: Edit only for a press that stayed put', async() => {
    vi.spyOn(liteMode, 'getAnimationLevel').mockReturnValue(0);
    const {default: LiveTextCard} = await import('@components/chat/dictation/liveTextCard');
    const onEdit = vi.fn();
    const card = new LiveTextCard({...options(), onEdit});
    card.mount(container);
    card.setText('Hello world');
    const edit = card.element.querySelector<HTMLElement>('[dir="auto"]').parentElement;
    const Pointer = (window as any).PointerEvent || MouseEvent;
    const press = (x: number) => edit.dispatchEvent(new Pointer('pointerdown', {bubbles: true, clientX: x, clientY: 10, pointerType: 'mouse'}));
    const release = (x: number) => edit.dispatchEvent(new MouseEvent('click', {bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: 10}));
    press(10);
    card.setText('Hello world, again');
    release(60);
    expect(onEdit).not.toHaveBeenCalled();
    press(20);
    release(21);
    expect(onEdit).toHaveBeenCalledOnce();
    card.remove(true);
  });
});

describe('the wave\'s glyph', () => {
  test('the edit check wears the class that carries the composer\'s edit size and weight, the schedule clock the shared one', () => {
    const [edit, schedule] = [createWaveGlyph('edit'), createWaveGlyph('schedule')];
    expect(edit.classList.contains(cardStyles.edit)).toBe(true);
    expect(schedule.classList.contains(cardStyles.edit)).toBe(false);
  });
});
