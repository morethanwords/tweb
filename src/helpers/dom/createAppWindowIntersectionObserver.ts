import {getAppWindow, onAppWindowChange} from '@helpers/appWindow';

export type AppWindowIntersectionObserver = ReturnType<typeof createAppWindowIntersectionObserver>;

/** An IntersectionObserver that follows the app across Document PiP moves (an observer's viewport is its realm's): re-made there on every move and given everything observed. Made at the first `observe`; with no IntersectionObserver (jsdom) nothing is observed. */
export default function createAppWindowIntersectionObserver(
  callback: IntersectionObserverCallback,
  options?: IntersectionObserverInit
) {
  const observed: Set<Element> = new Set();
  let observer: IntersectionObserver, stopFollowing: () => void;

  const create = () => {
    const IO = (getAppWindow() as Window & typeof globalThis).IntersectionObserver;
    // * one made in a window the app has left, or disconnected, may still have answers on their way: they are not of
    // * what is observed now
    const made: IntersectionObserver = observer = new IO((entries, self) => observer === made && callback(entries, self), options);
  };

  // * made anew, and given everything observed
  const rebuild = () => {
    observer.disconnect();
    create();
    observed.forEach((element) => observer.observe(element));
  };

  return {
    observe(element: Element) {
      if(typeof(IntersectionObserver) === 'undefined') {
        return;
      }

      if(!observer) {
        create();
        stopFollowing = onAppWindowChange(rebuild);
      }

      observed.add(element);
      observer.observe(element);
    },

    unobserve(element: Element) {
      observed.delete(element);
      observer?.unobserve(element);
    },

    /** Made anew with these options (a root margin that follows a size), and given everything observed. */
    setOptions(next: IntersectionObserverInit) {
      options = next;
      if(observer) rebuild();
    },

    disconnect() {
      observed.clear();
      observer?.disconnect();
      stopFollowing?.();
      observer = stopFollowing = undefined;
    }
  };
}
