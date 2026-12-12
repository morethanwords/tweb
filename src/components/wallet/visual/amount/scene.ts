import {GemView, Appearance} from '@components/wallet/visual/gem/stage';
import {gemAssets, gemHull} from '@components/wallet/visual/gem/geometry';
import {ease, settle} from '@components/wallet/visual/motion';
import {clock} from '@components/wallet/visual/clock';
import {pixelRatio} from '@components/wallet/visual/dom';
import isDocumentRTL from '@helpers/dom/isDocumentRTL';
import {SPIN} from '@components/wallet/visual/amount/roll';
import {introLift, introScale} from '@components/wallet/visual/amount/intro';
import type {Digits} from '@components/wallet/visual/amount/digits';
import type {Vec2, Vec3} from '@components/wallet/visual/math';
import {GemPull} from '@components/wallet/visual/gem/pull';
import {gemBreath, gemSendEnergy, gemSendHit} from '@components/wallet/visual/gem/send';
import ListenerSetter from '@helpers/listenerSetter';

const GEM_CANVAS = 220;
const INTRO_CANVAS = 320;
const GEM_WIDTH = 32;
const GEM_HIT = 32;
const HOLD_GROW = 2.75;
export const IDLE_SPIN = 2 * Math.PI / 26;
const SEND_SPIN = 10;
const LENS_INK = 'rgb(5, 33, 122)';
const LAUNCH_AT = 0.18;
const SWAP_FADE = 0.15;

interface SendStage {
  energy: number,
  hit: number,
  hitAfter: (delay: number) => number,
  breath: number,
  ring: number
}

function sendStage(time: number): SendStage {
  const ramp = (from: number, span: number) => Math.min(Math.max((time - from) / span, 0), 1);
  const hitAfter = (d: number) => time > 0 ? gemSendHit(time - d) : 0;
  return {
    energy: gemSendEnergy(time),
    hit: hitAfter(0),
    hitAfter,
    breath: gemBreath(time),
    ring: 1 - Math.pow(1 - ramp(0.02, 0.7), 2.4)
  };
}

const pop = gemSendHit;

export interface AmountSceneElements {
  root: HTMLElement,
  line: HTMLElement,
  slot: HTMLElement,
  symbol: HTMLElement,
  code: HTMLElement,
  layer: HTMLElement,
  glow: HTMLElement,
  ring: HTMLElement,
  gem: HTMLCanvasElement,
  arrows: (HTMLElement | SVGElement)[]
}

export interface AmountSceneOptions {
  digits: Digits,
  motion?: boolean,
  onFocus: () => void,
  canHold: () => boolean,
  lensInk?: string
}

export interface AmountSceneLaunch {
  gem: GemView,
  from: Vec2,
  width: number,
  spin: number
}

export class AmountScene {
  public gem: GemView;
  public sendStart: number;
  public swapStart: number;
  public held: boolean;
  public grip: number;
  public lineScale: number;
  private elements: AmountSceneElements;
  private options: AmountSceneOptions;
  private gramMode: boolean;
  private gripFrom: number;
  private holdChange: number;
  private changed: number;
  private launched: boolean;
  private bursts: number;
  private launchRequest: (launch: AmountSceneLaunch) => void;
  private nudge: number;
  private pr: number;
  private lensCanvas: HTMLCanvasElement;
  private outline: Vec3[];
  private screenRect: DOMRect;
  private slotRect: DOMRect;
  private lineRect: DOMRect;
  private opening: number;
  private canvasSize: number;
  private listenerSetter: ListenerSetter;
  private destroyed: boolean;
  private rtl: boolean;

  constructor(elements: AmountSceneElements, options: AmountSceneOptions) {
    this.elements = elements;
    this.options = options;
    this.gem = new GemView(elements.gem, {
      appearance: Appearance.blue, rotationSpeed: IDLE_SPIN, widthPoints: GEM_WIDTH,
      lightBackground: true, starEmission: 0.28, burstSize: 0.25, starZoom: 0.55
    });
    this.outline = gemAssets().outline;
    this.lensCanvas = document.createElement('canvas');
    this.listenerSetter = new ListenerSetter();
    this.gramMode = true;
    this.nudge = 0;
    this.lineScale = 1;
    this.opening = null;
    this.canvasSize = GEM_CANVAS;
    this.destroyed = false;
    this.reset();
    this.bindGestures();
  }

  private reset() {
    this.sendStart = null;
    this.launched = false;
    this.launchRequest = undefined;
    this.bursts = 0;
    this.swapStart = null;
    this.changed = -10;
    this.held = false;
    this.grip = this.gripFrom = 0;
    this.holdChange = -10;
  }

  public open() {
    this.reset();
    const {glow, ring} = this.elements;
    glow.style.opacity = ring.style.opacity = '0';
    Object.assign(this.gem.style, {hideStone: false, backgroundStars: false, rotationSpeed: IDLE_SPIN, swayScale: 1, starOpacity: 1});
    this.gem.bursts = [];
    this.gem.setLens(null);
    this.layout();
    this.gem.resetClock();
  }

  public layout() {
    this.pr = pixelRatio();
    const size = this.canvasSize;
    this.gem.setSize(size, this.pr);
    const canvas = this.elements.gem;
    canvas.style.width = canvas.style.height = `${size}px`;
    this.lensCanvas.width = this.lensCanvas.height = Math.round(size * this.pr);
  }

  public setOpening(progress: number | null) {
    const size = progress === null ? GEM_CANVAS : INTRO_CANVAS;
    this.opening = progress;
    if(this.canvasSize !== size) {
      this.canvasSize = size;
      this.layout();
    }
  }

  public setGramMode(gram: boolean) {
    this.gramMode = gram;
  }

  private get motion() {
    return this.options.motion !== false;
  }

  public changedNow(now = clock.now()) {
    if(this.motion) this.changed = now;
  }

  public kick(velocity: number, decay = 0.7) {
    if(this.motion) this.gem.kick(velocity, decay);
  }

  public swap(up: boolean, now = clock.now()) {
    this.kick(9 * (up ? -1 : 1), 0.8);
    this.gramMode = !this.gramMode;
    this.swapStart = now;
    this.changedNow(now);
  }

  public charge(now = clock.now()) {
    this.sendStart = now;
    this.launched = false;
    this.launchRequest = undefined;
    this.bursts = 0;
    navigator.vibrate?.(15);
    this.gem.kick(-10, 0.9);
    this.gem.style.backgroundStars = true;
  }

  public requestLaunch(callback: (launch: AmountSceneLaunch) => void) {
    this.launchRequest = callback;
  }

  public cancelCharge() {
    this.sendStart = null;
    this.launchRequest = undefined;
    this.launched = false;
    const {glow, ring} = this.elements;
    glow.style.opacity = ring.style.opacity = '0';
    Object.assign(this.gem.style, {hideStone: false, backgroundStars: false, rotationSpeed: IDLE_SPIN, swayScale: 1, starOpacity: 1});
  }

  public get busy(): boolean {
    return this.sendStart !== null || this.swapStart !== null || this.held || this.grip > 0.002;
  }

  private gemCenter(): Vec2 {
    const r = this.elements.slot.getBoundingClientRect();
    if(!r.width) return null;
    return [r.left + r.width / 2 + (this.nudge || 0), r.top + r.height / 2];
  }

  private bindGestures() {
    const line = this.elements.line;
    const listen = this.listenerSetter.add(line);
    let drag: GemPull = null;
    const onGem = (e: PointerEvent) => {
      const c = this.gemCenter();
      return c && Math.hypot(e.clientX - c[0], e.clientY - c[1]) <= GEM_HIT * this.lineScale * (1 + HOLD_GROW * this.grip);
    };
    listen('pointerdown', (e) => {
      if(onGem(e) && this.sendStart === null && this.options.canHold()) {
        e.preventDefault();
        try {
          line.setPointerCapture(e.pointerId);
        } catch{}
        const t = clock.now();
        drag = new GemPull(e, t);
        this.gem.beginDrag(t);
        this.hold(true);
      } else {
        this.options.onFocus();
      }
    });
    listen('pointermove', (e) => {
      line.style.cursor = drag ? 'grabbing' : (onGem(e) && this.options.canHold() ? 'grab' : '');
      if(!drag) return;
      const t = clock.now();
      const [dx, dy] = drag.move(e, t);
      this.gem.drag(dx, dy, t);
    });
    const end = (e: PointerEvent) => {
      if(!drag) return;
      const t = clock.now();
      this.gem.endDrag(drag.velocity(e, t), t, e.type === 'pointercancel');
      drag = null;
      this.hold(false);
      this.options.onFocus();
    };
    listen('pointerup', end);
    listen('pointercancel', end);
  }

  private hold(on: boolean) {
    if(this.held === on) return;
    this.gripFrom = this.grip;
    this.held = on;
    this.holdChange = clock.now();
    navigator.vibrate?.(on ? 8 : 5);
  }

  private gripAt(now: number): number {
    const e = now - this.holdChange;
    if(this.held) return this.gripFrom + (1 - this.gripFrom) * settle(e / 0.46);
    return this.gripFrom * Math.exp(-4.2 * e) * Math.cos(7 * e);
  }

  public measure() {
    this.rtl = isDocumentRTL(this.elements.root.ownerDocument);
    this.screenRect = this.elements.root.getBoundingClientRect();
    this.slotRect = this.elements.slot.getBoundingClientRect();
    // * the entrance may start in this very frame, after the measuring: the line is always read
    this.lineRect = this.elements.line.getBoundingClientRect();
  }

  public frame(now: number) {
    if(this.destroyed) return;
    if(!this.screenRect) this.measure();
    const {symbol, gem: gemCanvas, glow, ring, layer} = this.elements;
    const digits = this.options.digits;
    this.arrowsFrame(now);
    this.grip = this.gripAt(now);
    const grip = Math.max(0, this.grip);

    const screen = this.screenRect, slotRect = this.slotRect, lineRect = this.lineRect;
    this.screenRect = this.slotRect = this.lineRect = undefined;
    const slotX = slotRect.left + slotRect.width / 2, slotY = slotRect.top + slotRect.height / 2;

    let gemSide = this.gramMode ? 1 : 0, flip = '';
    if(this.swapStart !== null && !this.motion) {
      const q = Math.min(1, (now - this.swapStart) / SWAP_FADE);
      if(q >= 1) this.swapStart = null;
      gemSide = this.gramMode ? q : 1 - q;
      symbol.style.transform = symbol.style.filter = gemCanvas.style.filter = '';
    } else if(this.swapStart !== null) {
      const since = now - this.swapStart;
      const q = ease(since / SPIN);
      if(since > 1.9) this.swapStart = null;
      const toGem = this.gramMode;
      const u = since - 0.3;
      const tilt = u > 0 ? 20 * Math.sin(2 * Math.PI * 1.6 * u) * Math.exp(-u / 0.5) : 0;
      const hop = Math.sin(Math.PI * q);
      gemSide = toGem ? (q >= 0.5 ? 1 : 0) : (q < 0.5 ? 1 : 0);
      const leaving = 180 * q, arriving = 180 * q - 180;
      const gemAngle = toGem ? arriving : leaving, symbolAngle = toGem ? leaving : arriving;
      const gemDrop = toGem ? 16 * (1 - q) : 16 * q, symbolDrop = toGem ? 16 * q : 16 * (1 - q);
      const b = 1 + 0.14 * pop(since);
      flip = `translateY(${gemDrop}px) rotateY(${gemAngle}deg) rotateZ(${toGem ? tilt : 0}deg) scale(${b})`;
      symbol.style.transform = `translateY(${symbolDrop}px) rotateY(${symbolAngle}deg) rotateZ(${toGem ? 0 : tilt}deg) scale(${b})`;
      symbol.style.filter = gemCanvas.style.filter = `blur(${6 * hop}px)`;
    } else {
      symbol.style.transform = symbol.style.filter = gemCanvas.style.filter = '';
    }
    symbol.style.opacity = String(1 - gemSide);

    const bounce = this.held ? 0 : pop(now - this.changed);
    if(this.swapStart === null && bounce > 0) symbol.style.transform = `scale(${1 + 0.14 * bounce})`;

    let swell = 1, energy = 0, stage: SendStage = null;
    if(this.sendStart !== null) {
      const t = now - this.sendStart;
      stage = sendStage(t);
      energy = stage.energy;
      swell = 1 + 0.35 * stage.hit + 0.03 * energy * stage.breath;
      if(this.bursts < 1 && t > 0.03) {
        this.gem.burst();
        this.bursts = 1;
      }
      if(this.bursts < 2 && t > 0.45) {
        this.gem.burst();
        this.bursts = 2;
      }
      this.gem.style.rotationSpeed = IDLE_SPIN + (SEND_SPIN - IDLE_SPIN) * energy;
      this.gem.style.swayScale = 1 + 1.6 * energy;
      this.gem.style.starOpacity = Math.max(energy, 0.6);
    }

    const pushT = now - this.holdChange;
    const cells = digits.cells.length;
    digits.cells.forEach((cell, index) => {
      const i = this.rtl ? cells - 1 - index : index;
      let k = 1;
      if(stage) {
        const t = now - this.sendStart;
        k = 1 + 0.1 * stage.hitAfter(0.055 * i) + 0.04 * energy * gemBreath(t - 0.11 * i);
      } else {
        const t = pushT - 0.035 * i;
        if(t > 0 && t < 0.7) k = 1 + 0.06 * Math.sin(2 * Math.PI * 1.6 * t) * Math.exp(-t / 0.18);
      }
      cell.el.style.transform = k === 1 ? '' : `scale(${k})`;
    });

    const grown = GEM_WIDTH * this.lineScale * (1 + HOLD_GROW * this.grip) * swell;
    let gemX: number, gemY: number, points = grown * (1 + 0.14 * bounce);
    const opening = this.opening;
    if(opening !== null && lineRect) {
      const middle = lineRect.left + lineRect.width / 2;
      this.nudge = 0;
      gemX = middle + (slotX - middle) * opening;
      gemY = slotY + introLift(opening);
      points *= introScale(opening);
    } else {
      this.nudge = this.rtl ?
        Math.min(0, screen.right - 16 - grown * 0.6 - slotX) :
        Math.max(0, screen.left + 16 + grown * 0.6 - slotX);
      gemX = slotX + this.nudge;
      gemY = slotY;
    }

    this.gem.style.widthPoints = points;

    if(stage) {
      const lifted = this.launched;
      Object.assign(glow.style, {width: `${points * 1.05}px`, height: `${points * 1.05}px`,
        left: `${-points * 0.525}px`, top: `${-points * 0.525}px`, filter: `blur(${points * 0.36}px)`,
        opacity: String(lifted ? 0 : 0.22 * energy), transition: 'opacity 0.25s'});
      const ringK = stage.ring, size = points * (1.2 + 3 * ringK);
      Object.assign(ring.style, {width: `${size}px`, height: `${size}px`, left: `${-size / 2}px`, top: `${-size / 2}px`,
        borderColor: `rgba(0,136,255,${0.32 * (1 - ringK)})`, borderWidth: `${1 + 2 * (1 - ringK)}px`,
        filter: `blur(${1 + 3 * ringK}px)`, opacity: String(ringK > 0.001 && ringK < 0.999 && !lifted ? 1 : 0)});
      if(!this.launched && this.launchRequest && now - this.sendStart >= LAUNCH_AT) {
        this.launched = true;
        const callback = this.launchRequest;
        this.launchRequest = undefined;
        callback({gem: this.gem, from: [gemX, gemY], width: points, spin: this.gem.style.rotationSpeed});
        this.gem.style.hideStone = true;
      }
    }

    this.lens(grip, slotX, slotY);

    layer.style.transform = `translate(${gemX - screen.left}px, ${gemY - screen.top}px)`;
    gemCanvas.style.transform = `translate(${-this.canvasSize / 2}px, ${-this.canvasSize / 2}px) ${flip}`;
    gemCanvas.style.opacity = String(gemSide);
    this.gem.render(now);
  }

  private lens(grip: number, slotX: number, slotY: number) {
    if(grip <= 0.002) {
      this.gem.setLens(null);
      return;
    }

    const pose = this.gem.pose;
    const size = this.canvasSize, half = size / 2;
    const hull = gemHull(this.outline, pose.yaw, pose.pitch, this.gem.style.widthPoints / 2 * 0.96)
    .map((p): Vec2 => [half + p[0], half + p[1]]);
    const g = this.lensCanvas.getContext('2d');
    const k = this.pr;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, size, size);
    g.fillStyle = this.options.lensInk || LENS_INK;
    g.textBaseline = 'alphabetic';
    const ox = slotX - half, oy = slotY - half;
    const draw = (el: HTMLElement, text: string) => {
      const style = getComputedStyle(el);
      // * the styles are the line's own, before its scale; the boxes are on screen, after it
      g.font = `${style.fontWeight} ${parseFloat(style.fontSize) * this.lineScale}px ${style.fontFamily}`;
      const m = g.measureText(text);
      const r = el.getBoundingClientRect();
      const line = parseFloat(style.lineHeight) * this.lineScale;
      const base = r.top + (r.height - line) / 2 + (line - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent;
      g.fillText(text, r.left + (r.width - m.width) / 2 - ox, base - oy);
    };
    for(const cell of this.options.digits.cells) if(cell.el.isConnected && cell.glyph) draw(cell.glyph, cell.c);
    draw(this.elements.code, this.elements.code.textContent);
    this.gem.setText(this.lensCanvas);
    this.gem.setLens({hull, center: [half, half], strength: Math.min(1, grip), spin: pose.yaw,
      textScale: 1, textShift: this.nudge, opacity: 0.55});
  }

  private arrowsFrame(now: number) {
    const arrows = this.elements.arrows;
    const since = this.swapStart === null || !this.motion ? 1 : (now - this.swapStart) / SPIN;
    if(since >= 1) {
      for(const a of arrows) a.style.transform = a.style.filter = '';
      return;
    }
    const p = ease(since);
    const pace = Math.pow(1 - Math.min(1, since), 1.2);
    const loop = p < 0.5 ? 2 * p : 2 * p - 2;
    arrows.forEach((a, i) => {
      const dir = i === 0 ? -1 : 1;
      a.style.transformOrigin = dir > 0 ? '50% 100%' : '50% 0%';
      a.style.transform = `translateY(${dir * 22 * loop}px) scaleY(${1 + 0.55 * pace})`;
      a.style.filter = `blur(${(2.5 * pace * pace).toFixed(2)}px)`;
    });
  }

  public close() {
    this.options.digits.cells.forEach((c) => {
      c.el.style.transform = '';
    });
  }

  public destroy() {
    if(this.destroyed) return;
    this.destroyed = true;
    this.listenerSetter.removeAll();
    this.gem.destroy();
  }
}
