import {getTransition} from '@config/transitions';
import liteMode from '@helpers/liteMode';

/*
 * `prepare()` notes where everything stands before the change; right after it (a microtask: the change is Solid's,
 * finished by then, and nothing is painted in between) the parts go from there to where the change put them.
 */

const DURATION = 250;
const DURATION_REDUCED = 200;
const FADE_OUT = 150;

type Parts = {
  title: HTMLElement,
  subtitle: HTMLElement,
  toggle: HTMLElement
};

type Snapshot = {
  row: DOMRect,
  rects: Map<HTMLElement, DOMRect>,
  parts: Parts,
  card: number
};

const getParts = (row: HTMLElement): Parts => ({
  title: row.querySelector('.row-title:not(.row-title-right)'),
  subtitle: row.querySelector('.row-subtitle:not(.row-subtitle-right)'),
  toggle: row.querySelector('.checkbox-field-toggle')
});

const getOffset = (rect: DOMRect, row: DOMRect) => ({x: rect.left - row.left, y: rect.top - row.top});

export default function createRowLinesTransition(getRow: () => HTMLElement) {
  let animations: Animation[] = [];
  let ghost: HTMLElement;
  let clipped: HTMLElement;

  const getCard = (row: HTMLElement) => row.closest<HTMLElement>('.sidebar-left-section');

  const settle = () => {
    animations.forEach((animation) => animation.cancel());
    animations = [];
    ghost?.remove();
    ghost = undefined;
    clipped?.style.removeProperty('overflow');
    clipped = undefined;
  };

  const play = (before: Snapshot) => {
    const row = getRow();
    const card = row && getCard(row);
    if(!card?.isConnected || !row.getClientRects().length) {
      return;
    }

    const motion = liteMode.isAvailable('motion');
    const options: KeyframeAnimationOptions = {
      duration: motion ? DURATION : DURATION_REDUCED,
      easing: getTransition('standard').easing
    };
    const rowRect = row.getBoundingClientRect();
    const parts = getParts(row);
    const animate = (element: HTMLElement, keyframes: Keyframe[], animationOptions = options) => {
      const animation = element.animate(keyframes, animationOptions);
      animations.push(animation);
      return animation;
    };

    const getShift = (from: HTMLElement, to: HTMLElement) => {
      const rect = from && to && before.rects.get(from);
      if(!rect) return {x: 0, y: 0};
      const was = getOffset(rect, before.row), is = getOffset(to.getBoundingClientRect(), rowRect);
      return {x: was.x - is.x, y: was.y - is.y};
    };
    const slide = (element: HTMLElement, shift: {x: number, y: number}) => {
      if(!motion || !element || (Math.abs(shift.x) < .5 && Math.abs(shift.y) < .5)) return;
      animate(element, [{translate: `${shift.x}px ${shift.y}px`}, {translate: '0 0'}]);
    };

    const titleShift = getShift(before.parts.title, parts.title);
    slide(parts.title, titleShift);
    slide(parts.toggle, getShift(before.parts.toggle, parts.toggle));

    const lineShift = motion ? titleShift.y / 2 : 0;
    const oldSubtitle = before.parts.subtitle;
    const newSubtitle = parts.subtitle;
    if(newSubtitle && newSubtitle !== oldSubtitle) {
      const comingOut = !oldSubtitle && lineShift;
      animate(newSubtitle, [
        {opacity: 0, translate: `0 ${comingOut ? -lineShift : 0}px`},
        ...(comingOut ? [{opacity: 0, offset: .4}] : []),
        {opacity: 1, translate: '0 0'}
      ]);
    }

    // With reduced motion the title already occupies the removed subtitle's line. Fading the old text there would draw both on top of each other.
    if(oldSubtitle && oldSubtitle !== newSubtitle && (newSubtitle || motion)) {
      const rect = before.rects.get(oldSubtitle);
      const {x, y} = getOffset(rect, before.row);
      ghost = oldSubtitle.cloneNode(true) as HTMLElement;
      ghost.setAttribute('aria-hidden', 'true');
      Object.assign(ghost.style, {
        position: 'absolute',
        // * in a grid row its class gives it the subtitle's area, which would be what `top` counts from
        gridArea: 'auto',
        left: x + 'px',
        top: y + 'px',
        width: rect.width + 'px',
        margin: '0'
      });
      row.append(ghost);
      const leaving = ghost;
      const goingIn = !newSubtitle && lineShift;
      animate(leaving, [
        {opacity: 1, translate: '0 0'},
        ...(goingIn ? [{opacity: 0, offset: .6}] : []),
        {opacity: 0, translate: `0 ${goingIn ? lineShift : 0}px`}
      ], {...options, duration: FADE_OUT, fill: 'forwards'}).finished.then(() => {
        leaving.remove();
        if(ghost === leaving) ghost = undefined;
      }, () => {});
    }

    const height = card.getBoundingClientRect().height;
    if(Math.abs(height - before.card) >= .5) {
      clipped = card;
      card.style.overflow = 'hidden';
      animate(card, [{height: before.card + 'px'}, {height: height + 'px'}]).finished.then(() => {
        if(clipped !== card) return;
        card.style.removeProperty('overflow');
        clipped = undefined;
      }, () => {});
    }
  };

  let pending = false;
  const prepare = () => {
    if(pending) return;
    const row = getRow();
    const card = row && getCard(row);
    if(!card?.isConnected || !row.getClientRects().length || !liteMode.isAvailable('animations')) {
      settle();
      return;
    }

    const parts = getParts(row);
    const rects = new Map<HTMLElement, DOMRect>();
    for(const part of Object.values(parts)) {
      if(part) rects.set(part, part.getBoundingClientRect());
    }

    const before: Snapshot = {
      row: row.getBoundingClientRect(),
      rects,
      parts,
      card: card.getBoundingClientRect().height
    };
    settle();
    pending = true;
    queueMicrotask(() => {
      pending = false;
      play(before);
    });
  };

  return {prepare};
}
