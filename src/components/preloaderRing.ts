import liteMode from '@helpers/liteMode';
import {animate} from '@helpers/animation';
import {defaultEasing} from '@helpers/easings';
import clamp from '@helpers/number/clamp';
import round from '@helpers/number/roundToHundredths';
import htmlToDocumentFragment from '@helpers/dom/htmlToDocumentFragment';
import createAppWindowIntersectionObserver from '@helpers/dom/createAppWindowIntersectionObserver';
import {createEffect, createRoot, on} from 'solid-js';

/*
 * Dots 1-11 are one path, and elements of their own only while a wave runs on them: a dozen elements per ring
 * cost three times as much in Chromium's frame commit and layer updates while the line moved.
 */
const N = 12;
const R = 19;
const CIRCUMFERENCE = 2 * Math.PI * R;
const DEG = Math.PI / 180;

const clamp01 = (x: number) => clamp(x, 0, 1);
const smooth = (x: number) => x * x * (3 - 2 * x);
const ringPoint = (a: number) => [round(27 + R * Math.cos(a)), round(27 + R * Math.sin(a))];

const easeInOut = (x: number) => defaultEasing(clamp01(x));

const TIP = [27, 30.96];
const SHAFT_TOP = 19.08;
const ARM_ENDS = [[21.85, 25.81], [32.15, 25.81]];
const ARM_LENGTH = Math.hypot(TIP[0] - ARM_ENDS[0][0], TIP[1] - ARM_ENDS[0][1]);
const BASE_Y = 34.92, BASE_FROM = 20.07, BASE_TO = 33.93;
const BASE_LENGTH = BASE_TO - BASE_FROM;

const J_START = 159 * DEG, J_BEND = 148 * DEG;
const [J_X0, J_Y0] = ringPoint(J_START), [J_X1, J_Y1] = ringPoint(J_BEND);
const J_C1 = [round(J_X1 + 9.6 * Math.sin(J_BEND)), round(J_Y1 - 9.6 * Math.cos(J_BEND))];
const J_C2 = [TIP[0], round(TIP[1] + 10.1)];
const J_PATH = `M${J_X0} ${J_Y0}A${R} ${R} 0 0 0 ${J_X1} ${J_Y1}` +
  `C${J_C1[0]} ${J_C1[1]} ${J_C2[0]} ${J_C2[1]} ${TIP[0]} ${TIP[1]}L${TIP[0]} ${SHAFT_TOP}`;
const J_LENGTH = (() => {
  let length = R * (J_START - J_BEND), [px, py] = [J_X1, J_Y1];
  for(let i = 1; i <= 64; ++i) {
    const t = i / 64, u = 1 - t;
    const x = u * u * u * J_X1 + 3 * u * u * t * J_C1[0] + 3 * u * t * t * J_C2[0] + t * t * t * TIP[0];
    const y = u * u * u * J_Y1 + 3 * u * u * t * J_C1[1] + 3 * u * t * t * J_C2[1] + t * t * t * TIP[1];
    length += Math.hypot(x - px, y - py);
    [px, py] = [x, y];
  }
  return length + TIP[1] - SHAFT_TOP;
})();
const J_SHAFT = 1 - (TIP[1] - SHAFT_TOP) / J_LENGTH;

const DOTS = Array.from({length: N}, (_, i) => {
  const [x, y] = ringPoint(-90 * DEG + i * 360 / N * DEG);
  return `M${round(x - 1.5)} ${y}a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0`;
});
const dotMarkup = (d: string) => `<path class="preloader-dot" d="${d}" opacity=".35"/>`;
const WAVE_DOTS = DOTS.slice(1).map(dotMarkup).join('');

// Keep dots 1–11 in one path outside the wave. Separate nodes tripled Chromium's compositor commit and layer-update cost.
const RING_MARKUP = '<div class="preloader-dots-spin"><svg class="preloader-dots-ring" viewBox="0 0 54 54">' +
  dotMarkup(DOTS[0]) + `<path class="preloader-dots-rest" d="${DOTS.slice(1).join('')}" opacity=".35"/>` +
  `<circle class="preloader-line" cx="27" cy="27" r="${R}" transform="rotate(-90 27 27)" stroke-dasharray="0 ${round(CIRCUMFERENCE)}" opacity="0"/></svg></div>`;
// What sits in the middle goes under the turning ring, all in one colour, so the order does not show: on
// top, it would overlap a layer whose transform is animated and need layers of its own (in Chromium,
// one per ring, that would not merge).
const MARKUP = '<div class="preloader-circular"></div>' +
  '<svg class="preloader-arrow" viewBox="0 0 54 54">' +
  `<path d="M${BASE_FROM} ${BASE_Y}H${BASE_TO}"/>` +
  `<path d="${J_PATH}" stroke-dasharray="${round(J_LENGTH * (1 - J_SHAFT))} ${round(J_LENGTH * 2)}" stroke-dashoffset="${-round(J_LENGTH * J_SHAFT)}"/>` +
  ARM_ENDS.map(([x, y]) => `<path d="M${TIP[0]} ${TIP[1]}L${x} ${y}"/>`).join('') +
  '</svg>' +
  '<svg class="preloader-cross" viewBox="0 0 54 54"><path d="M21.6 21.6L32.4 32.4M32.4 21.6L21.6 32.4"/></svg>' +
  RING_MARKUP;
const PERCENT_MARKUP = '<span class="preloader-percent" dir="ltr"></span>' + RING_MARKUP;

const parsed: Map<string, DocumentFragment> = new Map();
function copyOf(markup: string) {
  let fragment = parsed.get(markup);
  if(!fragment) {
    parsed.set(markup, fragment = htmlToDocumentFragment(markup));
  }

  return fragment.cloneNode(true);
}

const GO = 500, ARMS_IN = 200, RING_IN = 240, CROSS_IN = 270, LAND = 440, LANDED = 600;
const BACK = 250;
const SPIN = 8000;
// Offset the spin so dot 0 meets the retracting shaft at the end of its path.
const SPIN_DELAY = -Math.round(((J_START / DEG + 90 - 360 * GO / SPIN) % 360 + 360) % 360 / 360 * SPIN);
const FOLLOW = 160;
const WAVE = 1200, WAVE_STEP = 100;
const WAVE_KEYFRAMES: Keyframe[] = [
  {opacity: .35, easing: 'ease-in-out'},
  {opacity: 1, offset: .35, easing: 'ease-in-out'},
  {opacity: .35}
];

const landing = (t: number) => 1 - .65 * smooth(clamp01((t - 250) / 300));

type Phase = 'go' | 'back';

// What is out of sight draws nothing: no line, no wave, no change of the arrow (the line takes up
// where the bytes are once seen). One observer for every ring in the document; the arrow, which does
// nothing until it is pressed, is not watched (a chat with automatic downloads off has hundreds).
const observed: Map<Element, PreloaderRing> = new Map();
const observer = createAppWindowIntersectionObserver((entries) => {
  for(const entry of entries) {
    observed.get(entry.target)?.setInSight(entry.isIntersecting);
  }
});

function observe(element: Element, ring: PreloaderRing) {
  if(typeof(IntersectionObserver) === 'undefined') {
    return;
  }

  // An offscreen ring can be detached without another intersection report. Sweep old registrations as new rings start watching.
  observed.forEach((other) => other !== ring && other.sweep());
  observed.set(element, ring);
  observer.observe(element);
}

function unobserve(element: Element) {
  observed.delete(element);
  observer.unobserve(element);
}

export default class PreloaderRing {
  private spin: HTMLElement;
  private dot: SVGPathElement;
  private rest: SVGPathElement;
  private waveDots: SVGPathElement[];
  private line: SVGCircleElement;
  private arrow: SVGSVGElement;
  private base: SVGPathElement;
  private shaft: SVGPathElement;
  private arms: SVGPathElement[];
  private cross: SVGSVGElement;
  private percent: HTMLElement;

  private manual = false;
  private arrowAtRest = true;
  private inSight = true;
  private target = 0;
  private shown = 0;
  private resetAfterBack = false;
  private finishing: () => void;
  private finished: Promise<void>;
  private seen = false;

  private phase: Phase;
  private phaseAt = 0;
  private animating = false;
  private lastAt = 0;
  private wave: Animation[];
  private waveId = 0;

  private written: Map<Element, {[name: string]: string}> = new Map();

  constructor(private container: HTMLElement, options: {percent?: boolean} = {}) {
    container.classList.add('preloader-dots');
    container.append(copyOf(options.percent ? PERCENT_MARKUP : MARKUP));
    this.spin = container.querySelector('.preloader-dots-spin');
    this.dot = container.querySelector('.preloader-dot');
    this.rest = container.querySelector('.preloader-dots-rest');
    this.line = container.querySelector('.preloader-line');
    if(options.percent) {
      this.percent = container.querySelector('.preloader-percent');
      this.setPercent(0);
    } else {
      this.arrow = container.querySelector('.preloader-arrow');
      [this.base, this.shaft, ...this.arms] = Array.from(this.arrow.children) as SVGPathElement[];
      this.cross = container.querySelector('.preloader-cross');
    }

    this.setSpinning(true);
  }

  public onAttach() {
    if(!this.manual) {
      observe(this.container, this);
    }

    this.updateWave();
  }

  public setInSight(inSight: boolean) {
    if(this.sweep()) {
      return;
    }

    inSight &&= this.container.isConnected;
    const changed = this.inSight !== inSight;
    this.inSight = inSight;
    if(inSight) {
      this.updateWave();
      this.run();
    } else if(changed) {
      this.stop();
    }
  }

  public begin() {
    this.target = this.shown = 0;
    this.resetAfterBack = false;
    this.render(0);
    this.updateWave();
  }

  public setTarget(value: number) {
    value = clamp01(value);
    this.setPercent(value);
    if(!value) {
      if(this.phase === 'back') {
        this.resetAfterBack = true;
        return;
      }

      this.target = this.shown = 0;
      this.render(0);
      this.updateWave();
      return;
    }

    if(value <= this.target) {
      return;
    }

    this.target = value;
    this.updateWave();
    if(!liteMode.isAvailable('animations')) {
      this.shown = value;
      this.render(0);
      this.finishing?.();
      return;
    }

    this.run();
  }

  public finish() {
    if(this.shown >= .996 || !liteMode.isAvailable('animations') || !this.container.isConnected || !this.inSight) {
      return Promise.resolve();
    }

    return this.finished ??= new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timeout);
        this.finishing = this.finished = undefined;
        resolve();
      };

      const timeout = window.setTimeout(done, 1000);
      this.finishing = done;
    });
  }

  public isChanging() {
    return !!this.phase;
  }

  public setManual(manual: boolean, animated: boolean) {
    if(this.manual === manual) {
      return;
    }

    this.manual = manual;
    const level = animated && this.container.isConnected && this.inSight ? liteMode.getAnimationLevel() : 0;
    this.stopPhase();
    if(manual) {
      this.letGo();
      this.inSight = true;
      this.stopWave(true);
      if(level) {
        this.startPhase('back', level);
      } else {
        this.setSpinning(false);
        this.drawArrowAtRest();
      }

      return;
    }

    if(this.container.isConnected) {
      observe(this.container, this);
    }

    this.spin.style.animationDelay = level === 2 ? SPIN_DELAY + 'ms' : '';
    this.setSpinning(true);
    if(level === 2) {
      this.startPhase('go', level);
    } else {
      this.updateWave();
    }
  }

  public halt() {
    this.letGo();
    this.stop();
  }

  public sweep() {
    if(this.container.isConnected) {
      this.seen = true;
    } else if(this.seen) {
      this.halt();
      return true;
    }

    return false;
  }

  private letGo() {
    unobserve(this.container);
    this.seen = false;
  }

  private stop() {
    this.stopPhase();
    this.stopWave(true);
    this.finishing?.();
  }

  private startPhase(phase: Phase, level: number) {
    this.phase = phase;
    this.phaseAt = performance.now();
    if(level === 2) {
      this.arrow.style.transition = this.cross.style.transition = 'none';
      this.arrow.style.opacity = '1';
      if(phase === 'go') {
        this.container.classList.add('is-going');
      }
    }

    if(level === 2) {
      this.drawPhase(0);
    }

    this.run();
  }

  private stopPhase() {
    if(!this.phase) {
      return;
    }

    const phase = this.phase;
    this.phase = undefined;
    this.container.classList.remove('is-going');
    this.dot.style.visibility = '';
    for(const element of [this.arrow, this.cross]) {
      element.style.transition = element.style.opacity = element.style.transform = '';
    }

    this.shaft.style.strokeWidth = '';
    if(phase === 'back') {
      this.setSpinning(false);
      this.drawArrowAtRest();
      if(this.resetAfterBack) {
        this.resetAfterBack = false;
        this.target = this.shown = 0;
        this.render(0);
      }
    }

    this.updateWave();
  }

  private setSpinning(spinning: boolean) {
    this.container.classList.toggle('is-spinning', spinning);
  }

  private piece(path: SVGPathElement, length: number, from: number, to: number) {
    this.put(path, 'stroke-dasharray', `${round(Math.max(0, to - from) * length)} ${round(length * 2)}`);
    this.put(path, 'stroke-dashoffset', '' + -round(from * length));
  }

  private drawArrowAtRest() {
    if(this.arrowAtRest) {
      return;
    }

    this.arrowAtRest = true;
    this.piece(this.shaft, J_LENGTH, J_SHAFT, 1);
    this.put(this.shaft, 'opacity', '1');
    for(const arm of this.arms) {
      this.piece(arm, ARM_LENGTH, 0, 1);
      this.put(arm, 'opacity', '1');
    }

    this.piece(this.base, BASE_LENGTH, 0, 1);
    this.put(this.base, 'opacity', '1');
  }

  private drawPhase(t: number) {
    this.arrowAtRest = false;
    const go = this.phase === 'go';
    let from = J_SHAFT, to = 1, opacity = 1, width = 2;
    if(go) {
      const e = easeInOut(t / GO);
      from = J_SHAFT * (1 - e);
      to = 1 - e;
      opacity = t < LAND ? landing(t) : 0;
      width = 2 + clamp01((t - 250) / (LAND - 250));
    } else {
      to = J_SHAFT + (1 - J_SHAFT) * easeInOut(t / BACK);
      opacity = clamp01(t / BACK);
    }

    this.piece(this.shaft, J_LENGTH, from, to);
    this.put(this.shaft, 'opacity', opacity.toFixed(3));
    this.shaft.style.strokeWidth = width.toFixed(2);

    const drawn = go ? 1 - easeInOut(t / ARMS_IN) : easeInOut(t / BACK);
    const seen = (go ? 1 - clamp01((t - 70) / 200) : clamp01(t / BACK)).toFixed(3);
    for(const arm of this.arms) {
      this.piece(arm, ARM_LENGTH, 0, drawn);
      this.put(arm, 'opacity', seen);
    }

    this.piece(this.base, BASE_LENGTH, .5 - drawn / 2, .5 + drawn / 2);
    this.put(this.base, 'opacity', seen);

    let scale = 1, crossOpacity = 1;
    if(go) {
      crossOpacity = t < CROSS_IN ? 0 : 1;
      scale = .2 + .8 * easeInOut((t - CROSS_IN) / 200);
    } else {
      scale = 1 - .8 * easeInOut(t / 150);
      crossOpacity = 1 - clamp01(t / BACK);
    }

    this.cross.style.opacity = crossOpacity.toFixed(3);
    this.cross.style.transform = `scale(${scale.toFixed(3)})`;

    if(go) {
      if(t >= RING_IN) this.container.classList.remove('is-going');
      this.dot.style.visibility = t < LAND ? 'hidden' : '';
    }
  }

  private run() {
    if(this.animating) {
      return;
    }

    this.animating = true;
    this.lastAt = performance.now();
    animate(this.tick);
  }

  private tick = () => {
    if(!this.container.isConnected) {
      this.animating = false;
      this.stop();
      return false;
    }

    if(!this.inSight) {
      this.animating = false;
      return false;
    }

    const now = performance.now();
    const dt = Math.min(64, now - this.lastAt);
    this.lastAt = now;

    let phaseTime = 0;
    if(this.phase) {
      phaseTime = now - this.phaseAt;
      const level = liteMode.getAnimationLevel();
      if(phaseTime >= (this.phase === 'go' ? LANDED : BACK)) {
        this.stopPhase();
      } else if(level === 2) {
        this.drawPhase(phaseTime);
      }
    }

    // Wait for the shaft to land on dot 0 before growing the progress line, even when the bytes arrive immediately.
    const held = this.phase === 'go' && phaseTime < LAND;
    if(this.target > this.shown && !held) {
      this.shown += (this.target - this.shown) * (1 - Math.exp(-dt / FOLLOW));
      if(this.target - this.shown < .004) {
        this.shown = this.target;
      }

      if(this.shown >= .996 && this.target >= 1) {
        this.shown = 1;
      }
    }

    const landed = this.phase === 'go' && phaseTime >= LAND ? landing(phaseTime) : 0;
    this.render(landed);
    if(this.shown >= 1) {
      this.finishing?.();
    }

    this.animating = !!this.phase || this.target > this.shown;
    return this.animating;
  };

  private render(lit: number) {
    const started = this.shown > .0005;
    this.put(this.line, 'stroke-dasharray', `${round(this.shown * CIRCUMFERENCE)} ${round(CIRCUMFERENCE)}`);
    this.put(this.line, 'opacity', started ? Math.max(.35 + .65 * clamp01(this.shown * N * 2), lit).toFixed(3) : '0');
    this.put(this.dot, 'opacity', started ? '0' : Math.max(.35, lit).toFixed(3));
  }

  private updateWave() {
    const waiting = !this.manual && !this.target && this.phase !== 'go' && this.inSight && this.container.isConnected;
    if(waiting && liteMode.getAnimationLevel() === 2 && typeof(this.dot.animate) === 'function') {
      if(!this.wave) {
        ++this.waveId;
        this.wave = this.splitDots().map((dot, i) => dot.animate(WAVE_KEYFRAMES, {duration: WAVE, delay: i * WAVE_STEP, iterations: Infinity}));
        PreloaderRing.waving.add(this);
        PreloaderRing.watchLevel();
      }
    } else {
      this.stopWave(this.manual || !this.inSight || !this.container.isConnected || !liteMode.isAvailable('animations'));
    }
  }

  private static waving: Set<PreloaderRing> = new Set();
  private static levelWatched = false;
  private static watchLevel() {
    if(PreloaderRing.levelWatched) {
      return;
    }

    PreloaderRing.levelWatched = true;
    createRoot(() => createEffect(on(() => liteMode.getAnimationLevel(), () => {
      PreloaderRing.waving.forEach((ring) => ring.updateWave());
    }, {defer: true})));
  }

  private stopWave(now: boolean) {
    const wave = this.wave;
    if(!wave) {
      return;
    }

    this.wave = undefined;
    PreloaderRing.waving.delete(this);
    const waveId = this.waveId;
    let running = 0;
    const ended = () => {
      if(!--running && waveId === this.waveId) {
        this.joinDots();
      }
    };

    for(const animation of wave) {
      const iteration = animation.effect.getComputedTiming().currentIteration;
      if(now || iteration === null || iteration === undefined) {
        animation.cancel();
      } else {
        ++running;
        animation.effect.updateTiming({iterations: iteration + 1});
        animation.finished.then(ended, ended);
      }
    }

    if(!running) {
      this.joinDots();
    }
  }

  private splitDots() {
    if(!this.waveDots) {
      this.rest.insertAdjacentHTML('afterend', WAVE_DOTS);
      this.waveDots = Array.from(this.rest.parentElement.querySelectorAll<SVGPathElement>('.preloader-dot')).slice(1);
      this.rest.style.display = 'none';
    }

    return [this.dot, ...this.waveDots];
  }

  private joinDots() {
    if(!this.waveDots) {
      return;
    }

    this.waveDots.forEach((dot) => dot.remove());
    this.waveDots = undefined;
    this.rest.style.display = '';
  }

  private setPercent(value: number) {
    const text = Math.floor(value * 100) + '%';
    if(this.percent && this.percent.textContent !== text) {
      this.percent.textContent = text;
    }
  }

  private put(element: Element, name: string, value: string) {
    let values = this.written.get(element);
    if(!values) {
      this.written.set(element, values = {});
    }

    if(values[name] === value) {
      return;
    }

    values[name] = value;
    element.setAttribute(name, value);
  }
}
