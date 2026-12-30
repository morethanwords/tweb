import I18n, {LangPackKey} from '@lib/langPack';
import type LazyLoadQueueIntersector from '@components/lazyLoadQueueIntersector';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import rootScope from '@lib/rootScope';
import animationIntersector, {AnimationItemGroup} from '@components/animationIntersector';
import {horizontalMenu} from '@components/horizontalMenu';
import LazyLoadQueue from '@components/lazyLoadQueue';
import Scrollable, {ScrollableX} from '@components/scrollable';
import StickyIntersector from '@components/stickyIntersector';
import EmojiTab, {EmojiTabCategory, getEmojiFromElement} from '@components/emoticonsDropdown/tabs/emoji';
import GifsTab from '@components/emoticonsDropdown/tabs/gifs';
import StickersTab from '@components/emoticonsDropdown/tabs/stickers';
import {MOUNT_CLASS_TO} from '@config/debug';
import {hotEffect, hotHost, hotListen, hotReload} from '@helpers/hotModule';
import findUpClassName from '@helpers/dom/findUpClassName';
import findUpTag from '@helpers/dom/findUpTag';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import getOffsetTopIn from '@helpers/dom/getOffsetTopIn';
import whichChild from '@helpers/dom/whichChild';
import cancelEvent from '@helpers/dom/cancelEvent';
import DropdownHover from '@helpers/dropdownHover';
import {IS_APPLE_MOBILE} from '@environment/userAgent';
import {ReadingManagers} from '@lib/managers';
import {attachClickEvent, simulateClickEvent} from '@helpers/dom/clickEvent';
import overlayCounter from '@helpers/overlayCounter';
import {getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import noop from '@helpers/noop';
import liteMode from '@helpers/liteMode';
import Modes from '@config/modes';
import {KEYBOARD_DURATION} from '@components/chat/keyboardTiming';
import {FocusDirection, ScrollOptions} from '@helpers/fastSmoothScroll';
import BezierEasing from '@vendor/bezierEasing';
import RichInputHandler from '@helpers/dom/richInputHandler';
import {getCaretPosF} from '@helpers/dom/getCaretPosNew';
import ListenerSetter from '@helpers/listenerSetter';
import {ChatRights} from '@appManagers/appChatsManager';
import {toastNew} from '@components/toast';
import type ChatInput from '@components/chat/input';
import {POSTING_NOT_ALLOWED_MAP} from '@components/chat/postingNotAllowedMap';
import safeAssign from '@helpers/object/safeAssign';
import Tabs from '@components/tabs';
import StickersTabCategory from '@components/emoticonsDropdown/category';
import {Middleware} from '@helpers/middleware';
import {Accessor, createSignal, Setter} from 'solid-js';
import {getChatInputEditor} from '@components/chat/inputEditor/registry';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {EMOJI_TEXT_COLOR, EMOTICONSSTICKERGROUP} from '@components/emoticonsDropdown/constants';


export interface EmoticonsTab {
  content: HTMLElement;
  scrollable: Scrollable;
  menuScroll?: ScrollableX;
  tabId: number;
  init: () => void;
  onOpen?: () => void;
  onOpened?: () => void;
  onClose?: () => void;
  onClosed?: () => void;
  onPeerChanged?: () => void;
}

export interface EmoticonsTabConstructable<T extends EmoticonsTab = any> {
  new(...args: any[]): T;
}

const easing = BezierEasing(0.42, 0.0, 0.58, 1.0);
const scrollOptions: Partial<ScrollOptions> = {
  forceDuration: 150,
  transitionFunction: easing,
  maxDistance: 150
};
const renderEmojiDropdownElement = (): HTMLDivElement => {
  const div = document.createElement('div');
  div.innerHTML =
    `<div class="emoji-dropdown" style="display: none;">
      <div class="emoji-container">
        <div class="tabs-container"></div>
      </div>
    </div>`;
  const a: [string, Icon, number, LangPackKey][] = [
    ['search justify-self-start', 'search', -1, 'Search'],
    ['emoji', 'smile', 0, 'Emoji'],
    ['stickers', 'stickers_face', 1, 'AccDescr.Stickers'],
    ['gifs', 'gifs', 2, 'AccDescr.Gifs'],
    ['delete justify-self-end', 'deleteleft', -1, 'AccDescr.DeleteLastCharacter']
  ];
  const d = div.firstElementChild as HTMLDivElement;
  d.append(Tabs.Menu({
    class: 'emoji-tabs emoticons-menu no-stripe',
    children: a.map(([className, icon, tabId, ariaLabel]) => Tabs.MenuIconTab({
      icon,
      class: `emoji-tabs-${className}`,
      tab: tabId,
      label: I18n.format(ariaLabel, true)
    }))
  }) as HTMLElement);
  return d;
}


export class EmoticonsDropdown extends DropdownHover {
  public lazyLoadQueue = new LazyLoadQueue(1);

  private container: HTMLElement;
  private tabsEl: HTMLElement;
  private tabId = -1;

  private tabs: {[id: number]: EmoticonsTab};

  private searchButton: HTMLElement;
  private deleteBtn: HTMLElement;

  private selectTab: ReturnType<typeof horizontalMenu>;

  private savedRange?: Range;
  private tabsToRender: EmoticonsTab[] = [];
  private managers: ReadingManagers;

  private rights: {[action in ChatRights]?: boolean};

  private listenerSetter: ListenerSetter;

  private _chatInput: ChatInput | undefined;
  public textColor: Accessor<string>;
  private _setTextColor: Setter<string>;

  public isStandalone: boolean;

  public animationGroup: AnimationItemGroup;

  private destroyed: boolean;
  private isSendingMedia = false;

  protected getCloseDelay(delay: number) {
    return this.element.classList.contains('is-under') && liteMode.isAvailable('motion') ? KEYBOARD_DURATION : delay;
  }

  constructor(options: {
    customParentElement?: HTMLElement | (() => HTMLElement),
    getOpenPosition?: () => DOMRectEditable,
    tabsToRender?: EmoticonsTab[],
    customOnSelect?: (emoji: {element: HTMLElement} & AppEmoji) => void,
    animationGroup?: AnimationItemGroup,
    suppressOutClick?: boolean
  } = {}) {
    super({
      element: renderEmojiDropdownElement(),
      ignoreOutClickClassName: 'input-message-input'
    });
    safeAssign(this, options);

    [this.textColor, this._setTextColor] = createSignal(EMOJI_TEXT_COLOR);
    // a tab loads its search categories before the first opening, in the colour of its dropdown
    options.tabsToRender?.forEach((tab) => (tab as EmojiTab).emoticonsDropdown = this);

    this.listenerSetter = new ListenerSetter();
    this.isStandalone = !!options?.tabsToRender;
    this.element.classList.toggle('is-standalone', this.isStandalone);
    this.animationGroup = options.animationGroup || EMOTICONSSTICKERGROUP;

    this.rights = {
      send_gifs: this.isStandalone || undefined,
      send_stickers: this.isStandalone || undefined
    };

    this.addEventListener('open', async() => {
      this.element.inert = false;
      if(IS_TOUCH_SUPPORTED) {
        if(blurActiveElement()) {
        }
      }

      if(options.getOpenPosition) {
        const rect = options.getOpenPosition();
        this.element.style.setProperty('--top', rect.top + 'px');
        this.element.style.setProperty('--left', rect.left + 'px');
      }

      if(options.customParentElement) {
        const c = options.customParentElement;
        const parent = typeof(c) === 'function' ? c() : c;
        parent.append(this.element);
      } else if(this.element.parentElement !== this.chatInput.chatInput) {
        this.chatInput.chatInput.append(this.element);
      }

      this.savedRange = this.getGoodRange();

      this.lazyLoadQueue.lock();
      animationIntersector.lockIntersectionGroup(this.animationGroup);

      const tab = this.tab;
      tab.onOpen?.();
    });

    this.addEventListener('opened', () => {
      animationIntersector.unlockIntersectionGroup(this.animationGroup);
      this.lazyLoadQueue.unlockAndRefresh();

      const tab = this.tab;
      tab.onOpened?.();
    });

    this.addEventListener('openAfterLayout', () => {
      if(options.getOpenPosition) {
        this.element.style.setProperty('--width', this.element.offsetWidth + 'px');
      }
    });

    this.addEventListener('close', () => {
      if(Modes.a11y) this.element.inert = true;
      this.lazyLoadQueue.lock();

      animationIntersector.lockIntersectionGroup(this.animationGroup);
      animationIntersector.checkAnimations(true, this.animationGroup);

      const tab = this.tab;
      tab.onClose?.();
    });

    this.addEventListener('closed', () => {
      animationIntersector.unlockIntersectionGroup(this.animationGroup);
      this.lazyLoadQueue.unlock();
      this.lazyLoadQueue.refresh();

      this.savedRange = undefined;

      const tab = this.tab;
      tab.onClosed?.();
    });
  }

  public canUseEmoji(emoji: AppEmoji, showToast?: boolean) {
    this.init?.();
    return this.getTab(EmojiTab).canUseEmoji(emoji, undefined, showToast);
  }

  public get tab() {
    return this.tabs[this.tabId];
  }

  public get chatInput(): ChatInput {
    return this._chatInput || hotReloadGuard.appImManager.chat.input;
  }

  public set chatInput(chatInput: ChatInput | undefined) {
    const changed = this._chatInput !== chatInput;
    this._chatInput = chatInput;
    if(changed && this.chatInput !== undefined) {
      this.checkRights();
    }
  }

  public get intersectionOptions(): IntersectionObserverInit {
    return {root: this.getElement()};
  }

  public setTextColor(textColor: string = EMOJI_TEXT_COLOR) {
    this._setTextColor(textColor);
  }

  public getTab<T extends EmoticonsTab>(instance: EmoticonsTabConstructable<T>) {
    return this.tabsToRender.find((tab) => tab instanceof instance) as T;
  }

  public init?() {
    this.managers = rootScope.managers;

    if(!this.tabsToRender.length) {
      this.tabsToRender = [
        new EmojiTab({managers: this.managers, preloaderDelay: 200}),
        new StickersTab(this.managers),
        new GifsTab({managers: this.managers})
      ];
    }

    this.tabs = {};
    this.tabsToRender.forEach((tab, idx) => {
      (tab as EmojiTab).emoticonsDropdown = this;
      tab.tabId = idx;
      this.tabs[idx] = tab;
    });

    this.container = this.element.querySelector('.emoji-container .tabs-container') as HTMLDivElement;
    this.container.prepend(...this.tabsToRender.map((tab) => (tab as EmojiTab).container));
    this.tabsEl = this.element.querySelector('.emoji-tabs') as HTMLUListElement;

    this.selectTab = horizontalMenu(this.tabsEl, this.container, this.onSelectTabClick, () => {
      const {tab} = this;
      tab.init?.();
      animationIntersector.checkAnimations(false, this.animationGroup);
    });

    this.searchButton = this.element.querySelector('.emoji-tabs-search')!;
    this.listenerSetter.add(this.searchButton)('click', async() => {
      const {appSidebarRight, tabs: {AppStickersTab, AppGifsTab}} = hotReloadGuard;
      const SearchTab = this.tabId === this.getTab(StickersTab)?.tabId ? AppStickersTab : AppGifsTab;
      if(!(appSidebarRight.getHistory().slice(-1)[0] instanceof SearchTab)) {
        // * shown with no tab in it yet, the column would open the profile first, and Back would lead there
        await appSidebarRight.createTab(SearchTab).open();
      }
      // * the column is hidden along with the tabs in it
      appSidebarRight.toggleSidebar(true);
    });

    this.deleteBtn = this.element.querySelector('.emoji-tabs-delete')!;
    attachClickEvent(this.deleteBtn, (e) => {
      cancelEvent(e);
      const input = this.chatInput.messageInput;
      const editor = getChatInputEditor(input);
      if(editor) {
        editor.deleteBackward();
        return;
      }

      let range = RichInputHandler.getInstance().getSavedRange(input);
      if(!range) {
        if(!input.lastChild) {
          return;
        }
        range = input.ownerDocument.createRange();
        range.setStartAfter(input.lastChild);
      }

      const newRange = range.cloneRange();
      if(range.collapsed) {
        const {node, offset} = getCaretPosF(input, range.endContainer, range.endOffset);
        let newStartNode: Node | null;
        if(offset) {
          newStartNode = node;
        } else {
          newStartNode = node.previousSibling;
          if(!newStartNode) {
            return;
          }

          while(newStartNode.nodeType === newStartNode.TEXT_NODE && !newStartNode.nodeValue && (newStartNode = newStartNode.previousSibling)) {

          }

          if(!newStartNode) {
            return;
          }

          if(newStartNode.nodeType === newStartNode.ELEMENT_NODE && !(newStartNode as HTMLElement).isContentEditable) {
            return;
          }
        }

        if(newStartNode.nodeType === newStartNode.ELEMENT_NODE && (newStartNode as any).tagName === 'IMG') {
          newRange.selectNode(newStartNode);
        } else {
          const textContent = newStartNode.textContent || '';
          const text = [...textContent];
          let t: string;
          if(offset) {
            let length = 0;
            t = text.find((text) => (length += text.length, length >= offset)) || '';
          } else {
            t = text.pop() || '';
          }

          const newOffset = offset ? offset - t.length : textContent.length - t.length;
          newRange.setStart(newStartNode, newOffset);
        }
      }

      newRange.deleteContents();

      this.chatInput.messageInputField.simulateInputEvent();
    }, {listenerSetter: this.listenerSetter});

    const HIDE_EMOJI_TAB = IS_APPLE_MOBILE && false;

    const INIT_TAB_ID = (HIDE_EMOJI_TAB ? this.getTab(StickersTab) : this.getTab(EmojiTab))?.tabId ?? this.tabsToRender[0]?.tabId ?? 0;

    if(HIDE_EMOJI_TAB) {
      (this.tabsEl.children[1] as HTMLElement).classList.add('hide');
    }

    simulateClickEvent(this.tabsEl.children[INIT_TAB_ID + 1] as HTMLElement);
    if(this.tabsToRender.length <= 1) {
      this.tabsEl.classList.add('hide');
    }
    this.tabs[INIT_TAB_ID].init?.();

    if(!IS_TOUCH_SUPPORTED) {
      let lastMouseMoveEvent: MouseEvent | undefined, mouseMoveTarget: HTMLElement | undefined;
      const onMouseMove = (e: MouseEvent) => {
        lastMouseMoveEvent = e;
      };
      this.listenerSetter.add(overlayCounter)('change', (isActive) => {
        if(isActive) {
          if(!mouseMoveTarget) {
            // bind to the active window's body (PiP-aware) and keep the reference, so the matching remove hits the same element
            mouseMoveTarget = getOverlayRoot();
            this.listenerSetter.add(mouseMoveTarget)('mousemove', onMouseMove);
          }
        } else if(mouseMoveTarget) {
          this.listenerSetter.removeManual(mouseMoveTarget, 'mousemove', onMouseMove);
          mouseMoveTarget = undefined;
          if(lastMouseMoveEvent) {
            this.onMouseOut(lastMouseMoveEvent);
          }
        }
      });
    }

    const onPeerChanging = () => {
      if(this._chatInput || this.isStandalone) {
        return;
      }

      this.toggle(false);
    };

    const onPeerChanged = () => {
      // tabs track per-chat content (the group's own sticker set), so they are told
      // about the switch even when the dropdown itself is pinned to one chat input
      this.tabsToRender.forEach((tab) => tab.onPeerChanged?.());

      if(this._chatInput || this.isStandalone) {
        return;
      }

      this.checkRights();
    };

    this.listenerSetter.add(hotReloadGuard.appImManager)('peer_changing', onPeerChanging);
    this.listenerSetter.add(hotReloadGuard.appImManager)('peer_changed', onPeerChanged);
    onPeerChanged();

    const ret = super.init?.();
    this.init = undefined;
    return ret;
  }

  public getElement() {
    return this.element;
  }

  public scrollTo(tab: EmoticonsTab, element: HTMLElement) {
    tab.scrollable.scrollIntoViewNew({
      element: element as HTMLElement,
      axis: 'y',
      position: 'start',
      getElementPosition: tab.scrollable.container === element ? () => -element.scrollTop : undefined,
      ...scrollOptions
    });
  }

  private onSelectTabClick = (id: number) => {
    if(this.tabId === id) {
      const {tab} = this;
      this.scrollTo(tab, tab.scrollable.container as HTMLElement);
      return;
    }

    const rights: {[tabId: number]: ChatRights} = {
      ...(this.getTab(StickersTab) && {[this.getTab(StickersTab).tabId]: 'send_stickers'}),
      ...(this.getTab(GifsTab) && {[this.getTab(GifsTab).tabId]: 'send_gifs'})
    };

    const action = rights[id];
    if(action && !this.rights[action]) {
      const langPackKey = POSTING_NOT_ALLOWED_MAP[action];
      if(langPackKey) {
        toastNew({langPackKey});
      }
      return false;
    }

    animationIntersector.checkAnimations(true, this.animationGroup);

    this.tabId = id;
    this.searchButton.classList.toggle('hide', this.tabId === this.getTab(EmojiTab)?.tabId);
    this.deleteBtn.classList.toggle('hide', this.tabId !== this.getTab(EmojiTab)?.tabId);
  };

  private checkRights = async() => {
    this.managers ??= rootScope.managers;
    const {peerId, threadId} = this.chatInput.chat;

    const actions = Object.keys(this.rights) as ChatRights[];

    const rights = await Promise.all(actions.map((action) => {
      return this.managers.appMessagesManager.canSendToPeer(peerId, threadId, action);
    }));

    actions.forEach((action, idx) => {
      this.rights[action] = rights[idx];
    });

    if(this.init) {
      return;
    }

    const emojiTab = this.getTab(EmojiTab);
    const active = this.tabsEl.querySelector('.active');
    if(active && whichChild(active) !== (emojiTab?.tabId + 1) && (!this.rights['send_stickers'] || !this.rights['send_gifs'])) {
      this.selectTab(emojiTab.tabId, false);
    }

    emojiTab?.toggleCustomCategory();
  };

  public static menuOnClick = (
    emoticons: EmojiTab | StickersTab,
    menu: HTMLElement,
    scrollable: Scrollable,
    menuScroll?: ScrollableX,
    prevTab?: StickersTabCategory<any>,
    listenerSetter?: ListenerSetter
  ) => {
    let jumpedTo = -1;

    const scrollToTab = (tab: StickersTabCategory<any>, f?: boolean) => {
      const m = tab.menuScroll || menuScroll;
      if(m) {
        m.scrollIntoViewNew({
          element: tab.elements.menuTab,
          position: 'center',
          axis: 'x',
          getElementPosition: f ? ({elementPosition}) => {
            return elementPosition - 106;
          } : undefined,
          ...scrollOptions
        });
      }
    };

    const setActive = (tab: typeof prevTab, scroll = true) => {
      if(!tab || tab === prevTab) {
        return false;
      }

      let f = false;
      if(prevTab) {
        prevTab.elements.menuTab.classList.remove('active');
        if(prevTab.menuScroll && prevTab.menuScroll !== tab.menuScroll) {
          f = true;
          prevTab.menuScroll.container.parentElement?.classList.remove('active');
          prevTab.menuScroll.scrollIntoViewNew({
            element: prevTab.menuScroll.firstElementChild as HTMLElement,
            forceDirection: scroll ? undefined : FocusDirection.Static,
            position: 'center',
            axis: 'x',
            ...scrollOptions
          });
        }
      }

      tab.elements.menuTab.classList.add('active');

      if(tab.menuScroll) {
        const parentElement = tab.menuScroll.container.parentElement;
        if(parentElement) {
          parentElement.classList.add('active');
          scroll && menuScroll?.scrollIntoViewNew({
            element: parentElement,
            position: 'center',
            axis: 'x',
            ...scrollOptions
          });
        }
      }

      if(prevTab) {
        scrollToTab(tab, f);
      }

      prevTab = tab;

      return true;
    };

    const setActiveStatic = (tab: typeof prevTab) => {
      if(!tab || prevTab?.local) {
        return;
      }

      const {container} = tab.elements;
      scrollable.scrollPosition = container.previousElementSibling ? getOffsetTopIn(container, scrollable.container) + 1 : 0;
      const s = emoticons.menuScroll.container;
      const e = tab.elements.menuTab;
      s.scrollLeft = e.offsetLeft - s.clientWidth / 2 + e.offsetWidth / 2;
      setActive(tab, false);
    };

    let scrollingToContent = false;
    const stickyIntersector = new StickyIntersector(scrollable.container, (stuck, target, entry) => {
      if(scrollingToContent) {
        return;
      }

      if(jumpedTo !== -1 && Math.abs(jumpedTo - scrollable.scrollPosition) <= 1) {
        return;
      } else {
        jumpedTo = -1;
      }

      const tab = emoticons.getCategoryByContainer(target);
      if(!tab?.elements.menuTab) {
        return;
      }

      // The first section's exit notification can arrive after the next header has stuck.
      if(!stuck && (!entry.isIntersecting || tab.menuScroll || whichChild(target))) {
        return;
      }

      setActive(tab);
    });

    attachClickEvent(menu, (e) => {
      cancelEvent(e);
      let target = findUpClassName(e.target as HTMLElement, 'menu-horizontal-div-item');
      if(!target) {
        target = findUpClassName(e.target as HTMLElement, 'menu-horizontal-inner');
        if(!target || target.classList.contains('active')) {
          return;
        }

        const firstChild = target.firstElementChild?.firstElementChild as HTMLElement | null | undefined;
        if(!firstChild) {
          return;
        }

        target = firstChild;
      }

      const which = whichChild(target);

      const tab = emoticons.getCategoryByMenuTab(target);
      if(!tab) {
        return;
      }

      if(setActive(tab)) {
      }

      let offsetTop = 0, additionalOffset = 0;
      if(which > 0 || tab.menuScroll) {
        const element = tab.elements.container;
        additionalOffset = 1;
        offsetTop = getOffsetTopIn(element, scrollable.container) + additionalOffset;
      }

      jumpedTo = offsetTop;

      scrollingToContent = true;
      scrollable.scrollIntoViewNew({
        element: offsetTop ? tab.elements.container : scrollable.firstElementChild as HTMLElement,
        position: 'start',
        axis: 'y',
        getElementPosition: offsetTop ? ({elementPosition}) => elementPosition + additionalOffset : undefined,
        startCallback: () => {
          if(emoticons instanceof EmojiTab && !emoticons.isCategoryVisible(tab as EmojiTabCategory)) {
            emoticons._onCategoryVisibility(tab as EmojiTabCategory, true);
          }
        },
        ...scrollOptions
      }).finally(() => {
        setActive(tab);
        scrollingToContent = false;
      });
    }, {listenerSetter});

    const a = scrollable.onAdditionalScroll ? scrollable.onAdditionalScroll.bind(scrollable) : noop;
    scrollable.onAdditionalScroll = () => {
      emoticons.content.parentElement?.classList.toggle('no-border-top',
        scrollable.scrollPosition <= 0 ||
        emoticons.container.classList.contains('is-searching')
      );
      a();
    };

    emoticons.content.parentElement?.classList.add('no-border-top');

    return {stickyIntersector, setActive, setActiveStatic};
  };

  public onMediaClick = async(e: {target: EventTarget | Element | null}, clearDraft = false, silent?: boolean, ignoreNoPremium?: boolean) => {
    if(!e.target) return false;
    const target = findUpTag(e.target as HTMLElement, 'DIV');
    if(!target) return false;

    const docId = target.dataset.docId;
    if(!docId) return false;

    // the second click of a double click comes while the first one's media is being sent, or the panel is fading out
    const isInPanel = !!this.element?.contains(target);
    if(isInPanel && (this.isSendingMedia || !this.isActive())) return false;

    try {
      this.isSendingMedia ||= isInPanel;
      return await this.sendDocId({document: docId, clearDraft, silent, target, ignoreNoPremium});
    } finally {
      if(isInPanel) this.isSendingMedia = false;
    }
  };

  public async sendDocId(options: Parameters<ChatInput['sendMessageWithDocument']>[0]) {
    if(await this.chatInput.sendMessageWithDocument(options)) {
      if(emoticonsDropdown.container) {
        emoticonsDropdown.forceClose = true;
        emoticonsDropdown.toggle(false);
      }

      return true;
    } else {
      console.warn('got no doc by id:', document);
      return false;
    }
  }

  public addLazyLoadQueueRepeat(lazyLoadQueue: LazyLoadQueueIntersector, processInvisibleDiv: (div: HTMLElement) => void, middleware: Middleware) {
    const listenerSetter = new ListenerSetter();
    listenerSetter.add(this)('close', () => {
      lazyLoadQueue.lock();
    });

    listenerSetter.add(this)('closed', () => {
      const divs = lazyLoadQueue.intersector.getVisible();

      for(const div of divs) {
        processInvisibleDiv(div);
      }

      lazyLoadQueue.intersector.clearVisible();
    });

    listenerSetter.add(this)('opened', () => {
      lazyLoadQueue.unlockAndRefresh();
    });

    middleware.onClean(() => {
      listenerSetter.removeAll();
    });
  }

  public getSavedRange() {
    return this.getGoodRange() || this.savedRange;
  }

  private getGoodRange() {
    const sel = getAppWindow().getSelection();
    if(sel?.rangeCount && getAppWindow().document.activeElement === this.chatInput?.messageInput) {
      return sel.getRangeAt(0);
    }
  }

  public destroy() {
    if(this.destroyed) {
      return;
    }

    this.destroyed = true;
    this.cleanup();
    this.listenerSetter.removeAll();
    this.tabsToRender.forEach((tab) => (tab as EmojiTab).destroy?.());
    this.element.remove();
  }

  /** gone once it has hidden itself (`closed`): taken away as it starts hiding, it would vanish in a frame */
  public hideAndDestroy() {
    if(!this.isDisplayed()) {
      this.destroy();
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      this.element.inert = true;
      this.addEventListener('closed', () => {
        this.destroy();
        resolve();
      }, {once: true});
      this.toggle(false);
    });
  }
}

// one panel per account the tab shows; the export is a live binding, so an account switch swaps the instance for every importer
const shown = {dropdown: createShown(), bindings: import.meta.hot && new Set<(dropdown: EmoticonsDropdown) => void>()};
let emoticonsDropdown = shown.dropdown;
MOUNT_CLASS_TO.emoticonsDropdown = emoticonsDropdown;

// a hot update gives the module a binding of its own, and the importers stay with theirs
if(import.meta.hot) hotEffect(import.meta.hot, () => {
  shown.bindings!.add((dropdown) => emoticonsDropdown = dropdown);
  return () => {};
});

function createShown() {
  const dropdown = new EmoticonsDropdown();
  // its tabs are put together once: made anew, it opens as it was, in the chat that is opened again with its button
  if(import.meta.hot) hotHost(import.meta.hot, dropdown.getElement(), {whole: true, rerender: async() => {
    const {appImManager} = hotReloadGuard;
    if(dropdown['_chatInput']) {
      hotReload('/src/components/emoticonsDropdown/index.ts', 'it is of another field than the chat\'s');
      return;
    }

    const isOpen = dropdown.isActive(), tabId = dropdown['tabId'];
    // by the button, not by the pointer over it: the next press of the button is to close it
    const isPressed = IS_TOUCH_SUPPORTED || dropdown['ignoreMouseOut'].has('click');
    void dropdown.toggle(false);
    replaceShown();
    await appImManager.reopenChat(appImManager.chat);
    if(!isOpen) return;
    const {dropdown: next} = shown;
    const opened = new Promise<void>((resolve) => next.addEventListener('openAfterLayout', () => resolve(), {once: true}));
    if(isPressed) simulateClickEvent(appImManager.chat.input.btnToggleEmoticons);
    else void next.toggle(true);
    await opened;
    // the rights to the other tabs are not known before
    await next['checkRights']();
    if(tabId > 0) next['selectTab'](tabId, false);
  }});
  return dropdown;
}

function replaceShown() {
  shown.dropdown.destroy();
  emoticonsDropdown = shown.dropdown = createShown();
  if(import.meta.hot) shown.bindings!.forEach((bind) => bind(shown.dropdown));
  MOUNT_CLASS_TO.emoticonsDropdown = emoticonsDropdown;
}

hotListen(import.meta.hot, rootScope, 'account_switched', () => {
  if(!emoticonsDropdown.init) replaceShown();
});

export {emoticonsDropdown as default};

if(import.meta.hot) import.meta.hot.accept();
