/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {Accessor, createEffect, createMemo, on, onCleanup, untrack} from 'solid-js';
import liteMode from '@helpers/liteMode';
import {offsetIn} from '@components/wallet/visual/dom';

const DURATION = 250;
const EASING = 'ease-in-out';
const MAX_ANIMATED = 12;

type Snapshot = {element: HTMLElement, top: number, left: number, width: number, height: number};

export default function createHistoryMotion<T extends {key: string, pending?: unknown}>(options: {
  items: Accessor<T[]>,
  scroller: Accessor<HTMLElement>
}) {
  const rows: Map<string, HTMLElement> = new Map();
  let before: Map<string, Snapshot>;

  const register = (key: string, element: HTMLElement) => {
    rows.set(key, element);
    onCleanup(() => {
      if(rows.get(key) === element) rows.delete(key);
    });
  };

  const measure = () => {
    const scroller = options.scroller();
    if(!scroller?.clientHeight || !liteMode.isAvailable('animations')) return;
    const snapshot: Map<string, Snapshot> = new Map();
    rows.forEach((element, key) => {
      if(!element.isConnected) return;
      const {x, y} = offsetIn(element, scroller);
      snapshot.set(key, {element, top: y, left: x, width: element.offsetWidth, height: element.offsetHeight});
    });

    return snapshot;
  };

  // Take the old row measurements in the memo so they are captured before its consumers render the changed list.
  const items = createMemo<T[]>((previous) => {
    const list = options.items();
    before = previous?.length ? untrack(measure) : undefined;
    return list;
  });

  createEffect(on(items, (list, previous) => {
    const snapshot = before;
    before = undefined;
    if(snapshot?.size && previous) play(snapshot, previous, list);
  }, {defer: true}));

  function play(snapshot: Map<string, Snapshot>, previous: T[], list: T[]) {
    const scroller = options.scroller();
    if(!scroller?.clientHeight) return;
    const nextKeys = new Set(list.map((item) => item.key));
    if(!list.some((item) => snapshot.has(item.key))) return;
    const viewTop = scroller.scrollTop, viewBottom = viewTop + scroller.clientHeight;
    const inView = (top: number, height: number) => top + height > viewTop && top < viewBottom;
    const swapped = previous.some((item) => item.pending && !nextKeys.has(item.key));

    const moves: [HTMLElement, number][] = [], fades: HTMLElement[] = [];
    for(const item of list) {
      const element = rows.get(item.key);
      if(!element?.isConnected) continue;
      const top = offsetIn(element, scroller).y, height = element.offsetHeight;
      const old = snapshot.get(item.key);
      if(old) {
        if(Math.abs(old.top - top) > 0.5 && (inView(old.top, old.height) || inView(top, height))) {
          moves.push([element, old.top - top]);
        }
      } else if(!item.pending && !swapped && inView(top, height)) {
        fades.push(element);
      }
    }

    const leaving = previous
    .filter((item) => !item.pending && !nextKeys.has(item.key))
    .map((item) => snapshot.get(item.key))
    .filter((old) => old && !old.element.isConnected && inView(old.top, old.height));

    if(moves.length + fades.length + leaving.length > MAX_ANIMATED) return;

    const timing: KeyframeAnimationOptions = {duration: DURATION, easing: EASING};
    if(liteMode.isAvailable('motion')) {
      moves.forEach(([element, delta]) => element.animate([{translate: `0 ${delta}px`}, {translate: '0 0'}], timing));
    }

    fades.forEach((element) => element.animate([{opacity: 0}, {opacity: 1}], timing));
    leaving.forEach((old) => {
      const element = old.element;
      Object.assign(element.style, {
        position: 'absolute',
        top: `${old.top}px`,
        left: `${old.left}px`,
        width: `${old.width}px`,
        height: `${old.height}px`,
        margin: '0',
        pointerEvents: 'none'
      });
      element.setAttribute('aria-hidden', 'true');
      element.inert = true;
      scroller.append(element);
      element.animate([{opacity: 1}, {opacity: 0}], {...timing, fill: 'forwards'}).finished
      .catch(() => {})
      .then(() => element.remove());
    });
  }

  return {items, register};
}
