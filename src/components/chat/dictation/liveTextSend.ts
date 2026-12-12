/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import styles from '@components/chat/dictation/liveTextCard.module.scss';
import {createDictationButton} from '@components/chat/dictation/languagePill';
import {createSendGlyph, type SendGlyph} from '@components/chat/sendGlyph';
import {linearEasing} from '@components/wallet/visual/motion';
import easeOutBack from '@helpers/easing/easeOutBack';
import clamp from '@helpers/number/clamp';
import {smoothstepBetween} from '@helpers/number/smoothstep01';
import {CROSS_FADE_KEYFRAMES, FADE_OUT_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import liteMode from '@helpers/liteMode';
import {createAppWindowFrameScheduler} from '@helpers/appWindow';
import I18n from '@lib/langPack';
import {SVG_NS} from '@helpers/dom/namespaces';
import {SpinnerElement} from '@components/spinner';

/** the button's side, in units; one unit in rem (the composer's send face, `$send-button-size`, 2.5rem, over 40) */
const BOX = 40;
export const UNIT_REM = 2.5 / BOX;

const BAR_COUNT = 3;
const BAR_WIDTH = 3.5;
const BAR_STEP = 6.5;
const MIN_BAR = 3.5;
const MAX_BAR = 22;
const BAR_WEIGHTS = [.78, 1, .68];
const BAR_SPEEDS = [1, 1.37, .83];
/** the voice level (0…1, −50…−10 dBFS) above which the person speaks */
export const SPEECH_LEVEL = .3;
export const SILENCE_HOLD = .7;
const APPEAR_AFTER = .16;
const APPEAR_FOR = .3;
/** into the plane in half a second; back out to the lines, quicker, s */
const TO_PLANE = .5;
const TO_BARS = .36;
const PLANE_BLUR = 5;
const BARS_BLUR = 4.5;

const APPEAR_FADE = 200;
const APPEAR_BLUR = 4;
const APPEAR_UNBLUR = 180;
const PLANE_FROM: [number, number] = [-22, 18];
const PLANE_FLIGHT = 400;
const HIDE_FADE = 200;
const REDUCED_FADE = 150;

/** the voice level of a sample peak (0…1 of full scale): −50…−10 dBFS as 0…1, iOS's recorder level */
export function peakToVoiceLevel(peak: number) {
  if(!(peak > 0)) return 0;
  return clamp((20 * Math.log10(peak) + 50) / 40, 0, 1);
}

/**
 * iOS's `spring` layout curve (a spring of mass 3, stiffness 1000, damping 500, played over the animation's duration):
 * overdamped, so a strong ease out
 */
export function iosSpringCurve(t: number) {
  const mass = 3, stiffness = 1000, damping = 500;
  const omega = Math.sqrt(stiffness / mass);
  const zeta = damping / (2 * Math.sqrt(stiffness * mass));
  const root = omega * Math.sqrt(zeta * zeta - 1);
  const r1 = -zeta * omega + root, r2 = -zeta * omega - root;
  const at = (time: number) => 1 - (r2 * Math.exp(r1 * time) - r1 * Math.exp(r2 * time)) / (r2 - r1);
  const settle = Math.log(.001 * (r2 - r1) / r2) / r1;
  return Math.min(1, at(clamp(t, 0, 1) * settle) / at(settle));
}

let springEasing: string;
function getSpringEasing() {
  if(springEasing === undefined) {
    const linear = linearEasing(iosSpringCurve, 32);
    springEasing = typeof(CSS) !== 'undefined' && CSS.supports?.('transition-timing-function', linear) ? linear : 'cubic-bezier(.16, 1, .3, 1)';
  }

  return springEasing;
}

const easeOutBackSoft = (t: number) => easeOutBack(t, 1.2);

function blur(units: number) {
  return units < .05 ? '' : `blur(${(units * UNIT_REM).toFixed(4)}rem)`;
}


/**
 * The send button's face while it is listened to, iOS's `ChatInputDictationSendWaveView`: three lines that follow the
 * voice and gather into the button's own glyph once it has been quiet for `SILENCE_HOLD`, the app's spinner while
 * the dictation is busy. The glyph is the host's (the card's plane, the composer's plane, clock or check).
 */
export class DictationSendWave {
  public readonly element: HTMLElement;
  public readonly glyph: HTMLElement;
  private wave: SVGSVGElement;
  private bars: SVGLineElement[];
  private spinner: HTMLElement;
  private shown = false;
  private listening = true;
  private disposed = false;
  private morph = 0;
  private appearance = 0;
  private appearanceStart: number;
  private level = 0;
  private smoothedLevel = 0;
  private heights: number[];
  private velocities: number[];
  private phase = 0;
  private lastVoice: number;
  // * the lines move in frames of the window the app is in (a Document PiP window draws while the tab under it is hidden)
  private frames = createAppWindowFrameScheduler(() => this.tick());
  private running = false;
  private lastTick: number;
  private stillFace: 'bars' | 'plane';
  private reportedOnGlyph = false;

  /** a host that has its own glyph under the wave takes the wave's place once it rests on the glyph (and gives it back as the lines return) */
  public onGlyphChange?: () => void;

  constructor(glyph: HTMLElement) {
    const element = this.element = document.createElement('span');
    element.className = styles.sendFace;
    element.setAttribute('aria-hidden', 'true');
    this.glyph = glyph;
    const wave = this.wave = document.createElementNS(SVG_NS, 'svg');
    wave.classList.add(styles.wave);
    wave.setAttribute('viewBox', `${-BOX / 2} ${-BOX / 2} ${BOX} ${BOX}`);
    this.bars = Array.from({length: BAR_COUNT}, () => {
      const line = document.createElementNS(SVG_NS, 'line');
      wave.append(line);
      return line;
    });
    element.append(glyph, wave);
    this.heights = this.bars.map(() => MIN_BAR);
    this.velocities = this.bars.map(() => 0);
    this.lastVoice = this.appearanceStart = now();
    this.draw();
  }

  public get isListening() {
    return this.listening;
  }

  /** `fresh`: the lines come up out of nothing, as at the start of the listening; else it is on the glyph at once */
  public show(fresh: boolean) {
    if(this.disposed) return;
    this.shown = true;
    if(!fresh) this.restOnGlyph();
    else {
      this.morph = 0;
      this.appearance = 0;
      this.appearanceStart = now() + APPEAR_AFTER;
      this.lastVoice = now();
    }

    this.stillFace = undefined;
    this.draw();
    this.update();
    this.reportGlyph();
  }

  public hide() {
    this.shown = false;
    this.running = false;
  }

  public get isOnGlyph() {
    return this.morph >= 1;
  }

  public get isBusy() {
    return !!this.spinner;
  }

  private reportGlyph() {
    if(this.reportedOnGlyph === this.isOnGlyph) return;
    this.reportedOnGlyph = this.isOnGlyph;
    this.onGlyphChange?.();
  }

  public setListening(listening: boolean) {
    if(this.listening === listening) return;
    this.listening = listening;
    if(listening) this.lastVoice = now() - SILENCE_HOLD - 1;
    this.update();
  }

  public setLevel(level: number) {
    this.level = clamp(level || 0, 0, 1);
    if(this.listening && this.level > SPEECH_LEVEL) this.lastVoice = now();
    this.update();
  }

  public setBusy(busy: boolean) {
    if(!!this.spinner === busy || this.disposed) return;
    this.element.classList.toggle(styles.busy, busy);
    if(busy) this.element.append(this.spinner = new SpinnerElement());
    else {
      this.spinner.remove();
      this.spinner = undefined;
    }
  }

  public dispose() {
    this.disposed = true;
    this.running = false;
    this.frames.cancel();
  }

  /** the face fading out, left at its end; none where nothing animates */
  public fadeOut(): Animation | undefined {
    const level = liteMode.getAnimationLevel();
    const {element} = this;
    if(!level || !element.isConnected) return;
    return element.animate(FADE_OUT_KEYFRAMES, {duration: level > 1 ? HIDE_FADE : REDUCED_FADE, easing: 'ease-in-out', fill: 'forwards'});
  }

  private restOnGlyph() {
    this.morph = this.appearance = 1;
    this.lastVoice = now() - SILENCE_HOLD - 1;
  }

  private get targetMorph() {
    return !this.listening || now() - this.lastVoice > SILENCE_HOLD ? 1 : 0;
  }

  private get isAtRest() {
    return this.targetMorph === 1 && this.morph >= 1 && this.appearance >= 1;
  }

  private update() {
    if(!this.shown || this.disposed) return;
    if(liteMode.getAnimationLevel() < 2) {
      this.running = false;
      this.morph = this.appearance = this.targetMorph;
      this.drawStill(this.targetMorph >= 1 ? 'plane' : 'bars');
      this.reportGlyph();
      return;
    }

    this.stillFace = undefined;
    if(this.isAtRest) {
      this.running = false;
      return;
    }

    if(this.running) return;
    this.running = true;
    this.lastTick = undefined;
    this.frames();
  }

  private tick() {
    if(!this.running) return;
    if(!this.shown || this.disposed) {
      this.running = false;
      return;
    }

    if(liteMode.getAnimationLevel() < 2) {
      this.update();
      return;
    }

    const time = now();
    const dt = Math.min(1 / 30, time - (this.lastTick ?? time - 1 / 60));
    this.lastTick = time;
    if(time > this.appearanceStart) this.appearance = Math.min(1, this.appearance + dt / APPEAR_FOR);
    const rate = this.level > this.smoothedLevel ? 10 : 4;
    this.smoothedLevel += (this.level - this.smoothedLevel) * Math.min(1, dt * rate);
    this.phase += dt * 5;

    const voice = Math.pow(this.smoothedLevel, .7);
    for(let i = 0; i < BAR_COUNT; ++i) {
      const sway = .5 + .5 * Math.sin(this.phase * BAR_SPEEDS[i] + i * 2.1);
      const idle = .06 + .05 * Math.sin(this.phase * .8 + i * 1.6);
      const value = Math.max(idle, voice * BAR_WEIGHTS[i] * (.45 + .55 * sway));
      const target = MIN_BAR + (MAX_BAR - MIN_BAR) * Math.min(1, value);
      const acceleration = 260 * (target - this.heights[i]) - 22 * this.velocities[i];
      this.velocities[i] += acceleration * dt;
      this.heights[i] = Math.max(MIN_BAR * .8, this.heights[i] + this.velocities[i] * dt);
    }

    const target = this.targetMorph;
    if(target > this.morph) this.morph = Math.min(1, this.morph + dt / TO_PLANE);
    else if(target < this.morph) this.morph = Math.max(0, this.morph - dt / TO_BARS);
    this.draw();
    this.reportGlyph();
    if(this.isAtRest) {
      this.running = false;
      return;
    }

    this.frames();
  }

  private draw() {
    const m = this.morph;
    const middle = (BAR_COUNT - 1) / 2;
    const gather = smoothstepBetween(0, .55, m);
    this.bars.forEach((line, i) => {
      const voiceHeight = MIN_BAR + (this.heights[i] - MIN_BAR) * this.appearance;
      const height = voiceHeight + (7 - voiceHeight) * gather;
      const x = (i - middle) * BAR_STEP * (1 - gather);
      const half = Math.max(0, (height - BAR_WIDTH) / 2);
      setLine(line, x, half, BAR_WIDTH + 2.5 * gather);
    });

    const {wave, glyph} = this;
    wave.style.opacity = ((1 - smoothstepBetween(.38, .68, m)) * this.appearance).toFixed(3);
    wave.style.filter = blur(BARS_BLUR * smoothstepBetween(.05, .5, m));
    const focus = smoothstepBetween(.3, 1, m);
    glyph.style.opacity = smoothstepBetween(.3, .7, m).toFixed(3);
    glyph.style.transform = m >= 1 ? '' : `rotate(${(-.25 * (1 - focus)).toFixed(4)}rad) scale(${(.55 + .45 * easeOutBackSoft(focus)).toFixed(4)})`;
    glyph.style.filter = blur(PLANE_BLUR * (1 - smoothstepBetween(.3, .92, m)));
  }

  private drawStill(face: 'bars' | 'plane') {
    if(this.stillFace === face) return;
    const was = this.stillFace;
    this.stillFace = face;
    const bars = face === 'bars';
    [7, 11, 6].forEach((height, i) => setLine(this.bars[i], (i - 1) * BAR_STEP, Math.max(0, (height - BAR_WIDTH) / 2), BAR_WIDTH));
    const {wave, glyph} = this;
    wave.style.filter = glyph.style.filter = glyph.style.transform = '';
    wave.style.opacity = bars ? '1' : '0';
    glyph.style.opacity = bars ? '0' : '1';
    if(was && liteMode.getAnimationLevel() === 1 && typeof(wave.animate) === 'function') {
      const options: KeyframeAnimationOptions = {duration: REDUCED_FADE, easing: 'ease-out'};
      (bars ? wave : glyph).animate(CROSS_FADE_KEYFRAMES, options);
      (bars ? glyph : wave).animate(FADE_OUT_KEYFRAMES, options);
    }
  }
}

/** the glyph the wave gathers into: the send button's own (`type`) */
export function createWaveGlyph(type: SendGlyph) {
  return createSendGlyph(type, type === 'send' ? styles.plane : type === 'edit' ? styles.edit : styles.glyph);
}

export default class LiveTextSend {
  public readonly element: HTMLElement;
  private face: DictationSendWave;
  private shown = false;
  private disposed = false;
  private hiding: Animation;

  constructor(onSend: () => void) {
    const element = this.element = createDictationButton(styles.send, {ariaLabel: 'Send'});
    element.hidden = true;
    this.face = new DictationSendWave(createWaveGlyph('send'));
    element.append(this.face.element);
    attachClickEvent(element, () => {
      if(this.shown && !this.disposed) onSend();
    });
  }

  public setShown(shown: boolean) {
    if(this.shown === shown || this.disposed) return;
    const {element, face} = this;
    const wasShowingPlane = this.shown && face.isOnGlyph;
    this.shown = shown;
    this.hiding?.cancel();
    this.hiding = undefined;
    const level = liteMode.getAnimationLevel();
    if(!shown) {
      face.hide();
      element.classList.add(styles.sendHiding);
      element.inert = true;
      const hiding = this.hiding = face.fadeOut();
      if(!hiding) this.finishHiding();
      else hiding.finished.then(() => this.finishHiding(), () => {});

      return;
    }

    element.classList.remove(styles.sendHiding);
    element.inert = false;
    element.hidden = false;
    face.show(face.isListening && !wasShowingPlane);
    if(!level) return;
    if(level < 2) {
      element.animate(CROSS_FADE_KEYFRAMES, {duration: REDUCED_FADE, easing: 'ease-out'});
      return;
    }

    element.animate(CROSS_FADE_KEYFRAMES, {duration: APPEAR_FADE, easing: 'ease-out'});
    element.animate([{filter: blur(APPEAR_BLUR)}, {filter: 'none'}], {duration: APPEAR_UNBLUR, easing: 'ease-out'});
    if(face.isOnGlyph) {
      const direction = I18n.getIsRTL() ? -1 : 1;
      const [x, y] = PLANE_FROM;
      face.glyph.animate([
        {translate: `${(x * direction * UNIT_REM).toFixed(4)}rem ${(y * UNIT_REM).toFixed(4)}rem`},
        {translate: '0 0'}
      ], {duration: PLANE_FLIGHT, easing: getSpringEasing()});
    }
  }

  public get isShown() {
    return this.shown;
  }

  public setListening(listening: boolean) {
    this.face.setListening(listening);
  }

  public setLevel(level: number) {
    this.face.setLevel(level);
  }

  public dispose() {
    this.disposed = true;
    this.face.dispose();
    this.hiding?.cancel();
  }

  private finishHiding() {
    this.hiding = undefined;
    if(this.shown) return;
    this.element.hidden = true;
    this.face.element.getAnimations?.().forEach((animation) => animation.cancel());
  }
}

function setLine(line: SVGLineElement, x: number, half: number, width: number) {
  const value = x.toFixed(2);
  line.setAttribute('x1', value);
  line.setAttribute('x2', value);
  line.setAttribute('y1', (-half).toFixed(2));
  line.setAttribute('y2', half.toFixed(2));
  line.setAttribute('stroke-width', width.toFixed(2));
}

function now() {
  return performance.now() / 1000;
}
