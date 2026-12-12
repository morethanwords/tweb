import AiRewriteEffect from '@components/chat/aiRewriteEffect';
import composerLightStyles from '@components/chat/composerLight.module.scss';
import {textRevealStyles} from '@components/chat/textReveal';
import DictationEffect from '@components/chat/dictation/dictationEffect';
import {drawSheenBand, makeGlassFill, PROCESSING_PASSES} from '@components/chat/composerLight';
import {getDictationPalette} from '@components/chat/dictation/dictationPalette';
import liteMode from '@helpers/liteMode';
import pause from '@helpers/schedulers/pause';

describe('the composer\'s light', () => {
  let level: 0 | 1 | 2;
  let field: HTMLElement;
  let input: HTMLElement;

  beforeEach(() => {
    level = 2;
    vi.spyOn(liteMode, 'getAnimationLevel').mockImplementation(() => level);
    // * jsdom plays no animations: each is over a task after it starts
    const animate = vi.fn(function(this: Element) {
      let cancel: () => void;
      const finished = new Promise<void>((resolve, reject) => {
        setTimeout(resolve);
        cancel = () => reject(new DOMException('cancelled', 'AbortError'));
      });
      finished.catch(() => {});
      return {finished, cancel: vi.fn(() => cancel()), currentTime: 0} as unknown as Animation;
    });
    Object.assign(Element.prototype, {animate, getAnimations: () => [] as Animation[]});
    field = document.createElement('div');
    input = document.createElement('div');
    field.append(input);
    document.body.append(field);
  });

  afterEach(() => {
    field.remove();
    delete (Element.prototype as any).animate;
    delete (Element.prototype as any).getAnimations;
    vi.restoreAllMocks();
  });

  const isLit = () => field.classList.contains(composerLightStyles.lit);
  const lights = () => field.querySelectorAll(`.${composerLightStyles.halo}, .${composerLightStyles.glass}`).length;
  const rewrite = () => new AiRewriteEffect({field, root: field, textBox: field, input});

  test('the AI\'s light comes up once and goes out once; without the shader its passes cross the glass the plain way', async() => {
    const ai = rewrite();
    ai.start();
    ai.start();
    expect(isLit()).toBe(true);
    // * jsdom has no WebGL: the halo, and the glass the passes cross
    expect(lights()).toBe(2);
    expect(field.querySelectorAll(`.${composerLightStyles.glass} > .${textRevealStyles.sweepBand}`)).toHaveLength(2);

    ai.stop();
    ai.stop();
    await pause(0);
    await pause(0);
    expect(lights()).toBe(0);
    expect(isLit()).toBe(false);
  });

  test('at the reduced level it is the halo alone, and the rows keep their background; none with animations off', async() => {
    level = 1;
    const ai = rewrite();
    ai.start();
    expect(field.querySelectorAll(`.${composerLightStyles.halo}`).length).toBe(1);
    expect(field.querySelectorAll(`.${composerLightStyles.glass}`).length).toBe(0);
    expect(isLit()).toBe(false);
    ai.stop();
    await pause(0);
    await pause(0);
    expect(lights()).toBe(0);

    level = 0;
    const off = rewrite();
    off.start();
    expect(lights()).toBe(0);
  });

  test('a dictation\'s light going out as the AI editor\'s comes up: the field let go of once it is gone', async() => {
    const holds: boolean[] = [];
    const dictation = new DictationEffect({
      field,
      textBox: field,
      input,
      holdHeight: (hold) => holds.push(hold)
    });
    dictation.start();
    // * jsdom has no WebGL: the dictation's light is the plain halo
    expect(lights()).toBe(1);
    expect(holds).toEqual([true]);

    const ai = rewrite();
    dictation.fade();
    ai.start();
    await pause(0);
    await pause(0);
    await pause(0);
    expect(holds).toEqual([true, false]);
    expect(isLit()).toBe(true);

    ai.stop();
    await pause(0);
    await pause(0);
    expect(isLit()).toBe(false);
    expect(lights()).toBe(0);
  });

  test('a dictation\'s light: none with animations off, and gone at once when its chat goes', () => {
    const holds: boolean[] = [];
    const options = {field, textBox: field, input, holdHeight: (hold: boolean) => holds.push(hold)};
    level = 0;
    const off = new DictationEffect(options);
    off.start();
    expect(lights()).toBe(0);
    expect(holds).toEqual([]);

    level = 2;
    const on = new DictationEffect(options);
    on.start();
    expect(lights()).toBe(1);
    on.dispose();
    on.dispose();
    on.fade();
    expect(lights()).toBe(0);
    expect(isLit()).toBe(false);
    expect(holds).toEqual([true, false]);
  });

  test('a repeating band fades out before it is put back, the one-shot Stop sweep has none', () => {
    const draw = (pass: typeof PROCESSING_PASSES[number]) => {
      const calls: [Element, Keyframe[]][] = [];
      (Element.prototype as any).animate = function(this: Element, keyframes: Keyframe[]) {
        calls.push([this, keyframes]);
        return {finished: new Promise(() => {}), cancel() {}};
      };
      const glass = document.createElement('div');
      drawSheenBand(glass, {pass, width: 600, height: 48, offset: 0, unit: 1, rtl: false, palette: getDictationPalette([51, 144, 236], false), fill: makeGlassFill(false)});
      const band = glass.querySelector<HTMLElement>(`.${textRevealStyles.sweepBand}`);
      return calls.filter(([element, keyframes]) => element === band && keyframes.some((frame) => 'opacity' in frame));
    };
    const repeating = draw(PROCESSING_PASSES[0]);
    expect(repeating).toHaveLength(1);
    const frames = repeating[0][1];
    const share = PROCESSING_PASSES[0].crossing / PROCESSING_PASSES[0].period;
    expect(frames.find((frame) => frame.offset === share).opacity).toBe(0);
    expect(frames[0].opacity).toBe(1);
    expect(draw({...PROCESSING_PASSES[0], iterations: 1})).toHaveLength(0);
  });

  test('without the shader, each window\'s tint covers the whole field wherever the window is, either way the light crosses', () => {
    const width = 600;
    for(const rtl of [false, true]) {
      const glass = document.createElement('div');
      drawSheenBand(glass, {
        pass: PROCESSING_PASSES[1],
        width,
        height: 48,
        offset: 0,
        unit: 1,
        rtl,
        palette: getDictationPalette([51, 144, 236], false),
        fill: makeGlassFill(false)
      });
      const band = glass.querySelector<HTMLElement>(`.${textRevealStyles.sweepBand}`);
      // * the band is narrower than the field, so a tint as wide as the band would leave part of it unlit
      expect(parseFloat(band.style.width)).toBeLessThan(width);
      const windows = band.querySelectorAll<HTMLElement>(`.${textRevealStyles.sweepWindow}`);
      expect(windows).toHaveLength(3);
      for(const clip of windows) {
        const tint = clip.firstElementChild as HTMLElement;
        // * the tint stays put in the field (the band's movement taken back), from its start to its end
        expect(parseFloat(clip.style.left) + parseFloat(tint.style.left)).toBeCloseTo(0);
        expect(tint.style.right).toBe('auto');
        expect(tint.style.width).toBe(width + 'px');
      }
    }
  });
});
