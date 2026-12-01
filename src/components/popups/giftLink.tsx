import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {PaymentsCheckedGiftCode} from '@layer';
import Star3D from '@components/star3D';
import {LangPackKey, i18n} from '@lib/langPack';
import {InviteLink} from '@components/sidebarLeft/tabs/inviteLink';
import {createSignal, JSX, onCleanup} from 'solid-js';
import {formatDaysDuration, formatFullSentTime} from '@helpers/date';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {ChatSetPeerOptions} from '@lib/appImManager';
import rootScope from '@lib/rootScope';
import PeerTitle from '@components/peerTitle';
import shareUrlToPeers from '@components/popups/shareUrl';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import toggleDisability from '@helpers/dom/toggleDisability';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import shouldDisplayGiftCodeAsGift from '@helpers/shouldDisplayGiftCodeAsGift';
import confirmationPopup from '@components/confirmationPopup';
import anchorCallback from '@helpers/dom/anchorCallback';
import DotRenderer from '@components/dotRenderer';
import themeController from '@helpers/themeController';
import Table, {TablePeer} from '@components/table';
import MediaHeader from '@components/mediaHeader';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

const ANIMATION_GROUP = 'STICKERS-POPUP';

export function shareGiftLink(url: string, openAfter?: boolean) {
  shareUrlToPeers({
    url,
    openAfter,
    toastKey: 'BoostingGiftLinkForwardedTo',
    toastKeyForSelf: 'BoostingGiftLinkForwardedToSavedMsg'
  });
}

export async function applyGiftCode(slug: string, button: HTMLElement, hide: () => void) {
  const managers = bindManagersToSession(rootScope.managers);
  const toggle = toggleDisability(button, true);
  try {
    await managers.appPaymentsManager.applyGiftCode(slug);
    hide();
    toastNew({langPackKey: 'GiftLink.UseSuccess'});
  } catch(err) {
    if((err as ApiError).type?.includes('PREMIUM_SUB_ACTIVE_UNTIL_')) {
      hide();
      const timestamp = +(err as ApiError).type.split('_').pop();
      const button: Parameters<typeof confirmationPopup>[0]['button'] = {
        langKey: 'OK',
        isCancel: true
      };
      confirmationPopup({
        titleLangKey: 'GiftPremiumActivateErrorTitle',
        descriptionLangKey: 'GiftCode.Activation.After',
        descriptionLangArgs: [
          formatFullSentTime(timestamp),
          anchorCallback(() => {
            simulateClickEvent(button.element);
            hide();
            shareGiftLink('https://t.me/giftcode/' + slug);
          })
        ],
        button
      });
      console.error('giftcode error', err);
    } else if(!isSessionLeaving(getManagersSession(managers))) {
      // * a refusal that comes once the tab is on its way to another account would stand over that one
      toastError(err as ApiError, 'giftcode error');
    }

    toggle();
  }
}

export default async function showGiftLinkPopup(
  slug: string,
  stack?: ChatSetPeerOptions['stack'],
  checkedGiftCode?: PaymentsCheckedGiftCode
) {
  const managers = bindManagersToSession(rootScope.managers);
  const isInChat = !!checkedGiftCode;
  const giftCode = checkedGiftCode ?? await rootScope.managers.appPaymentsManager.checkGiftCode(slug);
  if(shouldDisplayGiftCodeAsGift(giftCode)) {
    hotReloadGuard.showPremiumPopup({gift: giftCode, stack});
    return;
  }

  const middlewareHelper = getMiddleware();

  let dotsCanvas: HTMLElement;
  if(isInChat && !giftCode.used_date) {
    const {canvas, readyResult} = DotRenderer.create({
      width: 320,
      height: 32,
      middleware: middlewareHelper.get(),
      animationGroup: ANIMATION_GROUP,
      config: {
        particlesCount: 1000,
        color: themeController.isNight() ? 0xffffff : 0x000000
      }
    });

    await readyResult;
    dotsCanvas = canvas;
  }

  // the table and the share line close the popup to walk somewhere else
  const [show, setShow] = createSignal(true);
  const deferredCloseCallbacks: (() => void)[] = [];
  const hideWithCallback = (callback: () => void) => {
    deferredCloseCallbacks.push(callback);
    setShow(false);
  };

  const isUsed = !!giftCode.used_date;
  const titleLangKey: LangPackKey = isUsed ? 'BoostingUsedGiftLink' : 'BoostingGiftLink';
  const url = isInChat && !isUsed ? '' : 'https://t.me/giftcode/' + slug;
  const canUseLink = !isInChat && !isUsed;

  createPopup(() => {
    const listenerSetter = new ListenerSetter();
    onCleanup(() => {
      listenerSetter.removeAll();
      middlewareHelper.destroy();
    });

    const inviteLink = new InviteLink({
      button: false,
      listenerSetter,
      url,
      noRightButton: !url,
      onClick: !url && (() => {
        toastNew({langPackKey: 'BoostingOnlyRecipientCode'});
      })
    });

    if(dotsCanvas) {
      dotsCanvas.classList.add('invite-link-dots');
      inviteLink.container.appendChild(dotsCanvas);
    }

    const makePeer = (peerId: PeerId) => (
      <TablePeer
        peerId={peerId}
        onClick={() => {
          hideWithCallback(() => {
            hotReloadGuard.appImManager.setInnerPeer({peerId});
          });
        }}
      />
    );

    const isGiveaway = giftCode.pFlags.via_giveaway;

    const fromPeerId = getPeerId(giftCode.from_id);
    const toPeerId = giftCode.to_id && getPeerId(giftCode.to_id);

    const giveawayAnchor = (giftCode.giveaway_msg_id || isGiveaway) && anchorCallback(() => {
      hideWithCallback(() => {
        hotReloadGuard.appImManager.setInnerPeer({
          peerId: fromPeerId,
          lastMsgId: giftCode.giveaway_msg_id
        });
      });
    });
    giveawayAnchor?.append(i18n('BoostingIncompleteGiveaway'));

    const reasonValue = toPeerId ? (
      toPeerId === rootScope.myId ?
        i18n('BoostingYouWereSelected') :
        i18n('BoostingUserWasSelected', [new PeerTitle({peerId: toPeerId}).element])
    ) : giveawayAnchor;

    const content: [LangPackKey, JSX.Element][] = ([
      ['BoostingFrom', makePeer(fromPeerId)],
      ['BoostingTo', toPeerId ? makePeer(toPeerId) : i18n('BoostingNoRecipient')],
      ['BoostingGift', i18n('BoostingTelegramPremiumFor', [formatDaysDuration(giftCode.days)])],
      !isInChat && ['BoostingReason', reasonValue],
      ['BoostingDate', formatFullSentTime(giftCode.date, undefined, true)]
    ] as [LangPackKey, JSX.Element][]).filter(Boolean);

    const shareLink = anchorCallback(() => {
      hideWithCallback(() => {
        shareGiftLink(url, true);
      });
    });

    let confirmButton: HTMLButtonElement;

    const wrapper = (
      <div class="popup-gift-link-wrapper">
        <MediaHeader marginTop marginBottom>
          <MediaHeader.Sticker size={126} element={<Star3D kind="premium" size={120} />} />
          <MediaHeader.Title size={20}>{i18n(titleLangKey)}</MediaHeader.Title>
          <MediaHeader.Subtitle>
            {
              isUsed ?
                i18n('BoostingLinkUsed') :
                i18n(
                  toPeerId === rootScope.myId ? 'BoostingLinkAllows' : (toPeerId ? 'BoostingLinkAllowsToUser' : 'BoostingLinkAllowsAnyone'),
                  toPeerId ? [new PeerTitle({peerId: toPeerId}).element] : undefined
                )
            }
          </MediaHeader.Subtitle>
        </MediaHeader>
        {inviteLink.container}
        <Table class="popup-gift-link-table" boldKey content={content} />
        {(!isInChat || !isUsed) && (
          <div class="popup-gift-link-share">
            {isUsed ?
              i18n('BoostingUsedLinkDate', [formatFullSentTime(giftCode.used_date, undefined, true)]) :
              isInChat && !giftCode.slug ?
                i18n('BoostingLinkNotActivated') :
                i18n(toPeerId ? 'Giveaway.SendLinkToFriend' : 'Giveaway.SendLinkToAnyone', [shareLink])
            }
          </div>
        )}
      </div>
    );

    return (
      <PopupElement
        managers={managers}
        class="popup-boosts popup-gift-link"
        closable
        old
        animationGroup={ANIMATION_GROUP}
        show={show()}
        onCloseAfterTimeout={() => deferredCloseCallbacks.splice(0).forEach((callback) => callback())}
      >
        <PopupElement.Header floating>
          <PopupElement.CloseButton />
          <PopupElement.Title>{i18n(titleLangKey)}</PopupElement.Title>
        </PopupElement.Header>
        <PopupElement.Scrollable>
          <PopupElement.Body>
            {wrapper}
          </PopupElement.Body>
        </PopupElement.Scrollable>
        <PopupElement.Footer>
          <PopupElement.FooterButton
            ref={(element) => confirmButton = element as HTMLButtonElement}
            callback={() => {
              if(!canUseLink) { // the popup closes on its own
                return;
              }

              applyGiftCode(slug, confirmButton, () => setShow(false));
              return false;
            }}
          >
            {i18n(canUseLink ? 'BoostingUseLink' : 'OK')}
          </PopupElement.FooterButton>
        </PopupElement.Footer>
      </PopupElement>
    );
  });
}
