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
  getTranslationState: (post: NewsPost) => Promise<NewsPostTranslationState>,
  onTranslate: (post: NewsPost) => void,
  onTranslateTo: (post: NewsPost) => void,
  onShowOriginal: (post: NewsPost) => void,
  onAdHidden: (ad: SponsoredMessage.sponsoredMessage) => void,
  onShown?: (item: NewsItem) => void,
  onHidden?: () => void,
  middleware: Middleware
}) {
  let item: NewsItem;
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

  let target: HTMLElement;
  return createContextMenu({
    listenTo: options.listenTo,
    // Preserve the browser's Copy menu for mouse selections.
    findElement: (e) => {
      const target = e.target as HTMLElement;
      const selection = !IS_TOUCH_SUPPORTED && target.ownerDocument.getSelection();
      if(selection && !selection.isCollapsed && selection.containsNode(target, true)) return;
      return target.closest<HTMLElement>('[data-news-key]');
    },
    buttons: [],
    filterButtons: async() => {
      const asked = item, card = target;
      const buttons = await filterAsync(getButtons(), verifyMenuItem);
      const still = asked === item && card?.isConnected && options.canOpen() && options.findItem(card.dataset.newsKey) === asked &&
        !isSessionLeaving(session);
      return still ? buttons : [];
    },
    cancelOnOpenFalse: true,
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
    // A superseded menu can finish closing after its successor has set `item`.
    middleware: options.middleware
  });
}
