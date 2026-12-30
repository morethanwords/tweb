import labelControl from '@helpers/dom/labelControl';
import setAriaDisabled from '@helpers/dom/setAriaDisabled';
import Modes from '@config/modes';
import type {ChatRights} from '@appManagers/appChatsManager';
import type {Dialog} from '@appManagers/appMessagesManager';
import type {AppPeersManager, IsPeerType} from '@appManagers/appPeersManager';
import {AppDialogsManager} from '@lib/appDialogsManager';
import {DialogElement, DialogElementSize as DialogElementSize} from '@components/dialogElement';
import rootScope from '@lib/rootScope';
import Scrollable from '@components/scrollable';
import {FocusDirection} from '@helpers/fastSmoothScroll';
import CheckboxField, {CheckboxFieldOptions} from '@components/checkboxField';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import findUpAttribute from '@helpers/dom/findUpAttribute';
import {ROW_SELECTION_CHECKBOX_CLASS, ROW_SELECTION_MEDIA_CLASS, ROW_WITH_CHECKBOX_AND_MEDIA_CLASS} from '@components/rowFieldClasses';
import cancelEvent from '@helpers/dom/cancelEvent';
import InputSearch from '@components/inputSearch';
import windowSize from '@helpers/windowSize';
import {attachClickEvent, isTouchPress, simulateClickEvent} from '@helpers/dom/clickEvent';
import filterUnique from '@helpers/array/filterUnique';
import safeAssign from '@helpers/object/safeAssign';
import {ReadingManagers} from '@lib/managers';
import filterAsync from '@helpers/array/filterAsync';
import getParticipantPeerId from '@appManagers/utils/chats/getParticipantPeerId';
import {isParticipantCreator} from '@appManagers/utils/chats/isParticipantAdmin';
import getChatMembersString from '@components/wrappers/getChatMembersString';
import getUserStatusString from '@components/wrappers/getUserStatusString';
import {ChannelParticipant, ChannelParticipantsFilter, ChannelsChannelParticipants, Chat, ChatFull, ChatParticipant, User} from '@layer';
import canSendToUser from '@appManagers/utils/users/canSendToUser';
import hasRights, {isSendRight} from '@appManagers/utils/chats/hasRights';
import getDialogIndex from '@appManagers/utils/dialogs/getDialogIndex';
import Section, {appendSectionContent, SectionName, SectionOptions, SectionParts} from '@components/section';
import classNames from '@helpers/string/classNames';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import emptyPlaceholder from '@components/emptyPlaceholder';
import {Middleware, MiddlewareHelper, getMiddleware} from '@helpers/middleware';
import {createSignal, Setter, JSX, createRoot, createEffect} from 'solid-js';
import DialogsPlaceholder from '@helpers/dialogsPlaceholder';
import ListenerSetter from '@helpers/listenerSetter';
import Icon from '@components/icon';
import wrapEmojiText from '@richTextProcessor/wrapEmojiText';
import apiManagerProxy from '@lib/apiManagerProxy';
import {hideToast, toastNew} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import anchorCallback from '@helpers/dom/anchorCallback';
import SelectorSearch from '@components/selectorSearch';
import formatNumber from '@helpers/number/formatNumber';
import namedPromises from '@helpers/namedPromises';
import createContextMenu from '@helpers/dom/createContextMenu';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import {FOLDER_ID_ALL, REAL_FOLDERS} from '@lib/appManagers/constants';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getChatMembersListChange} from '@components/membersListChanges';

/** A row whose trailing checkbox is painted over it — the lane it takes is reserved in `_selector.scss`. */
const ROW_WITH_CHECKBOX_CLASS = 'selector-row-with-checkbox';

export type SelectSearchPeerType = 'contacts' | 'dialogs' | 'channelParticipants' | 'custom';
export type SelectStageHeader = (stage: SelectSearchPeerType, query: string) => LangPackKey | undefined;
export type FilterPeerTypeByFunc = (peer: ReturnType<AppPeersManager['getPeer']>) => MaybePromise<boolean>;

// TODO: правильная сортировка для addMembers, т.е. для peerType: 'contacts', потому что там идут сначала контакты - потом неконтакты, а должно всё сортироваться по имени

export default class AppSelectPeers {
  public container = document.createElement('div');
  public list = hotReloadGuard.appDialogsManager.createChatList();
  protected oldList: HTMLElement | undefined;
  // * the rows of a list live as long as it is on screen: one that a new search replaces stays
  // * there until the results are in, and rows torn down before that lose their layout in view
  private listMiddlewareHelper: MiddlewareHelper;
  private oldListMiddlewareHelper: MiddlewareHelper | undefined;
  public scrollable: Scrollable;
  public selectorSearch: SelectorSearch;
  public inputSearch: InputSearch;
  public input: HTMLInputElement;

  public selected = new Set<PeerId | string>();
  private changes: {key: PeerId | string, add: boolean}[] = [];

  public freezed = false;

  private folderId = 0;
  private selectedFolderId: number | undefined;
  private offsetIndex = 0;
  private channelParticipantsSkipped: Set<PeerId> = new Set();
  private promise: Promise<void> | undefined;

  private query = '';
  private cachedContacts: PeerId[] | undefined;

  private loadedWhat: Partial<{[k in 'dialogs' | 'archived' | 'contacts' | 'channelParticipants' | 'custom']: boolean}> = {};

  private renderedPeerIds: Set<PeerId> = new Set();
  private pendingLists = new Set<HTMLElement>();

  private appendTo: HTMLElement;
  private onChange: (length: number, changes: {key: PeerId | string, add: boolean}[]) => void;
  public onSearchChange: (query: string) => void;
  private peerType: SelectSearchPeerType[] = ['dialogs'];
  public renderResultsFunc: (peerIds: PeerId[], append?: boolean, stage?: SelectSearchPeerType) => void | Promise<void>;
  private additionalDialogParams: (key: PeerId) => Partial<Parameters<AppDialogsManager['addDialogNew']>[0]>;
  private chatRightsActions: ChatRights[];
  public multiSelect: 'enabled' | 'hidden' | 'disabled' = 'enabled';
  private multiSelectWasHidden: boolean;
  private headerSearch: boolean;
  private noSearch: boolean;
  private rippleEnabled = true;
  private avatarSize: DialogElementSize = 'abitbigger';
  private exceptSelf: boolean;
  private filterPeerTypeBy: IsPeerType[] | FilterPeerTypeByFunc;
  private channelParticipantsFilter: ChannelParticipantsFilter | ((q: string) => ChannelParticipantsFilter);
  private channelParticipantsUpdateFilter?: (participant: ChannelParticipant | ChatParticipant) => boolean;
  private channelParticipantsUpdatePeerId: PeerId;
  private meAsSaved: boolean;
  private onSelect: (peerId: PeerId, adding: boolean, e: MouseEvent) => MaybePromise<void | boolean>;

  private tempIds: {[k in keyof AppSelectPeers['loadedWhat']]: number} = {};
  private peerId: PeerId;

  private placeholder: LangPackKey;

  private selfPresence: LangPackKey = 'Presence.YourChat';

  private needSwitchList = false;

  private sectionNameLangPackKey: SectionOptions['name'];
  private sectionCaption: SectionOptions['caption'];

  /** `middleware` is the row's: what the subtitle wraps lives as long as the row does */
  private getSubtitleForElement: (
    peerId: PeerId,
    middleware: Middleware
  ) => HTMLElement | DocumentFragment | undefined | Promise<HTMLElement | DocumentFragment | undefined>;
  private processElementAfter: (peerId: PeerId, dialogElement: DialogElement) => void | Promise<void>;

  private managers: ReadingManagers;

  private middleware: Middleware;
  public middlewareHelper: MiddlewareHelper;
  public middlewareHelperLoader: MiddlewareHelper;

  private emptySearchPlaceholderMiddlewareHelper: MiddlewareHelper;
  private emptySearchPlaceholderQuerySetter: Setter<string>;
  private emptySearchPlaceholderHideSetter: Setter<boolean>;

  private dialogsPlaceholder: DialogsPlaceholder;

  private design: 'round' | 'square' = 'round';
  public section: SectionParts;

  public participants: Map<PeerId, ChatParticipant | ChannelParticipant> = new Map();
  public starsAmountByPeer: Map<PeerId, number> = new Map();
  public onStarsAmountUpdate: () => void;
  private listenerSetter: ListenerSetter;
  public getMoreCustom: (q: string, middleware: () => boolean) => Promise<{result: PeerId[], isEnd: boolean}>;

  private withStories: boolean;

  private night: boolean;
  public searchSection: SectionParts;

  private checkboxSide: 'right' | 'left';
  private noPlaceholder: boolean;

  private limit: number;
  private limitCallback: () => void;

  private excludePeerIds: Set<PeerId>;
  /** Shown ticked and not to be pressed: those already in the group people are added to */
  private lockedPeerIds?: Set<PeerId>;
  public getPeerIdFromKey?: (key: string | PeerId) => PeerId;
  public heightContainer: HTMLElement;

  public children: Array<HTMLElement>;

  private loadedFirst: boolean;
  private onFirstRender: () => void;
  private prependPeerIds: PeerId[];
  private prependedPeerIds = false;
  private channelParticipantsFirst: boolean;
  private getStageHeader: SelectStageHeader;
  private listHeaders: WeakMap<HTMLElement, Map<SelectSearchPeerType, HTMLElement>>;

  constructor(options: {
    appendTo: AppSelectPeers['appendTo'],
    managers: AppSelectPeers['managers'],
    middleware: Middleware,
    onChange?: AppSelectPeers['onChange'],
    peerType?: AppSelectPeers['peerType'],
    peerId?: AppSelectPeers['peerId'],
    onFirstRender?: AppSelectPeers['onFirstRender'],
    renderResultsFunc?: AppSelectPeers['renderResultsFunc'],
    chatRightsActions?: AppSelectPeers['chatRightsActions'],
    multiSelect?: AppSelectPeers['multiSelect'] | boolean,
    headerSearch?: AppSelectPeers['headerSearch'],
    channelParticipantsFilter?: AppSelectPeers['channelParticipantsFilter'],
    channelParticipantsUpdateFilter?: AppSelectPeers['channelParticipantsUpdateFilter'],
    channelParticipantsUpdatePeerId?: AppSelectPeers['channelParticipantsUpdatePeerId'],
    noSearch?: AppSelectPeers['noSearch'],
    rippleEnabled?: AppSelectPeers['rippleEnabled'],
    avatarSize?: AppSelectPeers['avatarSize'],
    placeholder?: AppSelectPeers['placeholder'],
    selfPresence?: AppSelectPeers['selfPresence'],
    exceptSelf?: AppSelectPeers['exceptSelf'],
    filterPeerTypeBy?: AppSelectPeers['filterPeerTypeBy'],
    sectionNameLangPackKey?: AppSelectPeers['sectionNameLangPackKey'],
    sectionCaption?: AppSelectPeers['sectionCaption'],
    design?: AppSelectPeers['design'],
    getSubtitleForElement?: AppSelectPeers['getSubtitleForElement'],
    processElementAfter?: AppSelectPeers['processElementAfter'],
    meAsSaved?: AppSelectPeers['meAsSaved'],
    onSelect?: AppSelectPeers['onSelect'],
    scrollable?: AppSelectPeers['scrollable'],
    getMoreCustom?: AppSelectPeers['getMoreCustom'],
    placeholderElementsGap?: number,
    withStories?: AppSelectPeers['withStories'],
    night?: boolean,
    checkboxSide?: 'right' | 'left',
    noPlaceholder?: boolean,
    excludePeerIds?: AppSelectPeers['excludePeerIds'],
    lockedPeerIds?: AppSelectPeers['lockedPeerIds'],
    excludeMonoforums?: boolean,
    excludeBotforums?: boolean,
    placeholderSizes?: ConstructorParameters<typeof DialogsPlaceholder>[0],
    getPeerIdFromKey?: AppSelectPeers['getPeerIdFromKey'],
    additionalDialogParams?: AppSelectPeers['additionalDialogParams'],
    prependPeerIds?: AppSelectPeers['prependPeerIds'],
    noInstantLoad?: boolean,
    channelParticipantsFirst?: AppSelectPeers['channelParticipantsFirst'],
    getStageHeader?: AppSelectPeers['getStageHeader']
  }) {
    safeAssign(this, options);

    if(typeof(options.multiSelect) === 'boolean') {
      this.multiSelect = options.multiSelect ? 'enabled' : 'disabled';
    }

    this.listenerSetter ??= new ListenerSetter();
    this.checkboxSide ??= 'right';
    this.exceptSelf ??= false;
    this.meAsSaved ??= !(this.peerType.length === 1 && this.peerType[0] === 'channelParticipants');
    this.headerSearch = !this.noSearch;
    this.excludePeerIds ??= new Set();
    if(this.exceptSelf) this.excludePeerIds.add(rootScope.myId);
    this.children = [];

    this.middlewareHelper = options.middleware.create();
    this.middlewareHelperLoader = this.middlewareHelper.get().create();
    this.listMiddlewareHelper = this.middlewareHelper.get().create();
    if(!this.noPlaceholder) this.dialogsPlaceholder = new DialogsPlaceholder(options.placeholderSizes || {
      avatarSize: 42,
      avatarMarginRight: 18,
      marginVertical: 7,
      marginLeft: 12 + (this.design === 'square' ? 48 : 0),
      totalHeight: 56,
      gapVertical: options.placeholderElementsGap,
      statusWidth: 0,
      night: this.night
    });

    this.container.classList.add(
      'selector',
      'selector-' + this.design,
      'selector-' + this.checkboxSide
    );

    this.setMultiSelectMode(this.multiSelect);
    this.multiSelectWasHidden = this.multiSelect === 'hidden';

    const f = (this.renderResultsFunc || this.renderResults).bind(this);
    this.renderResultsFunc = async(peerIds, append?: boolean, stage?: SelectSearchPeerType) => {
      const managers = bindManagersToSession(this.managers);
      const middleware = this.middlewareHelperLoader.get();
      if(this.needSwitchList) {
        this.needSwitchList = false;
      }

      peerIds = peerIds.filter((peerId) => {
        if(this.excludePeerIds.has(peerId)) {
          return false;
        }

        if(options.excludeMonoforums) {
          const chat = apiManagerProxy.getChat(peerId.toChatId());
          if(chat?._ === 'channel' && chat?.pFlags?.monoforum) return false;
        }

        if(options.excludeBotforums && apiManagerProxy.isBotforum(peerId)) return false;

        const notRendered = !this.renderedPeerIds.has(peerId);
        if(notRendered) this.renderedPeerIds.add(peerId);
        return notRendered;
      });

      if(this.filterPeerTypeBy) {
        const isFunction = typeof(this.filterPeerTypeBy) === 'function';
        peerIds = await filterAsync(peerIds, async(peerId) => {
          if(peerId.isPeerId()) {
            if(isFunction) {
              const peer = await managers.appPeersManager.getPeer(peerId);
              return (this.filterPeerTypeBy as FilterPeerTypeByFunc)(peer);
            } else {
              for(const method of this.filterPeerTypeBy as IsPeerType[]) {
                if(await managers.appPeersManager[method](peerId)) {
                  return true;
                }
              }
            }

            return false;
          }

          return true;
        });

        if(!middleware()) {
          return;
        }
      }

      await f(peerIds, append, stage);
      if(!middleware()) {
        return;
      }

      // Live participant updates can call this without a search promise. An in-flight search mounts its own list.
      if(!this.promise) {
        this.mountList();
      }

      if(!this.promise) {
        this.processPlaceholderOnResults();
      }

      if(this.chatRightsActions?.some(isSendRight)) {
        // * a search's rows wait in a list that is not on the page yet
        const {list} = this;
        Promise.all(peerIds.map(async(peerId) => {
          const userId = peerId.toUserId();

          const {requirement, starsAmount} = await namedPromises({
            requirement: managers.appUsersManager.getRequirementToContact(userId),
            starsAmount: managers.appPeersManager.getStarsAmount(peerId)
          });

          return {peerId, userId, requirement, requiredStars: starsAmount};
        })).then((result) => {
          for(const {peerId, requirement, requiredStars} of result) {
            const stars = +(requiredStars ?? 0) || 0;
            this.starsAmountByPeer.set(peerId.toPeerId(false), stars);

            const key = peerId.toPeerId(false);
            const element = list.querySelector<HTMLElement>(`.row[data-peer-id="${key}"]`) ?? this.getElementByKey(key);
            if(!element) {
              continue;
            }

            if(requirement?._ === 'requirementToContactPremium') {
              const lock = Icon('premium_lock', 'selector-premium-lock');
              element.append(lock);
              element.classList.add('is-premium-locked');
            } else if(stars) {
              const starsAmount = formatNumber(stars, 1);

              const starsBadge = document.createElement('span');
              starsBadge.classList.add('stars-badge-base', 'dialog-stars-badge');

              const starsBadgeStars = document.createElement('span');
              starsBadgeStars.append(starsAmount + '');

              starsBadge.append(
                Icon('star', 'stars-badge-base__icon'),
                starsBadgeStars
              );

              element.append(starsBadge);
            }
          }

          this.onStarsAmountUpdate?.();
        });
      }
    };

    this.heightContainer = document.createElement('div');
    this.heightContainer.classList.add('selector-height-container');
    let content!: HTMLElement, title: HTMLElement | undefined;
    const container = wrapSolidComponent(() => (
      <Section
        class={classNames(
          'is-visible',
          !this.sectionCaption && 'selector-list-section-container'
        )}
        name={this.sectionNameLangPackKey}
        caption={this.sectionCaption}
        contentProps={{ref: (element) => content = element}}
        nameRef={(element) => title = element}
      />
    ), this.middlewareHelper.get());

    if(this.sectionNameLangPackKey) {
      content = appendSectionContent(container);
    }

    if(!this.sectionCaption) {
      content.classList.add('selector-list-section-content');
    }

    content.append(this.list);
    this.section = {container, content, title};
    this.heightContainer.append(container);

    const hadScrollable = !!this.scrollable;
    this.scrollable ||= new Scrollable();
    this.scrollable.container.classList.add('selector-scrollable');
    if(Modes.a11y) this.scrollable.container.tabIndex = 0;

    this.container.append(this.scrollable.container);

    this.children.push(this.heightContainer);

    const focusAfterPick = (e: MouseEvent) => {
      // The chat takes the next keystroke if the mouse leaves focus on the page.
      if(this.multiSelect === 'enabled' && e.detail && !isTouchPress()) {
        e.preventDefault();
        this.input?.focus({preventScroll: true});
      }
    };

    if(!this.noSearch) {
      this.selectorSearch = new SelectorSearch({
        middlewareHelper: this.middlewareHelper,
        multiSelect: this.multiSelect !== 'disabled',
        placeholder: this.placeholder,
        onInput: () => this.onInput(),
        onChipClick: (key, e) => {
          if(this.freezed) return;
          focusAfterPick(e);
          const li = this.getElementByKey(key) as HTMLElement;
          if(!li) {
            this.removeBatch([key]);
          } else {
            simulateClickEvent(li);
          }
        }
      });
      this.searchSection = this.selectorSearch.section;
      this.inputSearch = this.selectorSearch.inputSearch;
      this.input = this.selectorSearch.input;
      this.children.unshift(this.selectorSearch.gradient, this.selectorSearch.section.container);
    } else {
      this.scrollable.attachBorderListeners();
    }

    attachClickEvent(this.container, async(e) => {
      const target = findUpAttribute(e.target, 'data-peer-id') as HTMLElement;

      if(
        !target ||
        (!target.classList.contains('row') && !target.classList.contains('btn-primary'))
      ) return;
      cancelEvent(e);
      if(this.freezed || target.classList.contains('is-disabled')) return;
      focusAfterPick(e);

      let key: PeerId | string = target.dataset.peerId!;
      key = key.isPeerId() ? key.toPeerId() : key;

      if(key.isPeerId() && target.classList.contains('is-premium-locked')) {
        wrapPeerTitle({peerId: key, onlyFirstName: true}).then((title) => {
          toastNew({
            langPackKey: 'OnlyPremiumCanMessage',
            langPackArguments: [
              title,
              anchorCallback(() => {
                hideToast();
                hotReloadGuard.showPremiumPopup();
              })
            ]
          });
        });
        return;
      }

      const adding = !this.selected.has(key);
      if(this.onSelect) {
        const result = await this.onSelect(key, adding, e);
        if(result === false) {
          return;
        }
      }

      const result = adding ? this.add({key}) : this.multiSelect === 'enabled' && this.remove(key);
      if(!result) {
        return;
      }

      this.toggleElementCheckboxByKey(key, adding);
    });

    if(this.multiSelect === 'hidden') {
      let target: HTMLElement;
      let key: PeerId | string;
      const contextMenuButtons: ButtonMenuItemOptionsVerifiable[] = [{
        icon: 'select',
        text: 'SelectChat',
        onClick: () => {
          this.setMultiSelectMode('enabled');
          simulateClickEvent(target);
        },
        verify: () => !this.selected.has(key)
      }, {
        icon: 'close',
        text: 'Deselect',
        onClick: () => {
          simulateClickEvent(target);
        },
        verify: () => this.selected.has(key)
      }];

      createContextMenu({
        listenTo: this.container,
        buttons: contextMenuButtons,
        findElement: (e) => findUpAttribute(e.target, 'data-peer-id') as HTMLElement,
        onOpen: (_e, _target) => {
          target = _target;
          key = target.dataset.peerId!;
          key = key.isPeerId() ? key.toPeerId() : key;
        },
        listenerSetter: this.listenerSetter,
        middleware: this.middlewareHelper.get()
      });
    }

    this.scrollable.onScrolledBottom = () => {
      this.getMoreResults();
    };

    this.appendTo.append(this.container);

    const onChatParticipant = (
      participant: ChannelParticipant | ChatParticipant | undefined,
      peerId: PeerId,
      needAdd?: boolean
    ) => {
      needAdd ??= !!(participant && this.channelParticipantsUpdateFilter?.(participant));
      if(needAdd && participant) {
        // * a row says whether they own the chat: drawn anew when that has changed hands
        const wasCreator = isParticipantCreator(this.participants.get(peerId));
        this.participants.set(peerId, participant);
        if(wasCreator !== isParticipantCreator(participant)) this.deletePeerId(peerId);
      } else {
        this.participants.delete(peerId);
      }

      if(needAdd) {
        this.renderResultsFunc([peerId], false, 'channelParticipants');
      } else {
        this.deletePeerId(peerId);
      }
    };

    if(this.channelParticipantsUpdateFilter) this.listenerSetter.add(rootScope)('chat_participant', (update) => {
      if(update.channel_id.toPeerId(true) !== (this.channelParticipantsUpdatePeerId ?? this.peerId)) {
        return;
      }

      onChatParticipant(update.new_participant, update.user_id.toPeerId(false));
    });

    // * the member's rights are edited from what is kept here, and saved with their tag
    if(this.channelParticipantsUpdateFilter) this.listenerSetter.add(rootScope)('chat_participant_rank', ({chatId, userId, rank}) => {
      const peerId = userId.toPeerId(false);
      const participant = this.participants.get(peerId);
      if(participant && chatId.toPeerId(true) === (this.channelParticipantsUpdatePeerId ?? this.peerId)) {
        this.participants.set(peerId, {...participant, rank: rank || undefined} as typeof participant);
      }
    });

    if(
      this.channelParticipantsUpdateFilter &&
      apiManagerProxy.getPeer(this.peerId)?._ === 'chat'
    ) {
      this.listenerSetter.add(rootScope)('chat_full_update', async(chatId) => {
        if(chatId.toPeerId(true) !== this.peerId) {
          return;
        }

        const middleware = this.middlewareHelperLoader.get();
        const chatFull = await this.managers.appProfileManager.getChatFull(this.peerId.toChatId()) as ChatFull.chatFull;
        if(!middleware()) {
          return;
        }

        const change = getChatMembersListChange(chatFull.participants, this.participants.keys());
        if(!change) {
          return;
        }

        for(const participant of change.draw) {
          onChatParticipant(participant, getParticipantPeerId(participant));
        }

        for(const peerId of change.remove) {
          onChatParticipant(this.participants.get(peerId), peerId, false);
        }
      });
    }

    options.middleware.onDestroy(() => {
      this.destroy();
    });

    if(!options.noInstantLoad) {
      this.loadFirst();
    }

    if(!hadScrollable) {
      (this.scrollable as Scrollable).append(...this.children);
    }
  }

  public loadFirst() {
    if(this.loadedFirst) {
      return;
    }

    this.loadedFirst = true;
    setTimeout(() => {
      const getResultsPromise = this.getMoreResults() as Promise<any>;
      if(this.onFirstRender) {
        getResultsPromise.then(() => {
          this.onFirstRender();
        });
      }
    }, 0);
  }

  public static convertPeerTypes(types: TelegramChoosePeerType[]) {
    const isPeerTypeMap: {
      [type in typeof types[0]]: IsPeerType
    } = {
      bots: 'isBot',
      users: 'isRegularUser',
      groups: 'isAnyGroup',
      channels: 'isBroadcast'
    };

    const filterPeerTypeBy: IsPeerType[] = types.map((type) => isPeerTypeMap[type]);
    return filterPeerTypeBy;
  }

  public setLimit(limit: number, callback: AppSelectPeers['limitCallback']) {
    this.limit = limit;
    this.limitCallback = callback;
  }

  public destroy() {
    this.tempIds = {}; // what is still loading has nowhere to go
    this.middlewareHelper.destroy();
    this.emptySearchPlaceholderMiddlewareHelper?.destroy();
    this.listenerSetter.removeAll();
    this.dialogsPlaceholder?.removeWithoutUnmounting();
    this.selectorSearch?.destroy();
    this.inputSearch?.remove();
  }

  public deletePeerId(peerId: PeerId) {
    for(const list of [this.list, this.oldList, ...this.pendingLists]) {
      // * the row itself: a row above can name the same peer in its subtitle
      const el = list?.querySelector(`:scope > [data-peer-id="${peerId}"]`);
      const dialogElement = (el as any)?.dialogElement;
      if(dialogElement) {
        dialogElement.remove();
      } else {
        el?.remove();
      }
    }

    this.renderedPeerIds.delete(peerId);
    this.channelParticipantsSkipped.delete(peerId);

    if(this.promise) {
      return;
    }

    // Rows taken out at the top fire no scroll event, the only other thing that asks for the next page.
    // Measured anew: after scrolling back up the triggers alone would still hold the end of the list for left behind
    if(this.getRowCount()) {
      this.processPlaceholderOnResults();
      this.scrollable.onScroll();
    } else {
      this.getMoreResults();
    }
  }

  private _setFolderId(value: string) {
    this.folderId = (value ? FOLDER_ID_ALL : this.selectedFolderId) ?? FOLDER_ID_ALL;
  }

  private onInput = () => {
    const value = this.inputSearch.value;
    if(this.query === value) {
      return;
    }

    if(this.peerType.includes('contacts') || this.peerType.includes('dialogs')) {
      this.cachedContacts = undefined;
    }

    if(this.peerType.includes('dialogs')) {
      this._setFolderId(value);
      this.offsetIndex = 0;
    }

    for(const i in this.tempIds) {
      // @ts-ignore
      ++this.tempIds[i];
    }

    // a list from a still-pending previous search was never shown and goes now
    if(this.oldList) {
      this.listMiddlewareHelper.destroy();
    } else {
      this.oldList = this.list;
      this.oldListMiddlewareHelper = this.listMiddlewareHelper;
    }
    this.list = hotReloadGuard.appDialogsManager.createChatList();
    this.listMiddlewareHelper = this.middlewareHelper.get().create();

    this.promise = undefined;
    this.query = value;
    this.onSearchChange?.(value);
    this.renderedPeerIds.clear();
    this.prependedPeerIds = false;
    this.needSwitchList = true;
    this.middlewareHelperLoader.clean();

    this.loadedWhat = {};
    if(this.peerType.includes('dialogs')) {
      this.loadedWhat.dialogs = false;
      this.loadedWhat.archived = false;
      this.loadedWhat.contacts = false;
    }

    if(this.peerType.includes('contacts')) {
      this.loadedWhat.contacts = false;
    }

    if(this.peerType.includes('channelParticipants')) {
      this.loadedWhat.channelParticipants = false;
      this.channelParticipantsSkipped.clear();
    }

    if(this.peerType.includes('custom')) {
      this.loadedWhat.custom = false;
    }

    if(this.oldList && this.getRowCount(this.oldList)) {
      this.emptySearchPlaceholderHideSetter?.(true);
    }

    this.getMoreResults();
  };

  public clearInput() {
    this.inputSearch.value = '';
    this.onInput();
  }

  private async renderSaved() {
    if(
      !this.exceptSelf &&
      !this.offsetIndex &&
      this.folderId === FOLDER_ID_ALL &&
      this.peerType.includes('dialogs') &&
      (!this.query || await this.managers.appUsersManager.testSelfSearch(this.query, I18n.format('SavedMessages', true)))
    ) {
      await this.renderResultsFunc([rootScope.myId]);
    }
  }

  private getTempId(type: keyof AppSelectPeers['tempIds']) {
    this.tempIds[type] ??= 0;
    const tempId = ++this.tempIds[type];
    return {
      tempId,
      middleware: () => this.tempIds[type] === tempId
    };
  }

  private async getMoreDialogs(): Promise<any> {
    if(this.loadedWhat.dialogs && this.loadedWhat.archived) {
      return;
    }

    const pageCount = windowSize.height / 56 * 1.25 | 0;

    const {middleware} = this.getTempId('dialogs');
    const promise = this.managers.dialogsStorage.getDialogs({
      query: this.query,
      offsetIndex: this.offsetIndex,
      limit: pageCount,
      filterId: this.folderId,
      skipMigrated: true
    });

    promise.catch(() => {
      if(!middleware()) {
        return;
      }

      this.loadedWhat[this.loadedWhat.dialogs ? 'archived' : 'dialogs'] = true;
    });

    const [value, indexKey] = await Promise.all([
      promise,
      this.managers.dialogsStorage.getDialogIndexKeyByFilterId(this.folderId)
    ]);
    if(!middleware()) {
      return;
    }

    let dialogs = value.dialogs as Dialog[];
    if(dialogs.length) {
      const newOffsetIndex = getDialogIndex(dialogs[dialogs.length - 1], indexKey) || 0;

      dialogs = dialogs.slice();

      if(this.chatRightsActions) {
        dialogs = await filterAsync(dialogs, (d) => this.filterByRights(d.peerId!));
        if(!middleware()) {
          return;
        }
      }

      await this.renderSaved();
      if(!middleware()) {
        return;
      }

      this.offsetIndex = newOffsetIndex;
    }

    await this.renderResultsFunc(dialogs.map((dialog) => dialog.peerId!));

    if(value.isEnd) {
      if(!this.loadedWhat.dialogs) {
        await this.renderSaved();
        if(!middleware()) {
          return;
        }

        this.loadedWhat.dialogs = true;

        if(this.selectedFolderId !== undefined) {
          this.loadedWhat.archived = true;
        } else {
          this.offsetIndex = 0;
          this.folderId = 1;
          return this.getMoreDialogs();
        }
      } else {
        this.loadedWhat.archived = true;
      }

      if(this.canLoadContacts()) {
        return this.getMoreContacts();
      }
    } else if(this.renderedPeerIds.size < pageCount) {
      return this.getMoreDialogs();
    }
  }

  private async filterByRights(peerId: PeerId) {
    const peer = apiManagerProxy.getPeer(peerId);
    if(peerId.isUser()) {
      const isSending = this.chatRightsActions.some(isSendRight);
      return !isSending || canSendToUser(peer as User.user);
    } else if(this.chatRightsActions.every((action) => hasRights(peer as Chat.chat, action))) {
      return true;
    }

    return false;
  }

  private canLoadContacts() {
    return !(this.loadedWhat.contacts || !REAL_FOLDERS.has(this.folderId));
  }

  private async getMoreContacts() {
    if(!this.canLoadContacts()) {
      return;
    }

    const isGlobalSearch = this.peerType.includes('contacts');
    const pageCount = windowSize.height / 56 * 1.25 | 0;

    if(!this.cachedContacts) {
      const {middleware} = this.getTempId('contacts');
      // a search the server refused leaves what is found here
      const searchPromise = this.query ?
        this.managers.appUsersManager.searchContacts(this.query).catch((): undefined => undefined) :
        undefined;
      const promise: Promise<PeerId[]> = isGlobalSearch ?
        this.managers.appUsersManager.getContactsPeerIds(this.query) :
        Promise.resolve([]);

      promise.catch(() => {
        if(!middleware()) {
          return;
        }

        this.loadedWhat.contacts = true;
      });

      const filter = (peerIds: PeerId[]) => this.chatRightsActions ?
        filterAsync(peerIds, (peerId) => this.filterByRights(peerId)) :
        peerIds;
      const contacts = (await filter(await promise)).slice();
      if(!middleware()) {
        return;
      }

      if(searchPromise) {
        await this.renderResultsFunc(contacts.splice(0, pageCount), undefined, 'contacts');
        if(!middleware()) {
          return;
        }

        // rows of the previous search would take clicks for as long as the server is answering
        this.mountList();
        if(this.getRowCount()) {
          this.processPlaceholderOnResults();
        } else {
          const loading = i18n('Loading');
          loading.classList.add('selector-loading');
          this.emptySearchPlaceholderHideSetter?.(true);
          this.list.after(loading);
          const onEnd = () => loading.remove();
          searchPromise.then(onEnd);
          this.middlewareHelperLoader.get().onClean(onEnd);
        }
      }

      const searchResult = await searchPromise;
      if(!middleware()) {
        return;
      }

      let peerIds = contacts;
      if(searchResult) {
        let resultPeerIds = isGlobalSearch ? searchResult.my_results.concat(searchResult.results) : searchResult.my_results;
        if(!this.peerType.includes('dialogs')) {
          resultPeerIds = resultPeerIds.filter((peerId) => peerId.isUser());
        }

        resultPeerIds = await filter(resultPeerIds);
        if(!middleware()) {
          return;
        }

        peerIds = filterUnique(contacts.concat(resultPeerIds));
      }

      this.cachedContacts = peerIds;
    }

    const cachedContacts = this.cachedContacts;
    const arr = cachedContacts.splice(0, pageCount);
    await this.renderResultsFunc(arr, undefined, 'contacts');

    // * told either way: a page whose rows were all left out is not the end of the list
    if(this.cachedContacts === cachedContacts) {
      this.loadedWhat.contacts = !cachedContacts.length;
    }
  }

  private async getMoreChannelParticipants() {
    if(this.loadedWhat.channelParticipants) {
      return;
    }

    const pageCount = 50; // same as in group permissions to use cache

    let filter: ChannelParticipantsFilter;
    if(this.channelParticipantsFilter) {
      filter = typeof(this.channelParticipantsFilter) === 'function' ?
        this.channelParticipantsFilter(this.query) :
        this.channelParticipantsFilter;
    } else {
      filter = {
        _: 'channelParticipantsSearch',
        q: this.query
      };
    }

    const {middleware} = this.getTempId('channelParticipants');
    const promise = this.managers.appProfileManager.getParticipants({
      id: this.peerId.toChatId(),
      filter,
      limit: pageCount,
      offset: this.getChannelParticipantsOffset()
    });

    promise.catch(() => {
      if(!middleware()) {
        return;
      }

      this.loadedWhat.channelParticipants = true;
    });

    const chatParticipants = await promise;
    if(!middleware()) {
      return;
    }

    const {participants} = chatParticipants;

    const peerIds = participants.map((participant) => {
      const peerId = getParticipantPeerId(participant);
      this.participants.set(peerId, participant);
      return peerId;
    });
    const rowsBefore = this.getRowCount();
    await this.renderResultsFunc(peerIds, undefined, 'channelParticipants');
    if(!middleware()) {
      return;
    }

    if(this.getRowCount() - rowsBefore < peerIds.length) {
      const rowPeerIds = new Set(Array.from(this.list.children, (row) => (row as HTMLElement).dataset.peerId));
      for(const peerId of peerIds) {
        if(!rowPeerIds.has('' + peerId) && this.participants.has(peerId)) {
          this.channelParticipantsSkipped.add(peerId);
        }
      }
    }

    const count = (chatParticipants as ChannelsChannelParticipants.channelsChannelParticipants).count ?? participants.length;

    if(this.getChannelParticipantsOffset() >= count || participants.length < pageCount) {
      this.loadedWhat.channelParticipants = true;
    }
  }

  // Count filtered-out members too, or an entirely excluded server page can be requested forever.
  private getChannelParticipantsOffset() {
    return this.getRowCount() + this.channelParticipantsSkipped.size;
  }

  private getRowCount(list: HTMLElement = this.list) {
    return list.childElementCount - (this.listHeaders?.get(list)?.size || 0);
  }

  private async _getMoreCustom() {
    if(this.loadedWhat.custom) {
      return;
    }

    const {middleware} = this.getTempId('custom');
    const promise = this.getMoreCustom(this.query, middleware);

    promise.catch(() => {
      if(!middleware()) {
        return;
      }

      this.loadedWhat.custom = true;
    });

    const res = await promise;
    if(!middleware()) {
      return;
    }

    const {result, isEnd} = res;

    await this.renderResultsFunc(result, undefined, 'custom');
    if(!middleware()) {
      return;
    }

    this.loadedWhat.custom = !!isEnd;
  }

  checkForTriggers = () => {
    this.scrollable.checkForTriggers();
  };

  private _getMoreResults(): Promise<any> | undefined {
    if(!this.query && !this.prependedPeerIds && this.prependPeerIds?.length) {
      this.prependedPeerIds = true;
      return Promise.resolve(this.renderResultsFunc(this.prependPeerIds))
      .then((): Promise<any> | undefined => this._getMoreResults());
    }

    if(this.channelParticipantsFirst && this.peerType.includes('channelParticipants') && !this.loadedWhat.channelParticipants) {
      return this.getMoreChannelParticipantsStage();
    }

    if((this.peerType.includes('dialogs')) && !this.loadedWhat.archived) {
      return this.getMoreSomething('dialogs');
    }

    if((this.peerType.includes('contacts') || this.peerType.includes('dialogs')) && !this.loadedWhat.contacts && this.canLoadContacts()) {
      return this.getMoreSomething('contacts');
    }

    if(this.peerType.includes('channelParticipants') && !this.loadedWhat.channelParticipants) {
      return this.getMoreChannelParticipantsStage();
    }

    if(this.peerType.includes('custom') && !this.loadedWhat.custom) {
      return this.getMoreSomething('custom');
    }
  }

  private getMoreChannelParticipantsStage(): Promise<any> {
    const middleware = this.middlewareHelperLoader.get();
    return this.getMoreSomething('channelParticipants').then(() => {
      if(middleware() && this.loadedWhat.channelParticipants) {
        // Start the next stage here because an empty participant list cannot scroll to request it.
        return this._getMoreResults();
      }
    });
  }

  private processPlaceholderOnResults = () => {
    const length = this.getRowCount();
    if(!length) {
      if(!this.emptySearchPlaceholderMiddlewareHelper) {
        this.emptySearchPlaceholderMiddlewareHelper = getMiddleware();
        const middleware = this.emptySearchPlaceholderMiddlewareHelper.get();

        createRoot((dispose) => {
          const [query, setQuery] = createSignal(this.query);
          const [description, setDescription] = createSignal<JSX.Element>();
          const [hide, setHide] = createSignal(false);
          this.emptySearchPlaceholderQuerySetter = setQuery;
          this.emptySearchPlaceholderHideSetter = setHide;
          middleware.onClean(dispose);
          createEffect(() => {
            const query$ = query();
            setDescription(
              query$.trim() ?
                i18n('RequestJoin.List.SearchEmpty', [wrapEmojiText(query$)]) :
                i18n('Search.EmptyQuery')
            );
          });

          createEffect(() => {
            this.section.container.classList.toggle('is-visible', hide());
          });

          emptyPlaceholder({
            middleware,
            title: () => i18n('SearchEmptyViewTitle'),
            description,
            hide
          }).then((container) => {
            if(!middleware() || !container) {
              return;
            }

            this.heightContainer.append(container);
          });
        });
        return;
      } else {
        this.dialogsPlaceholder?.detach(length);
        this.emptySearchPlaceholderHideSetter(false);
        this.emptySearchPlaceholderQuerySetter(this.query);
      }
    } else {
      this.dialogsPlaceholder?.detach(length);
      this.emptySearchPlaceholderHideSetter?.(true);
      this.emptySearchPlaceholderQuerySetter?.(this.query);
    }
  };

  private getMoreResults(): Promise<void> {
    if(this.promise) {
      return this.promise;
    }

    const loadPromise = this._getMoreResults();
    if(!loadPromise) {
      this.processPlaceholderOnResults();
      return Promise.resolve();
    }

    const middleware = this.middlewareHelperLoader.get();
    const promise: Promise<void> = this.promise = loadPromise.catch((err) => {
      console.error('get more result error', err);
    }).then((): Promise<void> | void => {
      if(this.promise === promise) {
        this.promise = undefined;
      }

      if(middleware()) {
        this.mountList();

        const loadedWhatValues = Object.values(this.loadedWhat);
        const loadedAll = loadedWhatValues.every((v) => v);

        const length = this.getRowCount();
        if(loadedAll && !length) {
          this.dialogsPlaceholder?.detach(length);
          return this.processPlaceholderOnResults();
        } else if(length || loadedAll) {
          this.dialogsPlaceholder?.detach(length);
          this.emptySearchPlaceholderHideSetter?.(true);
        }
      }

      this.checkForTriggers();
      return this.promise;
    });

    return promise;
  }

  /** What the rows put in `list` live by: the list itself, which a new search keeps on screen until its results take its place */
  public getRowsMiddleware() {
    return this.listMiddlewareHelper.get();
  }

  private mountList() {
    if(!this.oldList) {
      return;
    }

    this.oldList.replaceWith(this.list);
    this.oldList = undefined;
    this.oldListMiddlewareHelper?.destroy();
    this.oldListMiddlewareHelper = undefined;
  }

  private getMoreSomething(peerType: SelectSearchPeerType) {
    const map: {[type in SelectSearchPeerType]: () => Promise<any>} = {
      dialogs: this.getMoreDialogs,
      contacts: this.getMoreContacts,
      channelParticipants: this.getMoreChannelParticipants,
      custom: this._getMoreCustom
    };

    const promise = map[peerType].call(this);
    return promise;
  }

  private async renderResults(peerIds: PeerId[], append?: boolean, stage?: SelectSearchPeerType) {
    const middleware = this.middlewareHelperLoader.get();
    const list = this.list;

    if(!this.peerType.includes('dialogs') && this.loadedWhat.contacts) {
      peerIds = await filterAsync(peerIds, (peerId) => {
        return this.managers.appUsersManager.isNonContactUser(peerId);
      });
    }

    if(!middleware()) {
      return;
    }

    // Keep the whole batch detached until titles, avatars and subtitles are ready.
    const container = document.createElement('div');
    this.pendingLists.add(container);
    // Concurrent participant updates must keep their insertion order, not their load order.
    const position = document.createComment('');
    const headerKey = stage && this.getStageHeader?.(stage, this.query);
    const getHeader = () => headerKey && this.listHeaders?.get(list)?.get(stage);
    const header = getHeader();
    if(append === false && header) header.after(position);
    else list[append === false ? 'prepend' : 'append'](position);
    const rowsMiddleware = this.getRowsMiddleware();
    const cancelled = new Promise<void>((resolve) => middleware.onClean(resolve));
    const dialogElements: DialogElement[] = [];
    let mounted = false;
    const checkboxes: {key: PeerId, input: HTMLInputElement}[] = [];
    const promises = peerIds.map(async(key) => {
      const additionalParams = this.additionalDialogParams?.(key);
      const dialogLoadPromises = additionalParams?.loadPromises || [];
      const dialogElement = hotReloadGuard.appDialogsManager.addDialogNew({
        peerId: this.getPeerIdFromKey?.(key) ?? key,
        rippleEnabled: this.rippleEnabled,
        avatarSize: this.avatarSize,
        meAsSaved: this.meAsSaved,
        append,
        wrapOptions: {
          middleware: rowsMiddleware
        },
        withStories: this.withStories,
        ...additionalParams,
        container,
        loadPromises: dialogLoadPromises
      });
      dialogElements.push(dialogElement);
      const rowMiddleware = dialogElement.middlewareHelper?.get() ?? rowsMiddleware;

      if(this.getPeerIdFromKey) {
        dialogElement.container.dataset.peerId = key as any as string;
      }

      const {dom} = dialogElement;

      if(this.design === 'square') {
        dom.containerEl.classList.add(ROW_WITH_CHECKBOX_AND_MEDIA_CLASS);
        dialogElement.media?.classList.add(ROW_SELECTION_MEDIA_CLASS);
      }

      const isLocked = !!this.lockedPeerIds?.has(key);
      if(isLocked) {
        dom.containerEl.classList.add('is-disabled');
        setAriaDisabled(dom.containerEl, true);
      }

      if(this.multiSelect !== 'disabled') {
        const selected = isLocked || this.selected.has(key);
        const checkbox = this.checkbox(selected, undefined, dom.titleSpan);
        if(this.design === 'square') {
          checkbox.classList.add(ROW_SELECTION_CHECKBOX_CLASS);
        }
        const input = checkbox.querySelector('input')!;
        if(isLocked) input.disabled = true;
        else checkboxes.push({key, input});
        if(this.checkboxSide === 'right') {
          dom.containerEl.classList.add(ROW_WITH_CHECKBOX_CLASS);
          dom.containerEl.append(checkbox);
        } else {
          dom.containerEl.prepend(checkbox);
        }
      }

      const prepare = async() => {
        let subtitleEl: HTMLElement | DocumentFragment | undefined;
        if(this.getSubtitleForElement) {
          subtitleEl = await this.getSubtitleForElement(key, rowMiddleware);
        }

        if(!middleware() || !rowMiddleware()) {
          return;
        }

        if(!subtitleEl) {
          subtitleEl = await this.wrapSubtitle(key);
        }

        if(!middleware() || !rowMiddleware()) {
          return;
        }

        dom.lastMessageSpan.append(subtitleEl);

        if(this.processElementAfter) {
          await this.processElementAfter(key, dialogElement);
        }
      };

      return Promise.race([
        Promise.all([...dialogLoadPromises, prepare()]),
        new Promise<void>((resolve) => rowMiddleware.onClean(resolve)),
        cancelled
      ]);
    });

    try {
      await Promise.all(promises);
      if(!middleware()) {
        return;
      }

      for(const {key, input} of checkboxes) {
        input.checked = this.selected.has(key);
      }

      const rows: Element[] = [...container.children];
      if(rows.length && headerKey && !getHeader()) {
        rows.unshift(this.createStageHeader(list, stage, headerKey, rowsMiddleware));
      }

      position.replaceWith(...rows);
      mounted = true;
    } finally {
      position.remove();
      this.pendingLists.delete(container);
      if(!mounted) {
        dialogElements.forEach((dialogElement) => dialogElement.destroy());
      }
    }
  }

  private createStageHeader(list: HTMLElement, stage: SelectSearchPeerType, key: LangPackKey, middleware: Middleware) {
    const header = wrapSolidComponent(() => (
      <SectionName class="selector-list-header">{i18n(key)}</SectionName>
    ), middleware);
    this.listHeaders ??= new WeakMap();
    let headers = this.listHeaders.get(list);
    if(!headers) this.listHeaders.set(list, headers = new Map());
    headers.set(stage, header);
    return header;
  }

  public async wrapSubtitle(peerId: PeerId) {
    const managers = bindManagersToSession(this.managers);
    let subtitleEl: HTMLElement;
    if(peerId.isAnyChat()) {
      subtitleEl = await getChatMembersString(peerId.toChatId());
    } else if(peerId === rootScope.myId) {
      subtitleEl = i18n(this.selfPresence);
    } else {
      subtitleEl = getUserStatusString(await managers.appUsersManager.getUser(peerId.toUserId()));
    }

    return subtitleEl;
  }

  public checkbox(
    selected?: boolean,
    color: CheckboxFieldOptions['color'] = 'secondary',
    label?: HTMLElement | string
  ) {
    const checkboxField = new CheckboxField({
      round: this.design === 'round',
      color
    });
    if(selected) {
      checkboxField.input.checked = selected;
    }
    if(typeof(label) === 'string') checkboxField.input.setAttribute('aria-label', label);
    else if(label) labelControl(checkboxField.input, label);

    return checkboxField.label;
  }

  public static renderEntity = SelectorSearch.renderEntity;

  public add({
    key,
    title,
    scroll = true,
    fireOnChange = true,
    fallbackIcon
  }: {
    key: PeerId | string,
    title?: string | HTMLElement,
    scroll?: boolean,
    fireOnChange?: boolean,
    fallbackIcon?: Icon
  }): boolean | ReturnType<typeof SelectorSearch['renderEntity']> {
    if(this.limit && this.selected.size >= this.limit) {
      this.limitCallback?.();
      return false;
    }

    const added = !this.selected.has(key);
    this.selected.add(key);
    if(added) {
      this.changes.push({key, add: true});
    }

    if(this.multiSelect !== 'enabled' || !this.input) {
      fireOnChange && this.dispatchOnChange();
      return this.multiSelect !== 'disabled';
    }

    if(this.query.trim()) {
      this.clearInput();
    }

    const rendered = this.selectorSearch.addChip({
      key,
      middleware: this.middlewareHelper.get(),
      title,
      scroll,
      fallbackIcon,
      primary: true
    });
    fireOnChange && this.dispatchOnChange();

    return rendered;
  }

  public remove(key: PeerId | string, fireOnChange = true): boolean {
    const onRemoved = () => {
      const removed = this.selected.delete(key);
      if(removed) {
        this.changes.push({key, add: false});
      }
      fireOnChange && this.dispatchOnChange();
    };

    onRemoved();

    if(this.selectorSearch) {
      this.selectorSearch.removeChip(key);
    }

    return true;
  }

  public getSelected() {
    return [...this.selected];
  }

  public getElementByKey(key: PeerId | string) {
    return this.container.querySelector<HTMLElement>(`.row[data-peer-id="${key}"]`);
  }

  public toggleElementCheckboxByKey(key: PeerId | string, checked?: boolean) {
    const checkboxes = this.findCheckboxes(key);
    const value = checked === undefined ? undefined : checked;
    checkboxes.forEach((checkbox) => checkbox.checked = value ?? !checkbox.checked);
  }

  public addBatch(values: any[]) {
    if(!values.length) {
      return;
    }

    values.forEach((value) => {
      this.add({
        key: value,
        scroll: false,
        fireOnChange: false
      });
      this.toggleElementCheckboxByKey(value, true);
    });

    this.dispatchOnChange();
  }

  public removeBatch(values: any[], fireOnChange = true) {
    if(!values.length) {
      return;
    }

    values.forEach((value) => {
      this.remove(value, false);
      this.toggleElementCheckboxByKey(value, false);
    });

    if(fireOnChange) {
      this.dispatchOnChange();
    }
  }

  private dispatchOnChange() {
    const changes = this.changes;
    this.changes = [];
    // * important order here
    // * onChange should be fired with old multiselect state
    this.onChange?.(this.selected.size, changes);
    if(!this.selected.size && this.multiSelectWasHidden) {
      this.setMultiSelectMode('hidden');
    }
  }

  private findCheckboxes(key: PeerId | string): HTMLInputElement[] {
    const query = `[data-peer-id="${key}"] input`;
    const containers: Element[] = [this.container];

    return containers.flatMap((c) => [...c.querySelectorAll<HTMLInputElement>(query)]);
  }

  public addInitial(values: any[]) {
    if(!values?.length) {
      return;
    }

    this.addBatch(values);

    this.selectorSearch && window.requestAnimationFrame(() => {
      this.selectorSearch.scrollToInput(FocusDirection.Static);
    });
  }

  public setMultiSelectMode(mode: AppSelectPeers['multiSelect']) {
    this.multiSelect = mode;
    this.container.classList.toggle('selector-multiselect-hidden', mode === 'hidden');
  }

  public setFolderId(folderId: number) {
    const willBeFolderId = folderId || undefined;
    if(this.selectedFolderId === willBeFolderId) {
      return;
    }

    this.selectedFolderId = willBeFolderId;
    if(!this.loadedFirst) {
      this._setFolderId('');
      return;
    }

    this.reload();
  }

  public reload() {
    this.query = '\x01'; // force onInput to detect a change
    this.onInput();
  }
}
