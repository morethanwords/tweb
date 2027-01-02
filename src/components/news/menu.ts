import type {SponsoredMessage} from '@layer';
import type {Middleware} from '@helpers/middleware';
import createContextMenu from '@helpers/dom/createContextMenu';
import positionMenu, {limitMenuHeight} from '@helpers/positionMenu';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import filterAsync from '@helpers/array/filterAsync';
import verifyMenuItem from '@helpers/verifyMenuItem';
import {copyTextToClipboard} from '@helpers/clipboard';
import {copyTmeLink} from '@helpers/copyContact';
import rootScope from '@lib/rootScope';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {AccountSession, getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import {getSponsoredMessageButtons} from '@components/chat/contextMenu';
import {showAdReport} from '@components/popups/reportAd';
import {isNewsAd, NewsItem, NewsPost} from '@components/news/feed';
import type {NewsTranslator} from '@components/news/translation';

export function getNewsAdButtons(ad: SponsoredMessage.sponsoredMessage, onHidden: (ad: SponsoredMessage.sponsoredMessage) => void) {
  return getSponsoredMessageButtons({
    message: ad,
    handleReportAd: () => showAdReport(ad, () => onHidden(ad)),
    handleCopy: () => copyTextToClipboard(ad.message),
    shownWithPremium: true
  });
}

type NewsPostTranslationState = Awaited<ReturnType<NewsTranslator['getPostMenuState']>>;

export function createNewsMenu(options: {
  listenTo: HTMLElement,
  findItem: (key: string) => NewsItem | undefined,
  canOpen: () => boolean,
  canVote: (post: NewsPost) => boolean,
  onInteresting: (post: NewsPost) => void,
  onNotInterested: (post: NewsPost) => void,
  onShare: (post: NewsPost) => void,
  canShare: (post: NewsPost) => MaybePromise<boolean>,
  /** A public channel's post: its t.me path. */
  getLinkPath: (post: NewsPost) => string | undefined,
  onLinkCopied: (post: NewsPost) => void,
  getTranslationState: (post: NewsPost) => Promise<NewsPostTranslationState>,
  onTranslate: (post: NewsPost) => void,
  onTranslateTo: (post: NewsPost) => void,
  onShowOriginal: (post: NewsPost) => void,
  onAdHidden: (ad: SponsoredMessage.sponsoredMessage) => void,
  /** Draws the post's preview, which the menu waits for to open together with it */
  preparePreview: (item: NewsItem) => MaybePromise<unknown>,
  /** Opens the preview and places the menu under it. `false` when there is none, and the menu opens at the pointer */
  openPreview: (item: NewsItem, menu: HTMLElement) => boolean,
  onHidden: () => void,
  middleware: Middleware
}) {
  let item: NewsItem | undefined;
  let prepared: MaybePromise<unknown>;
  let session: AccountSession;

  const getButtons = (): ButtonMenuItemOptionsVerifiable[] => {
    if(!item) {
      return [];
    }

    if(isNewsAd(item)) {
      return getNewsAdButtons(item.ad, options.onAdHidden);
    }

    const post = item;
    const translation = options.getTranslationState(post).catch((): NewsPostTranslationState | undefined => undefined);
    const canVote = options.canVote(post);
    const link = options.getLinkPath(post);
    return [{
      icon: 'like',
      text: 'News.Interesting',
      onClick: () => options.onInteresting(post),
      verify: () => canVote
    }, {
      icon: 'dislike',
      text: 'News.NotInterested',
      onClick: () => options.onNotInterested(post),
      verify: () => canVote
    }, {
      icon: 'premium_translate',
      text: 'TranslateMessage',
      onClick: () => options.onTranslate(post),
      verify: async() => !!(await translation)?.canTranslate,
      separator: true
    }, {
      icon: 'premium_translate',
      text: 'ShowOriginalButton',
      onClick: () => options.onShowOriginal(post),
      verify: async() => !!(await translation)?.translated,
      separator: true
    }, {
      icon: 'language',
      text: 'Chat.Translate.Menu.To',
      onClick: () => options.onTranslateTo(post),
      verify: async() => !!(await translation)?.canTranslateTo
    }, {
      icon: 'link',
      text: 'CopyLink',
      onClick: () => {
        if(!link) return;
        copyTmeLink(link);
        options.onLinkCopied(post);
      },
      verify: () => !!link,
      separator: true
    }, {
      icon: 'forward',
      text: 'Share',
      onClick: () => options.onShare(post),
      verify: () => options.canShare(post),
      separator: !link
    }];
  };

  let target: HTMLElement | undefined;
  // News stays with the account gone: so does nothing of the post the menu was last of
  const forget = () => item = target = undefined;
  subscribeOn(rootScope)('account_switched', forget);

  // With no `contextmenu` on an iPhone the hold is timed from `touchstart`, and its release would press what is under the
  // finger, the menu open by then or not. It is not stopped: the card's ripple and the swipe between the tabs end with it.
  const cancelRelease = () => {
    const onRelease = (e: TouchEvent) => {
      options.listenTo.removeEventListener('touchend', onRelease);
      options.listenTo.removeEventListener('touchcancel', onRelease);
      if(e.type === 'touchend') e.preventDefault();
    };
    options.listenTo.addEventListener('touchend', onRelease);
    options.listenTo.addEventListener('touchcancel', onRelease);
  };

  return createContextMenu({
    listenTo: options.listenTo,
    // Preserve the browser's Copy menu for mouse selections.
    findElement: (e) => {
      const target = e.target as HTMLElement;
      const selection = !IS_TOUCH_SUPPORTED && target.ownerDocument.getSelection();
      const card = selection && !selection.isCollapsed && selection.containsNode(target, true) ?
        null :
        target.closest<HTMLElement>('[data-news-key]');
      return card as HTMLElement;
    },
    buttons: [],
    filterButtons: async() => {
      const asked = item, card = target;
      const [verified] = await Promise.all([filterAsync(getButtons(), verifyMenuItem), prepared]);
      const buttons = verified.filter((button): button is ButtonMenuItemOptionsVerifiable => !!button);
      const key = card?.dataset.newsKey;
      const still = asked === item && card?.isConnected && key !== undefined && options.canOpen() && options.findItem(key) === asked &&
        !isSessionLeaving(session);
      return still ? buttons : [];
    },
    cancelOnOpenFalse: true,
    getTrigger: (e, target) => (e.target as HTMLElement).closest<HTMLElement>('button, [role="button"], a[href], [tabindex]') ?? target,
    onOpen: (e, element) => {
      target = element;
      session = getAccountSession();
      const key = element.dataset.newsKey;
      item = options.canOpen() && key !== undefined ? options.findItem(key) : undefined;
      if(!item) {
        return false;
      }

      if(e.type === 'touchstart') cancelRelease();
      prepared = options.preparePreview(item);
    },
    position: (e, menu) => {
      limitMenuHeight(menu);
      if(!item || !options.openPreview(item, menu)) positionMenu(e, menu);
    },
    onClose: options.onHidden,
    // A superseded menu can finish closing after its successor has set `item`.
    middleware: options.middleware
  });
}
