import type {MyDocument} from '@appManagers/appDocsManager';
import {EmoticonsDropdown} from '..';
import cancelEvent from '@helpers/dom/cancelEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import {fastRaf} from '@helpers/schedulers';
import pause from '@helpers/schedulers/pause';
import whenIdle from '@helpers/schedulers/whenIdle';
import {i18n, LangPackKey} from '@lib/langPack';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import {emojiFromCodePoints} from '@vendor/emoji';
import {putPreloader} from '@components/putPreloader';
import {ScrollableX} from '@components/scrollable';
import IS_EMOJI_SUPPORTED from '@environment/emojiSupport';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import Emoji from '@config/emoji';
import fixEmoji from '@lib/richTextProcessor/fixEmoji';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapSingleEmoji from '@lib/richTextProcessor/wrapSingleEmoji';
import {attachClickEvent, simulateClickEvent} from '@helpers/dom/clickEvent';
import {makeMediaSize} from '@helpers/mediaSize';
import {ReadingManagers} from '@lib/managers';
import VisibilityIntersector, {OnVisibilityChangeItem} from '@components/visibilityIntersector';
import mediaSizes from '@helpers/mediaSizes';
import {StickerSet} from '@layer';
import findAndSplice from '@helpers/array/findAndSplice';
import findAndSpliceAll from '@helpers/array/findAndSpliceAll';
import positionElementByIndex from '@helpers/dom/positionElementByIndex';
import showStickersPopup from '@components/popups/stickers';
import {hideToast, toastNew} from '@components/toast';
import safeAssign from '@helpers/object/safeAssign';
import liteMode from '@helpers/liteMode';
import CustomEmojiElement from '@lib/customEmoji/element';
import {CustomEmojiRendererElement} from '@lib/customEmoji/renderer';
import Icon from '@components/icon';
import {NULL_PEER_ID} from '@appManagers/constants';
import anchorCallback from '@helpers/dom/anchorCallback';
import apiManagerProxy from '@lib/apiManagerProxy';
import findUpAsChild from '@helpers/dom/findUpAsChild';
import {onCleanup} from 'solid-js';
import StickersTabCategory, {EmoticonsTabStyles, StickersTabStyles} from '@components/emoticonsDropdown/category';
import Tabs from '@components/tabs';
import EmoticonsTabC from '@components/emoticonsDropdown/tab';
import SuperStickerRenderer from '@components/emoticonsDropdown/tabs/SuperStickerRenderer';
import StickersTab from '@components/emoticonsDropdown/tabs/stickers';
import GroupSetController, {GROUP_SET_CATEGORY_ID, GroupSetState} from '@components/emoticonsDropdown/groupSet';
import {
  createGroupSetHeaderButton,
  getGroupSetTitle,
  isGroupSetHidden,
  openGroupSetTab,
  setGroupSetHidden
} from '@components/emoticonsDropdown/groupSetSection';
import {PAID_REACTION_EMOJI_DOCID} from '@lib/customEmoji/constants';
import {getStickerSetInputById} from '@lib/appManagers/utils/stickers/getStickerSetInput';
import {
  EmojiSkinTone,
  getEmojiSkinTone,
  getEmojiSkinToneVariants
} from '@helpers/emojiSkinTone';
import showEmojiTonePicker from '@components/emoticonsDropdown/emojiTonePicker';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import appendClearRecentButton from '@components/emoticonsDropdown/clearRecentButton';
import forEachReverse from '@helpers/array/forEachReverse';


const loadedURLs: Set<string> = new Set();
// * the fade of an emoji in over its placeholder (base.scss .super-emoji)
const EMOJI_FADE_TIME = 200;

export function appendEmoji(_emoji: AppEmoji, unify = false) {
  if(_emoji.docId) {
    const customEmojiElement = CustomEmojiElement.create(_emoji.docId);
    const spanEmoji = document.createElement('span');
    spanEmoji.classList.add('super-emoji', 'super-emoji-custom');
    spanEmoji.dataset.emoji = _emoji.emoji || '';
    spanEmoji.append(customEmojiElement);
    return spanEmoji;
  }
  // const emoji = details.unified;
  // const emoji = (details.unified as string).split('-')
  // .reduce((prev, curr) => prev + String.fromCodePoint(parseInt(curr, 16)), '');

  let {emoji} = _emoji;
  const spanEmoji = document.createElement('span');
  spanEmoji.classList.add('super-emoji', 'super-emoji-regular');
  spanEmoji.dataset.emoji = emoji;

  let el: DocumentFragment;
  if(unify && !IS_EMOJI_SUPPORTED) {
    el = wrapSingleEmoji(emoji);
  } else {
    emoji = fixEmoji(emoji);
    el = wrapEmojiText(emoji);
  }

  spanEmoji.append(el);

  if(spanEmoji.children.length > 1) {
    const first = spanEmoji.firstElementChild;
    if(first) spanEmoji.replaceChildren(first);
  }

  if(spanEmoji.firstElementChild?.tagName === 'IMG') {
    const image = spanEmoji.firstElementChild as HTMLImageElement;

    const url = image.src;
    if(!loadedURLs.has(url)) {
      image.setAttribute('loading', 'lazy');
      const placeholder = document.createElement('span');
      placeholder.classList.add('emoji-placeholder');

      // * the fade's transition is there for the fade alone - a transition starts from the style the
      // * change itself brings - and the placeholder goes once it has faded: what every tile of the
      // * panel carries is paid each time the panel is hidden
      const fade = liteMode.isAvailable('animations');
      if(fade) {
        image.style.opacity = '0';
        placeholder.style.opacity = '1';
      }

      image.addEventListener('load', () => {
        fastRaf(() => {
          if(fade) {
            image.classList.add('is-fading');
            placeholder.classList.add('is-fading');
            image.style.opacity = '';
            placeholder.style.opacity = '';
          }

          spanEmoji.classList.remove('empty');

          loadedURLs.add(url);

          setTimeout(() => {
            image.classList.remove('is-fading');
            placeholder.remove();
          }, fade ? EMOJI_FADE_TIME + 50 : 0);
        });
      }, {once: true});

      spanEmoji.append(placeholder);
    }
  }

  // spanEmoji = spanEmoji.firstElementChild as HTMLSpanElement;
  // spanEmoji.setAttribute('emoji', emoji);

  return spanEmoji;
}

export function getEmojiFromElement(element: HTMLElement): AppEmoji | undefined {
  const superEmoji = findUpClassName(element, 'super-emoji');
  if(!superEmoji) return;

  const firstElementChild = superEmoji.firstElementChild as HTMLElement;
  if(firstElementChild && firstElementChild.classList.contains('custom-emoji')) {
    return {emoji: firstElementChild.dataset.stickerEmoji || '', docId: firstElementChild.dataset.docId} as const;
  } else {
    if(element.nodeType === element.TEXT_NODE) return {emoji: element.nodeValue || ''};
    if(element.tagName === 'SPAN' && !element.classList.contains('emoji') && element.firstElementChild) {
      element = element.firstElementChild as HTMLElement;
    }

    return {emoji: element.getAttribute('alt') || element.innerText} as const;
  }
}

const EMOJI_RECENT_ID = 'Emoji.Recent';
const CUSTOM_EMOJI_RECENT_ID = '';
type EmojiCategory = [LangPackKey | '', Icon | ''];
const EMOJI_CATEGORIES: EmojiCategory[] = [
  ['Emoji.SmilesAndPeople', 'smile'],
  ['Emoji.AnimalsAndNature', 'animals'],
  ['Emoji.FoodAndDrink', 'eats'],
  ['Emoji.TravelAndPlaces', 'car'],
  ['Emoji.ActivityAndSport', 'sport'],
  ['Emoji.Objects', 'lamp'],
  ['Emoji.Flags', 'flag']
];

let sorted: Map<EmojiCategory, string[]>;
let preparing: Generator<void>;
function* prepare(): Generator<void> {
  const groups = EMOJI_CATEGORIES.map((): string[] => []);
  let count = 0;
  for(const unified in Emoji) {
    const position = '' + Emoji[unified];
    const group = groups[+position[0] - 1];
    if(group) group[+position.slice(1)] = emojiFromCodePoints(unified);
    if(++count % 32 === 0) yield;
  }

  sorted = new Map<EmojiCategory, string[]>([
    [[CUSTOM_EMOJI_RECENT_ID, ''], []],
    [[EMOJI_RECENT_ID, 'recent'], []]
  ]);
  // The positions in the config have gaps; the grid needs the actual count before it has any tiles.
  EMOJI_CATEGORIES.forEach((category, i) => sorted.set(category, groups[i].filter(Boolean)));
}

export function warmEmojiPicker() {
  // An open during idle preparation finishes the same cursor, even if the idle caller stopped early.
  return preparing ??= prepare();
}

export const EMOJI_ELEMENT_SIZE = makeMediaSize(42, 42);
const RECENT_MAX_LENGTH = 32;

type EmojiTabClickItem = {
  element: HTMLElement,
  baseEmoji?: string
} & AppEmoji;
type EmojiTabItem = {
  element: HTMLElement,
  baseEmoji?: string,
  docId?: DocId,
  emoji?: string
};
export type EmojiTabCategory = StickersTabCategory<EmojiTabItem, {renderer: CustomEmojiRendererElement}> & {
  regularEmojis?: string[]
};
export default class EmojiTab extends EmoticonsTabC<EmojiTabCategory, {emojis: AppEmoji[], localStickerSet?: {title: LangPackKey, stickers: MyDocument[]}}> {
  private closeScrollTop: number;
  private menuInnerScroll: ScrollableX;
  private isStandalone?: boolean;
  private noRegularEmoji?: boolean;
  private noSearchGroups?: boolean;
  private mainSets: () => (Promise<DocId[]> | Array<Promise<DocId[]>>);
  // * the second of the main sets is a recent one the user can clear — the reaction picker's: `clear`
  // * forgets it and answers what the category keeps after that
  private clearRecent: {
    titleLangKey: LangPackKey,
    descriptionLangKey: LangPackKey,
    clear: (managers: ReadingManagers) => Promise<DocId[]>
  };
  private additionalSets: () => Promise<StickerSet.stickerSet[]>;
  private additionalLocalStickerSet: () => Promise<{title: LangPackKey, stickers: MyDocument[]}>;
  private onClick: (emoji: EmojiTabClickItem) => void;
  private activeEmoji?: Partial<AppEmoji>;
  private activeElements: EmojiTabItem[];
  // the picks of a picker that holds a few, each with its place among them (from 1): their cells show it, `data-pick`
  private activeDocIds?: Map<DocId, number>;
  // the categories of the search results on screen: they are not in categoriesMap, but are marked as well
  private searchCategories = new Set<EmojiTabCategory>();
  private noPacks: boolean;
  /** The main sets show as soon as they are known, without waiting for the installed packs */
  private packsAfterMainSets?: boolean;
  private noSearch: boolean;
  private preloaderDelay: number;
  private freeCustomEmoji: Set<DocId>;
  private canHaveEmojiTimer?: boolean;
  private onReady: () => void;
  private stickerRenderer: SuperStickerRenderer;
  private showLocks: boolean;
  private nativeEmojiFadeReady: boolean;
  private canUsePremiumEmojiAlways?: boolean;
  /** The installed packs load even where Premium is not offered: custom emoji are not the user's Premium here
   * (a channel's reactions, which its boosts allow) */
  private packsWithoutPremium?: boolean;
  private emojiVariants: {[emoji: string]: EmojiSkinTone};
  private groupSetController: GroupSetController;
  private groupSetHidden: boolean;
  /** The grid's sizes, for the height a category keeps while its emoji are out of sight: a host's CSS may set others */
  private styles: StickersTabStyles;
  public initPromise: Promise<void>;

  constructor(options: {
    managers: ReadingManagers,
    isStandalone?: boolean,
    noRegularEmoji?: boolean,
    noSearchGroups?: boolean,
    mainSets?: EmojiTab['mainSets'],
    clearRecent?: EmojiTab['clearRecent'],
    additionalSets?: EmojiTab['additionalSets'],
    additionalLocalStickerSet?: EmojiTab['additionalLocalStickerSet'],
    onClick?: EmojiTab['onClick'],
    noPacks?: EmojiTab['noPacks'],
    packsAfterMainSets?: EmojiTab['packsAfterMainSets'],
    noSearch?: EmojiTab['noSearch'],
    mediaPeekClass?: EmojiTab['mediaPeekClass'],
    preloaderDelay?: EmojiTab['preloaderDelay'],
    freeCustomEmoji?: EmojiTab['freeCustomEmoji'],
    canHaveEmojiTimer?: EmojiTab['canHaveEmojiTimer'],
    onReady?: EmojiTab['onReady'],
    searchFetcher?: EmojiTab['searchFetcher'],
    groupFetcher?: EmojiTab['groupFetcher'],
    /** Leaves out of what the default search and the categories find the emoji that cannot be picked here. With `noRegularEmoji` they are the standard ones */
    emojiFilter?: (emoji: AppEmoji) => boolean,
    canUsePremiumEmojiAlways?: boolean,
    packsWithoutPremium?: EmojiTab['packsWithoutPremium'],
    showLocks?: boolean,
    styles?: EmojiTab['styles']
  }) {
    const emojiFilter = options.emojiFilter ?? (options.noRegularEmoji ? ({docId}: AppEmoji) => !!docId : undefined);
    const filterEmojis = (emojis: AppEmoji[]) => emojiFilter ? emojis.filter(emojiFilter) : emojis;

    super({
      managers: options.managers,
      noMenu: options.noPacks,
      mediaPeekClass: options.mediaPeekClass,
      searchFetcher: options.noSearch ? undefined : async(value) => {
        if(!value) return {emojis: []};

        if(options.searchFetcher) {
          return options.searchFetcher(value);
        }

        const emojis = await this.managers.appEmojiManager.prepareAndSearchEmojis({q: value, limit: Infinity, minChars: 1, addCustom: true});
        return {emojis: filterEmojis(emojis)};
      },
      groupFetcher: options.noSearchGroups ? undefined : options.groupFetcher ? options.groupFetcher : async(group) => {
        if(group?._ !== 'emojiGroup') return {emojis: []};

        if(options.groupFetcher) {
          return options.groupFetcher(group);
        }

        const emojiList = await this.managers.appEmojiManager.searchCustomEmoji(group.emoticons.join(''));

        const emojis: AppEmoji[] = [
          ...emojiList.document_id.map((docId) => ({docId, emoji: ''})),
          ...group.emoticons.map((emoji) => ({emoji}))
        ];

        return {emojis: filterEmojis(emojis)};
      },
      processSearchResult: async({data, searching, grouping}) => {
        const emojis = data?.emojis;
        const localStickerSet = data?.localStickerSet;
        if(!emojis || (!searching && !grouping)) {
          return;
        }

        if(!emojis.length && !localStickerSet) {
          const span = i18n('NoEmojiFound');
          span.classList.add('emoticons-not-found');
          return span;
        }

        const container = this.categoriesContainer.cloneNode(false) as HTMLElement;
        const category = this.createCategory({styles: this.styles});
        this.createEmojiRendererForCategory(category);
        for(const emoji of emojis) {
          this.addEmojiToCategory({
            category: category,
            emoji,
            batch: true
          });
        }
        category.setCategoryItemsHeight(emojis.length);
        category.elements.container.style.paddingTop = '.5rem';
        category.elements.container.classList.remove('hide');
        this._onCategoryVisibility(category, true);

        const renderedCategories: EmojiTabCategory[] = [category];
        this.searchCategories.add(category);
        if(localStickerSet) {
          const category = this.renderLocalStickerSet(localStickerSet);
          renderedCategories.push(category);
        }

        container.append(...renderedCategories.map((category) => category.elements.container));

        onCleanup(() => {
          this.searchCategories.delete(category);
          renderedCategories.forEach((category) => {
            category.middlewareHelper.destroy();
          });
        });

        return container;
      },
      searchNoLoader: true,
      searchPlaceholder: 'SearchEmoji',
      searchType: 'emoji'
    });

    safeAssign(this, options);
    this.styles ??= EmoticonsTabStyles.Emoji!;
    this.container.classList.add('emoji-padding');
    this.content.id = 'content-emoji';
    this.activeElements = [];
    this.freeCustomEmoji ??= new Set();
    this.emojiVariants = {};
  }

  private fillRegular(category: EmojiTabCategory, deadline?: IdleDeadline) {
    const emojis = category.regularEmojis;
    if(!emojis) return;
    const end = deadline ? performance.now() + 3 : 0;
    while(category.items.length < emojis.length) {
      if(deadline && (deadline.timeRemaining() < 1 || performance.now() >= end)) return;
      this.addEmojiToCategory({category, emoji: {emoji: emojis[category.items.length]}, batch: true});
    }
    category.regularEmojis = undefined;
  }

  public _onCategoryVisibility(category: EmojiTabCategory, visible: boolean) {
    // console.log(target, visible, category);
    // if(category.local) return;

    const renderer = category.elements.renderer;
    const newChildren: HTMLElement[] = [];
    if(renderer) {
      newChildren.push(renderer);
      const customEmojis: Parameters<CustomEmojiRendererElement['add']>[0]['addCustomEmojis'] = new Map();
      if(visible) {
        newChildren.push(...category.items.map(({docId, element}) => {
          if(!docId) {
            return element;
          }

          // return element;

          // if(element.firstElementChild) {
          //   return element;
          // }

          const customEmojiElement = element.firstElementChild as CustomEmojiElement;
          customEmojiElement.clear(false);
          // const customEmojiElement = CustomEmojiElement.create(document.id);
          customEmojis.set(customEmojiElement.docId, new Set([customEmojiElement]));
          // element.append(customEmojiElement);
          return element;
        }));

        renderer.add({
          addCustomEmojis: customEmojis
        });
      } else {
        renderer.clearCanvas();
        renderer.middlewareHelper.clean();
      }
    } else if(visible) {
      if(category.regularEmojis) this.fillRegular(category);
      newChildren.push(...category.items.map(({element}) => element));
    }

    // if(visible)
    category.elements.items.replaceChildren(...newChildren);

    if(visible && this.nativeEmojiFadeReady) {
      this.fadeInNativeEmojis(newChildren);
    }

    if(renderer && !visible) {
      const customEmojis: Parameters<CustomEmojiRendererElement['add']>[0]['addCustomEmojis'] = new Map();
      category.items.forEach(({docId, element}) => {
        if(!docId) {
          return;
        }

        const customEmojiElement = element.firstElementChild as CustomEmojiElement;
        customEmojiElement.clear();
        customEmojis.set(customEmojiElement.docId, new Set([customEmojiElement]));
      });

      /* const promise =  */renderer.add({
        addCustomEmojis: customEmojis,
        onlyThumb: true
      });
      // promise.then(() => {
      //   customEmojis.forEach((elements) => {
      //     elements.forEach((element) => {
      //       if(!element.innerHTML) {
      //         console.log('no thumb', element);
      //         // debugger;
      //       }
      //     });
      //   });

      //   const set = customEmojis.get('5766933926429854499');
      //   console.log(`wrapped ${customEmojis.size} thumbs`, set && set.values().next().value.innerHTML);
      // });
    }

    // if(!visible) {
    //   const customEmojis: Parameters<CustomEmojiRendererElement['add']>[0] = {};
    //   category.items.forEach((item) => {
    //     const {element, document} = item;
    //     if(!element.firstElementChild) {
    //       return;
    //     }

    //     const customEmojiElement = CustomEmojiElement.create(document.id);
    //     customEmojis[customEmojiElement.docId] = new Set([customEmojiElement]);
    //     element.firstElementChild.replaceWith(customEmojiElement);
    //   });

    //   renderer.add(customEmojis, EmoticonsDropdown.lazyLoadQueue);
    // }
  }

  private onCategoryVisibility = ({target, visible}: Pick<OnVisibilityChangeItem, 'target' | 'visible'>) => {
    const category = this.categoriesMap.get(target);
    // the set's documents resolve asynchronously, so this can fire for a category that was
    // already deleted — leaving a chat drops the group's pack that way
    if(!category) {
      return;
    }

    this._onCategoryVisibility(category, visible);
  };

  private fadeInNativeEmojis(parents: HTMLElement[]) {
    const natives: HTMLElement[] = [];
    for(const parent of parents) {
      const child = parent.firstElementChild as HTMLElement | null;
      if(child?.classList.contains('emoji-native')) {
        natives.push(child);
      }
    }
    if(!natives.length) return;
    natives.forEach((el) => { el.style.opacity = '0'; });
    fastRaf(() => natives.forEach((el) => { el.style.opacity = ''; }));
  }

  public destroy() {
    super.destroy();
    this.menuInnerScroll?.destroy();
  }

  public init() {
    if(this.inited) {
      return this.initPromise;
    }

    this.inited = true;
    const managers = bindManagersToSession(this.managers);
    super.init();

    const intersectionOptions: IntersectionObserverInit = {
      root: this.isStandalone ? this.content : this.emoticonsDropdown.getElement()
    };

    this.categoriesIntersector = new VisibilityIntersector(this.onCategoryVisibility, intersectionOptions);

    if(this.menu) this.menuOnClickResult = EmoticonsDropdown.menuOnClick(
      this,
      this.menu,
      this.scrollable,
      this.menuScroll,
      undefined,
      this.listenerSetter
    );

    const preloader = putPreloader(this.content, true);

    let innerScrollWrapper: HTMLElement | undefined;

    if(!this.isStandalone && this.menu) {
      const x = this.menuInnerScroll = new ScrollableX(undefined);
      innerScrollWrapper = Tabs.MenuInner({scroll: x.container}) as HTMLElement;
    }

    let preparedMap: typeof sorted;
    if(!this.noRegularEmoji) {
      const warmup = warmEmojiPicker();
      while(!warmup.next().done) {}
      preparedMap = sorted;
    } else {
      preparedMap = new Map([
        [[CUSTOM_EMOJI_RECENT_ID, 'recent'], []]
      ]);

      if(this.menu) {
        preparedMap.set([EMOJI_RECENT_ID, ''], []);
      }
    }

    preparedMap.forEach((emojis, [titleLangPackKey, icon]) => {
      const category = this.createLocalCategory({
        id: titleLangPackKey,
        title: titleLangPackKey,
        icon: icon || undefined,
        noMenuTab: !icon,
        styles: this.styles
      });
      category.elements.container.classList.remove('hide');

      if(emojis.length) category.regularEmojis = emojis;
    });

    const mainSetsResult = this.mainSets?.();
    const packsPromise = !this.noPacks && Promise.resolve(!this.packsWithoutPremium && apiManagerProxy.isPremiumFeaturesHidden()).then((isPremiumPurchaseHidden) => {
      return isPremiumPurchaseHidden ? undefined : managers.appEmojiManager.getCustomEmojis().catch((): undefined => undefined);
    });
    const middleware = this.middlewareHelper.get();
    let cancelFill: VoidFunction | undefined;
    const promise = Promise.all([
      !this.preloaderDelay ? undefined : pause(this.preloaderDelay),
      !this.noRegularEmoji && managers.appEmojiManager.getRecentEmojis('native'),
      !this.isStandalone && managers.appEmojiManager.getRecentEmojis('custom'),
      !this.packsAfterMainSets && packsPromise,
      mainSetsResult && Promise.all(Array.isArray(mainSetsResult) ? mainSetsResult : [mainSetsResult]),
      this.additionalSets?.(),
      this.additionalLocalStickerSet?.(),
      !this.noRegularEmoji && managers.appEmojiManager.getEmojiVariants().then((variants) => {
        this.emojiVariants = variants || {};
        const first = this.categories[EMOJI_CATEGORIES[0][0]];
        if(!this.preloaderDelay || !first?.regularEmojis) return;
        const win = this.content.ownerDocument.defaultView;
        if(!win) return;
        const fill = (deadline?: IdleDeadline) => {
          if(!deadline || !first.regularEmojis || win.document.hidden || !this.content.isConnected) return;
          this.fillRegular(first, deadline);
          if(first.regularEmojis) cancelFill = whenIdle(fill, {win});
        };
        if(typeof(win.requestIdleCallback) === 'function') cancelFill = whenIdle(fill, {win});
      })
    ]).then(([_, recent, recentCustom, sets, mainSets, additionalSets, additionalLocalStickerSet]) => {
      cancelFill?.();
      preloader.remove();
      if(!middleware()) return;

      // Native emojis (IS_EMOJI_SUPPORTED === true) have no load event, so without
      // staging they pop in the moment IntersectionObserver inserts them into the
      // DOM. Flip the gate now so that `_onCategoryVisibility` starts applying a
      // JS-driven opacity transition for subsequent insertions, and retroactively
      // fade any category that's already been mounted and populated.
      if(IS_EMOJI_SUPPORTED && liteMode.isAvailable('animations')) {
        this.nativeEmojiFadeReady = true;
        for(const category of this.categoriesMap.values()) {
          if(this.isCategoryVisible(category)) {
            this.fadeInNativeEmojis(Array.from(category.elements.items.children) as HTMLElement[]);
          }
        }
      }

      const docIdsToCustomEmoji = (docIds: DocId[]): AppEmoji[] => {
        return docIds.map((docId) => {
          return {emoji: '', docId};
        });
      };

      let recentEmojis: AppEmoji[] | undefined, recentCustomEmojis: AppEmoji[] | undefined;
      if(mainSets) {
        recentCustomEmojis = docIdsToCustomEmoji(mainSets[0]);
        if(mainSets[1]) recentEmojis = docIdsToCustomEmoji(mainSets[1]);
      }

      if(!recentEmojis && recent) {
        recentEmojis = recent.map((emoji) => ({emoji}));
      }

      if(!recentCustomEmojis && recentCustom) {
        recentCustomEmojis = docIdsToCustomEmoji(recentCustom);
      }

      const recentCategory = this.categories[EMOJI_RECENT_ID];
      const recentCustomCategory = this.categories[CUSTOM_EMOJI_RECENT_ID];

      if(!this.noRegularEmoji) {
        if(recentCategory) {
          recentCategory.limit = RECENT_MAX_LENGTH;
          if(recent) recent.splice(RECENT_MAX_LENGTH, recent.length - RECENT_MAX_LENGTH);
        }
        if(recentCustomCategory) {
          recentCustomCategory.limit = RECENT_MAX_LENGTH;
          if(recentCustom) recentCustom.splice(RECENT_MAX_LENGTH, recentCustom.length - RECENT_MAX_LENGTH);
        }
      }

      if(recentCategory) {
        this.createEmojiRendererForCategory(recentCategory);
        if(recentEmojis?.length) for(const emoji of recentEmojis) {
          this.addEmojiToCategory({
            category: recentCategory,
            emoji,
            batch: true
          });
        }

        if(this.clearRecent && mainSets?.[1] && recentCategory.elements.title) {
          const {clear, titleLangKey, descriptionLangKey} = this.clearRecent;
          appendClearRecentButton({
            category: recentCategory,
            managers,
            titleLangKey,
            descriptionLangKey,
            clear: (managers) => clear(managers).then((docIds) => this.keepCategoryEmojis(recentCategory, docIds))
          });
        }
      }

      if(recentCustomCategory) {
        this.createEmojiRendererForCategory(recentCustomCategory);
        if(recentCustomEmojis?.length) for(const emoji of recentCustomEmojis) {
          this.addEmojiToCategory({
            category: recentCustomCategory,
            emoji,
            batch: true
          });
        }
        recentCustomCategory.elements.container.style.paddingTop = '.5rem';
        if(this.noMenu) {
          recentCustomCategory.elements.container.style.paddingBottom = '.5rem';
        }
      }

      const reserveHeight = (emojis: string[], category: EmojiTabCategory, width: number) => {
        const count = emojis.length || category.items.length;
        category.setCategoryItemsHeight(count, width);
        return count;
      };

      const {width} = recentCustomCategory.getContainerSize();
      preparedMap.forEach((emojis, [id]) => {
        const category = this.categories[id];
        this.toggleLocalCategory(category, !!reserveHeight(emojis, category, width));

        if(id !== EMOJI_RECENT_ID && id !== CUSTOM_EMOJI_RECENT_ID) {
          category.menuScroll = this.menuInnerScroll;
          this.menuInnerScroll?.append(category.elements.menuTab);
        }
      });

      // Set up before the panel was ever in the page (an emoji suggestion asks what can be used): without the
      // heights, every category comes into view at once on the first open and fills all its tiles.
      if(width <= 0 && !this.isStandalone) {
        this.listenerSetter.add(this.emoticonsDropdown)('openAfterLayout', () => {
          const {width} = recentCustomCategory.getContainerSize();
          preparedMap.forEach((emojis, [id]) => reserveHeight(emojis, this.categories[id], width));
        }, {once: true});
      }

      if(recentCategory && innerScrollWrapper && recentCategory.elements.menuTab) {
        recentCategory.elements.menuTab.after(innerScrollWrapper);
      }

      const allSets: StickerSet.stickerSet[] = [
        ...(sets ? sets.sets : []),
        ...(additionalSets || [])
      ];
      allSets.forEach((set) => {
        this.renderEmojiSet(set);
      });

      if(additionalLocalStickerSet) {
        const category = this.renderLocalStickerSet(additionalLocalStickerSet);
        this.categoriesContainer.append(category.elements.container);
      }

      this.continueInit();

      if(this.packsAfterMainSets && packsPromise) {
        packsPromise.then((packs) => {
          if(!middleware()) return;
          packs?.sets.forEach((set) => this.renderEmojiSet(set));
        });
      }
    });

    attachClickEvent(this.content, this.onContentClick, {listenerSetter: this.listenerSetter});

    const recentCategory = this.categories[EMOJI_RECENT_ID];
    const recentCustomCategory = this.categories[CUSTOM_EMOJI_RECENT_ID];
    this.attachHelpers({
      getTextColor: this.textColor,
      verifyRecent: (target) => !!(findUpAsChild(target, recentCustomCategory.elements.items) || findUpAsChild(target, recentCategory.elements.items)),
      canHaveEmojiTimer: this.canHaveEmojiTimer,
      onContextMenu: this.onContextMenu
    });

    return this.initPromise = promise;
  }

  /** Leaves only the custom emoji of `docIds` in a local category: what a cleared recent one keeps */
  private keepCategoryEmojis(category: EmojiTabCategory, docIds: DocId[]) {
    const keep = new Set(docIds);
    forEachReverse(category.items, (item, idx) => {
      if(!item.docId || !keep.has(item.docId)) {
        category.items.splice(idx, 1);
        item.element.remove();
      }
    });

    this.onLocalCategoryUpdate(category);
    // * the canvas renderer draws what it was handed: it is handed what is left, as on scrolling back in
    if(category.items.length && this.isCategoryVisible(category)) {
      this._onCategoryVisibility(category, false);
      this._onCategoryVisibility(category, true);
    }
  }

  private renderLocalStickerSet(localStickerSet: {title: LangPackKey, stickers: MyDocument[]}) {
    this.stickerRenderer ??= this.createStickerRenderer();
    const category = this.createLocalCategory({
      title: localStickerSet.title,
      styles: EmoticonsTabStyles.Stickers!,
      noMenuTab: true
    });

    StickersTab.categoryAppendStickers(
      this,
      this.stickerRenderer,
      localStickerSet.stickers.length,
      category as any,
      localStickerSet.stickers
    ).then(() => {
      StickersTab._onCategoryVisibility(category, true);
    });

    category.elements.container.style.paddingBottom = (EmoticonsTabStyles.Stickers!.padding / 2) + 'px';
    return category;
  }

  private continueInit() {
    this.listenerSetter.add(rootScope)('premium_toggle', () => {
      this.toggleCustomCategory();
    });

    this.listenerSetter.add(rootScope)('stickers_top', this.postponedEvent((id) => {
      const category = this.categories[id];
      if(!category) {
        return;
      }

      this.positionCategory(category, true);

      this.listenerSetter.add(this.emoticonsDropdown)('openAfterLayout', () => {
        this.menuOnClickResult.setActiveStatic(category);
      }, {once: true});
    }));

    const toggleRenderers = (ignore: boolean) => {
      for(const id in this.categories) {
        const category = this.categories[id];
        const renderer = category.elements.renderer;
        if(renderer) {
          renderer.ignoreSettingDimensions = ignore;
          if(!ignore) {
            renderer.setDimensionsFromRect(undefined, true);
          }
        }
      }
    };

    !this.isStandalone && this.listenerSetter.add(this.emoticonsDropdown)('opened', () => {
      toggleRenderers(false);
    });

    !this.isStandalone && this.listenerSetter.add(this.emoticonsDropdown)('close', () => {
      toggleRenderers(true);
    });

    this.initGroupSet();

    this.listenerSetter.add(rootScope)('stickers_installed', (set) => {
      if(!this.categories[set.id] && set.pFlags.emojis) {
        this.renderEmojiSet(set, true);
        this.repositionGroupSet();
        // installing the group's own pack gives it a category of its own — the group one
        // beside it would be a duplicate
        this.groupSetController?.update();
      }
    });

    this.listenerSetter.add(rootScope)('stickers_deleted', (set) => {
      const category = this.categories[set.id];
      if(this.deleteCategory(category)) {
        const {renderer} = category.elements;
        if(renderer) {
          renderer.middlewareHelper.clean();
        }
      }

      // uninstalling may turn a deduped group pack into one worth showing on its own
      this.groupSetController?.update();
    });

    this.listenerSetter.add(rootScope)('emoji_variant', ({baseEmoji, tone}) => {
      this.applyEmojiVariant(baseEmoji, tone);
    });

    const onEmojiRecent = ({emoji, deleted}: BroadcastEvents['emoji_recent']) => {
      const category = this.categories[emoji.docId ? CUSTOM_EMOJI_RECENT_ID : EMOJI_RECENT_ID];
      if(!category) {
        return;
      }

      const toneVariants = !emoji.docId && getEmojiSkinToneVariants(emoji.emoji);
      const verify: (item: EmojiTabItem) => boolean = emoji.docId ?
        (item) => item.docId === emoji.docId :
        toneVariants ?
          (item) => item.baseEmoji === toneVariants.baseEmoji :
          (item) => item.emoji === emoji.emoji;
      const found = findAndSplice(category.items, verify);
      if(deleted) {
        // a use of this emoji may be waiting in the queue for the panel to hide — deleting it
        // now must not let that put it back
        findAndSpliceAll(this.postponedEvents, (event) => {
          if(event.cb !== onEmojiRecent) {
            return false;
          }

          const other = (event.args[0] as BroadcastEvents['emoji_recent']).emoji;
          return emoji.docId ? other.docId === emoji.docId : other.emoji === emoji.emoji;
        });

        if(!found) {
          return;
        }

        found.element.remove();
        if(this.isCategoryVisible(category)) {
          this.onLocalCategoryUpdate(category);
        }
      } else if(found) {
        category.items.unshift(found);
        if(this.isCategoryVisible(category)) {
          const {renderer} = category.elements;
          positionElementByIndex(found.element, category.elements.items, renderer ? 1 : 0, -1);
          renderer?.forceRender();
        }
      } else {
        this.addEmojiToCategory({
          category,
          emoji,
          batch: false,
          prepend: true
        });
      }

      if(this.closeScrollTop === 0) {
        this.menuOnClickResult.setActive(emoji.docId ? this.categories[EMOJI_RECENT_ID] : category);
      }
    };

    const onEmojiRecentPostponed = this.postponedEvent(onEmojiRecent);
    !this.noRegularEmoji && this.listenerSetter.add(rootScope)('emoji_recent', (data) => {
      // using an emoji reshuffles the recent row, so it waits for the panel to hide — the panel
      // stays open while typing; deleting one is the user's own doing right there in it and
      // lands at once
      (data.deleted ? onEmojiRecent : onEmojiRecentPostponed)(data);
    });

    this.toggleCustomCategory();

    this.menuOnClickResult?.setActive([
      this.categories[EMOJI_RECENT_ID],
      this.categories[CUSTOM_EMOJI_RECENT_ID]
    ].find((category) => !!category.elements.menuTab));

    this.onReady?.();
  }

  private get peerId() {
    return (this.emoticonsDropdown ? this.emoticonsDropdown.chatInput?.chat?.peerId : NULL_PEER_ID) ?? NULL_PEER_ID;
  }

  public getCustomCategory() {
    return this.categories[CUSTOM_EMOJI_RECENT_ID];
  }

  public toggleCustomCategory() {
    const category = this.categories[CUSTOM_EMOJI_RECENT_ID];
    const hasPremium = rootScope.premium || this.peerId === rootScope.myId || !!this.mainSets;
    const canSeeCustomCategory = hasPremium || this.isStandalone;
    super.toggleLocalCategory(category, !!category.items.length && canSeeCustomCategory);
    this.content.classList.toggle('has-premium', hasPremium);
  }

  protected toggleLocalCategory(category: EmojiTabCategory, visible: boolean) {
    if(category.id === CUSTOM_EMOJI_RECENT_ID) {
      this.toggleCustomCategory();
      return;
    }

    super.toggleLocalCategory(category, visible);
  }

  private initGroupSet() {
    this.groupSetController = new GroupSetController({
      managers: this.managers,
      listenerSetter: this.listenerSetter,
      isEmoji: true,
      getPeerId: () => this.peerId,
      isHidden: (chatId, set) => isGroupSetHidden(chatId, set, true),
      isInstalled: (set) => !!this.categories[set.id],
      render: (state) => this.renderGroupSet(state),
      remove: () => {
        const category = this.categories[GROUP_SET_CATEGORY_ID];
        if(this.deleteCategory(category)) {
          category.elements.renderer?.middlewareHelper.clean();
        }
      }
    });

    if(!this.isStandalone) {
      this.listenerSetter.add(this.emoticonsDropdown)('opened', () => this.groupSetController.update());
      // the tab is built on the first open, after that open's event already fired
      this.groupSetController.update();
    }
  }

  public onPeerChanged() {
    if(!this.groupSetController) {
      return;
    }

    this.groupSetController.clear();
    // an open dropdown has to swap the pack right away; a closed one resolves on its next open
    if(this.emoticonsDropdown?.isActive()) {
      this.groupSetController.update();
    }
  }

  /**
   * Reuses the menu tab's own click: it already handles making the category active and
   * scrolling the panel to it, including the bookkeeping that keeps the scroll spy quiet.
   */
  private scrollToGroupSet() {
    const menuTab = this.categories[GROUP_SET_CATEGORY_ID]?.elements.menuTab;
    if(menuTab) {
      simulateClickEvent(menuTab);
    }
  }

  /**
   * A collapsed section belongs below every other pack, but packs keep arriving — the initial
   * load and later installs both append — so its place has to be reclaimed afterwards.
   */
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
    const category = set ?
      this.renderEmojiSet(set, !hidden, true) :
      this.createCategory({
        id: GROUP_SET_CATEGORY_ID,
        title: getGroupSetTitle(undefined, true),
        styles: this.styles
      });

    if(!set) {
      // nothing configured yet: an empty section whose only job is to lead an admin to setup
      this.positionCategory(category, true);
      category.elements.container.classList.remove('hide');
      category.elements.menuTab.append(Icon('smile'));
    }

    category.elements.title.append(createGroupSetHeaderButton({
      canEdit,
      hidden,
      isEmoji: true,
      onClick: () => {
        if(!chatId) {
          return;
        }

        if(canEdit) {
          openGroupSetTab(chatId, true);
          return;
        }

        if(!set) {
          return;
        }

        setGroupSetHidden(chatId, set, true, !hidden);
        this.groupSetController.update().then(() => {
          // bringing it back should show it, not just move it up the list
          if(hidden) this.scrollToGroupSet();
        });
      }
    }));
  }

  /**
   * `isGroupSet` marks the pack the open group offers to its members: everyone there may
   * use it, Premium or not, so it carries neither the lock badge nor the click gate, and it
   * is filed under a synthetic id so it never fights the user's own copy for the slot.
   */
  protected renderEmojiSet(set: StickerSet.stickerSet, prepend?: boolean, isGroupSet?: boolean) {
    const category = this.createCategory({
      stickerSet: set,
      id: isGroupSet ? GROUP_SET_CATEGORY_ID : undefined,
      title: wrapEmojiText(set.title),
      styles: this.styles
    });
    this.positionCategory(category, prepend);
    const {container, menuTabPadding} = category.elements;
    category.elements.items.classList.add('not-local');
    if(!isGroupSet) {
      category.elements.container.classList.add('is-premium-set');
      category.elements.title.prepend(Icon('premium_lock', 'category-title-lock'));
    }

    this.createEmojiRendererForCategory(category);

    category.setCategoryItemsHeight(set.count);
    container.classList.remove('hide');

    const middleware = category.middlewareHelper.get();
    const promise = this.managers.appStickersManager.getStickerSet(getStickerSetInputById(set));
    promise.then((stickerSet) => {
      if(!middleware() || !stickerSet) {
        return;
      }

      const {documents} = stickerSet;
      if(isGroupSet) {
        // must be marked free before the items render, or they'd come out locked
        documents.forEach((document) => this.freeCustomEmoji.add(document.id));
      }

      documents.forEach((document) => {
        this.addEmojiToCategory({
          category,
          emoji: {docId: document.id, emoji: (document as MyDocument).stickerEmojiRaw || ''},
          batch: true
        });
      });

      // if(this.isCategoryVisible(category)) {
      //   category.elements.items.append(...category.items.map(({element}) => element));
      // }

      this.onCategoryVisibility({target: category.elements.container, visible: this.isCategoryVisible(category)});
    });

    this.renderStickerSetThumb({
      set,
      menuTabPadding,
      middleware,
      textColor: this.textColor
    });

    return category;
  }

  private createEmojiRendererForCategory(category: EmojiTabCategory) {
    const middleware = category.middlewareHelper.get();
    const renderer = CustomEmojiRendererElement.create({
      animationGroup: this.animationGroup,
      customEmojiSize: mediaSizes.active.esgCustomEmoji,
      textColor: this.textColor,
      middleware
    });

    category.elements.renderer = renderer;
    category.elements.items.append(renderer);
  }

  private updateEmojiItemTone(item: EmojiTabItem, tone: EmojiSkinTone) {
    const toneVariants = item.baseEmoji && getEmojiSkinToneVariants(item.baseEmoji);
    if(!toneVariants) {
      return;
    }

    const emoji = toneVariants.variants[tone];
    if(item.emoji === emoji) {
      return;
    }

    item.emoji = emoji;
    item.element.dataset.emoji = emoji;
    item.element.setAttribute('aria-label', emoji);
    const renderedEmoji = appendEmoji({emoji});
    item.element.replaceChildren(...Array.from(renderedEmoji.childNodes));
  }

  private applyEmojiVariant(baseEmoji: string, tone: EmojiSkinTone) {
    this.emojiVariants[baseEmoji] = tone;
    for(const category of [...this.categoriesMap.values(), ...this.searchCategories]) {
      category.items.forEach((item) => {
        if(item.baseEmoji === baseEmoji) {
          this.updateEmojiItemTone(item, tone);
        }
      });
    }
  }

  private onContextMenu = (event: MouseEvent | TouchEvent) => {
    const target = findUpClassName(event.target, 'super-emoji');
    const emoji = target && getEmojiFromElement(target.firstElementChild as HTMLElement);
    if(!emoji || emoji.docId) {
      return;
    }

    const toneVariants = getEmojiSkinToneVariants(emoji.emoji);
    if(!toneVariants) {
      return;
    }

    const {baseEmoji, variants} = toneVariants;
    const picker = showEmojiTonePicker({
      event,
      variants,
      selectedTone: this.emojiVariants[baseEmoji] ?? getEmojiSkinTone(emoji.emoji),
      renderEmoji: (emoji) => appendEmoji({emoji}),
      onSelect: (tone) => {
        this.applyEmojiVariant(baseEmoji, tone);
        this.managers.appEmojiManager.saveEmojiVariant(baseEmoji, tone);
        // * the tone is chosen for this emoji to be inserted, as in tdesktop and on Android
        this.pickEmoji({emoji: variants[tone]}, target.firstElementChild as HTMLElement);
      }
    });
    this.emoticonsDropdown?.setIgnoreMouseOut('tooltip', true);
    return {
      cleanup: () => {
        picker.cleanup();
        this.emoticonsDropdown?.setIgnoreMouseOut('tooltip', false);
      },
      onMenuOpen: picker.show
    };
  };

  public addEmojiToCategory(options: {
    category: EmojiTabCategory,
    emoji?: AppEmoji,
    element?: HTMLElement,
    batch?: boolean,
    prepend?: boolean,
    active?: boolean
  }) {
    const {category, batch, prepend} = options;
    let {emoji} = options;
    let element = options.element;
    let baseEmoji: string | undefined;
    if(emoji && !emoji.docId) {
      const toneVariants = getEmojiSkinToneVariants(emoji.emoji);
      if(toneVariants) {
        baseEmoji = toneVariants.baseEmoji;
        const tone = this.emojiVariants[baseEmoji] ?? getEmojiSkinTone(emoji.emoji);
        emoji = {
          ...emoji,
          emoji: toneVariants.variants[tone]
        };
      }
    }

    if(element) {
      const spanEmoji = document.createElement('span');
      spanEmoji.classList.add('super-emoji');
      spanEmoji.append(element);
      element = spanEmoji;
    } else if(emoji) {
      element = appendEmoji(emoji/* .replace(/[\ufe0f\u2640\u2642\u2695]/g, '') *//* , false */);

      if(this.showLocks && !this.canUseEmoji(emoji, category)) {
        element.append(Icon('premium_lock', 'premium-sticker-lock'));
      }
    } else {
      return;
    }

    const item: typeof category['items'][0] = {
      ...(emoji || {emoji: undefined}),
      baseEmoji,
      element
    };

    if(
      options.active || (item.docId && this.activeDocIds?.has(item.docId)) || (
        this.activeEmoji && (
          item.docId ?
            this.activeEmoji.docId === item.docId :
            this.activeEmoji.emoji === item.emoji
        )
      )
    ) {
      this.activeEmoji === emoji;
      this.activeElements.push(item);
      element.classList.add('active');
      if(item.docId && this.activeDocIds?.has(item.docId)) element.dataset.pick = '' + this.activeDocIds.get(item.docId);
    }

    category.items[prepend ? 'unshift' : 'push'](item);
    if(!batch && !this.spliceExceed(category)) {
      this.onLocalCategoryUpdate(category);
    }
  }

  // private addEmojisToCategory(category: EmojiTabCategory, emojis: string[], prepend?: boolean) {
  //   emojis.forEach((emoji) => {
  //     this.addEmojiToCategory(category, emoji, true, prepend);
  //   });

  //   this.onLocalCategoryUpdate(category);
  // }

  public canUseEmoji(emoji: AppEmoji, category?: EmojiTabCategory, showToast?: boolean) {
    if(emoji.docId === PAID_REACTION_EMOJI_DOCID) return true
    if(
      emoji.docId &&
      !rootScope.premium && (
        this.isStandalone && category ? category.id !== CUSTOM_EMOJI_RECENT_ID : this.peerId !== rootScope.myId
      ) && !this.freeCustomEmoji.has(emoji.docId) &&
      !this.canUsePremiumEmojiAlways
    ) {
      if(showToast) {
        const a = anchorCallback(() => {
          hideToast();
          hotReloadGuard.appImManager.openPremiumBot();
        });
        toastNew({
          langPackKey: 'CustomEmoji.PremiumAlert',
          langPackArguments: [a]
        });
      }

      return false;
    }

    return true;
  }

  private onContentClick = (e: MouseEvent) => {
    const {target} = e;
    const container = findUpClassName(target, 'emoji-category');
    if(!container) {
      return;
    }

    cancelEvent(e);
    const category = this.categoriesMap.get(container);
    if(!category) { // possibly sticker
      const sticker = findUpClassName(target, 'super-sticker');
      if(sticker) {
        this.onClick?.({
          emoji: '',
          docId: sticker.dataset.docId,
          element: sticker
        });
        return;
      }
    }

    if(findUpClassName(target, 'category-title')) {
      if(!category || category.local || !category.set) {
        return;
      }

      showStickersPopup(
        getStickerSetInputById(category.set),
        true,
        this.emoticonsDropdown.chatInput
      );
      return;
    }

    const emoji = getEmojiFromElement(target as HTMLElement);
    // Where locks are shown the opener answers a locked pick itself, as it does a sticker's above.
    if(!emoji || (!this.showLocks && !this.canUseEmoji(emoji, category, true))) {
      return;
    }

    this.pickEmoji(emoji, findUpClassName(target, 'super-emoji').firstElementChild as HTMLElement);
  };

  private pickEmoji(emoji: AppEmoji, element: HTMLElement) {
    if(this.onClick) {
      this.onClick({...emoji, element});
    } else {
      this.emoticonsDropdown.chatInput.onEmojiSelected(emoji, false);
    }

    if(IS_TOUCH_SUPPORTED) {
      blurActiveElement();
    }
  }

  public setActive(emoji: Partial<AppEmoji>) {
    if(
      emoji === this.activeEmoji ||
      emoji?.docId ? emoji.docId === this.activeEmoji?.docId : emoji?.emoji === this.activeEmoji?.emoji
    ) {
      return;
    }

    this.activeEmoji = emoji;
    this.markActive((item) => emoji.docId ? item.docId === emoji.docId : item.emoji === emoji.emoji);
  }

  /**
   * Marks several custom emoji at once, for a picker that holds a few picks, in their order: each cell carries its
   * place (`data-pick`). The single `setActive` is left alone.
   */
  public setActiveDocIds(docIds: Iterable<DocId>) {
    const activeDocIds = this.activeDocIds = new Map([...docIds].map((docId, index) => [docId, index + 1]));
    this.markActive(
      (item) => !!item.docId && activeDocIds.has(item.docId),
      (item) => {
        if(item.docId) item.element.dataset.pick = '' + activeDocIds.get(item.docId);
      }
    );
  }

  /** The items `isActive` picks are marked, and no others; `mark` adds what else a mark carries */
  private markActive(isActive: (item: EmojiTabItem) => boolean, mark?: (item: EmojiTabItem) => void) {
    this.activeElements.forEach((item) => {
      item.element.classList.remove('active');
      delete item.element.dataset.pick;
    });

    this.activeElements.length = 0;

    const markCategory = (category: EmojiTabCategory) => {
      category.items.forEach((item) => {
        if(isActive(item)) {
          item.element.classList.add('active');
          mark?.(item);
          this.activeElements.push(item);
        }
      });
    };

    this.categoriesMap.forEach(markCategory);
    this.searchCategories.forEach(markCategory);
  }

  public onClose() {
    this.closeScrollTop = this.scrollable.scrollPosition;
  }
}
