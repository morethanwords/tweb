import {EmoticonsTab, EmoticonsDropdown} from '.';
import {EMOTICONSSTICKERGROUP, EMOJI_TEXT_COLOR} from '@components/emoticonsDropdown/constants';
import createStickersContextMenu from '@helpers/dom/createStickersContextMenu';
import customProperties from '@helpers/dom/customProperties';
import positionElementByIndex from '@helpers/dom/positionElementByIndex';
import {IgnoreMouseOutType} from '@helpers/dropdownHover';
import ListenerSetter from '@helpers/listenerSetter';
import {MiddlewareHelper, getMiddleware, Middleware} from '@helpers/middleware';
import safeAssign from '@helpers/object/safeAssign';
import Animated from '@helpers/solid/animations';
import windowSize from '@helpers/windowSize';
import {EmojiGroup, StickerSet} from '@layer';
import {ReadingManagers} from '@lib/managers';
import lottieLoader from '@lib/lottie/lottieLoader';
import {LangPackKey, i18n} from '@lib/langPack';
import {AnyFunction} from '@types';
import {createSignal, createMemo, createResource, createEffect, untrack} from 'solid-js';
import {render, Portal} from 'solid-js/web';
import Icon from '@components/icon';
import Scrollable, {ScrollableX} from '@components/scrollable';
import attachMediaPeekListeners from '@components/mediaPeek';
import VisibilityIntersector from '@components/visibilityIntersector';
import StickersTabCategory, {EmoticonsTabStyles, StickersTabStyles} from '@components/emoticonsDropdown/category';
import Tabs from '@components/tabs';
import EmoticonsSearch from '@components/emoticonsDropdown/search';
import wrapStickerSetThumb from '@components/wrappers/stickerSetThumb';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import type {MyDocument} from '@appManagers/appDocsManager';
import SuperStickerRenderer from '@components/emoticonsDropdown/tabs/SuperStickerRenderer';

export default class EmoticonsTabC<Category extends StickersTabCategory<any, any>, T = any> implements EmoticonsTab {
  public content: HTMLElement;
  public menuScroll: ScrollableX;
  public container: HTMLElement;
  public menuWrapper: HTMLElement;
  public menu: HTMLElement;
  public emoticonsDropdown: EmoticonsDropdown;

  protected categories: {[id: string]: Category};
  protected categoriesMap: Map<HTMLElement, Category>;
  protected categoriesByMenuTabMap: Map<HTMLElement, Category>;
  protected categoriesIntersector: VisibilityIntersector;
  protected categoriesContainer: HTMLElement;
  protected localCategories: Category[];

  protected listenerSetter: ListenerSetter;

  public scrollable: Scrollable;
  protected mounted = false;
  protected menuOnClickResult: ReturnType<typeof EmoticonsDropdown['menuOnClick']>;

  public tabId: number;

  protected postponedEvents: {cb: AnyFunction, args: any[]}[];

  public getContainerSize: Category['getContainerSize'];

  public middlewareHelper: MiddlewareHelper;
  private disposeSearch: () => void;

  public managers: ReadingManagers;
  protected noMenu: boolean;
  protected mediaPeekClass: string;
  // * returning the results directly (not a promise) renders them without a repaint gap
  protected searchFetcher?: (value: string) => MaybePromise<T>;
  protected groupFetcher?: (group: EmojiGroup) => MaybePromise<T>;
  protected processSearchResult?: (result: {data: T, searching: boolean, grouping: boolean}) => Promise<HTMLElement>;
  protected searchNoLoader: boolean;
  protected searchPlaceholder?: LangPackKey;
  protected searchType: Parameters<typeof EmoticonsSearch>[0]['type'];
  protected searchDebounceTime?: number;
  protected searchVerifyDebounce?: Parameters<typeof EmoticonsSearch>[0]['verifyDebounce'];

  constructor(options: {
    managers: ReadingManagers,
    noMenu?: boolean,
    mediaPeekClass?: string,
    searchFetcher?: EmoticonsTabC<Category, T>['searchFetcher'],
    groupFetcher?: EmoticonsTabC<Category, T>['groupFetcher'],
    processSearchResult?: EmoticonsTabC<Category, T>['processSearchResult'],
    searchNoLoader?: boolean,
    searchPlaceholder?: LangPackKey,
    searchType?: Parameters<typeof EmoticonsSearch>[0]['type'],
    searchDebounceTime?: number,
    searchVerifyDebounce?: EmoticonsTabC<Category, T>['searchVerifyDebounce']
  }) {
    safeAssign(this, options);
    this.categories = {};
    this.categoriesMap = new Map();
    this.categoriesByMenuTabMap = new Map();
    this.localCategories = [];
    this.postponedEvents = [];

    this.listenerSetter = new ListenerSetter();
    this.middlewareHelper = getMiddleware();

    this.container = document.createElement('div');
    this.container.classList.add('tabs-tab', 'emoticons-container');

    if(this.noMenu) {
      this.container.classList.add('no-menu');
    } else {
      this.createMenu();
    }

    this.content = document.createElement('div');
    this.content.classList.add('emoticons-content');

    this.container.append(...[this.menuWrapper, this.content].filter(Boolean));

    this.scrollable = new Scrollable(this.content, 'STICKERS');

    this.categoriesContainer = document.createElement('div');
    this.categoriesContainer.classList.add('emoticons-categories-container');

    if(!this.noMenu) {
      this.scrollable.container.classList.add('emoticons-will-move-up');
      this.categoriesContainer.classList.add('emoticons-will-move-down');
    }

    if(options.searchFetcher) {
      this.createSearch();
    } else {
      this.scrollable.append(this.categoriesContainer);
    }
  }

  public textColor = () => {
    return this.emoticonsDropdown?.textColor?.() || EMOJI_TEXT_COLOR;
  };

  private createMenu() {
    this.menuWrapper = document.createElement('div');
    this.menuWrapper.classList.add('menu-wrapper', 'emoticons-menu-wrapper', 'emoticons-will-move-up');

    this.menu = Tabs.Menu({class: 'no-stripe justify-start emoticons-menu'}) as HTMLElement;

    this.menuWrapper.append(this.menu);
    this.menuScroll = new ScrollableX(this.menuWrapper);
  }

  private createSearch() {
    const searchContainer = document.createElement('div');
    searchContainer.classList.add('emoticons-search-container');
    if(!this.noMenu) searchContainer.classList.add('emoticons-will-move-down');
    this.scrollable.append(searchContainer);
    this.categoriesContainer.classList.add('emoticons-has-search');
    this.disposeSearch = render(() => {
      const [query, setQuery] = createSignal('');
      const [group, setGroup] = createSignal<EmojiGroup>();
      const [focused, setFocused] = createSignal(false);
      const searching = createMemo(() => !!query());

      const [loadedData, setLoadedData] = createSignal<T>();
      const [data] = createResource(query, this.searchFetcher);
      const [groupData] = this.groupFetcher ? createResource(group, this.groupFetcher) : [];
      const [element] = createResource(() => {
        return {
          data: loadedData(),
          grouping: !!untrack(group),
          searching: untrack(searching)
        };
      }, this.processSearchResult);

      const loading = this.searchNoLoader ? undefined : createMemo(() => searching() && element.loading);
      const shouldMoveSearch = createMemo(() => focused() || searching() || !!group());
      const shouldUseContainer = createMemo(() => element() || this.categoriesContainer);

      Portal({
        mount: this.scrollable.container,
        children: Animated({
          type: 'cross-fade',
          get children() {
            return shouldUseContainer();
          }
        })
      });

      createEffect(() => {
        const useData = group() ? groupData : data;
        if(useData.loading) {
          return;
        }

        // * reading a rejected resource throws, which would abort this effect before it
        // * ever sets the data - the previous query's results would stay on screen with no
        // * spinner and no error, making every following query look like it never ran
        setLoadedData(() => useData.error === undefined ? useData() : undefined);
      });

      createEffect(() => {
        this.container.classList.toggle('is-searching', shouldMoveSearch());
      });

      return EmoticonsSearch({
        type: this.searchType,
        placeholder: this.searchPlaceholder,
        debounceTime: this.searchDebounceTime,
        verifyDebounce: this.searchVerifyDebounce,
        loading,
        onValue: setQuery,
        onFocusChange: setFocused,
        onGroup: this.groupFetcher ? setGroup : undefined,
        // categoryColor: this.textColor
        categoryColor: 'primary-text-color'
      });
    }, searchContainer);
  }

  public getCategoryByContainer(container: HTMLElement) {
    return this.categoriesMap.get(container);
  }

  public getCategoryByMenuTab(menuTab: HTMLElement) {
    return this.categoriesByMenuTabMap.get(menuTab);
  }

  public createCategory({
    stickerSet,
    id,
    title,
    isLocal,
    noMenuTab = !stickerSet && !id,
    styles
  }: {
    stickerSet?: StickerSet,
    /**
     * Overrides the key the category is filed under. The group's own set needs one of these:
     * keyed by the set id it would fight for the slot with the same set installed by the user,
     * and with the events (install / delete / reorder) that address installed sets by id.
     */
    id?: string,
    title?: HTMLElement | DocumentFragment,
    isLocal?: boolean,
    noMenuTab?: boolean,
    styles: StickersTabStyles
  }) {
    if(this.noMenu) {
      noMenuTab = true;
    }

    const categoryId = id ?? '' + stickerSet?.id;
    const category: Category = new StickersTabCategory({
      id: categoryId,
      title,
      overflowElement: this.content,
      getContainerSize: () => {
        let width: number, height: number;
        if(this.getContainerSize) {
          const size = this.getContainerSize();
          width = size.width;
          height = size.height;
        } else {
          const element = this.emoticonsDropdown.getElement();
          const propertyWidth = element.style.getPropertyValue('--width');
          width = propertyWidth ? parseInt(propertyWidth) : element.offsetWidth;
          // const esgWidth = customProperties.getPropertyAsSize('esg-width');
          // width = esgWidth === undefined ? windowSize.width : esgWidth;
        }

        return {width: width - styles.padding, height};
      },
      styles,
      noMenuTab,
      middleware: this.middlewareHelper.get()
    }) as any;

    if(styles.itemsClassName) {
      category.elements.items.classList.add(styles.itemsClassName);
    }

    const container = category.elements.container;
    container.classList.add('hide');

    if(stickerSet || id) {
      category.set = stickerSet;
      this.categories[categoryId] = category;
      this.categoriesMap.set(container, category);
      this.categoriesIntersector.observe(container);
    }

    if(!noMenuTab) {
      this.categoriesByMenuTabMap.set(category.elements.menuTab, category);
      this.menuOnClickResult.stickyIntersector.observeStickyHeaderChanges(container);
      !isLocal && category.elements.menuTab.classList.add('not-local');
    }

    return category;
  }

  public positionCategory(category: Category, prepend?: boolean) {
    const {menuTab, container} = category.elements;
    const posItems = prepend ? this.localCategories.filter((category) => category.mounted).length : 0xFFFF;
    let foundMenuScroll = false;
    const posMenu = prepend ? this.localCategories.filter((category) => {
      if(category.menuScroll && !foundMenuScroll) {
        foundMenuScroll = true;
        return true;
      }

      return category.mounted && !category.menuScroll && category.elements.menuTab;
    }).length : 0xFFFF;
    positionElementByIndex(container, this.categoriesContainer, posItems);
    positionElementByIndex(menuTab, this.menu, posMenu);
    // the DOM move blanks transferred placeholder canvases inside - re-present
    lottieLoader.nudgePresentWithin(container);
  }

  public isCategoryVisible(category: Category) {
    return this.categoriesIntersector.isVisible(category.elements.container);
  }

  protected toggleLocalCategory(category: Category, visible: boolean) {
    if(!visible) {
      category.elements.menuTab?.remove();
      category.elements.container.remove();
    } else {
      const idx = this.localCategories.indexOf(category);
      const sliced = this.localCategories.slice(0, idx);
      let notMountedItems = 0, notMountedMenus = 0;
      sliced.forEach((category) => {
        if(!category.mounted) {
          ++notMountedItems;
          ++notMountedMenus;
        } else if(!category.elements.menuTab || category.menuScroll) {
          ++notMountedMenus;
        }
      });
      const itemsIdx = idx - notMountedItems, menuIdx = idx - notMountedMenus;
      category.elements.menuTab && positionElementByIndex(category.elements.menuTab, this.menu, menuIdx);
      positionElementByIndex(category.elements.container, this.categoriesContainer, itemsIdx);
    }

    category.mounted = visible;
    // category.elements.container.classList.toggle('hide', !visible);
  }

  protected createLocalCategory({
    id,
    title,
    icon,
    noMenuTab,
    styles
  }: {
    id?: string,
    title: LangPackKey | '',
    icon?: Icon,
    noMenuTab?: boolean,
    styles: StickersTabStyles
  }) {
    if(this.noMenu) {
      noMenuTab = true;
    }

    const hasId = id !== undefined;

    const category = this.createCategory({
      stickerSet: hasId ? {id} as any : undefined,
      title: title && i18n(title),
      isLocal: true,
      noMenuTab,
      styles
    });
    category.local = true;
    hasId && this.localCategories.push(category);
    if(category.elements.title) {
      category.elements.title.classList.add('disable-hover');
    }

    if(category.elements.menuTab) {
      if(icon) {
        category.elements.menuTab.append(Icon(icon));
      }

      category.elements.menuTabPadding.remove();
    }

    this.toggleLocalCategory(category, false);
    return category;
  }

  protected onLocalCategoryUpdate(category: Category) {
    category.setCategoryItemsHeight();
    this.toggleLocalCategory(category, !!category.items.length);
  }

  protected resizeCategories = () => {
    for(const [container, category] of this.categoriesMap) {
      category.setCategoryItemsHeight();
    }
  };

  protected deleteCategory(category: Category) {
    if(category) {
      category.elements.container.remove();
      category.elements.menuTab?.remove();
      this.categoriesIntersector.unobserve(category.elements.container);
      // mirrors the observe in createCategory; without it the sticky observer keeps
      // reporting a container that no longer resolves to a category
      this.menuOnClickResult?.stickyIntersector?.unobserve(category.elements.container);
      delete this.categories[category.id];
      this.categoriesMap.delete(category.elements.container);
      this.categoriesByMenuTabMap.delete(category.elements.menuTab);
      category.middlewareHelper.destroy();

      return true;
    }

    return false;
  }

  protected spliceExceed(category: Category) {
    if(category.limit === undefined) {
      return false;
    }

    const {items, limit} = category;
    items.splice(limit, items.length - limit).forEach(({element}) => {
      element.remove();
    });

    this.onLocalCategoryUpdate(category);

    return true;
  }

  public init() {
    this.emoticonsDropdown && this.listenerSetter.add(this.emoticonsDropdown)('closed', () => {
      this.postponedEvents.forEach(({cb, args}) => {
        cb(...args);
      });

      this.postponedEvents.length = 0;
    });
  }

  public destroy() {
    this.getContainerSize = undefined;
    this.postponedEvents.length = 0;
    this.categoriesIntersector?.disconnect();
    this.listenerSetter.removeAll();
    this.scrollable.destroy();
    this.menuScroll?.destroy();
    this.menuOnClickResult?.stickyIntersector?.disconnect();
    this.middlewareHelper.destroy();
    this.disposeSearch?.();
  }

  /**
   * Holds an event back until the panel is off screen. The check is `isDisplayed` rather than
   * `isActive`: sending closes the dropdown, which drops the `active` class right away while
   * the panel keeps fading out for another animation frame or two — an update landing in that
   * window would be seen rearranging the panel, which is exactly what postponing avoids.
   */
  protected postponedEvent = <K>(cb: (...args: K[]) => void) => {
    return (...args: K[]) => {
      if(this.emoticonsDropdown?.isDisplayed()) {
        this.postponedEvents.push({cb, args});
      } else {
        cb(...args);
      }
    };
  };

  /**
   * An event that carries the whole of something (a list), shown at once or held back as `postponedEvent` holds it.
   * Of the ones held back only the last shows, in its own place among the other events held back (one sticker used, one
   * taken out): an earlier one shown in its place instead would put the last list before the events that came before
   * it, and the last one shown in an earlier one's place would put the events after it over it. Nothing shows if the
   * last value is shown already: it would take back what changed after it (a sticker faved again comes alone)
   */
  protected postponedLatestEvent = <T>(cb: (value: T) => void) => {
    let latest: T, isShown = true, lastHeld = 0;
    const show = () => {
      isShown = true;
      cb(latest);
    };
    return (value: T, postpone: boolean) => {
      latest = value;
      isShown = false;
      if(!postpone) {
        show();
        return;
      }

      const held = ++lastHeld;
      this.postponedEvent(() => {
        if(held === lastHeld && !isShown) {
          show();
        }
      })();
    };
  };

  protected attachHelpers({getTextColor, verifyRecent, canHaveEmojiTimer, isGif, onContextMenu}: {
    getTextColor?: () => string,
    verifyRecent?: (target: HTMLElement) => boolean,
    canHaveEmojiTimer?: boolean,
    isGif?: boolean,
    onContextMenu?: Parameters<typeof createStickersContextMenu>[0]['onContextMenu']
  } = {}) {
    attachMediaPeekListeners({
      class: this.mediaPeekClass,
      listenTo: this.content,
      listenerSetter: this.listenerSetter,
      getTextColor
    });

    const type: IgnoreMouseOutType = 'menu';
    this.emoticonsDropdown && createStickersContextMenu({
      listenTo: this.content,
      getChatInput: () => this.emoticonsDropdown.chatInput,
      verifyRecent,
      isEmojis: !!getTextColor,
      isGif,
      canHaveEmojiTimer,
      canViewPack: true,
      onContextMenu,
      onOpen: () => {
        this.emoticonsDropdown.setIgnoreMouseOut(type, true);
      },
      onClose: () => {
        this.emoticonsDropdown.setIgnoreMouseOut(type, false);
      }
    });
  }

  protected get animationGroup() {
    return this.emoticonsDropdown?.animationGroup || EMOTICONSSTICKERGROUP;
  }

  // * common methods for tabs

  public renderStickerSetThumb({set, menuTabPadding, middleware, textColor}: {
    set: StickerSet.stickerSet,
    menuTabPadding: HTMLElement,
    middleware: Middleware,
    textColor?: WrapSomethingOptions['textColor']
  }) {
    wrapStickerSetThumb({
      set,
      container: menuTabPadding,
      group: this.animationGroup,
      lazyLoadQueue: this.emoticonsDropdown?.lazyLoadQueue,
      width: 32,
      height: 32,
      autoplay: false,
      textColor,
      middleware
    });
  }

  public createStickerRenderer() {
    const superStickerRenderer = new SuperStickerRenderer({
      regularLazyLoadQueue: this.emoticonsDropdown.lazyLoadQueue,
      group: this.animationGroup,
      managers: this.managers,
      intersectionObserverInit: this.emoticonsDropdown.intersectionOptions
    });

    const rendererLazyLoadQueue = superStickerRenderer.lazyLoadQueue;
    this.emoticonsDropdown.addLazyLoadQueueRepeat(
      rendererLazyLoadQueue,
      superStickerRenderer.processInvisible,
      this.middlewareHelper.get()
    );

    return superStickerRenderer;
  }
}
