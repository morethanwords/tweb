import liteMode from '@helpers/liteMode';
import sequentialDom from '@helpers/sequentialDom';
import isInSight from '@helpers/dom/isInSight';
import Icon, {getIconContent} from '@components/icon';
import styles from '@components/sendingStatusIcon.module.scss';
import {SVG_NS} from '@helpers/dom/namespaces';

export type SendingStatusIconState = 'sending' | 'sent' | 'read' | 'error';

const GLYPHS: {[state in SendingStatusIconState]: Icon} = {
  sending: 'sending',
  sent: 'check',
  read: 'checks',
  error: 'sendingerror_filled'
};
const STATES = Object.keys(GLYPHS) as SendingStatusIconState[];
const stateClass = (state: SendingStatusIconState) => 'sending-status-is-' + state;
const SECOND_CHECK_CLASS = 'sending-status-is-second';

type Point = [number, number];
type Check = {j: Point, ls: number, ll: number};

const SHORT_ARM = -135, LONG_ARM = -48.814;
const READ_SHIFT = -3;
const CHECK: Check = {j: [8, 11], ls: 4.243, ll: 10.63};
const FIRST_OF_TWO: Check = {...CHECK, j: [CHECK.j[0] + READ_SHIFT, CHECK.j[1]]};
const SECOND_OF_TWO: Check = {j: [10, 11], ls: 1.414, ll: 10.63};
const CLOCK_CENTER: Point = [10, 7];
const RING_R = 6, RING_W = 1.2;
const MINUTE_HAND = 'M10 7V3.5', HOUR_HAND = 'M10 7L12 9';
const ERROR_DISK = 'M3.4 7a6.6 6.6 0 1 0 13.2 0a6.6 6.6 0 1 0-13.2 0' +
  'M9.35 3.5a.65 .65 0 0 1 1.3 0V7.5a.65 .65 0 0 1-1.3 0Z' +
  'M9.25 10a.75 .75 0 1 0 1.5 0a.75 .75 0 1 0-1.5 0';
const MINUTE_PERIOD = 1500, HOUR_PERIOD = 4500;

const RAD = Math.PI / 180;
const round = (x: number) => Math.round(x * 1000) / 1000;

function checkPath({j: [x, y], ls, ll}: Check) {
  return `M${round(x + ls * Math.cos(SHORT_ARM * RAD))} ${round(y + ls * Math.sin(SHORT_ARM * RAD))}` +
    `L${round(x)} ${round(y)}` +
    `L${round(x + ll * Math.cos(LONG_ARM * RAD))} ${round(y + ll * Math.sin(LONG_ARM * RAD))}`;
}

const svg = (content: string) => `<svg xmlns="${SVG_NS}" viewBox="0 -2.5 19 19" fill="none" ` +
  `stroke="#000" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round">${content}</svg>`;
const path = (d: string) => `<path d="${d}"/>`;
const DRAWINGS = {
  clock: svg(`<circle cx="${CLOCK_CENTER[0]}" cy="${CLOCK_CENTER[1]}" r="${RING_R}" stroke-width="${RING_W}"/>` + path(HOUR_HAND)),
  minute: svg(path(MINUTE_HAND)),
  sent: svg(path(checkPath(CHECK))),
  read: svg(path(checkPath(FIRST_OF_TWO)) + path(checkPath(SECOND_OF_TWO))),
  second: svg(path(checkPath(SECOND_OF_TWO))),
  error: svg(`<path d="${ERROR_DISK}" fill="#000" stroke="none" fill-rule="evenodd"/>`)
};

const HOUR_PHASE = '--sending-status-hour', MINUTE_PHASE = '--sending-status-minute';
function setHandsPhase(element: HTMLElement, clock: boolean) {
  if(!clock) {
    if(!element.style.length) {
      return;
    }

    element.style.removeProperty(HOUR_PHASE);
    element.style.removeProperty(MINUTE_PHASE);
    return;
  }

  const now = performance.now();
  element.style.setProperty(HOUR_PHASE, -round(now % HOUR_PERIOD) + 'ms');
  element.style.setProperty(MINUTE_PHASE, -round(now % MINUTE_PERIOD) + 'ms');
}

let style: HTMLStyleElement;
function ensureStyle() {
  if(style?.isConnected) {
    return;
  }

  const image = (markup: string) => {
    const url = `url("data:image/svg+xml,${encodeURIComponent(markup)}")`;
    return `-webkit-mask-image:${url};mask-image:${url}`;
  };

  const icon = (name: string) => `.${styles.host}.${name}`;
  const clock = icon(stateClass('sending'));
  style = document.createElement('style');
  style.textContent = [
    `${clock}::before{${image(DRAWINGS.clock)}}`,
    `${clock}::after{content:"";${image(DRAWINGS.minute)}}`,
    `${icon(stateClass('sent'))}::before{${image(DRAWINGS.sent)}}`,
    `${icon(stateClass('read'))}::before{${image(DRAWINGS.read)}}`,
    `${icon(stateClass('error'))}::before{${image(DRAWINGS.error)}}`,
    `${icon(SECOND_CHECK_CLASS)}::before{${image(DRAWINGS.second)}}`,
    `body.animation-level-1 ${clock}::before{animation:${styles.turn} ${HOUR_PERIOD}ms linear var(${HOUR_PHASE},0ms) infinite}`,
    `body.animation-level-1 ${clock}::after{animation:${styles.turn} ${MINUTE_PERIOD}ms linear var(${MINUTE_PHASE},0ms) infinite}`
  ].join('\n');
  document.head.append(style);
}

const DURATION = 260, READ_DURATION = 220;
const OVERSHOOT = 'cubic-bezier(.3, 1.3, .6, 1)';
const EASE_OUT = 'cubic-bezier(.33333, 1, .66667, 1)';
const SMOOTH = 'cubic-bezier(.33333, 0, .66667, 1)';
const READ_AFTER = DURATION * .5;

type Level = 1 | 2;

// The animations are of elements only: one of a pseudo-element costs a style recalculation of the whole
// document each, so a hundred icons read at once took a hundred of them.

// One animation per icon: each property keeps to the keyframes that name it, with the easing of the
// keyframe its stretch starts at. A property the last keyframe leaves out goes back to its own value
// by the end, so the last one names them all.

function goAway(target: Element, level: Level, duration = DURATION) {
  if(level === 1) {
    return target.animate({opacity: [1, 0]}, {duration: 150, easing: 'ease-in', fill: 'forwards'});
  }

  return target.animate([
    {scale: 1, opacity: 1, easing: EASE_OUT},
    {opacity: 1, offset: .05, easing: SMOOTH},
    {opacity: 0, offset: .5},
    {scale: .5, offset: .6},
    {scale: .5, opacity: 0}
  ], {duration, fill: 'forwards'});
}

function come(target: Element, level: Level, duration = DURATION, delay = 0) {
  if(level === 1) {
    return target.animate({opacity: [0, 1]}, {duration: 200, easing: 'ease-out', fill: 'backwards'});
  }

  return target.animate([
    {scale: .5, opacity: 0, easing: OVERSHOOT},
    {opacity: 0, offset: .05, easing: SMOOTH},
    {opacity: 1, offset: .5},
    {scale: 1, opacity: 1}
  ], {duration, delay, fill: 'backwards'});
}

function shift(target: Element, back: boolean, delay = 0) {
  const shifted = `${round(READ_SHIFT / 19)}em 0`;
  return target.animate({translate: back ? [shifted, '0 0'] : ['0 0', shifted]}, {
    duration: READ_DURATION,
    delay,
    easing: EASE_OUT,
    fill: 'forwards'
  });
}

function setState(host: HTMLElement, from: SendingStatusIconState, to: SendingStatusIconState) {
  host.classList.replace(stateClass(from), stateClass(to));
  setHandsPhase(host, to === 'sending');
}

function createLayer(host: HTMLElement, drawing: SendingStatusIconState | typeof SECOND_CHECK_CLASS) {
  const layer = document.createElement('span');
  const second = drawing === SECOND_CHECK_CLASS;
  layer.className = `${styles.host} ${styles.layer} ${second ? `${SECOND_CHECK_CLASS} ${styles.second}` : stateClass(drawing)}`;
  setHandsPhase(layer, drawing === 'sending');
  host.append(layer);
  return layer;
}

type Change = {
  to: SendingStatusIconState,
  next?: SendingStatusIconState,
  end: (follow?: boolean) => void
};
const changes: WeakMap<HTMLElement, Change> = new WeakMap();

function change(host: HTMLElement, from: SendingStatusIconState | undefined, to: SendingStatusIconState, level: Level, colourBefore: string) {
  host.classList.add(styles.moving);
  let layers: HTMLElement[], animations: Animation[];
  if(level === 2 && from === 'sent' && to === 'read') {
    const [check, second] = layers = [createLayer(host, 'sent'), createLayer(host, SECOND_CHECK_CLASS)];
    animations = [shift(check, false), come(second, level, READ_DURATION)];
  } else if(level === 2 && from === 'sending' && to === 'read') {
    const [clock, check, second] = layers = [createLayer(host, 'sending'), createLayer(host, 'sent'), createLayer(host, SECOND_CHECK_CLASS)];
    animations = [goAway(clock, level), come(check, level), shift(check, false, READ_AFTER), come(second, level, READ_DURATION, READ_AFTER)];
  } else if(level === 2 && from === 'read' && to === 'sent') {
    const [check, second] = layers = [createLayer(host, 'sent'), createLayer(host, SECOND_CHECK_CLASS)];
    animations = [shift(check, true), goAway(second, level, READ_DURATION)];
  } else if(!from) {
    const coming = createLayer(host, to);
    layers = [coming];
    animations = [come(coming, level)];
  } else {
    const [going, coming] = layers = [createLayer(host, from), createLayer(host, to)];
    if(colourBefore) {
      going.style.color = colourBefore;
    }

    animations = [goAway(going, level), come(coming, level)];
  }

  const record: Change = {
    to,
    end: (follow) => {
      if(changes.get(host) !== record) {
        return;
      }

      changes.delete(host);
      host.classList.remove(styles.moving);
      layers.forEach((layer) => layer.remove());
      animations.forEach((animation) => animation.cancel());
      if(record.next) {
        requestChange(host, to, record.next, follow ? liteMode.getAnimationLevel() : 0);
      }
    }
  };

  changes.set(host, record);
  Promise.all(animations.map((animation) => animation.finished)).then(() => record.end(true), () => {});
}

// The colour of an error is the place's own: a bubble or a row switches it with a class, before the
// icon is told. What comes takes the new colour; what goes keeps the old one (mixed, red and green would
// pass a muddy olive), and that is read through a held transition (`hold`): it is put on when the
// change is asked for, before anything has the styles worked out, so they keep the old colour as the
// computed one, and it is let go of once read. Everything asked for in a task is read in one go, then
// written in one go - a style recalculation for the lot, not one per icon - before the frame is drawn.
type Pending = {from: SendingStatusIconState | undefined, to: SendingStatusIconState, level: Level | 0};
const pending: Map<HTMLElement, Pending> = new Map();

function getShownLevel(host: HTMLElement) {
  return host.isConnected && host.ownerDocument.visibilityState !== 'hidden' ? liteMode.getAnimationLevel() : 0;
}

function startPending() {
  const batch = [...pending];
  pending.clear();

  const held = batch.map(([host]) => host.classList.contains(styles.hold));
  const colours = batch.map(([host], i) => held[i] && host.isConnected ? getComputedStyle(host).color : undefined);
  const holds = batch.map(([host], i) => held[i] && typeof(CSSTransition) !== 'undefined' ? host.getAnimations().filter((animation) => {
    return animation instanceof CSSTransition && animation.transitionProperty === 'color';
  }) : []);

  const started: HTMLElement[] = [];
  batch.forEach(([host, {from, to, level}], i) => {
    holds[i].forEach((transition) => transition.finish());
    host.classList.remove(styles.hold);
    if(level && from !== to && getShownLevel(host)) {
      change(host, from, to, level, colours[i]);
      started.push(host);
    }
  });

  settleUnseen(started);
}

function settleUnseen(hosts: HTMLElement[]) {
  if(!hosts.length) {
    return;
  }

  const records = hosts.map((host) => changes.get(host));
  let seen: boolean[];
  sequentialDom.measure(() => {
    seen = hosts.map((host, i) => changes.get(host) === records[i] && isInSight(host));
  });

  sequentialDom.mutate(() => {
    hosts.forEach((host, i) => !seen[i] && records[i].end());
  });
}

// the place changes the colour before it tells the icon, so this has to come before anything is read
function holdColour(host: HTMLElement, from: SendingStatusIconState, to: SendingStatusIconState) {
  if(from === 'error' || to === 'error') {
    host.classList.add(styles.hold);
  }
}

function requestChange(host: HTMLElement, from: SendingStatusIconState | undefined, to: SendingStatusIconState, level: Level | 0) {
  const earlier = pending.get(host);
  if(!pending.size) {
    queueMicrotask(startPending);
  }

  pending.set(host, {from: earlier ? earlier.from : from, to, level});
  if(level) {
    holdColour(host, from, to);
  }
}

function getRestingState(host: HTMLElement) {
  return STATES.find((state) => host.classList.contains(stateClass(state)));
}

export default function SendingStatusIcon(state: SendingStatusIconState, ...classes: string[]) {
  ensureStyle();
  const host = Icon(GLYPHS[state], styles.host, stateClass(state), ...classes);
  setHandsPhase(host, state === 'sending');
  return host;
}

export function setSendingStatusIconState(host: HTMLElement, state: SendingStatusIconState, animated = true) {
  const current = getRestingState(host);
  if(!current) {
    return false;
  }

  if(current === state) {
    return true;
  }

  setState(host, current, state);
  host.firstChild.nodeValue = getIconContent(GLYPHS[state]);
  const level = animated ? getShownLevel(host) : 0;
  const running = changes.get(host);
  if(level && running) {
    running.next = state;
    holdColour(host, current, state);
  } else if(level) {
    requestChange(host, current, state, level);
  } else {
    running?.end();
    if(pending.has(host)) {
      pending.get(host).level = 0;
    }
  }

  return true;
}

export function showSendingStatusIcon(host: HTMLElement) {
  const state = getRestingState(host);
  const level = state ? getShownLevel(host) : 0;
  if(level && !changes.has(host) && !pending.has(host)) {
    requestChange(host, undefined, state, level);
  }
}

export function getSendingStatusIconState(host: HTMLElement) {
  return getRestingState(host);
}

export function settleSendingStatusIconCopy(copy: HTMLElement) {
  copy.classList.remove(styles.moving, styles.hold);
  copy.querySelectorAll(`:scope > .${styles.layer}`).forEach((layer) => layer.remove());
}

export function getSendingStatusIconDrawing(state: SendingStatusIconState) {
  return {
    clock: state === 'sending' ? {ring: {cx: CLOCK_CENTER[0], cy: CLOCK_CENTER[1], r: RING_R}, minute: MINUTE_HAND, hour: HOUR_HAND} : undefined,
    first: state === 'sent' ? checkPath(CHECK) : state === 'read' ? checkPath(FIRST_OF_TWO) : undefined,
    second: state === 'read' ? checkPath(SECOND_OF_TWO) : undefined,
    disk: state === 'error' ? ERROR_DISK : undefined
  };
}
