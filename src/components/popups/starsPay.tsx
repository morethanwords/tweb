// @refresh skip: an edit is not to open a payment under way once more
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {copyTextToClipboard} from '@helpers/clipboard';
import {formatFullSentTime} from '@helpers/date';
import MediaHeader from '@components/mediaHeader';
import StarsHero, {createStarsParticles} from '@components/popups/starsHero';
import getGiftAssetName from '@helpers/getGiftAssetName';
import {InputInvoice, MessageMedia, PaymentsPaymentForm, PaymentsPaymentReceipt, StarsTransaction, Message, Photo, Document, Chat, WebDocument} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {i18n, LangPackKey} from '@lib/langPack';
import wrapEmojiText from '@lib/richTextProcessor/wrapEmojiText';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import {putPreloader} from '@components/putPreloader';
import Table, {TablePeer, TableRow} from '@components/table';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import type {PopupPaymentOptions, PopupPaymentResult} from '@components/popups/payment';
import paymentErrorLangKey from '@components/popups/paymentErrorLangKey';
import {STARS_POPUP_KIND, getStarsTransactionTitleAndMedia} from '@components/popups/stars';
import {StarsAmount, StarsBalance, StarsChange} from '@components/stars/starsAmount';
import {createSignal, JSX} from 'solid-js';
import partition from '@helpers/array/partition';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import cancelEvent from '@helpers/dom/cancelEvent';
import {NULL_PEER_ID, TON_CURRENCY} from '@appManagers/constants';
import classNames from '@helpers/string/classNames';
import {useChat, useUser} from '@stores/peers';
import {STARS_MONTHLY_PERIOD, getStarsSubscriptionPresentation} from '@appManagers/utils/payments/starsSubscription';
import {wrapCallDuration as wrapDuration} from '@components/wrappers/wrapDuration';
import wrapLocalSticker from '@components/wrappers/localSticker';
import liteMode from '@helpers/liteMode';
import rootScope from '@lib/rootScope';
import {IconTsx} from '@components/iconTsx';
import formatStarsAmount, {formatStarsAmountExact} from '@appManagers/utils/payments/formatStarsAmount';
import {getStarsTransactionPresentation, getStarsTransactionMessagePeerId, getStarsTransactionFullAmount, starsTransactionProviders} from '@appManagers/utils/payments/starsTransaction';
import safeWindowOpen from '@helpers/dom/safeWindowOpen';
import anchorCallback from '@helpers/dom/anchorCallback';
import DEBUG from '@config/debug';
import makeError from '@helpers/makeError';
import bigInt from 'big-integer';
import {formatNanoton, paymentsWrapExactPrice} from '@helpers/paymentsWrapCurrencyAmount';
import confirmationPopup from '@components/confirmationPopup';
import {createPaymentHandle, type PaymentFormEmitter} from '@components/popups/paymentHandle';
import {getMiddleware} from '@helpers/middleware';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import type AppMediaViewer from '@components/mediaViewer';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import {getServerTime} from '@stores/serverTime';
import {refreshStars} from '@stores/stars';

const TEST_FIRST_TIME = DEBUG && false;

export type StarsPayOptions = PopupPaymentOptions;

type StarsPaymentForm =
  | PaymentsPaymentForm.paymentsPaymentFormStars
  | PaymentsPaymentReceipt.paymentsPaymentReceiptStars
  | PaymentsPaymentForm.paymentsPaymentFormStarGift;

export type StarsPayHandle = PaymentFormEmitter;

export default function showStarsPayPopup(options: StarsPayOptions): StarsPayHandle {
  const {handle: emitter, onShow} = createPaymentHandle(() => closePopup());
  const managers = bindManagersToSession(rootScope.managers);
  const middlewareHelper = getMiddleware();
  const middleware = middlewareHelper.get();

  const {
    inputInvoice, paidMedia, message, transaction, ledgerPeerId,
    chatInvite, subscription, boost, noShowIfStars, purpose, isCancelled
  } = options;
  let expectedPrice = options.expectedPrice;

  let paymentForm = options.paymentForm as StarsPaymentForm;
  const isReceipt = !!transaction || paymentForm?._ === 'payments.paymentReceiptStars';
  const isOutGift = !!transaction?.pFlags.gift && getStarsTransactionPresentation(transaction).outgoing;
  const form = paymentForm || transaction;

  let peerId: PeerId = NULL_PEER_ID;
  if(chatInvite || paymentForm?._ === 'payments.paymentFormStarGift') {
    peerId = NULL_PEER_ID;
  } else if(paymentForm) {
    peerId = paymentForm.bot_id.toPeerId(false);
  } else if(subscription) {
    peerId = getPeerId(subscription.peer);
  } else if(transaction?.peer._ === 'starsTransactionPeer') {
    peerId = getPeerId(transaction.peer.peer);
  }

  const isTon = transaction?.amount._ === 'starsTonAmount' || paymentForm?.invoice.currency === TON_CURRENCY;

  let result: PopupPaymentResult = 'cancelled';
  let finished = false;
  let popupOpened = false;
  let popupClosed = false;
  // * as its button was drawn: a subscription may end while the popup is open
  let isRenewOfExpired = false;
  const deferredCloseCallbacks: (() => void)[] = [];
  const isClosed = () => popupClosed || !!isCancelled?.();

  const [show, setShow] = createSignal(true);
  const [paying, setPaying] = createSignal(false);
  const [fulfilling, setFulfilling] = createSignal(false);

  const emitFinish = () => {
    if(finished) return;
    finished = true;
    emitter.dispatchEvent('finish', result);
  };

  const drainDeferred = () => deferredCloseCallbacks.splice(0).forEach((callback) => callback());

  const endUnopened = () => {
    middlewareHelper.destroy();
    emitFinish();
    drainDeferred();
  };

  const closePopup = () => {
    if(popupOpened) {
      setShow(false);
      return;
    }

    endUnopened();
  };

  const finishPayment = () => popupClosed ? emitFinish() : closePopup();

  // Closing during a payment must leave finish pending until the server returns the payment result.
  const onPopupClose = () => {
    popupClosed = true;
    if(!paying()) emitFinish();
  };

  /** The window was closed before the payment was sent: pressed and closed at once, it may be taken for made */
  const cancelPayment = () => {
    result = 'cancelled';
    setPaying(false);
    finishPayment();
    toastNew({langPackKey: 'PaymentCancelled'});
  };

  const failPayment = (err: ApiError) => {
    result = 'failed';
    setPaying(false);
    toastError(err, 'stars payment error', managers, paymentErrorLangKey(err?.type));
    if(err) err.handled = true;
    if(popupClosed || !popupOpened) finishPayment();
  };

  const hidePopupsWithCallback = (callback: () => void, e?: Event) => {
    cancelEvent(e);
    deferredCloseCallbacks.push(callback);
    closePopup();
    const starsPopups = PopupElement.getPopups(STARS_POPUP_KIND);
    starsPopups?.[0]?.hide();
  };

  const reloadForm = async() => {
    if(!paymentForm || !inputInvoice) {
      return;
    }

    paymentForm = await managers.appPaymentsManager.getPaymentForm(inputInvoice) as PaymentsPaymentForm.paymentsPaymentFormStars;
  };

  // * the user pays no more than the price they have seen: a form in another currency, or of
  // * several prices (TDLib), fails the purchase, a
  // * higher amount is asked about again — and every reload is checked against the last agreed one
  const confirmFormPrice = async() => {
    if(!expectedPrice || !paymentForm) {
      return true;
    }

    const {currency, prices: [{amount}, ...otherPrices]} = paymentForm.invoice;
    if(currency !== expectedPrice.currency || otherPrices.length) {
      result = 'failed';
      toastNew({langPackKey: 'Error.AnError'});
      return false;
    }

    // * paying less than agreed needs no question (iOS)
    if(expectedPrice.amount !== undefined && bigInt(amount as number).leq(expectedPrice.amount as number)) {
      return true;
    }

    const isUpgrade = inputInvoice?._ === 'inputInvoiceStarGiftUpgrade' || inputInvoice?._ === 'inputInvoiceStarGiftPrepaidUpgrade';
    const isTransfer = inputInvoice?._ === 'inputInvoiceStarGiftTransfer';
    try {
      await confirmationPopup({
        titleLangKey: 'StarGiftResalePriceChangedTitle',
        descriptionLangKey: isUpgrade ? 'StarGiftUpgradePriceChangedText' : isTransfer ? 'StarGiftTransferPriceChangedText' : 'StarGiftResalePriceChangedText',
        descriptionLangArgs: [paymentsWrapExactPrice(amount, currency)],
        button: {
          langKey: isUpgrade ? 'StarGiftUpgradePrepaid' : isTransfer ? 'StarGiftTransferFullFor' : 'StarGiftResaleBuyConfirm',
          langArgs: [paymentsWrapExactPrice(amount, currency)]
        }
      });
    } catch(err) {
      result = 'cancelled';
      return false;
    }

    expectedPrice = {amount, currency};
    return true;
  };

  const getSubscriptionUrl = () => subscription?.chat_invite_hash ? 'https://t.me/+' + subscription.chat_invite_hash :
    subscription?.invoice_slug ? 'https://t.me/$' + subscription.invoice_slug : undefined;

  let test = TEST_FIRST_TIME;
  const onConfirm = async(retried?: boolean) => {
    if(isReceipt || subscription?.pFlags.bot_canceled || (!paymentForm && !chatInvite && !subscription)) {
      closePopup();
      return;
    }

    if(paying() || popupClosed) return;

    // * one that has ended is not renewed but bought anew, as tdesktop has it
    if(isRenewOfExpired) {
      const url = getSubscriptionUrl();
      if(url) hidePopupsWithCallback(() => hotReloadGuard.appImManager.openUrl(url));
      else closePopup();
      return;
    }

    if(isCancelled?.()) {
      cancelPayment();
      return;
    }

    if(expectedPrice && paymentForm) {
      setPaying(true);
      const confirmed = await confirmFormPrice();
      setPaying(false);
      if(!confirmed) {
        finishPayment();
        return;
      }
    }

    const rawItemPrice = paymentForm ?
      paymentForm.invoice.prices[0].amount :
      chatInvite ?
        chatInvite.subscription_pricing?.amount :
        subscription?.pricing.amount;
    if(rawItemPrice === undefined) {
      failPayment(makeError(undefined));
      return;
    }

    const itemPrice = +rawItemPrice;

    setPaying(true);
    result = 'pending';

    try {
      if(test) {
        test = false;
        throw makeError('BALANCE_TOO_LOW');
      } else if(subscription) {
        await managers.appPaymentsManager.changeStarsSubscription(
          subscription.id,
          !subscription.pFlags.canceled
        );
      } else {
        const getStatus = () => managers.appPaymentsManager[isTon ? 'getStarsStatusTon' : 'getStarsStatus']();
        let status = await getStatus();
        const isShort = () => bigInt(status.balance.amount as number).lt(itemPrice);
        // * more may have been bought on another device since the balance was asked for
        if(isShort()) {
          // * by the store: the top-up counts what is missing from its balance
          await refreshStars(isTon);
          status = await getStatus();
        }

        // closed while the balance was asked for: nothing has been sent yet, and nothing is to be paid
        if(isClosed()) {
          cancelPayment();
          return;
        }

        if(isShort()) {
          throw makeError('BALANCE_TOO_LOW');
        }

        const formId = (paymentForm as PaymentsPaymentForm.paymentsPaymentFormStars)?.form_id || chatInvite?.subscription_form_id;
        if(!inputInvoice || formId === undefined) {
          throw makeError(undefined);
        }

        await managers.appPaymentsManager.sendStarsForm(inputInvoice, formId);
      }
    } catch(err) {
      const type = (err as ApiError).type;
      if(type === 'BALANCE_TOO_LOW' && !isClosed()) {
        // nothing is on its way while the top-up is offered: callers take 'pending' for a payment that is
        result = 'cancelled';
        setPaying(false);
        hotReloadGuard.showStarsPopup({
          itemPrice,
          paymentForm: paymentForm as PaymentsPaymentForm.paymentsPaymentFormStars,
          ton: isTon,
          onTopup: async() => {
            try {
              await Promise.all([
                reloadForm(),
                managers.appPaymentsManager[isTon ? 'getStarsStatusTon' : 'getStarsStatus'](true)
              ]);
            } catch(err) {
              failPayment(err as ApiError);
              return;
            }

            onConfirm();
          },
          onCancel: () => {
            result = 'cancelled';
            finishPayment();
          },
          purpose: paidMedia ? 'media' : purpose,
          spendPurposePeerId: peerId
        });
      } else if(type === 'FORM_EXPIRED' && paymentForm && !retried && !isClosed()) {
        // an invite's subscription has no form to fetch again: it would only expire once more
        try {
          await reloadForm();
        } catch(err) {
          failPayment(err as ApiError);
          return;
        }

        if(isClosed()) {
          cancelPayment();
          return;
        }

        setPaying(false);

        onConfirm(true);
      } else if(type === 'BALANCE_TOO_LOW') {
        cancelPayment();
      } else {
        failPayment(err as ApiError);
      }

      return;
    }

    result = 'paid';
    setPaying(false);
    finishPayment();
  };

  const construct = async() => {
    const managers = bindManagersToSession(rootScope.managers);
    const [image, {title: transactionTitle, media: avatar}, link] = await Promise.all([
      (async() => {
        return (boost ? undefined : createStarsParticles());
      })(),
      (async() => {
        const result = await getStarsTransactionTitleAndMedia({
          transaction,
          middleware,
          size: 90,
          paidMedia,
          // * paid media is sold where it was posted; an invoice is sold by its form's bot, whoever sent or
          // * forwarded the message (tdesktop: `SendCreditsConfirmText`)
          paidMediaPeerId: paidMedia && message ? message.fwdFromId || message.fromId : peerId,
          chatInvite,
          subscription,
          photo: form?._ === 'payments.paymentFormStarGift' ? undefined : form?.photo as WebDocument.webDocument
        });

        let media: HTMLDivElement | undefined = result.media;
        if(boost) {
          media = undefined;
        } else if(transaction && (transaction.pFlags.gift || transaction.giveaway_post_id || transaction.premium_gift_months)) {
          const size = 128;
          media = await wrapLocalSticker({
            width: size,
            height: size,
            assetName: transaction.premium_gift_months ? getGiftAssetName(transaction.premium_gift_months * 30) : transaction.amount._ === 'starsTonAmount' ? 'Diamond' : 'Gift3',
            middleware,
            loop: false,
            autoplay: liteMode.isAvailable('stickers_chat')
          }).then(({container, promise}) => {
            container.classList.add('popup-stars-pay-sticker');
            container.style.width = container.style.height = size + 'px';
            // A decorative first frame must not delay opening a receipt (the container is still detached).
            void promise?.catch(() => {
              if(middleware()) container.replaceChildren(IconTsx({icon: transaction.amount._ === 'starsTonAmount' ? 'gram_filled' : 'gift'}) as HTMLElement);
            });
            return container as HTMLDivElement;
          });
        } else {
          media.classList.add('popup-stars-pay-item');
        }

        return {title: result.title, media};
      })(),
      (async() => {
        if(!transaction) return;
        const peerId = getStarsTransactionMessagePeerId(transaction, ledgerPeerId || rootScope.myId, rootScope.myId);
        const mid = transaction.giveaway_post_id || transaction.msg_id;
        if(!peerId || !mid) return;
        const serverMsgId = getServerMessageId(mid);
        return peerId.isUser() ? undefined : `https://t.me/c/${peerId.toChatId()}/${serverMsgId}`;
      })()
    ]);

    if(!middleware()) {
      return;
    }

    if(!isReceipt && chatInvite && !chatInvite.subscription_pricing) {
      failPayment(makeError(undefined));
      return;
    }

    if(noShowIfStars) {
      onConfirm();
      return;
    }

    popupOpened = true;
    createPopup(() => {
      const _title = transactionTitle;

      const subscriptionUser = !!(subscription || paymentForm?.invoice.subscription_period) && peerId.isUser() && useUser(peerId.toUserId());
      const isBusinessSubscription = subscriptionUser && subscriptionUser._ === 'user' && !subscriptionUser.pFlags.bot;
      const subscriptionPresentation = subscription && getStarsSubscriptionPresentation(
        subscription,
        getServerTime(),
        isBusinessSubscription
      );

      let amount: Long;
      if(paymentForm) {
        const labeledPrice = paymentForm.invoice.prices[0];
        amount = isTon ? formatNanoton(labeledPrice.amount, 9, false) : labeledPrice.amount;
      } else if(chatInvite?.subscription_pricing) {
        amount = chatInvite.subscription_pricing.amount;
      } else if(subscription) {
        amount = subscription.pricing.amount;
      } else if(transaction) {
        amount = formatStarsAmountExact(transaction.amount);
      } else {
        amount = 0;
      }

      const Footer = () => {
        let confirmText: JSX.Element, confirmColor: 'danger' | undefined, confirmIcon: Icon | undefined;
        let caption: JSX.Element, fulfillKey: LangPackKey | undefined;

        if(isReceipt) {
          confirmText = i18n('OK');
        } else if(chatInvite || paymentForm?.invoice.subscription_period) {
          confirmText = i18n('Stars.Subscribe.Button');
          caption = <div class="popup-footer-caption">{i18n('Stars.Subscription.Terms')}</div>;
        } else if(subscription && subscriptionPresentation) {
          const {expired} = subscriptionPresentation;
          isRenewOfExpired = !!expired;
          if(subscription.pFlags.bot_canceled || (expired && !getSubscriptionUrl())) {
            confirmText = i18n('OK');
          } else if(subscription.pFlags.canceled || expired) {
            confirmText = i18n('Stars.Subscription.Renew');
          } else {
            confirmText = i18n('Stars.Subscription.Cancel');
            confirmColor = 'danger';
          }

          if(subscriptionPresentation.canRefulfill || (!subscription.pFlags.bot_canceled && !peerId.isUser() && !subscriptionPresentation.expired)) {
            const chat = !peerId.isUser() && useChat(peerId.toChatId());
            if(subscriptionPresentation.canRefulfill || (chat as Chat.channel)?.pFlags?.left) {
              fulfillKey = peerId.isUser() ? 'Stars.Subscription.Restore' : 'Stars.Subscription.Fulfill';
            }
          }
        } else {
          confirmText = i18n('Stars.ConfirmPurchaseButton', [amount]);
          confirmIcon = isTon ? 'gram_filled' : 'star';
        }

        const onFulfill = async() => {
          if(!subscription) return;
          setFulfilling(true);
          try {
            await managers.appPaymentsManager.fulfillStarsSubscription(subscription.id);
            hidePopupsWithCallback(() => {
              hotReloadGuard.appImManager.setInnerPeer({peerId});
            });
          } catch(err) {
            console.error('fulfill error', err);
            toastNew({langPackKey: paymentErrorLangKey((err as ApiError).type)});
            setFulfilling(false);
          }
        };

        return (
          <PopupElement.Footer>
            <PopupElement.FooterButton
              color={confirmColor}
              iconRight={confirmIcon}
              disabled={paying() || fulfilling()}
              callback={() => {
                onConfirm();
                return false;
              }}
            >
              {confirmText}
              {paying() && putPreloader(undefined, true)}
            </PopupElement.FooterButton>
            {caption}
            {fulfillKey && (
              <PopupElement.FooterButton
                disabled={paying() || fulfilling()}
                callback={() => {
                  onFulfill();
                  return false;
                }}
              >
                {i18n(fulfillKey)}
              </PopupElement.FooterButton>
            )}
          </PopupElement.Footer>
        );
      };

      const Content = () => {
        const presentation = transaction && getStarsTransactionPresentation(transaction);

        let noStarsChange = false;
        let title: JSX.Element, subtitle: JSX.Element;
        if(transaction && presentation && !boost) {
          title = presentation.kind === 'payment' && transaction.title ? wrapEmojiText(transaction.title) : i18n(presentation.titleKey, presentation.titleArgs);
          const subtitleText = transaction.description || (presentation.kind === 'subscription' ? transaction.title : undefined);
          subtitle = subtitleText && wrapEmojiText(subtitleText);
          if(['messages', 'live'].includes(presentation.kind) && presentation.incoming && !transaction.pFlags.refund) {
            const commission = transaction.starref_commission_permille;
            subtitle = commission === undefined ? undefined : i18n('PaidMessages.YouReceiveWithCommissionNotice', [(1000 - commission) / 10]);
          }
        } else if(paidMedia) {
          const [photos, videos] = partition(paidMedia.extended_media, (extendedMedia) => {
            if(extendedMedia._ === 'messageExtendedMedia') {
              return extendedMedia.media._ !== 'messageMediaDocument';
            } else {
              return extendedMedia.video_duration === undefined;
            }
          });

          const multiplePhotosLang = i18n('Stars.Unlock.Photos', [photos.length]);
          const multipleVideosLang = i18n('Stars.Unlock.Videos', [videos.length]);

          title = i18n('StarsConfirmPurchaseTitle');
          subtitle = i18n(peerId.isUser() ? 'Stars.Unlock.FromBot' : 'Stars.Unlock', [
            photos.length && videos.length ?
              i18n('Stars.Unlock.Media', [multiplePhotosLang, multipleVideosLang]) :
              (photos.length || videos.length) === 1 ? i18n(photos.length ? 'Stars.Unlock.Photo' : 'Stars.Unlock.Video') : (photos.length ? multiplePhotosLang : multipleVideosLang),
            _title,
            i18n('Stars.Unlock.Stars', [amount])
          ]);
        } else if(transaction?.giveaway_post_id) {
          title = i18n(!transaction.id ? 'Stars' : 'StarsGiveawayPrizeReceived', [formatStarsAmount(transaction.amount)]);
          if(!transaction.id) {
            subtitle = (
              <span class="popup-stars-pay-boosts">
                <IconTsx icon="boost_filled" />
                {i18n('BoostingBoostsCountTitle', [boost?.multiplier || 1])}
              </span>
            );
            noStarsChange = true;
          }
        } else if(form?._ === 'payments.paymentFormStarGift') {
          title = i18n('StarsConfirmPurchaseTitle');
          subtitle = i18n(inputInvoice?._ === 'inputInvoiceStarGiftTransfer' ? (isTon ? 'Stars.Transaction.ConfirmGramTransfer' : 'StarGiftConfirmTransferText') : (isTon ? 'Stars.Transaction.ConfirmGramPurchase' : 'StarGiftConfirmPurchaseText'), [amount]);
        } else if(inputInvoice?._ === 'inputInvoiceStarGiftDropOriginalDetails') {
          title = i18n('StarGiftDropOriginalDetailsTitle');
          subtitle = i18n('StarGiftDropOriginalDetailsText');
        } else if(chatInvite) {
          title = i18n('Stars.Subscribe.Title');
          if(_title instanceof HTMLElement) _title.style.display = 'inline';
          subtitle = i18n('Stars.Subscribe.Description', [_title, i18n('Stars.Unlock.Stars', [amount])]);
        } else if(subscription) {
          title = subscription.title ? wrapEmojiText(subscription.title) : i18n('Stars.Subscription');
          subtitle = subscription.pricing.period === STARS_MONTHLY_PERIOD ?
            i18n('Stars.Subscription.Fee', [StarsAmount({stars: amount}) as HTMLElement]) :
            i18n('Stars.Subscription.FeeForPeriod', [StarsAmount({stars: amount}) as HTMLElement, wrapDuration(subscription.pricing.period)]);
          (subtitle as HTMLElement).classList.add('secondary');
        } else if(!isReceipt && paymentForm?.invoice.subscription_period) {
          const {title: product} = paymentForm as PaymentsPaymentForm.paymentsPaymentFormStars;
          title = wrapEmojiText(product);
          subtitle = i18n(
            isBusinessSubscription ? 'Stars.Subscribe.BusinessDescription' : 'Stars.Subscribe.BotDescription',
            [wrapEmojiText(product), _title, i18n('Stars.Unlock.Stars', [amount])]
          );
        } else {
          title = isReceipt ? wrapEmojiText(form.title) : i18n('StarsConfirmPurchaseTitle');
          subtitle = isReceipt ?
            wrapEmojiText(form.description) :
            i18n('StarsConfirmPurchaseText', [amount, wrapEmojiText((paymentForm as PaymentsPaymentForm.paymentsPaymentFormStars).title), _title]);
        }

        const transactionId = transaction?.id ?? (paymentForm as PaymentsPaymentReceipt.paymentsPaymentReceiptStars)?.transaction_id;
        const onTransactionClick = () => {
          copyTextToClipboard(transactionId);
          toastNew({langPackKey: 'StarsTransactionIDCopied'});
        };

        const messagePeerId = transaction && getStarsTransactionMessagePeerId(transaction, ledgerPeerId || rootScope.myId, rootScope.myId);
        const messageMid = transaction && (transaction.giveaway_post_id || transaction.msg_id);
        const messageAnchor = messagePeerId && messageMid ? anchorCallback((e) => {
          hidePopupsWithCallback(() => hotReloadGuard.appImManager.setInnerPeer({peerId: messagePeerId, lastMsgId: messageMid}), e);
        }) : undefined;
        if(messageAnchor) messageAnchor.append(link || i18n('Message'));

        const makeTablePeer = (tablePeerId: PeerId) => TablePeer({
          peerId: tablePeerId,
          onClick: () => {
            hidePopupsWithCallback(() => {
              hotReloadGuard.appImManager.setInnerPeer({
                peerId: tablePeerId,
                stack: message?.peerId !== undefined && message.mid !== undefined ? {
                  peerId: message.peerId,
                  mid: message.mid
                } : undefined
              });
            });
          }
        });

        const tablePeer = (isReceipt || subscription) && peerId && makeTablePeer(peerId);

        const transactionIdSpan = transactionId && (<span dir="ltr" onClick={onTransactionClick}>{wrapRichText(transactionId, {entities: [{_: 'messageEntityCode', length: transactionId.length, offset: 0}]})}</span>);

        let tableContent: TableRow[] | undefined;
        if(subscription && subscriptionPresentation) {
          tableContent = [
            ['Stars.Subscription', tablePeer],
            ['Stars.Subscription.Subscribed', formatFullSentTime(subscription.until_date - subscription.pricing.period)],
            [subscriptionPresentation.dateLabelKey, formatFullSentTime(subscription.until_date)]
          ];
          if(subscriptionPresentation.statusKey) {
            tableContent.push(['StarGiftStatus', i18n(subscriptionPresentation.statusKey)]);
          }
        } else if(transaction && presentation && !boost) {
          const ownerId = ledgerPeerId || rootScope.myId;
          const amountElement = (value: StarsTransaction['amount']) => <StarsChange reverse noSign inline stars={formatStarsAmountExact(value)} ton={value._ === 'starsTonAmount'} />;
          const provider = starsTransactionProviders[transaction.peer._];
          const affiliatePeer = !['messages', 'live', 'resale', 'offer'].includes(presentation.kind) ? transaction.starref_peer : undefined;
          let peerLabel: LangPackKey = presentation.incoming ? 'BoostingFrom' : 'BoostingTo';
          if(presentation.kind === 'affiliate') peerLabel = 'Stars.Transaction.MiniApp';
          else if(affiliatePeer) peerLabel = 'Stars.Transaction.Referred';
          else if(presentation.kind === 'resale') peerLabel = presentation.outgoing ? 'Stars.Transaction.BoughtFrom' : 'Stars.Transaction.SoldTo';
          tableContent = [
            peerId ? [peerLabel, tablePeer] : presentation.anonymousGift ? ['BoostingFrom', i18n('Stars.Transaction.UnknownPeer')] : ['Stars.Via', i18n(provider || 'Stars.Transaction.Unsupported')]
          ];
          if(transaction.giveaway_post_id) {
            tableContent.push(
              ['BoostingTo', makeTablePeer(ownerId)],
              ['BoostingGift', amountElement(transaction.amount)]
            );
          }
          if(messageAnchor) {
            tableContent.push([transaction.giveaway_post_id ? 'BoostingReason' : transaction.extended_media?.length ? 'StarsTransactionMedia' : 'Message', messageAnchor]);
          }
          if(presentation.kind === 'affiliate' || affiliatePeer) {
            tableContent.push(['BoostingReason', i18n('Stars.Transaction.AffiliateProgram')]);
          }
          const gift = transaction.stargift;
          if(gift) {
            const giftTitle = gift._ === 'starGiftUnique' ? `${gift.title} #${gift.num}` : gift.title || i18n('StarGiftTitle');
            const giftAnchor = gift._ === 'starGiftUnique' && anchorCallback(() => {
              hidePopupsWithCallback(() => hotReloadGuard.appImManager.openUrl(`https://t.me/nft/${gift.slug}`));
            });
            if(giftAnchor) giftAnchor.append(giftTitle);
            tableContent.push(['StarGiftTitle', giftAnchor || giftTitle]);
            if(gift._ === 'starGiftUnique') {
              for(const attribute of gift.attributes) {
                const key = attribute._ === 'starGiftAttributeModel' ? 'StarGiftModel' : attribute._ === 'starGiftAttributeBackdrop' ? 'StarGiftBackdrop' : attribute._ === 'starGiftAttributePattern' ? 'StarGiftPattern' : undefined;
                if(key && 'name' in attribute) tableContent.push([key, wrapEmojiText(attribute.name)]);
              }
              tableContent.push(['StarGiftAvailability', i18n('StarGiftAvailabilityIssued', [gift.availability_issued, gift.availability_total])]);
            } else if(gift.availability_total !== undefined) {
              tableContent.push(['StarGiftAvailability', i18n('StarGiftAvailabilityValue2', [gift.availability_remains || 0, gift.availability_total])]);
            }
          }
          if(affiliatePeer) {
            tableContent.push(['Stars.Transaction.Referrer', makeTablePeer(getPeerId(affiliatePeer))]);
          }
          if(transaction.starref_amount) {
            tableContent.push(['Stars.Transaction.CommissionAmount', amountElement(transaction.starref_amount)]);
          }
          const fullAmount = getStarsTransactionFullAmount(transaction);
          if(fullAmount) tableContent.push(['PaidMessages.FullPrice', amountElement(fullAmount)]);

          if(transaction.starref_commission_permille !== undefined) {
            tableContent.push(['Stars.Transaction.CommissionLabel', `${transaction.starref_commission_permille / 10}%`]);
          }
          if(transaction.subscription_period) {
            tableContent.push(['Stars.Transaction.Period', transaction.subscription_period === STARS_MONTHLY_PERIOD ?
              i18n('Months', [1]) :
              wrapDuration(transaction.subscription_period)]);
          }
          if(transaction.premium_gift_months) {
            tableContent.push(['Stars.Transaction.Duration', i18n('Months', [transaction.premium_gift_months])]);
          }
          if(transaction.floodskip_number !== undefined || transaction.paid_messages !== undefined) {
            tableContent.push(['Stars.Transaction.Messages', String(transaction.floodskip_number ?? transaction.paid_messages)]);
          }
          if(transaction.ads_proceeds_from_date !== undefined && transaction.ads_proceeds_to_date !== undefined) {
            tableContent.push(['Stars.Transaction.RevenuePeriod', <>{formatFullSentTime(transaction.ads_proceeds_from_date)}{' — '}{formatFullSentTime(transaction.ads_proceeds_to_date)}</>]);
          }
          if(transactionIdSpan) {
            tableContent.push(['StarsTransactionID', transactionIdSpan]);
          }
          tableContent.push(['StarsTransactionDate', formatFullSentTime(transaction.date, undefined, true)]);
          if(presentation.statusKey) tableContent.push(['StarGiftStatus', i18n(presentation.statusKey)]);
          if(!transaction.pFlags.pending && !transaction.pFlags.failed) {
            if(transaction.transaction_date) tableContent.push(['Stars.Transaction.Completed', formatFullSentTime(transaction.transaction_date, undefined, true)]);
            const transactionUrl = transaction.transaction_url;
            if(transactionUrl && /^https?:\/\//i.test(transactionUrl)) {
              const anchor = anchorCallback(() => safeWindowOpen(transactionUrl));
              anchor.append(i18n('Stars.Transaction.View'));
              tableContent.push(['Stars.Transaction.Blockchain', anchor]);
            }
          }
        } else if(transaction?.giveaway_post_id) {
          messageAnchor?.replaceChildren(i18n('BoostingGiveaway'));
          tableContent = [
            ['BoostingFrom', tablePeer]
          ];
          if(transaction.id) {
            tableContent.push(['BoostingTo', makeTablePeer(rootScope.myId)]);
          }
          tableContent.push(
            [transaction.id ? 'BoostingGift' : 'Giveaway.Prize', i18n('Stars', [formatStarsAmount(transaction.amount)])],
            ['BoostingReason', messageAnchor]
          );
          if(transaction.id) {
            tableContent.push(['StarsTransactionID', transactionIdSpan]);
          }
          tableContent.push(['StarsTransactionDate', formatFullSentTime((form as PaymentsPaymentReceipt.paymentsPaymentReceiptStars).date, undefined, true)]);
        } else if(isReceipt) {
          tableContent = [
            peerId ? [
              transaction?.subscription_period ? 'Stars.Subscription' : 'BoostingTo',
              tablePeer
            ] : ['Stars.Via', _title],
            ['StarsTransactionID', transactionIdSpan],
            ['StarsTransactionDate', formatFullSentTime((form as PaymentsPaymentReceipt.paymentsPaymentReceiptStars).date, undefined, true)]
          ];
        }

        return (
          <div class="popup-stars-pay-padding">
            <MediaHeader class="popup-stars-intro">
              {boost ? <StarsHero /> : image}
              <div class="popup-stars-pay-images">
                <div
                  class="popup-stars-pay-avatar"
                  onClick={async() => {
                    if(!isReceipt || !transaction?.extended_media?.length) {
                      return;
                    }

                    const extendedMedia = transaction.extended_media;
                    const media = extendedMedia.map((messageMedia) => {
                      return (messageMedia as MessageMedia.messageMediaPhoto).photo as Photo.photo ||
                        (messageMedia as MessageMedia.messageMediaDocument).document as Document.document;
                    });

                    const targetPeerId = messagePeerId || peerId;
                    const standaloneMessage = await managers.appMessagesManager.generateStandaloneOutgoingMessage(targetPeerId);
                    standaloneMessage.media = {
                      _: 'messageMediaPaidMedia',
                      extended_media: extendedMedia.map((messageMedia) => {
                        return {_: 'messageExtendedMedia', media: messageMedia};
                      }),
                      stars_amount: 0
                    };
                    standaloneMessage.id = transaction.msg_id ? getServerMessageId(transaction.msg_id) : 0;
                    standaloneMessage.mid = transaction.msg_id;

                    const targetMid = standaloneMessage.mid ?? standaloneMessage.id;
                    const targets: NonNullable<AppMediaViewer['target']>[] = media.map((media, index) => {
                      return {
                        element: index === 0 ? avatar : null,
                        mid: targetMid,
                        peerId: standaloneMessage.peerId ?? targetPeerId,
                        index,
                        message: standaloneMessage
                      };
                    });

                    new hotReloadGuard.AppMediaViewer(true)
                    .setSearchContext({peerId: 0, inputFilter: {_: 'inputMessagesFilterEmpty'}, useSearch: false})
                    .openMedia({
                      message: standaloneMessage,
                      index: 0,
                      target: targets[0].element,
                      fromRight: 0,
                      reverse: false,
                      prevTargets: [],
                      nextTargets: targets.slice(1)
                    });
                  }}
                >{avatar}</div>
              </div>
              <MediaHeader.Title>{title}</MediaHeader.Title>
              {tableContent && !subscription && !noStarsChange && (
                <StarsChange
                  stars={!transaction ? (String(amount).startsWith('-') ? String(amount).slice(1) : '-' + amount) : amount}
                  isRefund={!!transaction?.pFlags?.refund}
                  noSign={isOutGift}
                  ton={isTon}
                />
              )}
              {subtitle && <MediaHeader.Subtitle>{subtitle}</MediaHeader.Subtitle>}
            </MediaHeader>
            {tableContent && (
              <>
                <Table class="popup-stars-pay-table" content={tableContent} />
                <div class="popup-stars-pay-tos">{i18n(isTon ? 'Stars.Transaction.GramTOS' : 'Stars.TransactionTOS')}</div>
                {subscription && subscriptionPresentation && (
                  <div class={classNames('popup-stars-pay-tos', 'popup-stars-pay-tos2', subscriptionPresentation.statusKey && 'danger')}>{
                    i18n(
                      subscriptionPresentation.captionKey,
                      [formatFullSentTime(subscription.until_date)]
                    )
                  }</div>
                )}
              </>
            )}
          </div>
        );
      };

      return (
        <PopupElement
          managers={managers}
          class="popup-stars popup-stars-pay"
          // a link or a mini app opens it under whatever the person is pressing then
          holdPresses={inputInvoice?._ === 'inputInvoiceSlug' || inputInvoice?._ === 'inputInvoiceChatInviteSubscription'}
          closable
          old
          show={show()}
          onShow={onShow}
          onClose={onPopupClose}
          onCloseAfterTimeout={() => {
            middlewareHelper.destroy();
            drainDeferred();
          }}
        >
          <PopupElement.Header>
            <PopupElement.CloseButton />
            {!isReceipt && (!subscription || subscriptionPresentation?.expired) && <StarsBalance ton={isTon} />}
          </PopupElement.Header>
          <PopupElement.Body class={isReceipt ? 'is-receipt' : undefined}>
            <PopupElement.Scrollable>
              <Content />
            </PopupElement.Scrollable>
          </PopupElement.Body>
          <Footer />
        </PopupElement>
      );
    });
  };

  construct().catch((err) => {
    console.error('stars pay popup error', err);
    result = 'failed';
    endUnopened();
  });

  return emitter;
}
