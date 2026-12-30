import lottieLoader from '@lib/lottie/lottieLoader';
import {EmoticonsDropdown} from '..';
import findUpClassName from '@helpers/dom/findUpClassName';
import mediaSizes from '@helpers/mediaSizes';
import {Document, MessagesAllStickers, StickerSet} from '@layer';
import {MyDocument} from '@appManagers/appDocsManager';
import {ReadingManagers} from '@lib/managers';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import {putPreloader} from '@components/putPreloader';
import showStickersPopup from '@components/popups/stickers';
import findAndSplice from '@helpers/array/findAndSplice';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import VisibilityIntersector, {OnVisibilityChangeItem} from '@components/visibilityIntersector';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import forEachReverse from '@helpers/array/forEachReverse';
import apiManagerProxy from '@lib/apiManagerProxy';
import getStickerEffectThumb from '@appManagers/utils/stickers/getStickerEffectThumb';
import StickersTabCategory, {EmoticonsTabStyles} from '@components/emoticonsDropdown/category';
import EmoticonsTabC from '@components/emoticonsDropdown/tab';
import {i18n} from '@lib/langPack';
import {onCleanup} from 'solid-js';
import SuperStickerRenderer from '@components/emoticonsDropdown/tabs/SuperStickerRenderer';
import GroupSetController, {GROUP_SET_CATEGORY_ID, GroupSetState} from '@components/emoticonsDropdown/groupSet';
import {
  createGroupSetHeaderButton,
  getGroupSetTitle,
  isGroupSetHidden,
  openGroupSetTab,
  setGroupSetHidden
} from '@components/emoticonsDropdown/groupSetSection';
import Icon from '@components/icon';
import {getStickerSetInputById} from '@lib/appManagers/utils/stickers/getStickerSetInput';
import getStickerSetType from '@lib/appManagers/utils/stickers/getStickerSetType';
import {NULL_PEER_ID} from '@appManagers/constants';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import createStickersSearch, {StickersSearch} from '@components/emoticonsDropdown/stickersSearch';
import appendClearRecentButton from '@components/emoticonsDropdown/clearRecentButton';
import placeCategoryItems, {takeCategoryItem} from '@components/emoticonsDropdown/placeCategoryItems';

type StickersTabItem = {element: HTMLElement, document: Document.document};
type StickersSearchResult = {stickers: MyDocument[], query?: string};
export default class StickersTab extends EmoticonsTabC<StickersTabCategory<StickersTabItem>, StickersSearchResult> {
  private stickerRenderer: SuperStickerRenderer;
  private groupSetController: GroupSetController;
  private groupSetHidden: boolean;
  private stickersSearch?: StickersSearch;
  private sentTyping = false;

  constructor(managers: ReadingManagers) {
    super({
      managers,
      searchFetcher: (value) => {
        // a cleared query is answered at once, which ends the search before it; the first call comes from within super(), before `this` may be read
        if(!value) return {stickers: []};
        this.stickersSearch?.destroy();
        this.stickersSearch = undefined;
        return this.managers.appStickersManager.searchStickers(value).then((stickers) => ({stickers, query: value}));
      },
      groupFetcher: (group) => {
        if(!group) return {stickers: []};

        const promise = group._ === 'emojiGroupPremium' ?
          this.managers.appStickersManager.getPremiumStickers() :
          this.managers.appStickersManager.getStickersByEmoticon({emoticon: group.emoticons, includeServerStickers: true});
        return promise.then((stickers) => ({stickers}));
      },
      processSearchResult: async({data, searching, grouping}) => {
        if(!data || (!searching && !grouping)) {
          return;
        }

        const search = data.query ? createStickersSearch(bindManagersToSession(this.managers), data.query, data.stickers) : undefined;
        this.stickersSearch = search;
        const category = this.createCategory({styles: EmoticonsTabStyles.Stickers!});
        let cleaned = false, onCleaned: (() => void) | undefined;
        onCleanup(() => {
          cleaned = true;
          onCleaned?.();
          search?.destroy();
          if(this.stickersSearch === search) {
            this.stickersSearch = undefined;
          }
          category.middlewareHelper.destroy();
          this.clearCategoryItems(category, true);
        });

        const stickers = search ? await search.first(data.stickers) : data.stickers;
        if(cleaned) {
          return;
        }

        if(search && this.stickersSearch !== search) {
          return new Promise<HTMLElement | undefined>((resolve) => onCleaned = () => resolve(undefined));
        }

        const notFound = () => {
          const span = i18n('NoStickersFound');
          span.classList.add('emoticons-not-found');
          return span;
        };

        if(!stickers.length && !search?.failed()) {
          return notFound();
        }

        const container = this.categoriesContainer.cloneNode(false) as HTMLElement;
        const promise = StickersTab.categoryAppendStickers(
          this,
          this.stickerRenderer,
          stickers.length,
          category,
          stickers
        );
        container.append(category.elements.container);

        if(search) {
          const sentinel = document.createElement('div');
          container.append(sentinel);
          search.paginate(sentinel, this.scrollable.container, (stickers) => {
            if(cleaned) {
              return;
            }

            return StickersTab.categoryAppendStickers(
              this,
              this.stickerRenderer,
              category.items.length + stickers.length,
              category,
              stickers,
              true
            );
          }, () => {
            if(!cleaned && !category.items.length) {
              container.replaceChildren(notFound());
            }
          });
        }

        await promise;

        if(!cleaned) {
          StickersTab._onCategoryVisibility(category, true);
        }

        return container;
      },
      searchPlaceholder: 'SearchStickers',
      searchType: 'stickers'
    });

    this.container.classList.add('stickers-padding');
    this.content.id = 'content-stickers';
  }

  private setFavedLimit(limit: number) {
    const category = this.categories['faved'];
    category.limit = limit;
  }

  private initGroupSet() {
    this.groupSetController = new GroupSetController({
      managers: this.managers,
      listenerSetter: this.listenerSetter,
      getPeerId: () => (this.emoticonsDropdown ? this.emoticonsDropdown.chatInput?.chat?.peerId : NULL_PEER_ID) ?? NULL_PEER_ID,
      isHidden: (chatId, set) => isGroupSetHidden(chatId, set),
      isInstalled: (set) => !!this.categories[set.id],
      render: (state) => this.renderGroupSet(state),
      remove: () => this.deleteCategory(this.categories[GROUP_SET_CATEGORY_ID])
    });

    if(this.emoticonsDropdown) {
      this.listenerSetter.add(this.emoticonsDropdown)('opened', () => this.groupSetController.update());
      // The sticker tab can be created during the first open, after its `opened` event already fired.
      this.groupSetController.update();
    }
  }

  private scrollToGroupSet() {
    const menuTab = this.categories[GROUP_SET_CATEGORY_ID]?.elements.menuTab;
    if(menuTab) {
      simulateClickEvent(menuTab);
    }
  }

  /** A collapsed section belongs below every other set, but sets keep arriving: its place is reclaimed afterwards. */
  private repositionGroupSet() {
    const category = this.categories[GROUP_SET_CATEGORY_ID];
    if(category && this.groupSetHidden) {
      this.positionCategory(category, false);
    }
  }

  private renderGroupSet(state: GroupSetState) {
    const {set, canEdit, hidden} = state;
    this.groupSetHidden = hidden;
    const chatId = this.groupSetController.getCurrentChatId();
    const category = this.createCategory({
      id: GROUP_SET_CATEGORY_ID,
      stickerSet: set,
      title: getGroupSetTitle(set),
      styles: EmoticonsTabStyles.Stickers!
    });

    category.elements.title.append(createGroupSetHeaderButton({
      canEdit,
      hidden,
      onClick: () => {
        if(!chatId) {
          return;
        }

        if(canEdit) {
          openGroupSetTab(chatId, false);
          return;
        }

        if(!set) {
          return;
        }

        setGroupSetHidden(chatId, set, false, !hidden);
        this.groupSetController.update().then(() => {
          if(hidden) this.scrollToGroupSet();
        });
      }
    }));

    this.positionCategory(category, !hidden);

    if(set) {
      StickersTab.categoryAppendStickers(
        this,
        this.stickerRenderer,
        set.count,
        category,
        this.managers.appStickersManager.getStickerSet(getStickerSetInputById(set))
        .then((stickerSet) => (stickerSet?.documents || []) as MyDocument[])
      );

      this.renderStickerSetThumb({
        set,
        menuTabPadding: category.elements.menuTabPadding,
        middleware: category.middlewareHelper.get()
      });
    } else {
      category.elements.container.classList.remove('hide');
      category.elements.menuTab.append(Icon('stickers_face'));
    }
  }

  public onPeerChanged() {
    if(!this.groupSetController) {
      return;
    }

    this.groupSetController.clear();
    if(this.emoticonsDropdown?.isActive()) {
      this.groupSetController.update();
    }
  }

  public static _onCategoryVisibility = (category: StickersTabCategory<any>, visible: boolean) => {
    category.elements.items.replaceChildren(...(!visible ? [] : category.items.map(({element}) => element)));
    if(visible) {
      // remounting detaches+reattaches the cells - transferred placeholder
      // canvases lose their displayed frame until the next worker commit
      lottieLoader.nudgePresentWithin(category.elements.items);
    }
  };

  private onCategoryVisibility = ({target, visible}: OnVisibilityChangeItem) => {
    const category = this.categoriesMap.get(target);
    // the set's documents resolve asynchronously, so this can fire for a category that was
    // already deleted — leaving a chat drops the group's set that way
    if(!category) {
      return;
    }

    StickersTab._onCategoryVisibility(category, visible);
  };

  public init() {
    if(this.inited) {
      return;
    }

    this.inited = true;
    super.init();

    this.scrollable.onAdditionalScroll = () => {
      this.setTyping();
    };

    const intersectionOptions = this.emoticonsDropdown.intersectionOptions;
    this.categoriesIntersector = new VisibilityIntersector(this.onCategoryVisibility, intersectionOptions);

    this.scrollable.container.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if(findUpClassName(target, 'category-title')) {
        const container = findUpClassName(target, 'emoji-category');
        const category = this.categoriesMap.get(container);
        if(!category || category.local || !category.set) {
          return;
        }

        const dropdown = this.emoticonsDropdown;
        showStickersPopup(getStickerSetInputById(category.set), false, dropdown.isStandalone ? null : dropdown.chatInput);
        return;
      }

      this.emoticonsDropdown.onMediaClick(e);
    });

    this.menuOnClickResult = EmoticonsDropdown.menuOnClick(this, this.menu, this.scrollable, this.menuScroll);

    const preloader = putPreloader(this.content, true);

    const onCategoryStickers = (category: StickersTabCategory<StickersTabItem>, stickers: MyDocument[]) => {
      if(category.limit) {
        stickers = stickers.slice(0, category.limit);
      }

      const ids = new Set(stickers.map((doc) => doc.id));
      forEachReverse(category.items, (item) => {
        if(!ids.has(item.document.id)) {
          this.deleteSticker(category, item.document, true);
        }
      });

      this.toggleLocalCategory(category, !!stickers.length);
      placeCategoryItems({
        items: category.items,
        container: category.elements.items,
        documents: stickers,
        make: (doc) => StickersTab.makeStickerItem(this.stickerRenderer, category, doc),
        // the DOM move blanks a transferred placeholder canvas - re-present
        onPlaced: (item) => lottieLoader.nudgePresentWithin(item.element)
      });
      this.spliceExceed(category);
      category.elements.container.classList.remove('hide');
    };

    const favedCategory = this.createLocalCategory({
      id: 'faved',
      title: 'FavoriteStickers',
      icon: 'savedmessages',
      styles: EmoticonsTabStyles.Stickers!
    });

    const recentCategory = this.createLocalCategory({
      id: 'recent',
      title: 'Stickers.Recent',
      icon: 'recent',
      styles: EmoticonsTabStyles.Stickers!
    });
    recentCategory.limit = 20;

    appendClearRecentButton({
      category: recentCategory,
      managers: this.managers,
      titleLangKey: 'ClearRecentStickersAlertTitle',
      descriptionLangKey: 'ClearRecentStickersAlertMessage',
      clear: (managers) => managers.appStickersManager.clearRecentStickers()
    });

    const promises = [
      Promise.all([
        this.managers.apiManager.getLimit('favedStickers'),
        this.managers.appStickersManager.getFavedStickersStickers()
      ]).then(([limit, stickers]) => {
        this.setFavedLimit(limit);
        onCategoryStickers(favedCategory, stickers);
      }),

      this.managers.appStickersManager.getRecentStickersStickers().then((stickers) => {
        onCategoryStickers(recentCategory, stickers);
      }),

      this.managers.appStickersManager.getAllStickers().then((res) => {
        // Each pack reads the panel width. Inserting one between reads forces layout for the next.
        const {sets} = res as MessagesAllStickers.messagesAllStickers;
        const categories = sets.map((set) => this.renderStickerSet(set));
        categories.forEach((category) => this.positionCategory(category, false));
      })
    ];

    Promise.race(promises).finally(() => {
      preloader.remove();
    });

    Promise.all(promises).finally(() => {
      this.mounted = true;
      this.setTyping();

      const favedCategory = this.categories['faved'];
      const recentCategory = this.categories['recent'];
      this.menuOnClickResult.setActive(favedCategory.items.length ? favedCategory : recentCategory);

      this.repositionGroupSet();

      this.listenerSetter.add(rootScope)('stickers_installed', (set) => {
        // * a pack of custom emoji (the emoji tab's) or of masks is not among the stickers
        if(!this.categories[set.id] && getStickerSetType(set) === 'stickers') {
          this.positionCategory(this.renderStickerSet(set), true);
          this.repositionGroupSet();
          // installing the group's own set gives it a category of its own — the group one
          // beside it would be a duplicate
          this.groupSetController?.update();
        }
      });
    });

    this.stickerRenderer = this.createStickerRenderer();
    this.initGroupSet();

    const onStickerUpdated = ({type, document, faved}: BroadcastEvents['sticker_updated']) => {
      const category = this.categories[type === 'faved' ? 'faved' : 'recent'];
      if(category) {
        if(faved) {
          this.unshiftSticker(category, document);
        } else {
          this.deleteSticker(category, document);
        }
      }
    };

    const onStickerUpdatedPostponed = this.postponedEvent(onStickerUpdated);
    this.listenerSetter.add(rootScope)('sticker_updated', (data) => {
      // using a sticker reshuffles the recent row, which must not happen under the cursor —
      // that waits for the panel to hide; faving and removing are the user's own doing right
      // there in the panel, so they land at once
      const postpone = data.type === 'recent' && data.faved;
      (postpone ? onStickerUpdatedPostponed : onStickerUpdated)(data);
    });

    this.listenerSetter.add(rootScope)('stickers_deleted', ({id}) => {
      const category = this.categories[id];
      this.deleteCategory(category);
      // Removing an installed set can reveal the same set again in the group's own section.
      this.groupSetController?.update();
    });

    this.listenerSetter.add(rootScope)('stickers_top', this.postponedEvent((id) => {
      const category = this.categories[id];
      if(category) {
        this.positionCategory(category, true);
        this.emoticonsDropdown.addEventListener('openAfterLayout', () => {
          this.menuOnClickResult.setActiveStatic(category);
        }, {once: true});
      }
    }));

    this.listenerSetter.add(rootScope)('stickers_order', this.postponedEvent(({type, order}) => {
      if(type !== 'stickers') {
        return;
      }

      order.forEach((id) => {
        const category = this.categories[id];
        if(category) {
          this.positionCategory(category, false);
        }
      });
    }));

    // * each list on its own: one held back shows the last of its kind (a sticker un-faved while the panel was open
    // would come back as it hides)
    const onListUpdated = (type: BroadcastEvents['stickers_updated']['type']) => this.postponedLatestEvent((stickers: MyDocument[]) => {
      const category = this.categories[type === 'faved' ? 'faved' : 'recent'];
      if(category) {
        onCategoryStickers(category, stickers);
      }
    });
    const onStickersUpdated = {faved: onListUpdated('faved'), recent: onListUpdated('recent')};

    this.listenerSetter.add(rootScope)('stickers_updated', (data) => {
      const category = this.categories[data.type === 'faved' ? 'faved' : 'recent'];
      const {limit} = category || {};
      const length = limit ? Math.min(limit, data.stickers.length) : data.stickers.length;
      // a shorter list is the user's own removal and shows at once; the same length is the reorder after using one, which waits for the panel to hide
      const shrunk = category && length < category.items.length;
      onStickersUpdated[data.type](data.stickers, !(shrunk || data.reverted));
    });

    this.listenerSetter.add(rootScope)('app_config', () => {
      this.managers.apiManager.getLimit('favedStickers').then((limit) => {
        this.setFavedLimit(limit);
      });
    });

    this.listenerSetter.add(mediaSizes)('resize', this.resizeCategories);

    this.attachHelpers({
      verifyRecent: (target) => !!findUpAsChild(target, this.categories['recent'].elements.items)
    });
  }

  public deleteCategory(category: StickersTabCategory<StickersTabItem>) {
    const ret = super.deleteCategory(category);
    if(ret) {
      this.clearCategoryItems(category);
    }

    return ret;
  }

  private clearCategoryItems(category: StickersTabCategory<StickersTabItem>, noUnmount?: boolean) {
    if(!noUnmount) category.elements.items.replaceChildren();
    category.items.splice(0, Infinity).forEach(({element}) => this.stickerRenderer.unobserveAnimated(element));
  }

  public deleteSticker(category: StickersTabCategory<StickersTabItem>, doc: MyDocument, batch?: boolean) {
    const item = findAndSplice(category.items, (item) => item.document.id === doc.id);
    if(item) {
      item.element.remove();
      this.stickerRenderer.unobserveAnimated(item.element);

      if(!batch) {
        this.onLocalCategoryUpdate(category);
      }
    }
  }

  private static makeStickerItem(
    stickerRenderer: SuperStickerRenderer,
    category: StickersTabCategory<StickersTabItem>,
    document: MyDocument
  ): StickersTabItem {
    const element = stickerRenderer.renderSticker(document, undefined, undefined, category.middlewareHelper.get());
    // Scheduling can outlive the panel, which detaches the cells when their category goes offscreen.
    if(category.local) element.dataset.localStickerCategory = category.id;
    return {element, document};
  }

  public unshiftSticker(category: StickersTabCategory<StickersTabItem>, doc: MyDocument) {
    const item = takeCategoryItem(
      category.items,
      doc,
      (doc) => StickersTab.makeStickerItem(this.stickerRenderer, category, doc)
    );
    category.items.unshift(item);
    category.elements.items.prepend(item.element);
    // the DOM move blanks a transferred placeholder canvas - re-present
    lottieLoader.nudgePresentWithin(item.element);
    this.spliceExceed(category);
  }

  public unshiftRecentSticker(doc: MyDocument) {
    this.managers.appStickersManager.saveRecentSticker(doc.id);
  }

  public deleteRecentSticker(doc: MyDocument) {
    this.managers.appStickersManager.saveRecentSticker(doc.id, true);
  }

  public setTyping = () => {
    if(!this.emoticonsDropdown.isActive() || this.emoticonsDropdown.tab !== this) {
      return;
    }

    // The listener uses the chat behind a story, and the panel can move to another input before 'closed'.
    if(this.emoticonsDropdown.chatInput?.chat.isStandalone) return;
    this.sentTyping = true;
    rootScope.dispatchEventSingle('choosing_sticker', true);
  };

  public onClosed() {
    if(!this.sentTyping) return;
    this.sentTyping = false;
    rootScope.dispatchEventSingle('choosing_sticker', false);
  }

  public onOpened() {
    this.setTyping();
    this.resizeCategories();
  }

  public destroy() {
    this.stickerRenderer?.destroy();
    super.destroy();
  }

  /** `mount` puts the stickers in whether or not the category is observed as visible: a search's results are not observed. */
  public static categoryAppendStickers(
    tab: EmoticonsTabC<any>,
    stickerRenderer: SuperStickerRenderer,
    count: number,
    category: StickersTabCategory<StickersTabItem>,
    promise: MaybePromise<MyDocument[]>,
    mount?: boolean
  ) {
    const {container} = category.elements;

    category.setCategoryItemsHeight(count);
    container.classList.remove('hide');

    return Promise.all([
      promise,
      apiManagerProxy.isPremiumFeaturesHidden()
    ]).then(([documents, isPremiumFeaturesHidden]) => {
      const isVisible = mount || tab.isCategoryVisible(category);

      const elements = documents.map((document) => {
        if(isPremiumFeaturesHidden && getStickerEffectThumb(document)) {
          return;
        }

        const item = StickersTab.makeStickerItem(stickerRenderer, category, document);
        category.items.push(item);
        return item.element;
      }).filter((element): element is HTMLElement => !!element);

      if(isVisible) {
        category.elements.items.append(...elements);
      }
    });
  }

  private renderStickerSet(set: StickerSet.stickerSet) {
    const category = this.createCategory({
      stickerSet: set,
      title: wrapEmojiText(set.title),
      styles: EmoticonsTabStyles.Stickers!
    });
    const {menuTabPadding} = category.elements;

    const promise = this.managers.appStickersManager.getStickerSet(getStickerSetInputById(set));
    StickersTab.categoryAppendStickers(
      this,
      this.stickerRenderer,
      set.count,
      category,
      promise.then((stickerSet) => (stickerSet?.documents || []) as MyDocument[])
    );

    this.renderStickerSetThumb({
      set,
      menuTabPadding,
      middleware: category.middlewareHelper.get()
    });

    return category;
  }
}
