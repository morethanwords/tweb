import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {createEffect, createMemo, createSignal, on, Show} from 'solid-js';
import type AppGiftsManager from '@appManagers/appGiftsManager';
import {MyStarGift} from '@appManagers/appGiftsManager';
import {i18n, LangPackKey} from '@lib/langPack';
import Row from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {InputFieldTsx} from '@components/inputFieldTsx';
import paymentsWrapCurrencyAmount, {parseNanotonFromDecimal} from '@helpers/paymentsWrapCurrencyAmount';
import Section from '@components/section';
import rootScope from '@lib/rootScope';

import {useAppConfig} from '@stores/appState';
import {I18nTsx} from '@helpers/solid/i18n';
import {STARS_CURRENCY, TON_CURRENCY} from '@appManagers/constants';
import {ChipTab, ChipTabs} from '@components/chipTabs';
import {StarGift} from '@layer';
import bigInt from 'big-integer';
import styles from '@components/popups/createStarGiftOffer.module.scss';
import {StarGiftPriceInputField} from '@components/stargifts/stargiftPriceInputField';
import {getCollectibleName} from '@appManagers/utils/gifts/getCollectibleName';
import InlineSelect from '@components/sidebarLeft/tabs/passcodeLock/inlineSelect';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import {FloatingStarsBalance} from './floatingStarsBalance';
import formatStarsAmount from '../../lib/appManagers/utils/payments/formatStarsAmount';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import toastError from '@components/toastError';
import deepEqual from '@helpers/object/deepEqual';
import {formatGrams} from '@components/wallet/format';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

// * what an offer asks: its price and how long it stands
type OfferTerms = Pick<Parameters<AppGiftsManager['createGiftOffer']>[0], 'amount' | 'duration'>;

export async function showCreateStarGiftOfferPopup(options: {
  gift: MyStarGift
  onFinish?: (result: 'created' | 'cancel') => void
}) {
  const managers = bindManagersToSession(rootScope.managers);
  const gift = options.gift.raw as StarGift.starGiftUnique;
  const peerTitle = await wrapPeerTitle({peerId: getPeerId(gift.owner_id), onlyFirstName: true})
  const [show, setShow] = createSignal(true);

  return createPopup(() => {
    const appConfig = useAppConfig()
    const [ton, setTon] = createSignal(false);
    const [offerAmount, setOfferAmount] = createSignal('');
    const [offerDuration, setOfferDuration] = createSignal(86400);
    const [durationSelectOpen, setDurationSelectOpen] = createSignal(false);

    const durationOptions = [
      {value: 21600, label: () => i18n('Hours', [6])},
      {value: 43200, label: () => i18n('Hours', [12])},
      {value: 86400, label: () => i18n('Hours', [24])},
      {value: 129600, label: () => i18n('Hours', [36])},
      {value: 172800, label: () => i18n('Hours', [48])},
      {value: 259200, label: () => i18n('Hours', [72])}
    ];


    let isCreated = false;
    let inputRef!: HTMLElement;
    let durationRowRef!: HTMLElement;

    // * what the form asks, changed only when what it means changes (100 and 0100 are one price)
    const terms = createMemo((): OfferTerms => ({
      amount: ton() ? {
        _: 'starsTonAmount',
        amount: parseNanotonFromDecimal(offerAmount()).toString()
      } : {
        _: 'starsAmount',
        amount: +offerAmount(),
        nanos: 0
      },
      duration: offerDuration()
    }), undefined, {equals: deepEqual});

    // * one offer on its way at a time, whichever of the button and a top-up's retry sent it, and none after one went;
    // * the button is busy while it is
    const [sending, setSending] = createSignal(false);
    let closed = false;
    // * the form is open and still holds the offer that was sent: changed meanwhile, the one it shows has not been
    const isOpenWith = (sent: OfferTerms) => !closed && deepEqual(terms(), sent);
    // * closed with no offer made or on its way: an offer on its way decides it once answered (sent, it was not cancelled)
    const finishIfCancelled = () => {
      if(closed && !isCreated && !sending()) {
        options.onFinish?.('cancel');
      }
    };

    // * the top-up asked for the offer the form shows, loading or open: one at a time, gone with that offer or the form.
    // * Only its own top-up sends the offer again: not one dismissed, nor one another took the place of
    let topup: ReturnType<typeof hotReloadGuard.showStarsPopup>;
    const dropTopup = () => {
      topup?.hide();
      topup = undefined;
    };
    createEffect(on(terms, dropTopup, {defer: true}));

    // * false keeps the popup open (and the button as it was): a failed offer is not a cancel, and is sent again from here
    const send = async(terms: OfferTerms): Promise<boolean | void> => {
      if(sending() || isCreated) return false;
      setSending(true);

      let error: ApiError;
      try {
        await managers.appGiftsManager.createGiftOffer({peerId: getPeerId(gift.owner_id), slug: gift.slug, ...terms});
      } catch(err) {
        error = err as ApiError;
      } finally {
        setSending(false);
      }

      if(!error) {
        isCreated = true;
        options.onFinish?.('created');
        return;
      }

      if(error.type !== 'BALANCE_TOO_LOW') {
        toastError(error, 'create gift offer error', managers);
      } else if(isOpenWith(terms)) {
        // * a top-up for the offer the form shows; for another one, its own press finds out what it needs
        dropTopup();
        const attempt = topup = hotReloadGuard.showStarsPopup({
          itemPrice: terms.amount.amount,
          ton: terms.amount._ === 'starsTonAmount',
          onTopup: async() => {
            // * the offer that lacked the balance, as it was sent: not one the form was changed to meanwhile or closed
            if(topup !== attempt || !isOpenWith(terms)) return;
            if(await send(terms) !== false) setShow(false);
          },
          onCancel: () => {
            if(topup === attempt) topup = undefined;
          },
          purpose: 'stargift'
        });
      }

      // * closed while it was on its way: the cancel the close held back
      finishIfCancelled();
      return false;
    };

    // * pressed again, the offer goes anew: a top-up still loading for the one before is not wanted any more
    const handleSubmit = () => {
      dropTopup();
      return send(terms());
    };

    const limits = createMemo(() => {
      const minStars = gift.offer_min_stars;
      const maxStars = Math.max(minStars * 2, appConfig.stars_stargift_resale_amount_max);

      const minStarsUsd = appConfig.stars_usd_sell_rate_x1000 / 1000 * minStars / 100;
      const minTonFromStars = parseNanotonFromDecimal(String(minStarsUsd / appConfig.ton_usd_rate));
      const minTonFromConfig = bigInt(appConfig.ton_stargift_resale_amount_min);
      const minTon = bigInt.max(minTonFromStars, minTonFromConfig);
      const maxTon = bigInt.max(minTon.multiply(2), appConfig.ton_stargift_resale_amount_max);
      return {minStars, maxStars, minTon, maxTon};
    })

    const inputError = createMemo<[LangPackKey, any[]] | undefined>(() => {
      const offerAmount$ = offerAmount();
      if(!offerAmount$) return undefined;

      const {minStars, maxStars, minTon, maxTon} = limits();

      if(ton()) {
        const nanoton = parseNanotonFromDecimal(offerAmount$);
        if(nanoton.lt(minTon)) {
          return ['StarGiftMinSellAmountTon', [formatGrams(minTon.toString())]];
        }

        if(nanoton.gt(maxTon)) {
          return ['StarGiftMaxSellAmountTon', [formatGrams(maxTon.toString())]];
        }

        return undefined;
      }

      const value = +offerAmount$;

      if(value < minStars) {
        return ['StarGiftMinSellAmountStars', [minStars]];
      }

      if(value > maxStars) {
        return ['StarGiftMaxSellAmountStars', [maxStars]];
      }

      return undefined;
    });

    return (
      <PopupElement
        managers={managers}
        class={styles.popup}
          show={show()}
        initialFocus={() => inputRef}
        closable={true}
        onClose={() => {
          closed = true;
          dropTopup();
          finishIfCancelled();
        }}
      >
        <FloatingStarsBalance class={styles.balance} ton={ton()} />
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title>
            <I18nTsx key="StarGiftOffer.CreateOfferTitle" />
          </PopupElement.Title>
        </PopupElement.Header>
        <PopupElement.Body>
          <Section
            caption={ton() ? 'StarGiftOffer.CreateOfferSubtitleTON' : 'StarGiftOffer.CreateOfferSubtitleStars'}
            captionArgs={[getCollectibleName(gift)]}
          >
            <ChipTabs
              class={styles.chipTabs}
              value={ton() ? 'ton' : 'stars'}
              view="primary"
              onChange={(value) => setTon(value === 'ton')}
            >
              <ChipTab value="stars">
                <I18nTsx key="StarGiftOffer.CreateOfferStars" />
              </ChipTab>
              <ChipTab value="ton">
                <I18nTsx key="StarGiftOffer.CreateOfferTON" />
              </ChipTab>
            </ChipTabs>
            <StarGiftPriceInputField
              class={styles.input}
              ton={ton()}
              label={ton() ? 'StarGiftOffer.CreateOfferPlaceholderTON' : 'StarGiftOffer.CreateOfferPlacholderStars'}
              value={offerAmount()}
              onValueChange={setOfferAmount}
              errorLabel={inputError()?.[0]}
              errorLabelOptions={inputError()?.[1]}
              instanceRef={ref => {
                inputRef = ref.input;
              }}
            />
          </Section>
          <Section
            caption={ton() ? 'StarGiftOffer.OfferDurationDescriptionTON' : 'StarGiftOffer.OfferDurationDescriptionStars'}
            captionArgs={[peerTitle]}
          >
            <Row
              ref={durationRowRef}
              clickable={() => setDurationSelectOpen(v => !v)}
            >
              <Row.Title>
                <I18nTsx key="StarGiftOffer.OfferDuration" />
              </Row.Title>
              <Row.RightContent>
                <InlineSelect
                  value={offerDuration()}
                  onChange={setOfferDuration}
                  options={durationOptions}
                  parent={durationRowRef}
                  isOpen={durationSelectOpen()}
                  onClose={() => setDurationSelectOpen(false)}
                />
              </Row.RightContent>
            </Row>
          </Section>
        </PopupElement.Body>
        <PopupElement.Footer>
          <PopupElement.FooterButton
            disabled={!offerAmount() || inputError() !== undefined || sending()}
            pending={sending()}
            callback={handleSubmit}
          >
            <I18nTsx
              key="StarGiftOffer.CreateOfferSubmit"
              args={[
                ton() ? // * the amount as it is sent, to the last of its decimals (the smallest one has four)
                  paymentsWrapCurrencyAmount(parseNanotonFromDecimal(offerAmount()).toString(), TON_CURRENCY, false, false, false, 9) :
                  paymentsWrapCurrencyAmount(offerAmount(), STARS_CURRENCY)
              ]}
            />
          </PopupElement.FooterButton>
        </PopupElement.Footer>
      </PopupElement>
    );
  });
}
