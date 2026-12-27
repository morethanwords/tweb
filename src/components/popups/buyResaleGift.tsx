import {createSignal, Show} from 'solid-js';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {I18nTsx} from '@helpers/solid/i18n';
import {MyStarGift} from '@appManagers/appGiftsManager';
import rootScope from '@lib/rootScope';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import MediaHeader from '@components/mediaHeader';

import styles from '@components/popups/buyResaleGift.module.scss';
import {paymentsWrapExactPrice} from '@helpers/paymentsWrapCurrencyAmount';
import {STARS_CURRENCY, TON_CURRENCY} from '@appManagers/constants';
import {StarGift, TextWithEntities} from '@layer';
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import {FloatingStarsBalance} from '@components/popups/floatingStarsBalance';
import {createPaymentPopup} from '@components/popups/payment';
import {paymentFinished} from '@components/popups/paymentHandle';
import {toastNew} from '@components/toast';
import {StarGiftTransferPreview} from '@components/stargifts/transferPreview';
import {ChipTab, ChipTabs} from '@components/chipTabs';
import {InputFieldTsx} from '@components/inputFieldTsx';
import Row from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import getRichValueWithCaret from '@helpers/dom/getRichValueWithCaret';
import {i18n} from '@lib/langPack';
import {useAppState} from '@stores/appState';

export function getStarGiftResaleQuote(
  gift: Pick<MyStarGift, 'resellOnlyTon' | 'resellPriceStars' | 'resellPriceTon'>,
  preferTon?: boolean
) {
  const useTon = Boolean(
    gift.resellOnlyTon ||
    preferTon ||
    (gift.resellPriceStars === undefined && gift.resellPriceTon !== undefined)
  );
  const amount = useTon ? gift.resellPriceTon : gift.resellPriceStars;
  return amount !== undefined ? {amount, currency: useTon ? TON_CURRENCY : STARS_CURRENCY} : undefined;
}

export default function showBuyResaleGiftPopup(options: {
  recipientId: PeerId,
  gift: MyStarGift,
  onFinish?: (result: boolean) => void
}) {
  const {recipientId, gift: myGift} = options;
  const gift = myGift.raw as StarGift.starGiftUnique;
  const [show, setShow] = createSignal(true);
  // closing without paying answers `false`, but the buttons answer for themselves
  let finished = false;
  const finish = (result: boolean) => {
    finished = true;
    options.onFinish?.(result);
    setShow(false);
  };

  createPopup(() => {
    const hasStarsPrice = myGift.resellPriceStars !== undefined;
    const hasTonPrice = myGift.resellPriceTon !== undefined;
    const [ton, setTon] = createSignal(Boolean(myGift.resellOnlyTon || (!hasStarsPrice && hasTonPrice)));
    const selectedQuote = () => getStarGiftResaleQuote(myGift, ton());
    const isSelf = recipientId === rootScope.myId;
    const [anonymous, setAnonymous] = createSignal(isSelf);
    const [textWithEntities, setTextWithEntities] = createSignal<TextWithEntities>();

    const onBuy = async(): Promise<false> => {
      try {
        await buy();
      } catch(err) {
        console.error('buy resale gift', err);
        toastNew({langPackKey: 'Error.AnError'});
      }

      return false;
    };

    const buy = async() => {
      const quote = selectedQuote();
      if(!quote) {
        return;
      }

      const popup = await createPaymentPopup({
        inputInvoice: {
          _: 'inputInvoiceStarGiftResale',
          pFlags: {
            ton: ton() ? true : undefined,
            show_name: anonymous() ? undefined : true
          },
          slug: gift.slug,
          to_id: await rootScope.managers.appPeersManager.getInputPeerById(recipientId),
          message: textWithEntities()
        },
        noShowIfStars: true,
        purpose: 'stargift',
        expectedPrice: quote,
        isCancelled: () => finished
      });

      const result = await paymentFinished(popup);
      if(result === 'paid' || result === 'pending') {
        finish(true);
      }
    };

    const confirmLangArgs = () => {
      const quote = selectedQuote();
      return quote ? [paymentsWrapExactPrice(quote.amount, quote.currency)] : undefined;
    };

    return (
      <PopupElement
        class={styles.popup}
        closable
        show={show()}
        onClose={() => {
          if(finished) return;
          finished = true;
          options.onFinish?.(false);
        }}
      >
        <PopupElement.Body>
          {gift.pFlags.resale_ton_only ? (
            <div class={/* @once */ styles.onlyTon}>
              <I18nTsx key="StarGiftResaleOnlyTon" />
            </div>
          ) : hasStarsPrice && hasTonPrice && (
            <ChipTabs
              value={ton() ? 'ton' : 'stars'}
              view="primary"
              onChange={(value) => setTon(value === 'ton')}
            >
              <ChipTab value="stars">
                <I18nTsx key="StarGiftResalePayInStars" />
              </ChipTab>
              <ChipTab value="ton">
                <I18nTsx key="StarGiftResalePayInTon" />
              </ChipTab>
            </ChipTabs>
          )}

          <StarGiftTransferPreview
            class={/* @once */ styles.graph}
            gift={myGift}
            recipient={recipientId}
          />

          <MediaHeader class={/* @once */ styles.confirmation} align="start">
            <MediaHeader.Title size={20}>
              <I18nTsx key="ConfirmPayment" />
            </MediaHeader.Title>

            <Show when={selectedQuote()}>
              {(quote) => (
                <MediaHeader.Subtitle>
                  <I18nTsx
                    key={recipientId !== rootScope.myId ? 'StarGiftResaleBuyTextWithRecipient' : 'StarGiftResaleBuyText'}
                    args={[
                      <span>
                        {gift.title}
                        &nbsp;#{numberThousandSplitter(gift.num)}
                      </span>,
                      paymentsWrapExactPrice(quote().amount, quote().currency, true),
                      recipientId !== rootScope.myId && <PeerTitleTsx peerId={recipientId} />
                    ]}
                  />
                </MediaHeader.Subtitle>
              )}
            </Show>
          </MediaHeader>
          <InputFieldTsx
            class={/* @once */ styles.messageInput}
            placeholder="StarGiftMessagePlaceholder"
            instanceRef={(input) => {
              input.input.addEventListener('input', () => {
                const value = getRichValueWithCaret(input.input, true);
                setTextWithEntities(value.value ? {
                  _: 'textWithEntities',
                  text: value.value,
                  entities: value.entities
                } : undefined);
              });
            }}
            maxLength={useAppState()[0].appConfig.stargifts_message_length_max}
          />
          <Row class={/* @once */ styles.hideNameRow}>
            <Row.CheckboxFieldToggle>
              <CheckboxFieldTsx
                checked={anonymous()}
                toggle
                onChange={setAnonymous}
              />
            </Row.CheckboxFieldToggle>
            <Row.Title>{i18n('StarGiftHideMyName')}</Row.Title>
          </Row>
          <FloatingStarsBalance class={styles.starsBalance} ton={ton()} />
        </PopupElement.Body>
        <PopupElement.Buttons>
          <PopupElement.Button
            langKey={selectedQuote() ? 'StarGiftResaleBuyConfirm' : 'Confirm'}
            langArgs={confirmLangArgs()}
            disabled={!selectedQuote()}
            callback={onBuy}
          />
          <PopupElement.Button langKey="Cancel" callback={() => finish(false)} />
        </PopupElement.Buttons>
      </PopupElement>
    );
  });
}
