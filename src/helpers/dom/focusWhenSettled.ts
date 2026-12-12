import {doubleRaf} from '@helpers/schedulers';
import pause from '@helpers/schedulers/pause';

/**
 * `el.focus()` once the element is attached and the animation that brought it there has finished: `onMount` can fire before
 * attachment inside an `outin` transition (focus on a detached node is ignored), and focusing scrolls the nearest scrollable
 * ancestor, which breaks an entrance still sliding in. A transition attaches a frame or two after insertion, hence `doubleRaf`
 * before sampling. `signal` cancels; `focus` replaces `focus()` (which puts the caret at the start of a contenteditable with
 * text). Returns a cancel function.
 */

/**
 * Never hold the focus hostage to an animation that does not end: the document
 * timeline stops advancing while the page is not being rendered, so a tab put in
 * the background mid-entrance can otherwise sit on a pending `finished` forever.
 */
const SETTLE_TIMEOUT = 1000;

function runningAnimations(el: HTMLElement): Animation[] {
  const animations: Animation[] = [];

  // an element's own `getAnimations()` covers only itself, and what moves the
  // element is usually an ancestor (the card, the tab, the popup page)
  for(let node: HTMLElement = el; node; node = node.parentElement) {
    if(typeof node.getAnimations !== 'function') break;
    for(const animation of node.getAnimations()) {
      // a decorative loop (a spinner above the field) never finishes and is not
      // what the element is waiting for
      if(animation.effect?.getTiming().iterations === Infinity) continue;
      animations.push(animation);
    }
  }

  return animations;
}

export default function focusWhenSettled(
  el: HTMLElement,
  signal?: () => boolean,
  focus = () => el.focus()
): () => void {
  let cancelled = false;
  let rafId = 0;

  const alive = () => !cancelled && (!signal || signal());

  const settle = async() => {
    const deadline = Date.now() + SETTLE_TIMEOUT;

    await doubleRaf();

    while(alive() && Date.now() < deadline) {
      const animations = runningAnimations(el);
      if(!animations.length) break;

      await Promise.race([
        // an interrupted transition rejects its `finished` — that is still "done"
        Promise.all(animations.map((animation) => animation.finished.catch(() => {}))),
        pause(Math.max(0, deadline - Date.now()))
      ]);
    }

    if(alive()) focus();
  };

  const tick = () => {
    if(!alive()) return;
    if(el.isConnected) {
      settle();
      return;
    }
    rafId = requestAnimationFrame(tick);
  };

  rafId = requestAnimationFrame(tick);

  return () => {
    cancelled = true;
    cancelAnimationFrame(rafId);
  };
}
