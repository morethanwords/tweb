import liteMode from '@helpers/liteMode';

// FLIP glide of rows in normal flow. Positions are read on screen; only what can be seen glides, and a list in a hidden tab or column is not measured at all.

export type ListGlideOptions = {
  duration?: number,
  easing?: string,
  movingClassName?: string,
  liftedClassName?: string,
  /** What the list scrolls in: rows that neither start nor end nor pass inside it do not glide. */
  getViewport?: () => HTMLElement
};

export default function createListGlide(list: HTMLElement, options: ListGlideOptions = {}) {
  const {duration = 120, easing = 'ease', movingClassName, liftedClassName, getViewport} = options;
  const glides = new Map<HTMLElement, Animation>();
  let before: Map<Element, number>;
  let blocked = 0;

  const settle = (element: HTMLElement) => {
    if(movingClassName) element.classList.remove(movingClassName);
    if(liftedClassName) element.classList.remove(liftedClassName);
  };

  const play = () => {
    const tops = before;
    before = undefined;

    const stopped = [...glides.keys()];
    glides.forEach((animation) => animation.cancel());
    glides.clear();

    const moves: Array<{element: HTMLElement, offset: number, lifted: boolean}> = [];
    if(list.isConnected) {
      const viewport = getViewport?.()?.getBoundingClientRect();
      for(const element of Array.from(list.children) as HTMLElement[]) {
        const top = tops.get(element);
        if(top === undefined) {
          continue;
        }

        const rect = element.getBoundingClientRect();
        const offset = top - rect.top;
        if(Math.abs(offset) < 1 ||
          (viewport && (Math.max(top, rect.top) + rect.height <= viewport.top || Math.min(top, rect.top) >= viewport.bottom))) {
          continue;
        }

        moves.push({element, offset, lifted: Math.abs(offset) > rect.height});
      }
    }

    stopped.forEach(settle);
    moves.forEach(({element, offset, lifted}) => {
      if(movingClassName) element.classList.add(movingClassName);
      if(liftedClassName) element.classList.toggle(liftedClassName, lifted);
      const animation = element.animate([
        {transform: `translateY(${offset}px)`},
        {transform: 'none'}
      ], {duration, easing});
      glides.set(element, animation);
      animation.finished.then(() => {
        if(glides.get(element) === animation) {
          glides.delete(element);
          settle(element);
        }
      }, () => {});
    });
  };

  return {
    mutate(callback: () => void) {
      if(!before &&
        !blocked &&
        list.isConnected &&
        !document.hidden &&
        liteMode.isAvailable('motion') &&
        list.checkVisibility?.({visibilityProperty: true}) !== false) {
        before = new Map();
        for(const element of Array.from(list.children)) {
          before.set(element, element.getBoundingClientRect().top);
        }

        queueMicrotask(play);
      }

      callback();
    },

    /** Every glide under way taken to its end: the rows stand at their places (the list going to another window) */
    finish() {
      glides.forEach((animation) => animation.finish());
    },

    /** Whether a row glides now (or is about to, a change made in this task): its place is not where it is drawn */
    isGliding() {
      return !!before || glides.size > 0;
    },

    /** Changes made until the returned callback is called just happen, as the first fill of a list. */
    block() {
      ++blocked;
      let released = false;
      return () => {
        if(!released) {
          released = true;
          --blocked;
        }
      };
    }
  };
}
