import {Component, onCleanup, onMount} from 'solid-js';
import InputSearch from '@components/inputSearch';
import {SearchEmpty} from '@components/searchStatus';
import {unwrapSolidElement} from '@helpers/solid/wrapSolidComponent';
import LazyLoadQueue from '@components/lazyLoadQueue';
import showStickersPopup from '@components/popups/stickers';
import animationIntersector from '@components/animationIntersector';
import {StickerSet, StickerSetCovered} from '@layer';
import {i18n} from '@lib/langPack';
import findUpClassName from '@helpers/dom/findUpClassName';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import forEachReverse from '@helpers/array/forEachReverse';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import attachMediaPeekListeners from '@components/mediaPeek';
import wrapSticker from '@components/wrappers/sticker';
import {getStickerSetInputById, getStickerSetInputByStickerSet} from '@lib/appManagers/utils/stickers/getStickerSetInput';
import isStickerSetAdded from '@lib/appManagers/utils/stickers/isStickerSetAdded';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import toastError from '@components/toastError';
import makeError from '@helpers/makeError';
import rootScope from '@lib/rootScope';

const READ_VISIBLE_RATIO = 0.95;

const Stickers: Component = () => {
  const [tab] = useSuperTab();
  const {appImManager} = useHotReloadGuard();

  const middleware = tab.middlewareHelper.get();
  let inputSearch: InputSearch;
  let setsDiv: HTMLDivElement;
  let emptySearch: HTMLElement;
  const lazyLoadQueue = new LazyLoadQueue();
  let oldFeaturedOffset: number | undefined = 0, loadingOldFeatured = false;
  let readObserver: IntersectionObserver;

  const setButtonAdded = (button: HTMLElement, added: boolean) => {
    button.replaceChildren(i18n(added ? 'Stickers.SearchAdded' : 'Stickers.SearchAdd'));
    button.classList.toggle('gray', added);
  };

  const renderSet = (set: StickerSet.stickerSet) => {
    const div = document.createElement('div');
    div.classList.add('sticker-set');

    const header = document.createElement('div');
    header.classList.add('sticker-set-header');

    const details = document.createElement('div');
    details.classList.add('sticker-set-details');
    details.innerHTML = '<div class="sticker-set-name"></div>';

    setInnerHTML(details.firstElementChild!, wrapEmojiText(set.title));

    const countDiv = document.createElement('div');
    countDiv.classList.add('sticker-set-count');
    countDiv.append(i18n('Stickers', [set.count]));
    details.append(countDiv);

    const button = document.createElement('button');
    button.classList.add('btn-primary', 'btn-color-primary', 'sticker-set-button');
    setButtonAdded(button, isStickerSetAdded(set));

    header.append(details, button);

    const stickersDiv = document.createElement('div');
    stickersDiv.classList.add('sticker-set-stickers');

    const count = Math.min(5, set.count);
    for(let i = 0; i < count; ++i) {
      const stickerDiv = document.createElement('div');
      stickerDiv.classList.add('sticker-set-sticker');

      stickersDiv.append(stickerDiv);
    }

    tab.managers.appStickersManager.getStickerSet(getStickerSetInputById(set)).then((set) => {
      if(!middleware() || !set) {
        return;
      }

      for(let i = 0; i < count; ++i) {
        const div = stickersDiv.children[i] as HTMLDivElement;
        const doc = set.documents[i];
        if(!doc || doc._ === 'documentEmpty') {
          continue;
        }

        wrapSticker({
          doc,
          div,
          lazyLoadQueue,
          group: 'STICKERS-SEARCH',
          play: true,
          loop: true,
          width: 68,
          height: 68,
          withLock: true
        });
      }
    });

    div.dataset.stickerSet = '' + set.id;
    div.dataset.access_hash = '' + set.access_hash;
    div.dataset.title = set.title;

    div.append(header, stickersDiv);

    setsDiv.append(div);
    return div;
  };

  const getRenderedSet = (id: StickerSet.stickerSet['id']) => {
    return setsDiv.querySelector<HTMLElement>(`.sticker-set[data-sticker-set="${id}"]`);
  };

  const renderFeaturedSets = (coveredSets: StickerSetCovered[]) => {
    coveredSets.forEach((covered) => {
      const set = covered.set as StickerSet.stickerSet;
      readObserver.observe(getRenderedSet(set.id) || renderSet(set));
    });
  };

  const loadOldFeatured = () => {
    const offset = oldFeaturedOffset;
    if(inputSearch.value || loadingOldFeatured || offset === undefined) {
      return;
    }

    loadingOldFeatured = true;
    tab.managers.appStickersManager.getOldFeaturedStickers(offset).then(({sets, nextOffset}) => {
      loadingOldFeatured = false;
      if(!middleware() || inputSearch.value || oldFeaturedOffset !== offset) {
        return;
      }

      oldFeaturedOffset = nextOffset;
      renderFeaturedSets(sets);
      tab.scrollable.checkForTriggers();
    }, () => {
      loadingOldFeatured = false;
    });
  };

  const filterRendered = (query: string, coveredSets: StickerSetCovered[]) => {
    coveredSets = coveredSets.slice();

    const children = Array.from(setsDiv.children) as HTMLElement[];
    forEachReverse(children, (el) => {
      const id = el.dataset.stickerSet;
      const index = coveredSets.findIndex((covered) => covered.set.id === id);

      if(index !== -1) {
        coveredSets.splice(index, 1);
      } else if(!query || !el.dataset.title?.toLowerCase().includes(query.toLowerCase())) {
        readObserver.unobserve(el);
        el.remove();
      }
    });

    animationIntersector.checkAnimations(undefined, 'STICKERS-SEARCH');

    return coveredSets;
  };

  const renderFeatured = () => {
    return tab.managers.appStickersManager.getFeaturedStickers().then((coveredSets) => {
      if(!middleware() || inputSearch.value) {
        return;
      }

      oldFeaturedOffset = 0;
      filterRendered('', coveredSets);
      renderFeaturedSets(coveredSets);
      tab.scrollable.checkForTriggers();
    });
  };

  const search = (query: string) => {
    if(!query) {
      return renderFeatured();
    }

    return tab.managers.appStickersManager.searchStickerSets(query, false).then((coveredSets) => {
      if(!middleware() || inputSearch.value !== query) {
        return;
      }

      coveredSets = filterRendered(query, coveredSets);
      coveredSets.forEach((set) => {
        renderSet(set.set);
      });
      if(!setsDiv.childElementCount) setsDiv.append(emptySearch);
    });
  };

  onMount(() => {
    tab.container.id = 'stickers-container';
    tab.container.classList.add('chatlist-container');

    emptySearch = unwrapSolidElement(<SearchEmpty>{i18n('NoStickersFound')}</SearchEmpty>) as HTMLElement;
    inputSearch = new InputSearch({
      placeholder: 'StickersTab.SearchPlaceholder',
      onDebounce: () => emptySearch.remove(),
      onChange: (value) => {
        search(value);
      }
    });

    tab.title.replaceWith(inputSearch.container);

    setsDiv = document.createElement('div');
    setsDiv.classList.add('sticker-sets');
    tab.scrollable.append(setsDiv);

    readObserver = new IntersectionObserver((entries) => {
      const ids = entries
      .filter((entry) => entry.intersectionRatio >= READ_VISIBLE_RATIO)
      .map((entry) => {
        readObserver.unobserve(entry.target);
        return (entry.target as HTMLElement).dataset.stickerSet;
      })
      .filter((id): id is string => !!id);

      if(ids.length) {
        tab.managers.appStickersManager.readFeaturedStickerSets(ids);
      }
    }, {root: tab.scrollable.container, threshold: READ_VISIBLE_RATIO});

    tab.scrollable.onScrolledBottom = loadOldFeatured;

    const onStickerSetChange = (set: StickerSet.stickerSet) => {
      const button = getRenderedSet(set.id)?.querySelector<HTMLElement>('.sticker-set-button');
      if(button) {
        setButtonAdded(button, isStickerSetAdded(set));
      }
    };

    tab.listenerSetter.add(rootScope)('stickers_installed', onStickerSetChange);
    tab.listenerSetter.add(rootScope)('stickers_deleted', onStickerSetChange);

    attachMediaPeekListeners({listenTo: setsDiv, listenerSetter: tab.listenerSetter});

    attachClickEvent(setsDiv, (e) => {
      const sticker = findUpClassName(e.target, 'sticker-set-sticker');
      if(sticker && appImManager.chat.peerId) {
        const docId = sticker.dataset.docId;
        if(docId) {
          appImManager.chat.input.sendMessageWithDocument({document: docId, target: sticker});
        }
        return;
      }

      const target = findUpClassName(e.target, 'sticker-set');
      if(!target) return;

      const id = target.dataset.stickerSet as string;
      const access_hash = target.dataset.access_hash as string;

      const button = findUpClassName(e.target, 'sticker-set-button') as HTMLElement;
      const input = getStickerSetInputById({id, access_hash});
      if(button) {
        e.preventDefault();
        e.cancelBubble = true;

        button.setAttribute('disabled', 'true');

        tab.managers.appStickersManager.getStickerSet(input).then((full) => {
          if(!full) {
            throw makeError('UNKNOWN');
          }

          return tab.managers.appStickersManager.toggleStickerSet(full.set);
        }).catch((err: ApiError) => {
          toastError(err, 'toggle sticker set error');
        }).finally(() => {
          button.removeAttribute('disabled');
        });
      } else {
        tab.managers.appStickersManager.getStickerSet(input).then((full) => {
          if(!full) {
            return;
          }

          showStickersPopup(getStickerSetInputByStickerSet(full.set));
        });
      }
    }, {listenerSetter: tab.listenerSetter});

    tab.shown.then(() => {
      renderFeatured();
    });
  });

  onCleanup(() => {
    readObserver?.disconnect();
    lazyLoadQueue.clear();
    setsDiv.replaceChildren();
    animationIntersector.checkAnimations(undefined, 'STICKERS-SEARCH');
  });

  return null;
};

export default Stickers;
