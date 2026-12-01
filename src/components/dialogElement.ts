import {PINNED_DIALOG_CLASS_NAME} from '@components/dialogsPinnedReorder';
import attachDialogFolderTags, {DialogFolderTags, DialogFolderTagsContext} from '@components/folderTags/dialogFolderTags';
import rootScope from '@lib/rootScope';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import Button from '@components/button';
import SetTransition from '@components/singleTransition';
import liteMode from '@helpers/liteMode';
import sequentialDom from '@helpers/sequentialDom';
import Modes from '@config/modes';
import PeerTitle from '@components/peerTitle';
import I18n, {i18n} from '@lib/langPack';
import findUpTag from '@helpers/dom/findUpTag';
import crossfadeContent, {getCrossfadingTo, STATUS_CROSSFADE_DURATION} from '@helpers/dom/crossfadeContent';
import {TextHighlight} from '@helpers/dom/textHighlight';
import isInDOM from '@helpers/dom/isInDOM';
import {NULL_PEER_ID} from '@appManagers/constants';
import groupCallActiveIcon from '@components/groupCallActiveIcon';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import middlewarePromise from '@helpers/middlewarePromise';
import cancelEvent from '@helpers/dom/cancelEvent';
import noop from '@helpers/noop';
import {getMiddleware, MiddlewareHelper} from '@helpers/middleware';
import {attachRowController, createRowSortableIcon, RowMediaSizeType, type RowTsxController} from '@components/rowTsxController'
import {avatarNew} from '@components/avatarNew';
import Icon from '@components/icon';
import {isForumTopic, isSavedDialog} from '@appManagers/utils/dialogs/isDialog';
import {ChatType} from '@components/chat/chatType';
import {BADGE_TRANSITION_TIME} from '@components/autonomousDialogList/constants';
import {setRollingText} from '@components/animatedCounter';
import {createUniqueId} from 'solid-js';

import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export const DIALOG_LIST_ELEMENT_TAG = 'A';

export function findDialogListElement(target: EventTarget) {
  return findUpTag(target, DIALOG_LIST_ELEMENT_TAG);
}

/**
 * The chat a row of a chat list opens: a row of a channel's direct messages names the subscriber and keeps the channel
 * in its parent, a topic's row keeps the topic in its thread
 */
export function getDialogElementChat(element: HTMLElement) {
  const peerId = element.dataset.peerId.toPeerId();
  const monoforumParentPeerId = +element.dataset.monoforumParentPeerId || undefined;
  return {
    peerId: monoforumParentPeerId || peerId,
    monoforumThreadId: monoforumParentPeerId ? peerId : undefined,
    threadId: +element.dataset.threadId || undefined
  };
}

export type DialogDom = {
  avatarEl: ReturnType<typeof avatarNew>,
  captionDiv: HTMLElement,
  titleSpan: HTMLSpanElement,
  titleSpanContainer: HTMLSpanElement,
  statusSpan: HTMLSpanElement,
  lastTimeSpan: HTMLSpanElement,
  /** the pill a pinned row's time stands in, with the pin in front of it */
  timePill?: HTMLElement,
  /** the grip a pinned row is dragged by while its list can be reordered */
  sortableIcon?: HTMLElement,
  unreadBadge?: HTMLElement,
  unreadAvatarBadge?: HTMLElement,
  callIcon?: ReturnType<typeof groupCallActiveIcon>,
  mentionsBadge?: HTMLElement,
  reactionsBadge?: HTMLElement,
  pollVotesBadge?: HTMLElement,
  /** an unread incoming Gram transfer, in the mention's place */
  gramBadge?: HTMLElement,
  /** opens a bot's main mini app without opening the chat */
  botAppButton?: HTMLElement,
  lastMessageSpan: HTMLSpanElement,
  containerEl: HTMLElement,
  listEl: HTMLElement,
  subtitleEl: HTMLElement,
  mutedIcon?: HTMLElement,

  titleWrapOptions?: WrapSomethingOptions;

  /**
   * Signature of the last successfully rendered subtitle. Every dialog event
   * (read, mark unread, notify settings, filter update) runs the whole
   * `setLastMessage` pipeline, so without it the subtitle is torn down and
   * rebuilt — custom emoji, media thumbs and all — for updates that cannot
   * have changed a single character of it.
   */
  lastMessageRenderKey?: string,
  /**
   * The nodes that signature was rendered as. Plenty of other places
   * (community dialogs, search results, sidebar pickers) write their own
   * subtitle into `lastMessageSpan`, so a matching key alone does not mean the
   * rendered subtitle is still the one in the DOM.
   */
  lastMessageRenderParts?: HTMLElement[],
  /**
   * The lifetime of what the subtitle in the row wraps (the custom emoji of the text, a spoiler over
   * the media) - a child of the row's own, destroyed when another subtitle takes its place
   */
  subtitleMiddlewareHelper?: MiddlewareHelper,
  /** search-result rows: the query lit up inside the rendered message text */
  textHighlight?: TextHighlight,
  /**
   * The row shows an activity ("typing…", `setDialogTyping`) and the subtitle leaves it alone until
   * it is over. Not read off `user-typing`: the class only goes when the subtitle is rendered back
   * in, and that render can be cut short by the next dialog update - which would then see the class
   * and skip its own render too, leaving the row typing for good.
   */
  showsActivity?: boolean,

  setLastMessagePromise?: CancellablePromise<void>,
  setUnreadMessagePromise?: CancellablePromise<void>
};

export function setPromiseMiddleware<T extends {[smth in K as K]?: CancellablePromise<void>}, K extends keyof T>(obj: T, key: K) {
  const oldPromise: CancellablePromise<void> = obj[key] as any;
  oldPromise?.reject();

  // @ts-ignore
  const deferred = obj[key] = deferredPromise<void>();
  deferred.catch(() => {}).finally(() => {
    if((obj[key] as any) === deferred) {
      delete obj[key];
    }
  });

  const middleware = middlewarePromise(() => (obj[key] as any) === deferred);
  return {deferred, middleware};
}

export function disposeTextHighlight(dom: DialogDom) {
  dom.textHighlight?.dispose();
  dom.textHighlight = undefined;
}

/**
 * Puts the subtitle of a row in - crossfading from the activity it takes the place of, which
 * came in the same way (`setDialogTyping`)
 */
export function setDialogSubtitle(dom: DialogDom, nodes: Node[], middlewareHelper?: MiddlewareHelper) {
  dom.subtitleMiddlewareHelper?.destroy();
  dom.subtitleMiddlewareHelper = middlewareHelper;
  const {lastMessageSpan} = dom;
  const wasTyping = lastMessageSpan.classList.contains('user-typing');
  lastMessageSpan.classList.remove('user-typing');
  dom.showsActivity = false;
  crossfadeContent(
    lastMessageSpan,
    nodes,
    wasTyping ? 'crossfade' : 'update',
    wasTyping ? {duration: STATUS_CROSSFADE_DURATION} : undefined
  );
}

/**
 * Whether the subtitle in the DOM is still exactly what `setLastMessage` put
 * there — anyone else writing into `lastMessageSpan` (a community dialog
 * falling back to its chat count, a search result, a sidebar picker) has to
 * invalidate the skip.
 */
export function isRenderedSubtitleIntact(dom: DialogDom) {
  const parts = dom.lastMessageRenderParts;
  // * crossfading in, the parts are what it fades to (`setDialogSubtitle`)
  const childNodes = getCrossfadingTo(dom.lastMessageSpan) ?? dom.lastMessageSpan.childNodes;
  return !!parts &&
    parts.length === childNodes.length &&
    parts.every((part, idx) => part === childNodes[idx]);
}

export function getFolderTitleTextColor(active: boolean) {
  return active ? 'primary-color' : 'secondary-text-color';
}

const BADGE_SIZE = 22;

export const DIALOG_AVATAR_SIZES: {[k in DialogElementSize]?: number} = {
  bigger: 54,
  abitbigger: 42,
  small: 32
};

export type DialogElementSize = RowMediaSizeType;
export type AsAllChatsType = 'monoforum' | 'topics';

export type DialogElementOptions = {
  peerId: PeerId,
  rippleEnabled?: boolean,
  onlyFirstName?: boolean,
  meAsSaved?: boolean,
  avatarSize?: RowMediaSizeType,
  autonomous?: boolean,
  loadPromises?: Promise<any>[],
  fromName?: string,
  noIcons?: boolean,
  threadId?: number,
  monoforumParentPeerId?: PeerId,
  wrapOptions: WrapSomethingOptions,
  isMainList?: boolean,
  withStories?: boolean,
  controlled?: boolean,
  dontSetActive?: boolean,
  asAllChats?: AsAllChatsType,
  autoDeletePeriod?: number,
  avatarElement?: HTMLElement,
  /** the row is in a folder's chat list, and wears the tags of the other folders its chat is in */
  folderTags?: DialogFolderTagsContext,
  /** the peer's account, when the tab may show another one meanwhile (a call's participants) */
  accountNumber?: ActiveAccountNumber
};

export type DialogElementBadgeState = {
  muted: boolean,
  pinned: boolean,
  unread: boolean,
  unreadText?: string,
  /** the count `unreadText` stands for - tells which way a changed one rolls */
  unreadCount?: number,
  unreadMention?: boolean,
  unreadAvatar: boolean,
  unreadAvatarText?: string,
  mentions: boolean,
  reactions: boolean,
  pollVotes: boolean,
  gram?: boolean,
  botApp?: boolean,
  transitionDuration?: number
};

type DialogElementBadgeKey = Parameters<DialogElement['toggleBadgeByKey']>[0];
/** the badges that stand in the subtitle, one after another - the avatar's stands on the avatar */
type DialogElementSubtitleBadgeKey = Exclude<DialogElementBadgeKey, 'unreadAvatarBadge'>;

type DialogElementAppliedBadgeState = {
  [key in DialogElementBadgeKey]: boolean
} & {
  unreadText?: string,
  unreadCount?: number,
  unreadMention?: boolean,
  unreadAvatarText?: string
};

export interface DialogElement extends RowTsxController {}

export class DialogElement {
  public dom: DialogDom;
  public isMainList: boolean;
  /** what the row last saw of its bot's main mini app - `user_update` redraws it on a change */
  public hasBotMainApp: boolean;
  public middlewareHelper: MiddlewareHelper;
  public folderTags?: DialogFolderTags;
  private peerTitle: PeerTitle;
  /** the badges that come in, or back, once the leaving ones are lifted (`holdBadgesInPlace`) */
  private waitingBadges: Set<HTMLElement>;
  /** the lifts that wait for their frame (`holdBadgesInPlace`) */
  private pendingHolds: number;
  private lastBadgeState: DialogElementAppliedBadgeState;

  constructor({
    peerId,
    rippleEnabled = true,
    onlyFirstName = false,
    meAsSaved = true,
    avatarSize = 'bigger',
    autonomous,
    loadPromises,
    fromName,
    noIcons,
    threadId,
    monoforumParentPeerId,
    wrapOptions = {},
    isMainList,
    withStories,
    controlled,
    dontSetActive,
    asAllChats,
    autoDeletePeriod,
    avatarElement,
    folderTags,
    accountNumber
  }: DialogElementOptions) {
    const wrapMiddleware = wrapOptions?.middleware;
    this.middlewareHelper = wrapMiddleware ? wrapOptions.middleware.create() : (controlled ? getMiddleware() : undefined);

    attachRowController(this, {
      clickable: true,
      noRipple: !rippleEnabled,
      havePadding: !threadId && asAllChats !== 'topics',
      title: true,
      titleRightSecondary: true,
      subtitle: true,
      subtitleRight: true,
      noWrap: true,
      asLink: true,
      middleware: this.middlewareHelper?.get()
    });

    this.isMainList = isMainList;
    this.subtitleRight.remove();

    const newWrapOptions: WrapSomethingOptions = {
      ...wrapOptions
    };

    if(this.middlewareHelper) {
      newWrapOptions.middleware = this.middlewareHelper.get();
    }

    const isSavedDialog = !!threadId && peerId === rootScope.myId;
    const isForumTopic = !!threadId && !isSavedDialog;

    const usePeerId = isSavedDialog ? threadId : peerId;

    const avatar = avatarElement || isForumTopic || asAllChats === 'topics' ?
      undefined :
      avatarNew({
        middleware: this.middlewareHelper.get(),
        size: DIALOG_AVATAR_SIZES[avatarSize],

        lazyLoadQueue: newWrapOptions.lazyLoadQueue,
        isDialog: !!meAsSaved,
        peerId: fromName ? NULL_PEER_ID : usePeerId,
        peerTitle: fromName,
        withStories,
        // Animate video avatars only in the primary chat list (withStories), not
        // in compact pickers / search rows.
        withVideoAvatar: withStories,
        wrapOptions: newWrapOptions,
        meAsNotes: isSavedDialog,
        asAllChats: asAllChats === 'monoforum',
        autoDeletePeriod,
        accountNumber
      });
    loadPromises?.push(avatar?.readyThumbPromise);
    const avatarEl = avatarElement || avatar?.node;
    if(avatarEl) {
      avatarEl.classList.add('dialog-avatar');
      this.applyMediaElement(avatarEl, avatarSize);
    }

    const captionDiv = this.container;

    const titleSpanContainer = this.title;
    titleSpanContainer.classList.add('user-title');

    this.titleRow.classList.add('dialog-title');

    const isActive = !dontSetActive && !autonomous &&
      hotReloadGuard.appImManager.chat &&
      hotReloadGuard.appImManager.isSamePeer(hotReloadGuard.appImManager.chat, {
        peerId: monoforumParentPeerId || peerId,
        monoforumThreadId: monoforumParentPeerId ? peerId : undefined,
        threadId: threadId,
        type: isSavedDialog ? ChatType.Saved : ChatType.Chat
      });

    const titleWrapOptions: WrapSomethingOptions = {
      textColor: hotReloadGuard.appDialogsManager.getTextColor(isActive),
      ...newWrapOptions
    };

    const peerTitle = this.peerTitle = new PeerTitle();
    const peerTitlePromise = peerTitle.update({
      peerId: usePeerId,
      fromName,
      dialog: meAsSaved,
      onlyFirstName,
      withIcons: !noIcons,
      threadId: isSavedDialog ? undefined : threadId,
      wrapOptions: titleWrapOptions,
      iconsColor: hotReloadGuard.appDialogsManager.getPrimaryColor(isActive),
      meAsNotes: isSavedDialog,
      asAllChats,
      accountNumber
    });

    loadPromises?.push(peerTitlePromise);
    titleSpanContainer.append(peerTitle.element);

    // const titleIconsPromise = generateTitleIcons(peerId).then((elements) => {
    //   titleSpanContainer.append(...elements);
    // });

    // if(loadPromises) {
    //   loadPromises.push(titleIconsPromise);
    // }
    // }

    const span = this.subtitle;
    // span.classList.add('user-last-message');

    const li = this.container;
    li.classList.add('chatlist-chat', 'chatlist-chat-' + avatarSize);
    if(!autonomous) {
      (li as HTMLAnchorElement).href = '#' + peerId;
    }
    // if(rippleEnabled) {
    //   ripple(li);
    // }

    if(avatarSize === 'bigger') {
      this.container.classList.add('row-big');
    } else if(avatarSize === 'small') {
      this.container.classList.add('row-small');
    }

    li.dataset.peerId = '' + peerId;

    if(threadId) li.dataset.threadId = '' + threadId;
    if(monoforumParentPeerId) li.dataset.monoforumParentPeerId = '' + monoforumParentPeerId;
    if(asAllChats) li.dataset.isAllChats = 'true';

    const statusSpan = document.createElement('span');
    statusSpan.classList.add('message-status', 'sending-status'/* , 'transition', 'reveal' */);

    const lastTimeSpan = document.createElement('span');
    lastTimeSpan.classList.add('message-time');

    const rightSpan = this.titleRight;
    rightSpan.classList.add('dialog-title-details');
    rightSpan.append(statusSpan, lastTimeSpan);

    this.subtitleRow.classList.add('dialog-subtitle');

    // if(I18n.isRTL) {
    //   // this.subtitle.dir = '';
    //   // this.subtitle.dir = 'rtl';
    // }

    const dom: DialogDom = this.dom = {
      avatarEl: avatar,
      captionDiv,
      titleSpan: peerTitle.element,
      titleSpanContainer,
      statusSpan,
      lastTimeSpan,
      lastMessageSpan: span,
      containerEl: li,
      listEl: li,
      subtitleEl: this.subtitleRow,
      titleWrapOptions
    };

    if(folderTags && this.middlewareHelper) {
      this.folderTags = attachDialogFolderTags({
        listEl: li,
        after: this.subtitleRow,
        context: folderTags,
        middleware: this.middlewareHelper.get()
      });
    }

    // this will never happen for migrated legacy chat
    if(!autonomous) {
      (li as any).dialogDom = dom;

      if(isMainList && !asAllChats && hotReloadGuard.appDialogsManager.forumTab?.peerId === peerId && !threadId) {
        li.classList.add('is-forum-open');
      }
    }

    if(isActive) {
      hotReloadGuard.appDialogsManager.setDialogActive(li, true);
    }
  }

  public destroy() {
    this.dispose();
    this.middlewareHelper?.destroy();
    disposeTextHighlight(this.dom);
  }

  public updateTitle(fromName: string) {
    return this.peerTitle.update({fromName});
  }

  public remove() {
    this.destroy();
    this.dom.listEl.remove();
  }

  public setMuted(isMuted: boolean, transitionDuration = 0) {
    const {dom} = this;
    const wasMuted = dom.listEl.classList.contains('is-muted') &&
      !dom.listEl.classList.contains('backwards');
    if(isMuted === wasMuted) {
      return;
    }

    if(isMuted && !dom.mutedIcon) {
      dom.mutedIcon = Icon('nosound_filled', 'dialog-muted-icon');
      dom.titleSpanContainer.append(dom.mutedIcon);
    }

    SetTransition({
      element: dom.listEl,
      className: 'is-muted',
      forwards: isMuted,
      duration: transitionDuration,
      onTransitionEnd: !isMuted ? (() => {
        dom.mutedIcon?.remove();
        delete dom.mutedIcon;
      }) : undefined
    });
  }

  /**
   * The pill a pinned row's time stands in, with the pin in front of it: drawn only while the row
   * is pinned, and kept once made, as the grip is. The time itself is rewritten by several hands
   * (the last message, search, a community row), so the pin stays out of it
   */
  public createTimePill() {
    if(this.dom.timePill) return;
    const {lastTimeSpan} = this.dom;
    const pill = this.dom.timePill = document.createElement('span');
    pill.className = 'dialog-time-pill';
    lastTimeSpan.replaceWith(pill);
    pill.append(Icon('pin_status_filled', 'dialog-time-pill-pin'), lastTimeSpan);
  }

  /** The grip a pinned row is dragged by, shown only while its list can be reordered */
  public createSortableIcon() {
    if(this.dom.sortableIcon) return;
    const icon = this.dom.sortableIcon = createRowSortableIcon();
    this.dom.listEl.append(icon);
  }

  public createUnreadBadge() {
    if(this.dom.unreadBadge) return;
    const badge = this.dom.unreadBadge = document.createElement('div');
    badge.className = `dialog-subtitle-badge badge badge-${BADGE_SIZE} dialog-subtitle-badge-unread`;
    this.dom.subtitleEl.append(badge);
  }

  public createUnreadAvatarBadge() {
    if(this.dom.unreadAvatarBadge) return;
    const badge = this.dom.unreadAvatarBadge = document.createElement('div');
    badge.className = `dialog-subtitle-badge badge badge-${BADGE_SIZE} avatar-badge`;
    this.dom.listEl.append(badge);
  }

  public createMentionsBadge() {
    if(this.dom.mentionsBadge) return;
    const badge = this.dom.mentionsBadge = document.createElement('div');
    badge.className = `dialog-subtitle-badge badge badge-${BADGE_SIZE} mention mention-badge dialog-subtitle-badge-mention`;
    badge.innerText = '@';
    this.dom.subtitleEl.append(badge);
  }

  public createReactionsBadge() {
    if(this.dom.reactionsBadge) return;
    const badge = this.dom.reactionsBadge = document.createElement('div');
    badge.className = `dialog-subtitle-badge badge badge-${BADGE_SIZE} reaction-badge dialog-subtitle-badge-reaction`;
    badge.append(Icon('reactions_filled'));
    this.dom.subtitleEl.append(badge);
  }

  // * the gem on the unread colour, as iOS marks a chat whose last message is a transfer not read yet
  public createGramBadge() {
    if(this.dom.gramBadge) return;
    const badge = this.dom.gramBadge = document.createElement('div');
    badge.className = `dialog-subtitle-badge badge badge-${BADGE_SIZE} dialog-subtitle-badge-gram`;
    // * it stands for the unread count too: a screen reader hears what the gem says
    const label = i18n('Wallet.ChatList.UnreadTransfer');
    label.classList.add('sr-only');
    badge.append(Icon('gram_filled'), label);
    this.dom.subtitleEl.append(badge);
  }

  public createPollVotesBadge() {
    if(this.dom.pollVotesBadge) return;
    const badge = this.dom.pollVotesBadge = document.createElement('div');
    badge.className = `dialog-subtitle-badge badge badge-${BADGE_SIZE} poll-vote-badge dialog-subtitle-badge-pollvote`;
    badge.append(Icon('poll'));
    this.dom.subtitleEl.append(badge);
  }

  public createBotAppButton() {
    if(this.dom.botAppButton) return;
    const button = this.dom.botAppButton = Button(
      `dialog-subtitle-badge badge badge-${BADGE_SIZE} btn-color-primary dialog-subtitle-badge-bot-app`,
      {text: 'Open', noRipple: true, asDiv: !Modes.a11y}
    );
    // * every such button says "Open" - it is the bot's name that tells them apart
    const {titleSpan} = this.dom;
    titleSpan.id ||= createUniqueId();
    button.setAttribute('aria-describedby', titleSpan.id);
    // * the list opens the chat on a press anywhere in the row (setListClickListener), but not on this
    button.dataset.dialogListAction = 'true';
    button.addEventListener('click', (e) => {
      cancelEvent(e); // * the row is a link
      const peerId = this.dom.listEl.dataset.peerId.toPeerId();
      // * turning the confirmation down rejects, and leaves nothing to do
      hotReloadGuard.appImManager.openWebApp({botId: peerId.toUserId(), main: true, peerId}).catch(noop);
    });
    this.dom.subtitleEl.append(button);
  }

  public setBadgeState(options: DialogElementBadgeState) {
    const transitionDuration = options.transitionDuration || 0;
    this.setMuted(options.muted, transitionDuration);

    const previous = this.lastBadgeState;
    const botApp = !!options.botApp;

    // * `toggleBadgeByKey` writes what it toggles into the very state `previous` is
    const wasVisible = {
      unreadBadge: !!previous?.unreadBadge,
      unreadAvatarBadge: !!previous?.unreadAvatarBadge
    };

    const mounted = {
      unreadBadge: !!this.dom.unreadBadge,
      unreadAvatarBadge: !!this.dom.unreadAvatarBadge,
      mentionsBadge: !!this.dom.mentionsBadge,
      reactionsBadge: !!this.dom.reactionsBadge,
      pollVotesBadge: !!this.dom.pollVotesBadge,
      gramBadge: !!this.dom.gramBadge,
      botAppButton: !!this.dom.botAppButton
    };

    const states: Array<[DialogElementBadgeKey, boolean]> = [
      ['unreadBadge', options.unread],
      ['unreadAvatarBadge', options.unreadAvatar],
      ['mentionsBadge', options.mentions],
      ['reactionsBadge', options.reactions],
      ['pollVotesBadge', options.pollVotes],
      ['gramBadge', !!options.gram],
      ['botAppButton', botApp]
    ];

    // * a badge leaves the subtitle from where it stands, out of its flow (`holdBadgesInPlace`)
    const leaving = transitionDuration && previous && liteMode.isAvailable('animations') ? states
    .filter(([key, visible]) => key !== 'unreadAvatarBadge' && !visible && previous[key] && this.dom[key])
    .map(([key]) => key as DialogElementSubtitleBadgeKey) : [];

    // * the pinned rows of a list form the block that can be reordered within itself, and
    // * `Sortable` reads that block off the DOM - see attachPinnedDialogsReorder. The class is what
    // * shows a row pinned too: its time is a pill with a pin (`createTimePill`)
    this.dom.listEl.classList.toggle(PINNED_DIALOG_CLASS_NAME, !!options.pinned);

    if(options.pinned) {
      this.createSortableIcon();
      this.createTimePill();
    }
    if(options.unread) this.createUnreadBadge();
    if(options.unreadAvatar) this.createUnreadAvatarBadge();
    if(options.mentions) this.createMentionsBadge();
    if(options.reactions) this.createReactionsBadge();
    if(options.pollVotes) this.createPollVotesBadge();
    if(options.gram) this.createGramBadge();
    if(botApp) this.createBotAppButton();

    // * one made just now goes in, and so do one that waited out of the row and was sent away before
    // * it came in, and one called back on its way out (`holdBadgesInPlace`) - where badges leave, or
    // * wait to be lifted since an earlier call, only once they are lifted, as one laid out now would
    // * push them aside (the bot's button and the badges take turns in one place): till then the new
    // * one waits out of the row, the one called back where it is held
    const coming = states
    .filter(([key, visible]) => {
      const badge = this.dom[key];
      return key !== 'unreadAvatarBadge' && visible && badge &&
        (!mounted[key] || !badge.parentElement || badge.classList.contains('is-held-in-place'));
    })
    .map(([key]) => ({key: key as DialogElementSubtitleBadgeKey, badge: this.dom[key]}));
    if(leaving.length || (this.pendingHolds && coming.length)) {
      coming.forEach(({badge}) => badge.classList.contains('is-held-in-place') || badge.remove());
      this.holdBadgesInPlace(leaving, coming);
    } else {
      for(const {badge} of coming) {
        if(!badge.parentElement && !this.waitingBadges?.has(badge)) {
          this.subtitleRow.append(badge);
        }
      }
    }

    for(const [key, visible] of states) {
      if(!this.dom[key]) {
        continue;
      }

      // an already mounted badge that keeps its visibility needs no transition
      if(mounted[key] && previous?.[key] === visible) {
        continue;
      }

      this.toggleBadgeByKey(key, visible, mounted[key], !transitionDuration);
    }

    // * a count that changes on a badge already in sight rolls to the new one, character by
    // * character, as it does in the official apps; one that comes in with its badge does not,
    // * nor does the `@` of a mention, whose badge is cut differently (`.mention`) and would
    // * swell on its way to a number
    const unreadDirection = (options.unreadCount ?? 0) - (previous?.unreadCount ?? 0);
    const rollUnread = !!transitionDuration && !!previous && !previous.unreadMention === !options.unreadMention;
    const setUnreadText = (key: 'unreadBadge' | 'unreadAvatarBadge', text: string) => {
      setRollingText({
        element: this.dom[key],
        text,
        direction: unreadDirection,
        animate: rollUnread && mounted[key] && wasVisible[key]
      });
    };

    if(options.unread && this.dom.unreadBadge) {
      if(options.unreadText !== undefined && options.unreadText !== previous?.unreadText) {
        setUnreadText('unreadBadge', options.unreadText);
        if(this.dom.unreadAvatarBadge) {
          setUnreadText('unreadAvatarBadge', options.unreadText);
        }
      }
      this.dom.unreadBadge.classList.add('unread');
      this.dom.unreadBadge.classList.toggle('mention', !!options.unreadMention);
    }

    if(options.unreadAvatar && this.dom.unreadAvatarBadge) {
      if(options.unreadAvatarText !== undefined && options.unreadAvatarText !== previous?.unreadAvatarText) {
        setUnreadText('unreadAvatarBadge', options.unreadAvatarText);
      }
      this.dom.unreadAvatarBadge.classList.add('unread');
      this.dom.unreadAvatarBadge.classList.toggle('mention', !!options.unreadMention);
    }

    this.lastBadgeState = {
      unreadBadge: options.unread,
      unreadAvatarBadge: options.unreadAvatar,
      mentionsBadge: options.mentions,
      reactionsBadge: options.reactions,
      pollVotesBadge: options.pollVotes,
      gramBadge: !!options.gram,
      botAppButton: botApp,
      unreadText: options.unreadText,
      unreadCount: options.unreadCount,
      unreadMention: options.unreadMention,
      unreadAvatarText: options.unreadAvatarText
    };
  }

  /** what the unread badge says - its DOM holds the plain text only while the count stands still */
  public get unreadText() {
    return this.lastBadgeState?.unreadText;
  }

  /**
   * Lifts the leaving badges out of the subtitle's flow, each where it stands: the message takes the
   * room they leave as they start going and comes out from under them, as in the mobile apps, rather
   * than widening in one step once they are gone. Their places are read with the other rows' reads,
   * before anything is written (`sequentialDom`) - a whole folder read at once lets go of many badges
   * in one task - and the badges `coming` in their place, or back, go in (or out of their hold) only then
   */
  private holdBadgesInPlace(
    keys: DialogElementSubtitleBadgeKey[],
    coming: {key: DialogElementSubtitleBadgeKey, badge: HTMLElement}[]
  ) {
    const row = this.subtitleRow;
    // * one called back meanwhile stays where it is, and one sent away meanwhile does not come
    const isStill = ({key, badge}: typeof coming[0], shown: boolean) => {
      return this.dom[key] === badge && !!this.lastBadgeState?.[key] === shown;
    };

    const waiting = this.waitingBadges ??= new Set();
    coming.forEach(({badge}) => waiting.add(badge));
    this.pendingHolds = (this.pendingHolds || 0) + 1;

    const leaving = keys.map((key) => ({key, badge: this.dom[key]}));
    let places: {badge: HTMLElement, top: number, inlineEnd: number}[] = [];
    sequentialDom.measure(() => {
      if(!row.isConnected) {
        return;
      }

      // * all measured before any is lifted, as lifting one moves the rest; one with no box to measure
      // * (a row out of sight - the subtitle of a collapsed list) just goes
      const isRTL = I18n.getIsRTL();
      const width = row.clientWidth;
      places = leaving.filter((badge) => {
        return isStill(badge, false) && badge.badge.parentElement === row && !!badge.badge.offsetParent;
      }).map(({badge}) => ({
        badge,
        top: badge.offsetTop,
        inlineEnd: isRTL ? badge.offsetLeft : width - badge.offsetLeft - badge.offsetWidth
      }));
    });

    sequentialDom.mutate(() => {
      --this.pendingHolds;
      for(const {badge, top, inlineEnd} of places) {
        badge.style.setProperty('--held-top', top + 'px');
        badge.style.setProperty('--held-inline-end', inlineEnd + 'px');
        badge.classList.add('is-held-in-place');
      }

      for(const badge of coming) {
        waiting.delete(badge.badge);
        if(isStill(badge, true)) {
          badge.badge.classList.remove('is-held-in-place');
          if(badge.badge.parentElement !== row) {
            row.append(badge.badge);
          }
        }
      }
    });
  }

  public toggleBadgeByKey(
    key: Extract<keyof DialogDom, 'unreadBadge' | 'unreadAvatarBadge' | 'mentionsBadge' | 'reactionsBadge' | 'pollVotesBadge' | 'gramBadge' | 'botAppButton'>,
    hasBadge: boolean,
    justCreated: boolean,
    batch?: boolean
  ) {
    // * `setBadgeState` skips a badge whose visibility `lastBadgeState` says is unchanged, so
    // * out-of-band toggles (`toggleAvatarUnreadBadges` on sidebar collapse / forum tab) must
    // * keep it in sync — otherwise reading the last unread topic can't hide the avatar badge
    if(this.lastBadgeState) {
      this.lastBadgeState[key] = hasBadge;
    }

    // * called back before it was gone - unless it waits for the leaving ones to be lifted first
    if(hasBadge && !this.waitingBadges?.has(this.dom[key])) {
      this.dom[key].classList.remove('is-held-in-place');
    }

    SetTransition({
      element: this.dom[key],
      className: 'is-visible',
      forwards: hasBadge,
      duration: batch ? 0 : BADGE_TRANSITION_TIME,
      onTransitionEnd: hasBadge ? undefined : () => {
        this.dom[key].remove();
        delete this.dom[key];
      },
      useRafs: !justCreated || !isInDOM(this.dom[key]) ? 2 : 0
    });
  }
}


