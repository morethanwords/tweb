import {Component, createRoot} from 'solid-js';
import rootScope, {BroadcastEvents} from '@lib/rootScope';
import AppSearchSuper, {isCounterDrivenMediaTab, isMediaTabShown, SearchSuperMediaCounters, SearchSuperMediaTab, SearchSuperMediaType, SearchSuperType} from '@components/appSearchSuper';
import {getSharedMediaFilters, getSharedMediaInputFilter, SharedMediaFilters} from '@components/sharedMediaFilters';
import TransitionSlider from '@components/transition';
import Button from '@components/button';
import ButtonIcon from '@components/buttonIcon';
import I18n, {LangPackKey, i18n} from '@lib/langPack';
import ButtonCorner from '@components/buttonCorner';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import lastItem from '@helpers/array/lastItem';
import {getPeerProfileTitleKey, renderPeerProfile} from '@components/peerProfile';
import {Message, MessagesFilter} from '@layer';
import getMessageThreadId from '@appManagers/utils/messages/getMessageThreadId';
import liteMode from '@helpers/liteMode';
import addChatUsers from '@components/addChatUsers';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import ButtonMenuToggle, {createButtonMenuVisibility} from '@components/buttonMenuToggle';
import {useIsFrozen} from '@stores/appState';
import {profileStarGiftsButtonMenu} from '@components/stargifts/profileList';
import {profileStoriesButtonMenu} from '@components/stories/profileList';
import namedPromises from '@helpers/namedPromises';
import hasRights from '@lib/appManagers/utils/chats/hasRights';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import CheckboxField from '@components/checkboxField';
import shake from '@helpers/dom/shake';
import {useSuperTab} from '@components/solidJsTabs/superTabProvider';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import type AppSharedMediaTab from '@components/sidebarRight/tabs/sharedMediaTab';
import searchMembersButton from '@components/sidebarRight/tabs/searchMembersButton';
import createContextMenu from '@helpers/dom/createContextMenu';
import findUpClassName from '@helpers/dom/findUpClassName';
import {toastNew} from '@components/toast';
import {
  canSetMainProfileTabForMediaType,
  getMediaTypeForProfileTab,
  getProfileTabForMediaType,
  isMessageOfSharedMediaTab
} from '@components/sharedMediaProfileTab';
import type {AppEditBotTab, AppEditChatTab, AppEditContactTab, AppEditTopicTab} from '@components/solidJsTabs/tabs';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {hotListen} from '@helpers/hotModule';
import safeReplaceObject from '@helpers/object/safeReplaceObject';
import findAndSpliceAll from '@helpers/array/findAndSpliceAll';

type SharedMediaHistoryStorage = Partial<{
  [type in SearchSuperType]: {mid: number, peerId: PeerId}[]
}>;

const historiesStorage: {
  [peerId: PeerId]: {
    [threadId: string]: SharedMediaHistoryStorage
  }
} = {};

// the messages they name are gone with the worker, or are another account's: a list read on from its end would skip them
hotListen(import.meta.hot, rootScope, 'account_switched', () => {
  safeReplaceObject(historiesStorage, {});
});

// a cleared history comes without the ids of its messages. Emptied in place: a person's Saved list is one array with that of Saved Messages
hotListen(import.meta.hot, rootScope, 'dialog_flush', ({peerId}) => {
  for(const historyStorage of Object.values(historiesStorage[peerId] ?? {})) {
    for(const history of Object.values(historyStorage)) {
      findAndSpliceAll(history, (item) => item.peerId === peerId);
    }
  }
});

const MEDIA_COUNTER_LANG_KEYS: {[key in keyof SearchSuperMediaCounters]: LangPackKey} = {
  photos: 'Photos',
  videos: 'Videos'
};

const SharedMedia: Component = () => {
  const [tab] = useSuperTab<typeof AppSharedMediaTab>();
  const {HotReloadGuard, apiManagerProxy, appImManager} = useHotReloadGuard();
  let hideButtonMenu = false;
  let updateButtonMenuVisibility = () => {};

  const getHistoryStorage = (peerId: PeerId, threadId?: number) => {
    return (historiesStorage[peerId] ??= {})[threadId ?? 'undefined'] ??= {};
  };

  const setQuery = () => {
    const {peerId, threadId} = tab;
    const historyStorage = getHistoryStorage(peerId, threadId);
    historyStorage.inputMessagesFilterEmpty = getHistoryStorage(rootScope.myId, peerId).inputMessagesFilterEmpty ??= [];

    tab.searchSuper.setQuery({
      peerId,
      threadId,
      historyStorage
    });
  };

  const cleanupHTML = async() => {
    const isAnyChat = tab.peerId.isAnyChat();
    const [canViewMembers, hasInviteRights] = await Promise.all([
      isAnyChat ? tab.searchSuper.canViewMembers() : false,
      isAnyChat ? tab.managers.appChatsManager.hasRights(tab.peerId.toChatId(), 'invite_users') : false
    ]);

    return () => {
      editBtn.classList.add('hide');
      tab.searchSuper.cleanupHTML();
      tab.container.classList.toggle('can-add-members', canViewMembers && hasInviteRights);
    };
  };

  const changeTitleKey = async() => {
    const {peerId, threadId} = tab;
    const isSavedDialog = !!(peerId === rootScope.myId && threadId);
    const usePeerId = isSavedDialog && threadId ? threadId : peerId;
    const {isForum, isBotforum, isBroadcast, isBot, peerTitle} = await namedPromises({
      isForum: tab.managers.appPeersManager.isForum(usePeerId),
      isBotforum: tab.managers.appPeersManager.isBotforum(usePeerId),
      isBroadcast: tab.managers.appPeersManager.isBroadcast(usePeerId),
      isBot: tab.managers.appPeersManager.isBot(usePeerId),
      peerTitle: wrapPeerTitle({
        peerId,
        threadId: isSavedDialog ? undefined : threadId,
        meAsNotes: isSavedDialog && threadId === rootScope.myId,
        dialog: true
      })
    });

    const titleKey = getPeerProfileTitleKey({
      isTopic: (isForum || isBotforum) && !!threadId,
      isBot,
      isBroadcast,
      isUser: usePeerId.isUser()
    });

    return () => {
      titleI18n.compareAndUpdate({
        key: titleKey
      });
      sharedMediaTitle.replaceChildren(peerTitle);
      hideButtonMenu = isSavedDialog;
      updateButtonMenuVisibility();
    };
  };

  function toggleEditBtn(manual: true): Promise<() => void>;
  function toggleEditBtn(manual?: false): Promise<void>;
  async function toggleEditBtn(manual?: boolean): Promise<(() => void) | void> {
    const {peerId} = tab;
    let show: boolean;
    if(useIsFrozen()) {
      show = false;
    } else if(peerId.isUser()) {
      show = peerId !== rootScope.myId && await tab.managers.appUsersManager.canEdit(peerId.toUserId());
    } else {
      const chatId = peerId.toChatId();
      const {threadId} = tab;
      if(threadId && apiManagerProxy.isForum(peerId)) {
        show = await tab.managers.dialogsStorage.canManageTopic(await tab.managers.dialogsStorage.getForumTopic(peerId, threadId));
      } else {
        const chat = apiManagerProxy.getChat(chatId);
        if(chat._ === 'channel') {
          // As on tdesktop, admins with only member or permission rights still need the Edit screen.
          show = !chat.pFlags.monoforum && (hasRights(chat, 'just_admin') || hasRights(chat, 'change_info'));
        } else {
          show = hasRights(chat, 'change_info') || hasRights(chat, 'change_permissions');
        }
      }
    }

    const callback = () => {
      editBtn.classList.toggle('hide', !show);
    };

    return manual ? callback : callback();
  }

  const fillProfileElements = async() => {
    if(!tab.peerChanged) {
      return;
    }

    tab.peerChanged = false;
    const callbacks = await Promise.all([
      cleanupHTML(),
      toggleEditBtn(true),
      changeTitleKey(),
      (() => {
        !tab.noProfile && createRoot((dispose) => {
          tab.middlewareHelper.onDestroy(dispose);
          tab.scrollable.append(renderPeerProfile({
            peerId: tab.peerId,
            threadId: tab.threadId,
            isDialog: tab.isDialog,
            scrollable: tab.scrollable,
            setCollapsedOn: tab.container,
            slider: tab.slider,
            openChatStack: tab.openChatStack,
            searchSuperContainer: tab.searchSuper.container,
            // the column's header leaves the media it was scrolled to: the page takes their place
            onSearchSuperHeld: (held) => {
              tab.searchSuper.setHeld(held);
              if(held) setIsSharedMedia(false);
            },
            onPinnedGiftsChange: (gifts) => {
              tab.searchSuper.setPinnedGifts(gifts);
            }
          }, HotReloadGuard));
        });

        if(tab.noProfile) {
          tab.container.classList.add('profile-container');

          const content = document.createElement('div');
          content.classList.add('profile-content');

          tab.searchSuper.container.replaceWith(content);
          content.append(tab.searchSuper.container);
        }

        return () => {};
      })()
    ]);

    return () => {
      callbacks.forEach((callback) => {
        callback?.();
      });
    };
  };

  const loadSidebarMedia = (single: boolean, justLoad?: boolean) => {
    return tab.searchSuper.load(single, justLoad);
  };

  const setSearchTab = (type: SearchSuperMediaType) => {
    const idx = tab.searchSuper.mediaTabs.findIndex((t) => t.type === type);
    if(idx === -1) return;
    // The card can still show a cached count after the last group in common is gone.
    if(type === 'groups' && !isMediaTabShown(tab.searchSuper.mediaTabs[idx])) return;
    tab.searchSuper.selectTab?.(idx);
  };

  const setLoadMutex = (promise: Promise<any>) => {
    tab.searchSuper.loadMutex = promise;
  };

  const _renderNewMessage = (message: Message.message | Message.messageService, peerId = message.peerId, threadId?: number) => {
    if(peerId === undefined) return;
    const historyStorage = historiesStorage[peerId]?.[threadId ?? 'undefined'];
    if(!historyStorage) return;

    for(const mediaTab of tab.searchSuper.mediaTabs) {
      const inputFilter = mediaTab.inputFilter;
      if(!inputFilter) continue;
      const history = historyStorage[inputFilter];
      if(!history) {
        // Count new messages in unloaded tabs here. A tab with a zero counter stays hidden and cannot load itself.
        if(
          isCounterDrivenMediaTab(mediaTab) &&
          tab.peerId === peerId &&
          tab.threadId === threadId &&
          tab.searchSuper.filterMessagesByType([message], inputFilter).length
        ) {
          tab.searchSuper.setCounter(mediaTab.type, (tab.searchSuper.counters[mediaTab.type] || 0) + 1);
        }

        continue;
      }

      let filtered: (typeof message)[];
      if(mediaTab.type === 'saved') {
        filtered = [message].filter((message) => {
          const savedPeerId = (message as Message.message).saved_peer_id;
          return savedPeerId &&
            getPeerId(savedPeerId) === tab.searchSuper.searchContext.peerId &&
            !history.some((m) => m.mid === message.mid);
        });
      } else {
        filtered = tab.searchSuper.filterMessagesByType([message], inputFilter);
      }

      if(!filtered.length) {
        continue;
      }

      const toInsert = filtered
      .filter((message): message is typeof message & {mid: number, peerId: PeerId} => (
        message.mid !== undefined &&
        message.peerId !== undefined &&
        !history.find((m) => m.mid === message.mid && m.peerId === message.peerId)
      ))
      .map((message) => ({mid: message.mid, peerId: message.peerId}));
      history.unshift(...toInsert);

      const usedFromHistory = tab.searchSuper.usedFromHistory[inputFilter];
      if(
        isMessageOfSharedMediaTab(mediaTab.type, tab, peerId, threadId) &&
        usedFromHistory !== undefined &&
        usedFromHistory !== -1
      ) {
        tab.searchSuper.usedFromHistory[inputFilter] = usedFromHistory + filtered.length;
        tab.searchSuper.performSearchResult({messages: filtered, mediaTab, append: false}).then((length) => {
          const counter = tab.searchSuper.counters[mediaTab.type];
          if(counter !== undefined) tab.searchSuper.setCounter(mediaTab.type, counter + length);
        });
      }
    }
  };

  const renderNewMessage = async(message: Message.message | Message.messageService) => {
    const {peerId} = message;
    if(peerId === undefined) return;
    const isForum = await tab.managers.appPeersManager.isForum(peerId);
    const threadId = getMessageThreadId(message, {isForum});

    if(tab.peerId === peerId && (!tab.threadId || tab.threadId === threadId)) {
      tab.searchSuper.updateMediaCountersByMessage(message, 1);
    }

    _renderNewMessage(message);
    if(threadId) {
      _renderNewMessage(message, undefined, threadId);
    }

    if(peerId === rootScope.myId && tab.peerId !== peerId && tab.peerId === threadId && !tab.threadId) {
      void tab.searchSuper.refreshSavedTab(true);
    }
  };

  const _deleteDeletedMessages = (
    historyStorage: SharedMediaHistoryStorage,
    peerId: PeerId,
    mids: number[],
    threadId?: number
  ) => {
    const notFound: Set<SearchSuperMediaTab> = new Set();
    for(const mid of mids) {
      for(const mediaTab of tab.searchSuper.mediaTabs) {
        const inputFilter = mediaTab.inputFilter;
        if(!inputFilter) continue;

        const history = historyStorage[inputFilter];
        if(!history) continue;

        const isGood = isMessageOfSharedMediaTab(mediaTab.type, tab, peerId, threadId);

        const idx = history.findIndex((m) => m.mid === mid);
        if(idx !== -1) {
          history.splice(idx, 1);
        }

        if(isGood) {
          const container = tab.searchSuper.tabs[inputFilter];
          const div = container.querySelector(`[data-mid="${mid}"][data-peer-id="${peerId}"]`) as HTMLElement;
          if(div) {
            if(tab.searchSuper.selection?.isSelecting) {
              tab.searchSuper.selection.toggleByElement(div);
            }

            const divs = container.querySelectorAll<HTMLElement>('[data-mid][data-peer-id]');
            const idx = Array.from(divs).indexOf(div);
            div.remove();

            const usedFromHistory = tab.searchSuper.usedFromHistory[inputFilter];
            if(idx !== -1 && usedFromHistory !== undefined && usedFromHistory >= (idx + 1)) {
              tab.searchSuper.usedFromHistory[inputFilter] = usedFromHistory - 1;
            }

            const counter = tab.searchSuper.counters[mediaTab.type];
            if(counter !== undefined) {
              tab.searchSuper.setCounter(
                mediaTab.type,
                counter - 1
              );
            }
          } else {
            notFound.add(mediaTab);
          }
        }
      }
    }

    if(tab.peerId === peerId && tab.threadId === threadId) {
      for(const mediaTab of tab.searchSuper.mediaTabs) {
        if(isCounterDrivenMediaTab(mediaTab) && mediaTab.inputFilter && !historyStorage[mediaTab.inputFilter]) {
          notFound.add(mediaTab);
        }
      }
    }

    const filters: MessagesFilter[] = Array.from(notFound).reduce<MessagesFilter[]>((acc, mediaTab) => {
      if(mediaTab.inputFilter) {
        acc.push({_: mediaTab.inputFilter});
      }
      return acc;
    }, []);
    if(!filters.length) {
      return;
    }

    const middleware = tab.searchSuper.middleware.get();
    tab.searchSuper.getSearchCounters(filters).then((counters) => {
      if(!middleware()) {
        return;
      }

      notFound.forEach((mediaTab) => {
        const counter = counters.find((c) => c.filter._ === mediaTab.inputFilter);
        if(counter) {
          tab.searchSuper.setCounter(mediaTab.type, counter.count);
        }
      });
    });
  };

  const deleteDeletedMessages = (peerId: PeerId, msgs: BroadcastEvents['history_delete']['msgs']) => {
    if(peerId === rootScope.myId) {
      void tab.searchSuper.refreshSavedTab();
    }

    const h = historiesStorage[peerId];
    if(!h) return;
    const mids = [...msgs.keys()];

    for(const threadId in h) {
      _deleteDeletedMessages(h[threadId], peerId, mids, isNaN(+threadId) ? undefined : +threadId);
    }

    if(tab.peerId === peerId) {
      void tab.searchSuper.refreshMediaCounters();
    }

    tab.scrollable.onScroll();
  };

  tab.container.classList.add('shared-media-container');

  const newCloseBtn = Button('btn-icon sidebar-close-button', {noRipple: true, ariaLabel: 'Close'});
  tab.closeBtn.replaceWith(newCloseBtn);
  tab.closeBtn = newCloseBtn;

  const animatedCloseIcon = document.createElement('div');
  animatedCloseIcon.classList.add('animated-close-icon');
  newCloseBtn.append(animatedCloseIcon);

  if(tab.isFirst) {
    animatedCloseIcon.classList.add('state-back');
  }

  const createTransitionContainer = () => {
    const transitionContainer = document.createElement('div');
    transitionContainer.className = 'transition slide-fade';
    return transitionContainer;
  };

  const transitionContainer = createTransitionContainer();

  const makeTransitionItem = (titleInner?: HTMLElement, noCounter?: boolean, title?: HTMLElement) => {
    const element = document.createElement('div');
    element.classList.add('transition-item');

    const titleEl = title ?? tab.title.cloneNode() as HTMLElement;
    if(titleInner) {
      titleEl.append(titleInner);
    }

    let subtitle: HTMLElement | undefined;
    if(noCounter) {
      element.append(titleEl);
    } else {
      const rows = document.createElement('div');
      rows.classList.add('sidebar-header__rows');
      subtitle = document.createElement('div');
      subtitle.classList.add('sidebar-header__subtitle');
      rows.append(titleEl, subtitle);
      element.append(rows);
    }

    return {element, title: titleEl, subtitle};
  };

  const titleI18n = new I18n.IntlElement();
  const transitionFirstItem = makeTransitionItem(titleI18n.element, true, tab.title);
  const editBtn = ButtonIcon('edit', {ariaLabel: 'Edit'});

  let lastMediaTabType: SearchSuperMediaTab['type'];
  let mediaFilters: SharedMediaFilters = {
    photos: true,
    videos: true
  };
  let mediaCounters: SearchSuperMediaCounters | undefined;
  const mediaSubtitle = document.createElement('span');
  mediaSubtitle.append(i18n('Loading'));
  const updateMediaSubtitle = () => {
    const counters = mediaCounters;
    if(!counters) {
      return;
    }

    const enabled = (Object.keys(MEDIA_COUNTER_LANG_KEYS) as (keyof SearchSuperMediaCounters)[])
    .filter((key) => mediaFilters[key]);
    const nonEmpty = enabled.filter((key) => counters[key]);
    const parts: Node[] = [];
    for(const key of nonEmpty.length ? nonEmpty : enabled.slice(0, 1)) {
      if(parts.length) {
        parts.push(document.createTextNode(', '));
      }
      parts.push(i18n(MEDIA_COUNTER_LANG_KEYS[key], [counters[key]]));
    }

    mediaSubtitle.replaceChildren(...parts);
  };
  const mediaFilterCheckboxFields = {
    photos: new CheckboxField({checked: mediaFilters.photos}),
    videos: new CheckboxField({checked: mediaFilters.videos})
  };
  const applyMediaFilters = (filters: SharedMediaFilters) => {
    mediaFilters = filters;
    mediaFilterCheckboxFields.photos.checked = filters.photos;
    mediaFilterCheckboxFields.videos.checked = filters.videos;
    updateMediaSubtitle();
  };
  const mediaFilterButton = (filter: keyof SharedMediaFilters, text: LangPackKey): ButtonMenuItemOptionsVerifiable => ({
    checkboxField: mediaFilterCheckboxFields[filter],
    noCheckboxClickListener: true,
    text,
    verify: () => lastMediaTabType === 'media',
    onClick: (e) => {
      const next = {...mediaFilters, [filter]: !mediaFilters[filter]};
      if(!next.photos && !next.videos) {
        shake(e.currentTarget as HTMLElement);
        return;
      }

      applyMediaFilters(next);
      void tab.searchSuper.setMediaInputFilter(getSharedMediaInputFilter(next)).then((restoredInputFilter) => {
        if(restoredInputFilter) {
          applyMediaFilters(getSharedMediaFilters(restoredInputFilter));
        }
      });
    }
  });
  const btnMenuButtons: ButtonMenuItemOptionsVerifiable[] = [
    {
      icon: 'message',
      text: 'SavedViewAsMessages',
      onClick: () => {
        appImManager.toggleViewAsMessages(rootScope.myId, true);
      },
      verify: () => tab.peerId === rootScope.myId && tab.isFirst
    },
    searchMembersButton(tab),
    mediaFilterButton('photos', 'AutoDownloadPhotos'),
    mediaFilterButton('videos', 'AutoDownloadVideos'),
    ...profileStoriesButtonMenu({
      peerId: tab.peerId,
      slider: tab.slider,
      verify: () => lastMediaTabType === 'stories',
      canEdit: () => {
        if(tab.peerId === rootScope.myId) return true;
        if(tab.peerId.isAnyChat()) {
          return tab.managers.appChatsManager.hasRights(tab.peerId.toChatId(), 'edit_stories');
        }
        return false;
      }
    }),
    ...profileStarGiftsButtonMenu({
      get store() { return tab.searchSuper.stargiftsStore },
      get actions() { return tab.searchSuper.stargiftsActions },
      verify: () => lastMediaTabType === 'gifts',
      peerId: tab.peerId
    })
  ];
  const btnMenu = ButtonMenuToggle({
    listenerSetter: tab.listenerSetter,
    direction: 'bottom-left',
    buttons: btnMenuButtons,
    buttonOptions: {ariaLabel: 'MultiAccount.More'}
  });
  updateButtonMenuVisibility = createButtonMenuVisibility(
    btnMenu,
    btnMenuButtons,
    () => hideButtonMenu
  );

  transitionFirstItem.element.append(editBtn);

  enum TitleIndex {
    Profile = 0,
    Media = 1
  };

  const transitionSharedMedia = makeTransitionItem(i18n('PeerInfo.SharedMedia'));
  const sharedMediaTitle = transitionSharedMedia.title;

  const sharedMediaTransitionContainer = createTransitionContainer();
  transitionSharedMedia.subtitle?.append(sharedMediaTransitionContainer);

  const c: [SearchSuperMediaTab['type'], LangPackKey][] = [
    ['savedDialogs', 'SavedDialogsTabCount'],
    ['stories', 'StoriesCount'],
    ['botPreviews', 'BotPreviews.SubtitleCount'],
    ['gifts', 'StarGiftsCount'],
    ['members', 'Members'],
    ['media', 'MediaFiles'],
    ['saved', 'SavedMessagesCount'],
    ['files', 'Files'],
    ['links', 'Links'],
    ['music', 'MusicFiles'],
    ['voice', 'Voice'],
    ['gifs', 'GIFs'],
    ['groups', 'CommonGroups'],
    ['similar', 'SimilarChannelsCount']
  ];

  const subtitles = new Map<SearchSuperMediaTab['type'], I18n.IntlElement>();
  sharedMediaTransitionContainer.append(...c.map(([type]) => {
    const element = document.createElement('div');
    element.classList.add('transition-item');
    if(type === 'media') {
      element.append(mediaSubtitle);
    } else {
      const subtitle = new I18n.IntlElement({key: 'Loading'});
      subtitles.set(type, subtitle);
      element.append(subtitle.element);
    }
    return element;
  }));

  transitionContainer.append(...[
    transitionFirstItem,
    transitionSharedMedia
  ].map(({element}) => element));

  tab.header.append(transitionContainer, btnMenu);

  const HEADER_HEIGHT = 56;
  const ADDITIONAL_OFFSET = 16;
  const OFFSET = HEADER_HEIGHT + ADDITIONAL_OFFSET;
  const cb = tab.scrollable.onAdditionalScroll;
  tab.scrollable.onAdditionalScroll = () => {
    cb?.();
    const isSingle = tab.searchSuper.navScrollableContainer.classList.contains('is-single');
    const rect = (isSingle ? tab.searchSuper.container : tab.searchSuper.nav).getBoundingClientRect();
    if(!rect.width) return;

    const top = rect.top - tab.container.getBoundingClientRect().top - 1;
    const isSharedMedia = top <= OFFSET;
    setIsSharedMedia(isSharedMedia);
    tab.searchSuper.updateScrollDateBadge(isSharedMedia);
  };

  const getTitleIndex = (isSharedMedia = transition.prevId() !== TitleIndex.Profile) => {
    let index = TitleIndex.Profile;
    if(isSharedMedia) {
      index = TitleIndex.Media;
    }

    return index;
  };

  const setIsSharedMedia = (isSharedMedia: boolean) => {
    animatedCloseIcon.classList.toggle('state-back', tab.isFirst || isSharedMedia);
    tab.searchSuper.container.classList.toggle('is-full-viewport', isSharedMedia);
    tab.header.classList.toggle('hide-border', isSharedMedia);

    transition(getTitleIndex(isSharedMedia));

    if(isSharedMedia) {
      tab.container.classList.add('header-filled');
    } else {
      tab.searchSuper.cleanScrollPositions();
    }
  };

  const transition = TransitionSlider({
    content: transitionContainer,
    type: 'slide-fade',
    transitionTime: 400,
    isHeavy: false
  });

  transition(tab.noProfile ? TitleIndex.Media : TitleIndex.Profile);

  const transitionSubtitle = TransitionSlider({
    content: sharedMediaTransitionContainer,
    type: 'slide-fade',
    transitionTime: 400,
    isHeavy: false
  });

  transitionSubtitle(0);

  attachClickEvent(tab.closeBtn, (e) => {
    if(transition.prevId() && !tab.noProfile) {
      tab.scrollable.scrollIntoViewNew({
        element: tab.scrollable.container.querySelector('.profile-content') as HTMLElement,
        position: 'start'
      });
      transition(TitleIndex.Profile);

      if(!tab.isFirst) {
        animatedCloseIcon.classList.remove('state-back');
        tab.container.classList.remove('header-filled');
      }
    } else if(!tab.scrollable.isHeavyAnimationInProgress) {
      tab.slider.onCloseBtnClick();
    }
  }, {listenerSetter: tab.listenerSetter});

  attachClickEvent(editBtn, async() => {
    let editTab: InstanceType<typeof AppEditChatTab> | InstanceType<typeof AppEditContactTab> | InstanceType<typeof AppEditTopicTab> | InstanceType<typeof AppEditBotTab>;
    const {peerId, threadId} = tab;
    if(threadId && await tab.managers.appPeersManager.isForum(peerId)) {
      editTab = tab.slider.createTab(hotReloadGuard.tabs.AppEditTopicTab)
    } else if(peerId.isAnyChat()) {
      editTab = tab.slider.createTab(hotReloadGuard.tabs.AppEditChatTab);
    } else if(await tab.managers.appUsersManager.isBot(peerId)) {
      editTab = tab.slider.createTab(hotReloadGuard.tabs.AppEditBotTab);
    } else {
      editTab = tab.slider.createTab(hotReloadGuard.tabs.AppEditContactTab);
    }

    if(!editTab) {
      return;
    }

    // shown once the server answers: the profile may be closed, or another chat's, by then
    editTab.openMiddleware = tab.middlewareHelper.get(() => lastItem(tab.slider.getHistory()) === tab);

    if(editTab instanceof hotReloadGuard.tabs.AppEditTopicTab) {
      editTab.open({peerId, threadId: tab.threadId});
    } else if(editTab instanceof hotReloadGuard.tabs.AppEditBotTab) {
      editTab.open(peerId);
    } else if(editTab instanceof hotReloadGuard.tabs.AppEditContactTab) {
      editTab.open(peerId);
    } else {
      (editTab as InstanceType<typeof AppEditChatTab>).open({chatId: peerId.toChatId()});
    }
  }, {listenerSetter: tab.listenerSetter});

  tab.listenerSetter.add(rootScope)('contacts_update', (userId) => {
    if(tab.peerId === userId.toPeerId(false)) {
      toggleEditBtn();
    }
  });

  tab.listenerSetter.add(rootScope)('chat_update', (chatId) => {
    if(tab.peerId === chatId.toPeerId(true)) {
      toggleEditBtn();
    }
  });

  tab.listenerSetter.add(rootScope)('history_multiappend', (message) => {
    renderNewMessage(message);
  });

  tab.listenerSetter.add(rootScope)('history_delete', ({peerId, msgs}) => {
    deleteDeletedMessages(peerId, msgs);
  });

  tab.listenerSetter.add(rootScope)('dialog_flush', ({peerId}) => {
    const {searchSuper} = tab;
    const rows = searchSuper.container.querySelectorAll<HTMLElement>(`[data-peer-id="${peerId}"][data-mid]`);
    searchSuper.removeDeletedMessagesRows(peerId, Array.from(rows, (row) => +row.dataset.mid!));

    const cleared = searchSuper.mediaTabs.filter(({type, inputFilter}) => inputFilter && (type === 'saved' ? rootScope.myId : tab.peerId) === peerId);
    // the one shown goes last: hidden before the others, it would open and load one of them
    cleared.sort((a, b) => +(a === searchSuper.mediaTab) - +(b === searchSuper.mediaTab));
    cleared.forEach(({type, inputFilter}) => {
      searchSuper.usedFromHistory[inputFilter!] = 0;
      searchSuper.setCounter(type, 0);
    });
    if(peerId === rootScope.myId) void searchSuper.refreshSavedTab(false);

    if(tab.peerId === peerId) {
      void searchSuper.refreshMediaCounters();
      if(!tab.noProfile && searchSuper.container.classList.contains('hide')) setIsSharedMedia(false);
    }
  });

  tab.searchSuper = new AppSearchSuper({
    mediaTabs: [{
      name: 'SharedMedia.SavedDialogs',
      type: 'savedDialogs'
    }, {
      name: 'Stories',
      type: 'stories'
    }, {
      name: 'ProfileBotPreviewTab',
      type: 'botPreviews'
    }, {
      name: 'SharedMedia.Gifts',
      type: 'gifts'
    }, {
      name: 'PeerMedia.Members',
      type: 'members'
    }, {
      inputFilter: 'inputMessagesFilterPhotoVideo',
      name: 'SharedMediaTab2',
      type: 'media'
    }, {
      inputFilter: 'inputMessagesFilterEmpty',
      name: 'SharedMedia.Saved',
      type: 'saved'
    }, {
      inputFilter: 'inputMessagesFilterDocument',
      name: 'SharedFilesTab2',
      type: 'files'
    }, {
      inputFilter: 'inputMessagesFilterUrl',
      name: 'SharedLinksTab2',
      type: 'links'
    }, {
      inputFilter: 'inputMessagesFilterMusic',
      name: 'SharedMusicTab2',
      type: 'music'
    }, {
      inputFilter: 'inputMessagesFilterRoundVoice',
      name: 'SharedVoiceTab2',
      type: 'voice'
    }, {
      inputFilter: 'inputMessagesFilterGif',
      name: 'SharedGIFsTab2',
      type: 'gifs'
    }, {
      name: 'ChatList.Filter.Groups',
      type: 'groups'
    }, {
      name: 'SimilarChannels',
      type: 'similar'
    }],
    scrollable: tab.scrollable,
    onChangeTab: (mediaTab) => {
      transitionSubtitle(c.findIndex((item) => item[0] === mediaTab.type));
      lastMediaTabType = mediaTab.type;

      const timeout = mediaTab.type === 'members' && liteMode.isAvailable('animations') ? 250 : 0;
      setTimeout(() => {
        btnAddMembers.classList.toggle('is-hidden', mediaTab.type !== 'members');
      }, timeout);

      updateButtonMenuVisibility();
    },
    managers: tab.managers,
    onLengthChange: (type, length) => {
      if(type === 'media') {
        return;
      }

      const item = c.find((item) => item[0] === type);
      if(!item) {
        return;
      }

      const key: LangPackKey = type === 'similar' && tab.peerId.isUser() ? 'SimilarBotsCount' : item[1];
      subtitles.get(type)?.compareAndUpdate({key, args: [length]});
    },
    onMediaCountersChange: (counters) => {
      mediaCounters = counters;
      if(!counters) {
        mediaSubtitle.replaceChildren(i18n('Loading'));
        return;
      }

      updateMediaSubtitle();
    },
    openSavedDialogsInner: !tab.isFirst,
    useMainProfileTab: true,
    slider: tab.slider,
    scrollOffset: OFFSET
  });

  let mainProfileTabTarget: SearchSuperMediaTab | undefined;
  let mainProfileTabChanging = false;
  const canSetMainProfileTab = () => {
    const mediaTab = mainProfileTabTarget;
    if(
      !mediaTab ||
      mainProfileTabChanging ||
      tab.threadId ||
      // * already first and the one the profile opens on (a channel's Gifts may open it from after Files)
      (tab.searchSuper.getFirstVisibleMediaTab() === mediaTab && tab.searchSuper.getDefaultMediaTab() === mediaTab)
    ) {
      return false;
    }

    let isEditableBroadcast = false;
    if(tab.peerId.isAnyChat()) {
      const chat = apiManagerProxy.getChat(tab.peerId.toChatId());
      isEditableBroadcast = chat?._ === 'channel' &&
        !!chat.pFlags.broadcast &&
        hasRights(chat, 'change_info');
    }

    return canSetMainProfileTabForMediaType(mediaTab.type, {
      isSelf: tab.peerId === rootScope.myId,
      isSavedMessages: tab.noProfile && tab.peerId === rootScope.myId,
      isEditableBroadcast
    });
  };
  const setMainProfileTab = async() => {
    const mediaTab = mainProfileTabTarget;
    const profileTab = mediaTab && getProfileTabForMediaType(mediaTab.type);
    const mediaType = getMediaTypeForProfileTab(profileTab);
    if(!profileTab || !mediaType || mainProfileTabChanging) {
      return;
    }

    const peerId = tab.peerId;
    const previousType = tab.searchSuper.mainMediaTabType;
    const middleware = tab.searchSuper.middleware.get();
    mainProfileTabChanging = true;
    tab.searchSuper.setMainMediaTab(mediaType);

    try {
      const result = await tab.managers.appProfileManager.setMainProfileTab(peerId, profileTab);
      if(!middleware()) {
        return;
      }

      if(result) {
        toastNew({langPackKey: 'ProfileTab.OrderChanged'});
      } else {
        tab.searchSuper.setMainMediaTab(previousType);
        toastNew({langPackKey: 'Error.AnError'});
      }
    } catch{
      if(middleware()) {
        tab.searchSuper.setMainMediaTab(previousType);
        toastNew({langPackKey: 'Error.AnError'});
      }
    } finally {
      mainProfileTabChanging = false;
    }
  };

  createContextMenu({
    listenTo: tab.searchSuper.nav,
    findElement: (e) => {
      const target = findUpClassName(e.target, 'menu-horizontal-div-item');
      return target?.parentElement === tab.searchSuper.nav ? target : undefined;
    },
    onOpen: (_, target) => {
      const index = Array.from(tab.searchSuper.nav.children).indexOf(target);
      mainProfileTabTarget = tab.searchSuper.mediaTabs[index];
    },
    onClose: () => {
      mainProfileTabTarget = undefined;
    },
    buttons: [{
      icon: 'pin',
      text: 'ProfileTab.SetAsMain',
      onClick: () => void setMainProfileTab(),
      verify: canSetMainProfileTab
    }],
    listenerSetter: tab.listenerSetter,
    middleware: tab.middlewareHelper.get()
  });

  tab.searchSuper.scrollStartCallback = () => {
    setIsSharedMedia(true);
  };

  if(tab.noProfile) {
    tab.scrollable.append(tab.searchSuper.container);
  }

  const btnAddMembers = ButtonCorner({icon: 'addmember_filled', ariaLabel: 'GroupAddMembers'});
  tab.content.append(btnAddMembers);

  attachClickEvent(btnAddMembers, () => {
    addChatUsers({
      peerId: tab.peerId,
      slider: tab.slider
    });
  }, {listenerSetter: tab.listenerSetter});

  (tab as any)._impl = {
    setQuery,
    fillProfileElements,
    loadSidebarMedia,
    setSearchTab,
    setLoadMutex
  };

  return null;
};

export default SharedMedia;
