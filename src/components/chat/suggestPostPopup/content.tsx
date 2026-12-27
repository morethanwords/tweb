import commonStyles from '@components/chat/suggestPostPopup/commonStyles.module.scss';
import PublishTimeField from '@components/chat/suggestPostPopup/publishTimeField';
import styles from '@components/chat/suggestPostPopup/styles.module.scss';
import currencyStarIcon from '@components/currencyStarIcon';
import ripple from '@components/ripple';
import useStarsCommissionAndWithdrawalPrice from '@components/sidebarLeft/tabs/privacy/messages/useStarsCommissionAndWithdrawalPrice';
import {ButtonIconTsx} from '@components/buttonIconTsx';
import SimpleFormField from '@components/simpleFormField';
import Space from '@components/space';
import wrapStarsAmount from '@components/wrappers/starsAmount';
import Modes from '@config/modes';
import {keepMe} from '@helpers/keepMe';
import numberThousandSplitter from '@helpers/number/numberThousandSplitter';
import {attachHotClassName} from '@helpers/solid/classname';
import {I18nTsx} from '@helpers/solid/i18n';
import defineSolidElement, {PassedProps} from '@lib/solidjs/defineSolidElement';
import {useHotReloadGuard} from '@lib/solidjs/hotReloadGuard';
import {createSignal, Show} from 'solid-js';
import {unwrap} from 'solid-js/store';
import type {StarsAmount} from '@layer';
import type {SuggestedPostPayload} from '@appManagers/appMessagesManager';
import {getServerTime} from '@stores/serverTime';

keepMe(ripple);

if(import.meta.hot) import.meta.hot.accept();

export type SuggestPostPopupContentProps = {
  initialStars?: number;
  /** The price of the post being changed, when it is in TON: it can be kept, removed or replaced by one in Stars */
  initialTonPrice?: StarsAmount.starsTonAmount;
  initialTimestamp?: number;
  onFinish: (payload: FinishPayload) => void;
};

export type FinishPayload = Pick<SuggestedPostPayload, 'stars' | 'tonPrice' | 'timestamp'>;

const MIN_STARS = 5;
const MAX_STARS = 100_000;

const SUGGEST_CHANGE_MIN_DELAY_MINUTES = 1; // avoid suggesting in the past if the user has the popup open for too long

const SuggestPostPopupContent = defineSolidElement({
  name: 'suggested-post-popup-content',
  component: (props: PassedProps<SuggestPostPopupContentProps>) => {
    attachHotClassName(props.element, styles.Container);

    const {useAppConfig} = useHotReloadGuard();

    const [stars, setStars] = createSignal(props.initialStars ? props.initialStars + '' : '');
    // * the element's props are a store: its proxy cannot be sent to the worker with the message
    const [tonPrice, setTonPrice] = createSignal(unwrap(props.initialTonPrice));
    const keptTonPrice = () => +stars() ? undefined : tonPrice();
    let starsInput!: HTMLInputElement;
    const [publishingTimestamp, setPublishingTimestamp] = createSignal<number | undefined>(
      props.initialTimestamp && props.initialTimestamp > getServerTime() + SUGGEST_CHANGE_MIN_DELAY_MINUTES * 60 ?
        props.initialTimestamp :
        undefined
    );

    const appConfig = useAppConfig();

    const {willReceiveDollars} = useStarsCommissionAndWithdrawalPrice(() => +stars() || 0, {
      commissionKey: 'stars_suggested_post_commission_permille'
    });

    const minStars = () => appConfig.stars_suggested_post_amount_min || MIN_STARS;
    const maxStars = () => appConfig.stars_suggested_post_amount_max || MAX_STARS;

    const isBadPrice = () => !!(+stars() && +stars() < minStars());

    const hasErrors = () => isBadPrice();

    const onChange = (value: string) => {
      setStars(!value ? value : '' + Math.min(maxStars(), +(value.replace(/\D/g, '')) || 0));
    };

    const onTonPriceRemove = () => {
      setTonPrice(undefined);
      // * the button that had the focus is gone
      if(Modes.a11y) starsInput.focus();
    };

    const onFinish = () => {
      if(hasErrors()) return;

      props.onFinish({
        stars: +stars() || undefined,
        tonPrice: keptTonPrice(),
        timestamp: publishingTimestamp() || undefined
      });
    };

    return <>
      <Show when={keptTonPrice()}>
        {(price) => (
          <>
            <SimpleFormField withEndButtonIcon hoverDisabled>
              <SimpleFormField.InputStub>{wrapStarsAmount(price())}</SimpleFormField.InputStub>
              <SimpleFormField.Label active>
                <I18nTsx key='SuggestedPosts.Price' />
              </SimpleFormField.Label>
              <SimpleFormField.SideContent last>
                <ButtonIconTsx icon='cross' ariaLabel='Remove' onClick={onTonPriceRemove} />
              </SimpleFormField.SideContent>
            </SimpleFormField>
            <Space amount='1rem' />
          </>
        )}
      </Show>

      <SimpleFormField
        value={stars()}
        onChange={onChange}
        isError={isBadPrice()}
      >
        <SimpleFormField.SideContent first>
          {currencyStarIcon({class: commonStyles.Icon})}
        </SimpleFormField.SideContent>
        <SimpleFormField.Input ref={starsInput} type='number' forceFieldValue />
        <SimpleFormField.Label forceOffset={44}>
          <I18nTsx
            key={!isBadPrice() ? 'SuggestedPosts.EnterPrice.Label' : 'SuggestedPosts.EnterPrice.MinOffer'}
            args={isBadPrice() ? [minStars() + ''] : undefined}
          />
        </SimpleFormField.Label>
        <SimpleFormField.SideContent last>
          <Show when={willReceiveDollars()}>
            ~{numberThousandSplitter(willReceiveDollars(), ',')}$
          </Show>
        </SimpleFormField.SideContent>
      </SimpleFormField>

      <div class={styles.Caption}>
        <I18nTsx key='SuggestedPosts.EnterPrice.Description' />
      </div>

      <Space amount='2rem' />

      <PublishTimeField
        noTimeLangKey='SuggestedPosts.PublishingTime.Anytime'
        value={publishingTimestamp() ?? 0}
        onChange={setPublishingTimestamp}
      />

      <div class={styles.Caption}>
        <I18nTsx key='SuggestedPosts.PublishingTime.Description' />
      </div>

      <Space amount='2rem' />

      <button
        use:ripple
        class="btn-primary btn-color-primary btn-large"
        disabled={hasErrors()}
        onClick={onFinish}
      >
        <I18nTsx key='SuggestedPosts.MakeAnOffer' />
      </button>
    </>;
  }
});

export default SuggestPostPopupContent;
