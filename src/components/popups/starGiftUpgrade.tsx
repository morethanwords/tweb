import {createEffect, createMemo, createSignal, onCleanup, Show} from 'solid-js';
import classNames from '@helpers/string/classNames';
import PopupElement from '@components/popups/indexTsx';
import {MyStarGift} from '@appManagers/appGiftsManager';
import {StarGiftAttribute} from '@layer';
import {randomItem, randomItemExcept} from '@helpers/array/randomItem';
import {i18n} from '@lib/langPack';
import {IconTsx} from '@components/iconTsx';
import {I18nTsx} from '@helpers/solid/i18n';
import FeatureRows from '@components/featureRows';
import {StarGiftBackdrop} from '@components/stargifts/stargiftBackdrop';
import MediaHeader from '@components/mediaHeader';
import {MyDocument} from '@appManagers/appDocsManager';
import wrapSticker from '@components/wrappers/sticker';
import LottiePlayer from '@lib/lottie/lottiePlayer';
import Row from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import {createPaymentPopup} from '@components/popups/payment';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import rootScope from '@lib/rootScope';
import {createPopup} from '@components/popups/indexTsx';
import createMiddleware from '@helpers/solid/createMiddleware';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {wrapLeftDuration} from '@components/wrappers/wrapDuration';
import {AnimatedCounter} from '@components/animatedCounter';
import {createStarGiftUpgradePricePopup} from '@components/popups/starGiftUpgradePrice';
import showStarGiftInfoPopup from '@components/popups/starGiftInfo';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {createCurrentTime} from '@helpers/solid/createCurrentTime';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import toastError from '@components/toastError';
import {getServerTime} from '@stores/serverTime';
import {STARS_CURRENCY} from '@appManagers/constants';

export default async function createStarGiftUpgradePopup(props: {
  gift: MyStarGift,
  descriptionForPeerId?: PeerId
}) {
  const managers = bindManagersToSession(rootScope.managers);
  const [
    preview,
    peerTitle
  ] = await Promise.all([
    rootScope.managers.appGiftsManager.getUpgradePreview(props.gift.raw.id),
    props.descriptionForPeerId ? wrapPeerTitle({peerId: props.descriptionForPeerId}) : undefined
  ]);

  const [show, setShow] = createSignal(true);
  let upgradePromise: CancellablePromise<boolean> | undefined
  let closed = false;

  const freeUpgrade = props.gift.isUpgradedBySender;
  const prepaidUpgradeHash = props.gift.saved?.prepaid_upgrade_hash;
  const canPrepay = prepaidUpgradeHash !== undefined;

  const keepInfoSignal = createSignal(true);

  const [model, setModel] = createSignal<StarGiftAttribute.starGiftAttributeModel>(randomItem(preview.models));
  const [backdrop, setBackdrop] = createSignal<StarGiftAttribute.starGiftAttributeBackdrop>(randomItem(preview.backdrops));
  const [pattern, setPattern] = createSignal<StarGiftAttribute.starGiftAttributePattern>(randomItem(preview.patterns));

  const randomize = () => {
    setModel((v) => randomItemExcept(preview.models, v));
    setBackdrop((v) => randomItemExcept(preview.backdrops, v));
    setPattern((v) => randomItemExcept(preview.patterns, v));
  };

  const onPaymentFormError = (err: ApiError) => {
    toastError(err, 'star gift upgrade form error');
    return false;
  };

  async function handleUpgrade(): Promise<boolean> {
    const managers = bindManagersToSession(rootScope.managers);
    const checkout = {
      noShowIfStars: true,
      expectedPrice: {amount: currentPrice().upgrade_stars, currency: STARS_CURRENCY},
      isCancelled: () => closed
    };
    if(props.descriptionForPeerId && prepaidUpgradeHash !== undefined) {
      const deferred = deferredPromise<boolean>();
      createPaymentPopup({
        inputInvoice: {
          _: 'inputInvoiceStarGiftPrepaidUpgrade',
          hash: prepaidUpgradeHash,
          peer: await managers.appPeersManager.getInputPeerById(props.descriptionForPeerId)
        },
        ...checkout
      }).then((popup) => {
        popup.addEventListener('finish', (result) => {
          deferred.resolve(result === 'paid');
        });
      }, (err) => deferred.resolve(onPaymentFormError(err)));
      return deferred;
    }

    const input = props.gift.input;
    if(!input) {
      return false;
    }

    const promise = upgradePromise = deferredPromise<boolean>();

    if(freeUpgrade) {
      managers.appGiftsManager.upgradeStarGift(
        input,
        keepInfoSignal[0]()
      ).catch((err) => {
        toastError(err, 'star gift upgrade error', managers);
        promise.resolve(false);
      });
      return promise;
    }

    createPaymentPopup({
      inputInvoice: {
        _: 'inputInvoiceStarGiftUpgrade',
        stargift: input,
        pFlags: {
          keep_original_details: keepInfoSignal[0]() ? true : undefined
        }
      },
      ...checkout
    }).then((popup) => {
      popup.addEventListener('finish', (result) => {
        if(result !== 'paid') {
          promise.resolve(false);
        }
      });
    }, (err) => promise.resolve(onPaymentFormError(err)));

    return promise;
  }

  const now = createCurrentTime({
    fn: getServerTime,
    updateInterval: 1000
  })
  const [nextPrices, setNextPrices] = createSignal(preview.next_prices)

  const currentPriceIdx = createMemo(() => {
    const now$ = now()
    // the array is expected to be sorted by date ascending
    const nextPrices$ = nextPrices()
    for(let i = nextPrices$.length - 1; i >= 0; i--) {
      if(nextPrices$[i].date <= now$) {
        return i
      }
    }
    return 0
  })

  const hasFuturePrices = () => currentPriceIdx() < nextPrices().length - 1
  const isTwoLine = () => !freeUpgrade && hasFuturePrices()

  const currentPrice = () => nextPrices()[currentPriceIdx()]
  const currentPriceRemains = () => {
    const nextPrice = nextPrices()[currentPriceIdx() + 1]
    return nextPrice ? nextPrice.date - now() : 0
  }

  const priceCounter = new AnimatedCounter({
    reverse: true,
    duration: 1000
  })
  createEffect(() => priceCounter.setCount(Number(currentPrice().upgrade_stars)))

  createPopup(() => {
    const middleware = createMiddleware()

    createEffect(() => {
      const model$ = model();

      wrapSticker({
        doc: model$.document as MyDocument,
        div: stickerContainer,
        width: 120,
        height: 120,
        play: true,
        loop: false,
        middleware: middleware.get()
      }).then(({render}) => render).then((player_) => {
        const player = player_ as LottiePlayer;
        player.playOrRestart();
        player.addEventListener('enterFrame', (frameNo) => {
          if(frameNo === player.maxFrame) {
            player.stop(false);
            randomize();
          }
        });
      });
    });

    subscribeOn(rootScope)('star_gift_upgrade', (event) => {
      if(!upgradePromise) return;
      if(!(event.savedId === props.gift.saved?.saved_id || event.fromMsgId === props.gift.saved?.msg_id)) return

      showStarGiftInfoPopup({
        gift: event.gift,
        upgradeAnimation: preview
      })
      upgradePromise.resolve(true)
    })

    let stickerContainer!: HTMLDivElement;

    return (
      <PopupElement managers={managers} class="popup-star-gift-upgrade" show={show()} onClose={() => closed = true} old>
        <PopupElement.Header floating>
          <PopupElement.CloseButton class="popup-star-gift-upgrade-close" />
        </PopupElement.Header>
        <PopupElement.Body>
          <div class="popup-star-gift-upgrade-container">
            <MediaHeader class="popup-star-gift-upgrade-header" onBackdrop>
              <MediaHeader.Backdrop>
                <StarGiftBackdrop
                  backdrop={backdrop()}
                  patternEmoji={pattern().document as MyDocument}
                />
              </MediaHeader.Backdrop>
              <MediaHeader.Sticker size={120} ref={stickerContainer} />
              <MediaHeader.Title>
                {i18n(props.descriptionForPeerId ? 'StarGiftUpgradeTitleFor' : 'StarGiftUpgradeTitle')}
              </MediaHeader.Title>
              <MediaHeader.Subtitle>
                {peerTitle ? i18n('StarGiftUpgradeSubtitleFor', [peerTitle]) : i18n('StarGiftUpgradeSubtitle')}
              </MediaHeader.Subtitle>
            </MediaHeader>
            <div class="popup-star-gift-upgrade-body">
              <FeatureRows rows={[
                {
                  icon: 'gem',
                  title: <I18nTsx key="StarGiftUpgradeUniqueTitle" />,
                  subtitle: <I18nTsx
                    key={peerTitle ? 'StarGiftUpgradeUniqueTextPrepaid' : 'StarGiftUpgradeUniqueText'}
                    args={peerTitle ? [peerTitle.cloneNode(true)] : []}
                  />
                },
                {
                  icon: 'gem_exchange',
                  title: <I18nTsx key="StarGiftUpgradeTransferableTitle" />,
                  subtitle: <I18nTsx
                    key={peerTitle ? 'StarGiftUpgradeTransferableTextPrepaid' : 'StarGiftUpgradeTransferableText'}
                    args={peerTitle ? [peerTitle.cloneNode(true)] : []}
                  />
                },
                {
                  icon: 'trade',
                  title: <I18nTsx key="StarGiftUpgradeTradableTitle" />,
                  subtitle: <I18nTsx
                    key={peerTitle ? 'StarGiftUpgradeTradableTextPrepaid' : 'StarGiftUpgradeTradableText'}
                    args={peerTitle ? [peerTitle.cloneNode(true)] : []}
                  />
                }
              ]} />
            </div>
            {!props.descriptionForPeerId && (
              <div class="popup-star-gift-upgrade-footer">
                <Row>
                  <Row.CheckboxField>
                    <CheckboxFieldTsx signal={keepInfoSignal} />
                  </Row.CheckboxField>
                  <Row.Title>{i18n('StarGiftUpgradeKeepInfo')}</Row.Title>
                </Row>
              </div>
            )}
          </div>
        </PopupElement.Body>
        <PopupElement.Footer>
          {props.descriptionForPeerId && !canPrepay ? (
            <PopupElement.FooterButton
              langKey="OK"
              callback={() => setShow(false)}
            />
          ) : (
            <PopupElement.FooterButton
              class={classNames(isTwoLine() && 'popup-footer-button-twoline popup-star-gift-upgrade-button-twoline')}
              callback={handleUpgrade}
            >
              <I18nTsx
                key={freeUpgrade ? 'StarGiftUpgradeFree' : props.descriptionForPeerId ? 'StarGiftUpgradePrepaid' : 'StarGiftUpgrade'}
                args={freeUpgrade ? [] : [
                  <span class="popup-star-gift-upgrade-price-wrap" dir="ltr">
                    <IconTsx icon="star" class="currency-star-icon" />
                    {priceCounter.container}
                  </span>
                ]}
              />
              <Show when={isTwoLine()}>
                <I18nTsx
                  class="popup-star-gift-upgrade-price-decrease"
                  key="StarGiftPriceDecrease"
                  args={[wrapLeftDuration(currentPriceRemains())]}
                />
              </Show>
            </PopupElement.FooterButton>
          )}
          {hasFuturePrices() && !canPrepay && (
            <div
              class="popup-star-gift-upgrade-price-decrease-link"
              data-text-link
              onClick={() => createStarGiftUpgradePricePopup({preview})}
            >
              <I18nTsx key="StarGiftPriceDecreaseLink" />
              <IconTsx icon="next" />
            </div>
          )}
        </PopupElement.Footer>
      </PopupElement>
    );
  })
}
