/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {Accessor, createEffect, onCleanup} from 'solid-js';
import createAppWindowIntersectionObserver from '@helpers/dom/createAppWindowIntersectionObserver';

/** Each time what `canLoad` reads changes the observer is made again, and a new one says at once whether the end is still near: a page of few shown rows still fills the view. */
export default function watchWalletListEnd(options: {
  root: Accessor<HTMLElement>,
  end: Accessor<HTMLElement>,
  canLoad: Accessor<boolean>,
  loadMore: () => void,
  margin: number
}) {
  createEffect(() => {
    const root = options.root(), end = options.end();
    if(!root || !end || !options.canLoad()) return;
    const observer = createAppWindowIntersectionObserver((entries) => {
      if(entries[entries.length - 1].isIntersecting) options.loadMore();
    }, {root, rootMargin: `0px 0px ${options.margin}px`});
    observer.observe(end);
    onCleanup(() => observer.disconnect());
  });
}
