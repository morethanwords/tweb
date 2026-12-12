import findUpClassName from '@helpers/dom/findUpClassName';
import liteMode from '@helpers/liteMode';

// Overlays floating over the source's media hide while it is away (they would overlap the mover's or a peek's
// silhouette) and fade back on close. A context is keyed by a `trigger` class in the source's ancestry; each layer picks
// its own ancestor (containerClass), so one context can hide elements at several DOM levels.
const FLOATING_CONTEXTS: ReadonlyArray<{
  readonly trigger: string,
  readonly layers: ReadonlyArray<{readonly containerClass: string, readonly selectors: string}>
}> = [{
    trigger: 'profile-avatars-container',
    layers: [
      {containerClass: 'profile-avatars-container', selectors: '.profile-avatars-info, .profile-avatars-gradient, .profile-music-container'},
      {containerClass: 'sidebar-slider-item', selectors: ':scope > .sidebar-header'}
    ]
  }, {
    trigger: 'bubble',
    layers: [{containerClass: 'bubble', selectors: '.video-time, .time.is-floating, .video-play'}]
  }, {
    trigger: 'grid-item',
    layers: [{containerClass: 'grid-item', selectors: '.video-time, .time.is-floating, .video-play'}]
  }];

// viewers and peeks can overlap (a click right after a peek is released opens the viewer while it flies home): the overlay comes back when the last holder lets go
const holders = new Map<HTMLElement, number>();

export default function createSourceFloatings(duration: number) {
  const hidden = new Set<HTMLElement>();

  return {
    hide(target: HTMLElement) {
      if(!target) return;
      const context = FLOATING_CONTEXTS.find(({trigger}) => findUpClassName(target, trigger));
      if(!context) return;
      // in an album each item has its own floating overlays but the query spans the bubble: skip those of a sibling item
      const targetAlbumItem = findUpClassName(target, 'album-item');
      for(const {containerClass, selectors} of context.layers) {
        const container = findUpClassName(target, containerClass);
        if(!container) continue;
        container.querySelectorAll<HTMLElement>(selectors).forEach((el) => {
          if(hidden.has(el)) return;
          const albumItem = findUpClassName(el, 'album-item');
          if(albumItem && albumItem !== targetAlbumItem) return;
          el.style.transition = 'none';
          el.style.opacity = '0';
          hidden.add(el);
          holders.set(el, (holders.get(el) || 0) + 1);
        });
      }
    },

    reveal() {
      if(!hidden.size) return;
      const elements = Array.from(hidden).filter((el) => {
        const count = holders.get(el) - 1;
        if(count) holders.set(el, count);
        else holders.delete(el);
        return !count;
      });
      hidden.clear();
      if(!elements.length) return;
      // a fade has no distance to follow, so it stays with motion effects off; with every animation off the overlays are simply back
      const time = liteMode.isAvailable('animations') ? duration : 0;
      elements.forEach((el) => {
        // Literal duration: the viewer's --open-duration is scoped to .media-viewer-whole and
        // these floating overlays live in the chat bubble (outside that scope).
        el.style.transition = time ? `opacity ${time}ms` : '';
        el.style.opacity = '';
      });

      if(!time) return;
      setTimeout(() => {
        elements.forEach((el) => {
          if(!holders.has(el)) {
            el.style.transition = '';
          }
        });
      }, time);
    }
  };
}
