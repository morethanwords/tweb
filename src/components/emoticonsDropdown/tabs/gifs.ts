import I18n from '@lib/langPack';
import {attachPickerGrid} from '@helpers/dom/attachListNavigation';
import type AppGifsManager from '@appManagers/appGifsManager';
import GifsMasonry from '@components/gifsMasonry';
import {putPreloader} from '@components/putPreloader';
import {ReadingManagers} from '@lib/managers';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import whenDetached from '@helpers/dom/whenDetached';
import EmoticonsTabC from '@components/emoticonsDropdown/tab';
import safeAssign from '@helpers/object/safeAssign';
import {i18n} from '@lib/langPack';
import {onCleanup} from 'solid-js';
import {Middleware} from '@helpers/middleware';
import createMiddleware from '@helpers/solid/createMiddleware';
import rootScope from '@lib/rootScope';
import {MyDocument} from '@appManagers/appDocsManager';
import {logger} from '@lib/logger';

type GifsSearchResults = Awaited<ReturnType<AppGifsManager['searchGifs']>> & {query: string};

export default class GifsTab extends EmoticonsTabC<any, GifsSearchResults> {
  private searchCache: Map<string, MaybePromise<GifsSearchResults>>;

  constructor(options: {
    managers: ReadingManagers
  }) {
    super({
      managers: options.managers,
      noMenu: true,
      searchFetcher: (value) => {
        if(!value) {
          this.searchCache?.clear();
          return {documents: [], nextOffset: '', query: value};
        }

        return this.getSearchResults(value);
      },
      groupFetcher: (group) => {
        if(group?._ !== 'emojiGroup') return {documents: [], nextOffset: '', query: ''};
        return this.getSearchResults(group.emoticons.join(''));
      },
      searchVerifyDebounce: (value) => {
        value = value.trim();
        return !!value && !this.searchCache?.has(value);
      },
      processSearchResult: async({data, searching, grouping}) => {
        if(!searching && !grouping) {
          return;
        }

        const gifs = data?.documents;
        if(!data || !gifs?.length) {
          const span = i18n('NoGIFsFound');
          span.classList.add('emoticons-not-found');
          return span;
        }

        const middleware = createMiddleware().get();
        const container = this.categoriesContainer.cloneNode(false) as HTMLElement;
        const {masonry, container: gifsContainer} = this.createMasonry(middleware);
        gifs.forEach((doc) => masonry.add(doc));
        container.append(gifsContainer);

        const old = this.scrollable.onAdditionalScroll;
        this.scrollable.onAdditionalScroll = () => {
          old?.();

          const {nextOffset} = data;
          if(!nextOffset) {
            return;
          }

          data.nextOffset = undefined;

          this.managers.appGifsManager.searchGifs(data.query, nextOffset).then((result) => {
            // the view the results were rendered into is gone: put the offset back so the next view asks again
            if(!middleware()) {
              data.nextOffset = nextOffset;
              return;
            }

            result.documents.forEach((doc) => masonry.add(doc));
            data.documents.push(...result.documents);
            data.nextOffset = result.nextOffset;
          }, () => {
            data.nextOffset = nextOffset;
          });
        };

        onCleanup(() => {
          this.scrollable.onAdditionalScroll = old;
          // detach() removes playing videos, so keep them until the outgoing results finish fading.
          whenDetached(container, () => masonry.detach());
        });

        return container;
      },
      searchNoLoader: true,
      searchPlaceholder: 'SearchGIFs',
      searchType: 'gifs',
      // every keystroke is an inline bot query: one per character earns a multi-minute FLOOD_WAIT
      searchDebounceTime: 400
    });

    safeAssign(this, options);
    this.container.classList.add('gifs-padding');
    this.content.id = 'content-gifs';
  }

  private getSearchResults(query: string) {
    const cache = this.searchCache ??= new Map();
    const cached = cache.get(query);
    if(cached) {
      return cached;
    }

    // the promise is cached too so a pending query is never requested twice, then swapped for the plain results so a repeat resolves synchronously
    const promise = this.managers.appGifsManager.searchGifs(query).then((result) => {
      const results: GifsSearchResults = {...result, query};
      // results of a search that is over (cache dropped) must not reappear in the next one
      if(cache.get(query) === promise) {
        cache.set(query, results);
      }

      return results;
    }, (err) => {
      cache.delete(query);
      throw err;
    });

    cache.set(query, promise);
    return promise;
  }

  private createMasonry(middleware: Middleware) {
    const gifsContainer = document.createElement('div');
    gifsContainer.classList.add('gifs-masonry');
    middleware.onDestroy(attachPickerGrid(gifsContainer, '.gif', (_, index) => I18n.format('AccDescr.GifNumber', true, [String(index + 1)])));
    const detachClickEvent = attachClickEvent(gifsContainer, this.emoticonsDropdown.onMediaClick);
    const masonry = new GifsMasonry(gifsContainer, this.animationGroup, this.scrollable);

    middleware.onDestroy(() => {
      masonry.clear();
      detachClickEvent();
    });

    this.emoticonsDropdown.addLazyLoadQueueRepeat(masonry.lazyLoadQueue, masonry.processInvisibleDiv, middleware);
    return {masonry, container: gifsContainer};
  }

  public init() {
    if(this.inited) {
      return;
    }

    this.inited = true;
    super.init();

    const middleware = this.middlewareHelper.get();
    const {masonry, container} = this.createMasonry(middleware);
    this.categoriesContainer.append(container);
    const preloader = putPreloader(this.content, true);

    let rendered = 0;
    const onGifsUpdated = this.postponedLatestEvent((gifs: MyDocument[]) => {
      masonry.update(gifs);
      rendered = gifs.length;
    });

    this.managers.appGifsManager.getGifs().then((docs) => {
      masonry.addBatch(docs);
      rendered = docs.length;
    }, (err: ApiError) => {
      // no saved GIFs could be had: show none rather than a spinner for good; an account switched away from meanwhile is no failure (MIDDLEWARE)
      if(err?.type !== 'MIDDLEWARE') {
        logger('GIFS').error('saved gifs', err);
      }
    }).finally(() => {
      preloader.remove();
    });

    this.listenerSetter.add(rootScope)('gifs_updated', ({gifs, reverted}) => {
      // a shorter list is the user's own removal and shows at once; the same length is the reorder after using one, which waits for the panel to hide
      onGifsUpdated(gifs, !(gifs.length < rendered || reverted));
    });

    this.attachHelpers({
      isGif: true
    });
  }
}
