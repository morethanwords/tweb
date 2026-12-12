import type {MyDocument} from '@appManagers/appDocsManager';
import type {ReadingManagers} from '@lib/managers';
import pause from '@helpers/schedulers/pause';

const SERVER_SEARCH_DELAY = 400;
const PRELOAD_SCREENS = 4;

export type StickersSearch = ReturnType<typeof createStickersSearch>;

export default function createStickersSearch(managers: ReadingManagers, query: string, shown: MyDocument[] = []) {
  const shownIds: Set<DocId> = new Set(shown.map((doc) => doc.id));
  const take = (stickers: MyDocument[]) => stickers.filter((doc) => !shownIds.has(doc.id) && !!shownIds.add(doc.id));

  let nextOffset = 0;
  let failed = false;
  let loading = false, destroyed = false;
  let observer: IntersectionObserver, disarm: () => void;

  /** Pages on until one brings a sticker not shown yet; nothing while a page is on its way or all came. */
  const more = (): Promise<MyDocument[]> => {
    if(loading || destroyed || nextOffset === undefined) {
      return;
    }

    loading = true;
    failed = false;
    return (nextOffset ? Promise.resolve() : pause(SERVER_SEARCH_DELAY)).then(async() => {
      let stickers: MyDocument[] = [];
      while(!stickers.length && !destroyed && nextOffset !== undefined) {
        const page = await managers.appStickersManager.searchStickersOnServer(query, nextOffset);
        nextOffset = page.nextOffset;
        stickers = take(page.stickers);
      }

      return stickers;
    }).catch(() => {
      failed = true;
      return [] as MyDocument[];
    }).finally(() => {
      loading = false;
    });
  };

  const paginate = (
    sentinel: HTMLElement,
    root: HTMLElement,
    onStickers: (stickers: MyDocument[]) => MaybePromise<void>,
    onEnd?: () => void
  ) => {
    // * still near the end: observing anew makes the observer say so again
    const rearm = () => {
      disarm?.();
      disarm = undefined;
      if(!destroyed) {
        observer.unobserve(sentinel);
        observer.observe(sentinel);
      }
    };

    const load = () => {
      more()?.then(async(stickers) => {
        if(destroyed) {
          return;
        }

        if(stickers.length) {
          await onStickers(stickers);
        }

        if(destroyed) {
          return;
        }

        if(nextOffset === undefined) {
          onEnd?.();
          return;
        }

        // a page that did not come is asked for again on a scroll, never in a loop of failures; the scroll is caught on its way down, since the element scrolling may be inside `root` and the event does not bubble
        if(failed) {
          root.addEventListener('scroll', rearm, {once: true, passive: true, capture: true});
          disarm = () => root.removeEventListener('scroll', rearm, {capture: true});
        } else {
          rearm();
        }
      });
    };

    observer = new IntersectionObserver((entries) => {
      if(entries[entries.length - 1].isIntersecting) {
        load();
      }
    }, {root, rootMargin: `0px 0px ${PRELOAD_SCREENS * 100}% 0px`});

    if(nextOffset === 0) {
      load();
    }

    observer.observe(sentinel);
  };

  return {
    query,
    local: () => managers.appStickersManager.searchStickers(query).then(take),
    first: (own: MyDocument[]): Promise<MyDocument[]> => own.length ? Promise.resolve(own) : (more() || Promise.resolve([])),
    more,
    failed: () => failed,
    paginate,
    destroy: () => {
      destroyed = true;
      observer?.disconnect();
      disarm?.();
    }
  };
}
