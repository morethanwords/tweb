import {createMemo, createSignal, JSX} from 'solid-js';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {MyStarGift} from '@appManagers/appGiftsManager';
import {STARGIFT_RESALE_DEFAULT_STARS_MAX, STARGIFT_RESALE_DEFAULT_TON_MAX} from '@appManagers/constants';

import styles from '@components/popups/sellStarGift.module.scss';
import {i18n, LangPackKey} from '@lib/langPack';
import Row from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {InputFieldTsx} from '@components/inputFieldTsx';
import {I18nTsx} from '@helpers/solid/i18n';
import {toastGiftRefusal} from '@components/popups/toastGiftCooldown';
import {StarsAmount} from '@layer';
import {getSavedStarGiftInput} from '@appManagers/utils/gifts/inputStarGiftEquals';
import paymentsWrapCurrencyAmount, {formatNanoton, nanotonToJsNumber, parseNanotonFromDecimal} from '@helpers/paymentsWrapCurrencyAmount';
import {NANOTON_DECIMALS} from '@helpers/nanoton';
import Section from '@components/section';
import {StarGiftPriceInputField} from '@components/stargifts/stargiftPriceInputField';
import bigInt from 'big-integer';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

export default async function showSellStarGiftPopup(options: {
  gift: MyStarGift,
  allowUnlist?: boolean,
  onFinish?: (result: 'list' | 'unlist' | 'cancel') => void
}) {
  const {gift, allowUnlist} = options;
  const managers = bindManagersToSession(rootScope.managers);

  const [appConfig, floorPrice] = await Promise.all([
    managers.apiManager.getAppConfig(),
    gift.raw.title !== undefined ? managers.appGiftsManager.getFloorPrice(gift.raw.title) : undefined
  ]);

  const [show, setShow] = createSignal(true);
  let finished = false;

  createPopup(() => {
    const [ton, setTon] = createSignal(gift.resellOnlyTon ?? false);
    const [sellAmount, setSellAmount] = createSignal('');

    if(gift.resellOnlyTon && gift.resellPriceTon) {
      setSellAmount(String(nanotonToJsNumber(gift.resellPriceTon)));
    } else if(gift.resellPriceStars) {
      setSellAmount(String(gift.resellPriceStars));
    } else if(floorPrice) {
      const max = appConfig.stars_stargift_resale_amount_max ?? STARGIFT_RESALE_DEFAULT_STARS_MAX;
      setSellAmount(String(bigInt.min(floorPrice, max)));
    }

    const [loading, setLoading] = createSignal(false);

    const inputError = createMemo<[LangPackKey, any[]] | undefined>(() => {
      const sellAmount$ = sellAmount();
      if(!sellAmount$) return undefined;

      if(ton()) {
        const nanoton = parseNanotonFromDecimal(sellAmount$);
        const min = appConfig.ton_stargift_resale_amount_min;
        const max = appConfig.ton_stargift_resale_amount_max ?? STARGIFT_RESALE_DEFAULT_TON_MAX;
        if(min !== undefined && nanoton.lt(min)) {
          return ['StarGiftMinSellAmountTon', [formatNanoton(min, NANOTON_DECIMALS)]];
        }

        if(nanoton.gt(max)) {
          return ['StarGiftMaxSellAmountTon', [formatNanoton(max, NANOTON_DECIMALS)]];
        }

        return undefined;
      }

      const value = +sellAmount$;
      const min = appConfig.stars_stargift_resale_amount_min;
      const max = appConfig.stars_stargift_resale_amount_max ?? STARGIFT_RESALE_DEFAULT_STARS_MAX;

      if(min !== undefined && value < min) {
        return ['StarGiftMinSellAmountStars', [min]];
      }

      if(value > max) {
        return ['StarGiftMaxSellAmountStars', [max]];
      }

      return undefined;
    });

    const commissionPermille = () => (
      ton() ? appConfig.ton_stargift_resale_commission_permille : appConfig.stars_stargift_resale_commission_permille
    ) ?? 800;

    const afterCommission = createMemo(() => {
      if(ton()) {
        const nanoton = parseNanotonFromDecimal(sellAmount());
        const nanotonAfter = nanoton.multiply(commissionPermille()).divide(1000).toString();
        return formatNanoton(nanotonAfter, NANOTON_DECIMALS);
      }

      const value = +sellAmount();
      return Math.floor(value * (commissionPermille() / 1000));
    });

    const percentage = () => commissionPermille() / 10;
    const isUnlisting = () => !sellAmount() && allowUnlist;
    const giftInput = getSavedStarGiftInput(gift);

    let inputRef: HTMLElement | undefined;
    const onConfirm = () => {
      if(!giftInput || inputError()) return;
      setLoading(true);
      const amount: StarsAmount | null = isUnlisting() ? null : (ton() ? {
        _: 'starsTonAmount',
        amount: parseNanotonFromDecimal(sellAmount()).toString()
      } : {
        _: 'starsAmount',
        amount: +sellAmount(),
        nanos: 0
      });

      managers.appGiftsManager.updateResalePrice(giftInput, amount).then(() => {
        finished = true;
        options.onFinish?.(amount === null ? 'unlist' : 'list');
        setShow(false);
      }).catch((err: ApiError) => {
        toastGiftRefusal(err, 'sell gift error', managers);
        setLoading(false);
      });
    };

    return (
      <PopupElement
        managers={managers}
        class={styles.popup}
        closable
        show={show()}
        initialFocus={() => inputRef}
        onClose={() => !finished && options.onFinish?.('cancel')}
      >
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title title="StarGiftSellTitlePopup" />
        </PopupElement.Header>
        <PopupElement.Body>
          <Section
            caption={
              <I18nTsx
                key={
                  sellAmount() ?
                    ton() ? 'StarGiftYouWillReceiveTon' : 'StarGiftYouWillReceiveStars' :
                    'StarGiftYouWillReceivePercent'
                }
                args={sellAmount() ? [String(afterCommission()), String(percentage())] : String(percentage())}
              /> as Exclude<JSX.Element, string>
            }
          >
            <StarGiftPriceInputField
              label={ton() ? 'StarGiftSellTitleTon' : 'StarGiftSellTitleStars'}
              value={sellAmount()}
              onValueChange={setSellAmount}
              ton={ton()}
              errorLabel={inputError()?.[0]}
              errorLabelOptions={inputError()?.[1]}
              instanceRef={ref => { inputRef = ref.input }}
              disabled={loading()}
            />
          </Section>
          <Section caption="StarGiftOnlyAcceptTonInfo">
            <Row disabled={loading()}>
              <Row.CheckboxField>
                <CheckboxFieldTsx checked={ton()} disabled={loading()} onChange={setTon} />
              </Row.CheckboxField>
              <Row.Title>{i18n('StarGiftOnlyAcceptTon')}</Row.Title>
            </Row>
          </Section>
        </PopupElement.Body>
        <PopupElement.Footer>
          <PopupElement.FooterButton
            langKey={isUnlisting() ? 'StarGiftUnlistButton' : 'StarGiftSellButton'}
            disabled={!giftInput || !!inputError() || (!sellAmount() && !allowUnlist)}
            callback={() => {
              onConfirm();
              return false;
            }}
          />
        </PopupElement.Footer>
      </PopupElement>
    );
  });
}
