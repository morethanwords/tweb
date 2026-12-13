import type {SponsoredMessage} from '@layer';
import type {Middleware} from '@helpers/middleware';
import createContextMenu from '@helpers/dom/createContextMenu';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import filterAsync from '@helpers/array/filterAsync';
import verifyMenuItem from '@helpers/verifyMenuItem';
import {copyTextToClipboard} from '@helpers/clipboard';
import {AccountSession, getAccountSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import {getSponsoredMessageButtons} from '@components/chat/contextMenu';
import {showAdReport} from '@components/popups/reportAd';
import {isNewsAd, NewsItem, NewsPost} from '@components/news/feed';
import type {NewsTranslator} from '@components/news/translation';

/**
 * What can be done with an ad, from its card's menu or its "Ad" chip: what the chat's ads offer — about it, report it
 * (`onHidden`: reported, it goes), copy it, the sponsor's details.
 */
export function getNewsAdButtons(ad: SponsoredMessage.sponsoredMessage, onHidden: (ad: SponsoredMessage.sponsoredMessage) => void) {
  return getSponsoredMessageButtons({
    message: ad,
    handleReportAd: () => showAdReport(ad, () => onHidden(ad)),
    handleCopy: () => copyTextToClipboard(ad.message),
    shownWithPremium: true
  });
}

/** What a post's menu can do with its language. */
type NewsPostTranslationState = Awaited<ReturnType<NewsTranslator['getPostMenuState']>>;

/**
 * What can be done with a post or an ad of the news, on a right click. A post: interesting, not interested; translated,
 * into another language or shown as it is; share. An ad: what its "Ad" chip offers (`getNewsAdButtons`).
 */
export function createNewsMenu(options: {
  listenTo: HTMLElement,
  findItem: (key: string) => NewsItem | undefined,
  /** whether a menu may open now: not while a held post is peeked at */
  canOpen: () => boolean,
  /** For you's: what it recommends is told more or less of this (Added's and a search's are what they are) */
  canVote: (post: NewsPost) => boolean,
  onInteresting: (post: NewsPost) => void,
  onNotInterested: (post: NewsPost) => void,
  onShare: (post: NewsPost) => void,
  /** whether the post may be forwarded: not one its channel protects */
  canShare: (post: NewsPost) => MaybePromise<boolean>,
  getTranslationState: (post: NewsPost) => Promise<NewsPostTranslationState>,
  onTranslate: (post: NewsPost) => void,
  /** into a language picked */
  onTranslateTo: (post: NewsPost) => void,
  onShowOriginal: (post: NewsPost) => void,
  /** the ad was reported and is to go */
  onAdHidden: (ad: SponsoredMessage.sponsoredMessage) => void,
  /** the menu opens for this one, and closes (a touch's long press shows the post with it, as on iOS) */
  onShown?: (item: NewsItem) => void,
  onHidden?: () => void,
  middleware: Middleware
}) {
  let item: NewsItem;
  // * the account the menu was asked for: one left while its items were checked does not open
  let session: AccountSession;

  const getButtons = (): ButtonMenuItemOptionsVerifiable[] => {
    if(!item) {
      return [];
    }

    if(isNewsAd(item)) {
      return getNewsAdButtons(item.ad, options.onAdHidden);
    }

    const post = item;
    const translation = options.getTranslationState(post).catch((): NewsPostTranslationState => undefined);
    const canVote = options.canVote(post);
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
      icon: 'forward',
      text: 'Share',
      onClick: () => options.onShare(post),
      verify: () => options.canShare(post),
      separator: true
    }];
  };

  // * the card the menu is being made for
  let target: HTMLElement;
  return createContextMenu({
    listenTo: options.listenTo,
    // * on text selected in a post, with a mouse: the browser's own menu, which copies it
    findElement: (e) => {
      const target = e.target as HTMLElement;
      const selection = !IS_TOUCH_SUPPORTED && target.ownerDocument.getSelection();
      if(selection && !selection.isCollapsed && selection.containsNode(target, true)) return;
      return target.closest<HTMLElement>('[data-news-key]');
    },
    buttons: [],
    // * made for a card still there, of the feed shown: one whose card went, or whose feed was left, while its items
    // * were checked does not open
    filterButtons: async() => {
      const asked = item, card = target;
      const buttons = await filterAsync(getButtons(), verifyMenuItem);
      const still = asked === item && card?.isConnected && options.canOpen() && options.findItem(card.dataset.newsKey) === asked &&
        !isSessionLeaving(session);
      return still ? buttons : [];
    },
    cancelOnOpenFalse: true,
    // * a control of the card that opened it (a link), or the part of it the keyboard is on, gets the focus back, not the card
    getTrigger: (e, target) => (e.target as HTMLElement).closest<HTMLElement>('button, [role="button"], a[href], [tabindex]') ?? target,
    onOpen: (e, element) => {
      target = element;
      session = getAccountSession();
      item = options.canOpen() ? options.findItem(element.dataset.newsKey) : undefined;
      if(!item) {
        return false;
      }

      options.onShown?.(item);
    },
    onClose: () => options.onHidden?.(),
    // * `item` stays as the last request left it: one superseded closes after a newer one has set its own
    middleware: options.middleware
  });
}
