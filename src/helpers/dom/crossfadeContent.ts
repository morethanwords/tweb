import Modes from '@config/modes';
import {getTransition} from '@config/transitions';
import getLayoutWidth from '@helpers/dom/getLayoutWidth';
import isInSight from '@helpers/dom/isInSight';
import liteMode from '@helpers/liteMode';
import noop from '@helpers/noop';
import sequentialDom from '@helpers/sequentialDom';

export const CROSS_FADE_KEYFRAMES: Keyframe[] = [{opacity: 0}, {opacity: 1}];
/** the same, the other way: what goes fades out */
export const FADE_OUT_KEYFRAMES: Keyframe[] = [{opacity: 1}, {opacity: 0}];

export function getAnimatedOptions(duration = 200): KeyframeAnimationOptions {
  return {duration, easing: getTransition('standard').easing};
}

/**
 * A status taking the place of another one - an activity coming or going above all. Shorter than the
 * default: a fade has no distance for the eye to follow, and the word under the chat's name changes
 * often enough that the default reads as the line lagging behind
 */
export const STATUS_CROSSFADE_DURATION = 120;

type Crossfade = {
  leaving: HTMLElement,
  fadingOut: Animation,
  nodes: (Node | string)[],
  wrappers: HTMLElement[],
  fadingIn: Animation[],
  duration: number,
  resizing?: {animation: Animation, from: number, to: number},
  resizeVersion?: number
};

const crossfades: WeakMap<HTMLElement, Crossfade> = new WeakMap();

function finishCrossfade(element: HTMLElement) {
  const crossfade = crossfades.get(element);
  if(!crossfade) {
    return;
  }

  crossfades.delete(element);
  crossfade.fadingOut.cancel();
  crossfade.fadingIn.forEach((animation) => animation.cancel());
  crossfade.resizing?.animation.cancel();
  element.classList.remove('is-crossfading');
  // * unless someone has written over it in the meantime
  if(crossfade.leaving.parentNode === element) {
    crossfade.leaving.remove();
  }

  crossfade.wrappers.forEach((wrapper) => {
    if(wrapper.parentNode === element) {
      wrapper.replaceWith(...wrapper.childNodes);
    }
  });
}

export function getCrossfadingTo(element: HTMLElement) {
  const crossfade = crossfades.get(element);
  return crossfade?.leaving.parentNode === element ? crossfade.nodes : undefined;
}

function enter(crossfade: Crossfade, nodes: (Node | string)[]) {
  const wrappers: HTMLElement[] = [];
  const entering = nodes.map((node) => {
    if(typeof(node) !== 'string' && node.nodeType === Node.ELEMENT_NODE) {
      return node as HTMLElement;
    }

    const wrapper = document.createElement('span');
    wrapper.append(node);
    wrappers.push(wrapper);
    return wrapper;
  });

  crossfade.leaving.before(...entering);
  crossfade.nodes = nodes;
  crossfade.wrappers = wrappers;

  const options = getAnimatedOptions(crossfade.duration);
  const {currentTime} = crossfade.fadingOut;
  crossfade.fadingIn = entering.map((node) => {
    const animation = node.animate(CROSS_FADE_KEYFRAMES, options);
    if(currentTime !== null) animation.currentTime = currentTime;
    return animation;
  });
}

/** Takes an element as wide as its content from the old content's width to the new one's: widths are read in the next frame's measure phase and the resize starts in its mutate phase; out of sight, the crossfade ends there instead. */
function resize(element: HTMLElement, crossfade: Crossfade) {
  let from: number;
  const {resizing} = crossfade;
  if(resizing) {
    const {animation} = resizing;
    const progress = animation.effect.getComputedTiming().progress ?? (animation.playState === 'finished' ? 1 : 0);
    from = resizing.from + (resizing.to - resizing.from) * progress;
    animation.cancel();
    crossfade.resizing = undefined;
  }

  const version = crossfade.resizeVersion = (crossfade.resizeVersion || 0) + 1;
  const isCurrent = () => crossfades.get(element) === crossfade && crossfade.resizeVersion === version;
  let to: number, inSight: boolean;
  sequentialDom.measure(() => {
    if(!isCurrent()) {
      return;
    }

    inSight = isInSight(element);
    if(inSight) {
      from ??= getLayoutWidth(crossfade.leaving);
      to = getLayoutWidth(element);
    }
  });

  sequentialDom.mutate(() => {
    if(!isCurrent() || inSight === undefined) {
      return;
    }

    if(!inSight) {
      finishCrossfade(element);
      return;
    }

    if(Math.abs(to - from) < .5) {
      return;
    }

    const options = getAnimatedOptions(crossfade.duration);
    crossfade.resizing = {
      from,
      to,
      animation: element.animate([{width: from + 'px'}, {width: to + 'px'}], {
        ...options,
        duration: Math.max(0, (options.duration as number) - ((crossfade.fadingOut.currentTime as number) || 0))
      })
    };
  });
}

/**
 * Puts `content` in place of what `element` holds with a crossfade. `mode`: `crossfade` - another thing; `update` - same kind, new details: a plain replacement unless the element is crossfading to it, then it fades in where that left off; `replace` - a plain replacement, cutting a crossfade short. Always plain with animations off or out of sight. `resize` (for an element as wide as its content) is read and started a frame later.
 */
export default function crossfadeContent(
  element: HTMLElement,
  content: Node | string | (Node | string)[],
  mode: 'crossfade' | 'update' | 'replace' = 'crossfade',
  {resize: shouldResize, duration}: {resize?: boolean, duration?: number} = {}
) {
  const nodes = Array.isArray(content) ? content : [content];
  const canAnimate = element.isConnected && !document.hidden && liteMode.isAvailable('animations');
  const running = crossfades.get(element);
  if(mode === 'update' && canAnimate && running?.leaving.parentNode === element) {
    running.fadingIn.forEach((animation) => animation.cancel());
    Array.from(element.childNodes).forEach((node) => {
      if(node !== running.leaving) node.remove();
    });

    enter(running, nodes);
    if(shouldResize) resize(element, running);
    return;
  }

  finishCrossfade(element);

  if(mode !== 'crossfade' || !canAnimate || !element.firstChild) {
    element.replaceChildren(...nodes);
    return;
  }

  const leaving = document.createElement('span');
  leaving.className = 'crossfade-leaving';
  leaving.setAttribute('aria-hidden', 'true');
  // * and, with the keyboard layer, out of the tab order as it fades: a link of it would take the focus to what goes
  if(Modes.a11y) leaving.inert = true;
  leaving.append(...element.childNodes);
  element.classList.add('is-crossfading');
  element.append(leaving);

  const options = getAnimatedOptions(duration);
  const crossfade: Crossfade = {
    leaving,
    // * faded out it stays so: it is dropped only once `finished` comes, which can be a frame later
    fadingOut: leaving.animate(FADE_OUT_KEYFRAMES, {...options, fill: 'forwards'}),
    nodes,
    wrappers: [],
    fadingIn: [],
    duration: options.duration as number
  };

  enter(crossfade, nodes);
  crossfades.set(element, crossfade);
  if(shouldResize) resize(element, crossfade);
  crossfade.fadingOut.finished.then(() => {
    if(crossfades.get(element) === crossfade) {
      finishCrossfade(element);
    }
  }, noop);
}
