import liteMode, {type AnimationLevel} from '@helpers/liteMode';
import {fadeOutAndRemove} from '@helpers/dom/fadeOutFromCurrent';
import removeWithAnimations from '@helpers/dom/removeWithAnimations';
import {CROSS_FADE_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import animateHeld from '@helpers/dom/animateHeld';
import {drawSheenBand, LIGHT_LEAD_IN, makeLettersFill, PROCESSING_PASSES} from '@components/chat/composerLight';
import {createTextLayer, drawPiece, measureFieldText, revealFieldText, textRevealStyles} from '@components/chat/textReveal';
import DictationGlow from '@components/chat/dictation/dictationGlow';
import {getDictationPalette, readDictationField} from '@components/chat/dictation/dictationPalette';

const LIGHT_OUT = 600;
const LIGHT_STOP_OUT = 200;
const LIGHT_TAIL = 200;

const WORDS_IN = 700;
const MAX_WORDS = 48;
const DISSOLVE = 280;
const CROSSFADE = 200;

type Stage = 'idle' | 'waiting' | 'revealing' | 'done';

export default class AiRewriteEffect {
  private stage: Stage = 'idle';
  private level: AnimationLevel;
  private rtl: boolean;
  private light: DictationGlow;
  private text: HTMLElement;
  private old: HTMLElement;
  private words: HTMLElement;
  private inputFade: Animation;
  private finishReveal: () => void;

  private field: HTMLElement;
  private root: HTMLElement;
  private textBox: HTMLElement;
  private input: HTMLElement;

  constructor(options: {field: HTMLElement, root: HTMLElement, textBox: HTMLElement, input: HTMLElement}) {
    this.field = options.field;
    this.root = options.root;
    this.textBox = options.textBox;
    this.input = options.input;
  }

  public start() {
    this.level = liteMode.getAnimationLevel();
    if(!this.level || this.stage !== 'idle') return;
    this.stage = 'waiting';
    this.rtl = getComputedStyle(this.input).direction === 'rtl';
    const {level, rtl, field, root} = this;
    const light = this.light = new DictationGlow(field, {shape: 'composer'});
    let clock: Animation;
    if(level !== 2) {
      light.startProcessing({clock: () => 0, rtl});
      return;
    }

    const reading = readDictationField(field);
    const {rect: fieldRect, unit, accent, dark} = reading;
    const offset = root.getBoundingClientRect().left - fieldRect.left;
    const pieces = measureFieldText(this.input, root, false, MAX_WORDS);
    const height = Math.max(0, ...pieces.map((piece) => piece.top + piece.height)) + 8;
    const palette = getDictationPalette(accent, dark);
    light.startProcessing({clock: () => (clock?.currentTime as number ?? 0) + LIGHT_LEAD_IN, rtl, field: reading});

    this.text = document.createElement('div');
    this.text.className = textRevealStyles.layer;
    // * copies of the field's text, drawn: the field itself is what is read
    this.text.setAttribute('aria-hidden', 'true');
    this.old = createTextLayer(this.text);
    const fill = makeLettersFill(pieces);
    for(const pass of PROCESSING_PASSES) {
      const crossing = drawSheenBand(this.old, {pass, width: fieldRect.width, height, offset, unit, rtl, palette, fill, leadIn: LIGHT_LEAD_IN});
      clock ??= crossing;
    }
    root.append(this.text);
  }

  public async reveal(replace: () => boolean) {
    if(this.stage !== 'waiting' || this.level < 1) {
      this.stage = 'done';
      return replace();
    }

    this.stage = 'revealing';
    const {input, root} = this;
    const before = this.level > 1 ? measureFieldText(input, root, false, MAX_WORDS) : undefined;
    if(!replace()) {
      this.stop();
      return false;
    }

    let duration: number;
    if(this.level > 1) {
      this.old.prepend(...before.map((piece) => drawPiece(piece, piece.text, textRevealStyles.piece, true)));
      animateHeld(this.old, [
        {opacity: 1, transform: 'none', filter: 'blur(0)'},
        {opacity: 0, transform: 'translateY(-6px)', filter: 'blur(6px)'}
      ], {duration: DISSOLVE, easing: 'ease-in-out'});

      duration = this.revealWords();
    } else {
      this.inputFade = animateHeld(input, CROSS_FADE_KEYFRAMES, CROSSFADE);
      duration = CROSSFADE;
    }

    const lightOut = Math.min(LIGHT_OUT, duration + LIGHT_TAIL);
    this.later(() => this.fadeLight(lightOut), duration + LIGHT_TAIL - lightOut);

    await new Promise<void>((resolve) => {
      this.finishReveal = resolve;
      this.later(resolve, duration);
    });
    this.finishReveal = undefined;
    this.handOver();
    if(this.stage === 'revealing') this.stage = 'done';
    return true;
  }

  public stop() {
    if(this.stage === 'idle' || this.stage === 'done') return;
    const wasRevealing = this.stage === 'revealing';
    this.stage = 'done';
    if(wasRevealing) {
      this.finishReveal?.();
      this.handOver();
    }
    this.fadeLight(LIGHT_STOP_OUT);
  }

  private revealWords() {
    const {input, textBox} = this;
    const {layer, duration} = revealFieldText(input, textBox, {
      level: this.level,
      stagger: (count) => WORDS_IN / Math.max(1, count),
      maxWords: MAX_WORDS
    });
    // * only its letters (the copies stand for them): a photo, a custom emoji or a quote's bar stays where it is. The
    // * editor's own classes are its own: it is changed by its style
    input.style.setProperty('-webkit-text-fill-color', 'transparent');
    this.words = layer;
    return duration;
  }

  private handOver() {
    this.input.style.removeProperty('-webkit-text-fill-color');
    this.inputFade?.cancel();
    this.inputFade = undefined;
    for(const element of [this.text, this.words]) {
      if(element) removeWithAnimations(element);
    }
    this.text = this.old = this.words = undefined;
  }

  private fadeLight(duration: number) {
    const text = this.stage !== 'revealing' ? this.text : undefined;
    if(text) this.text = this.old = undefined;
    void this.light?.stop(duration);
    if(text) void fadeOutAndRemove(text, duration);
  }

  private later(callback: () => void, delay: number) {
    window.setTimeout(callback, Math.max(0, delay));
  }
}
