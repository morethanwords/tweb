// @refresh skip: an edit is not to open a stake under way once more
import {createMemo, createSignal, For, Show} from 'solid-js';
import type {MessagesEmojiGameInfo} from '@layer';
import PopupElement, {createPopup} from '@components/popups/indexTsx';
import {FloatingStarsBalance} from '@components/popups/floatingStarsBalance';
import {StarGiftPriceInputField} from '@components/stargifts/stargiftPriceInputField';
import Section from '@components/section';
import Badge from '@components/badge';
import Button from '@components/buttonTsx';
import {formatGrams} from '@components/wallet/format';
import {parseNanotonFromDecimal, paymentsWrapExactPrice} from '@helpers/paymentsWrapCurrencyAmount';
import {NANOTON_DECIMALS} from '@helpers/nanoton';
import classNames from '@helpers/string/classNames';
import {I18nTsx} from '@helpers/solid/i18n';
import {TON_CURRENCY} from '@appManagers/constants';
import {FormatterArguments, i18n, LangPackKey} from '@lib/langPack';
import type {AppManagers} from '@lib/managers';
import {useAppConfig} from '@stores/appState';
import styles from '@components/popups/emojiStake.module.scss';

const DEFAULT_STAKE_MIN = 100_000_000;
const DEFAULT_STAKE_MAX = 50_000_000_000;
const DEFAULT_STAKE_PRESETS = [100_000_000, 1_000_000_000, 2_000_000_000, 5_000_000_000, 10_000_000_000, 20_000_000_000];

const PIPS: [x: number, y: number][][] = [
  [[12, 12]],
  [[7, 7], [17, 17]],
  [[7, 7], [12, 12], [17, 17]],
  [[7, 7], [17, 7], [7, 17], [17, 17]],
  [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]],
  [[7, 6.5], [17, 6.5], [7, 12], [17, 12], [7, 17.5], [17, 17.5]]
];

function DiceFace(props: {value: number, class?: string}) {
  return (
    <svg class={classNames(styles.face, props.class)} viewBox="0 0 24 24" role="img" aria-label={String(props.value)}>
      <rect x="2" y="2" width="20" height="20" rx="5" fill="none" stroke="currentColor" stroke-width="2" />
      <For each={PIPS[props.value - 1]}>
        {([x, y]) => <circle cx={x} cy={y} r="2" fill="currentColor" />}
      </For>
    </svg>
  );
}

export default function showEmojiStakePopup(options: {
  managers: AppManagers,
  info: MessagesEmojiGameInfo.messagesEmojiGameDiceInfo,
  /** the stake in nanotons; `false` when nothing was sent, which keeps the popup open. `isDiscarded`: closed meanwhile */
  onSubmit: (stake: string, isDiscarded: () => boolean) => Promise<boolean>
}) {
  const {managers, info} = options;
  const prevStake = String(info.prev_stake);

  return createPopup(() => {
    const appConfig = useAppConfig();
    const [amount, setAmount] = createSignal(prevStake === '0' ? '' : formatGrams(prevStake, NANOTON_DECIMALS, false));
    const [sending, setSending] = createSignal(false);
    const presets = () => appConfig.ton_stakedice_stake_suggested_amounts ?? DEFAULT_STAKE_PRESETS;
    let inputRef!: HTMLElement;
    let isClosed = false;

    const stake = createMemo(() => parseNanotonFromDecimal(amount()));

    const error = createMemo<[LangPackKey, FormatterArguments] | undefined>(() => {
      if(!amount()) return;

      const nanotons = stake();
      const min = appConfig.ton_stakedice_stake_amount_min ?? DEFAULT_STAKE_MIN;
      const max = appConfig.ton_stakedice_stake_amount_max ?? DEFAULT_STAKE_MAX;
      if(nanotons.isZero() || nanotons.lt(min)) return ['EmojiStake.Min', [formatGrams(min)]];
      if(nanotons.gt(max)) return ['EmojiStake.Max', [formatGrams(max)]];
    });

    const canSubmit = () => !!amount() && !error() && !sending();

    const handleSubmit = async() => {
      if(!canSubmit()) return false;
      setSending(true);
      try {
        return await options.onSubmit(stake().toString(), () => isClosed);
      } finally {
        setSending(false);
      }
    };

    return (
      <PopupElement
        managers={managers}
        class={styles.popup}
        initialFocus={() => inputRef}
        onClose={() => {
          isClosed = true;
        }}
        closable
      >
        <FloatingStarsBalance class={styles.balance} ton />
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title>
            <I18nTsx key="EmojiStake.Title" />{' '}
            <Badge tag="span" rectangle class="badge-new">{i18n('EmojiStake.Beta')}</Badge>
          </PopupElement.Title>
        </PopupElement.Header>
        <PopupElement.Scrollable>
          <PopupElement.Body>
            <Section noContent caption="EmojiStake.About" />
            <Section
              name="EmojiStake.Results"
              caption={<I18nTsx key="EmojiStake.Resets" args={[<DiceFace value={6} class={styles.inlineFace} />]} />}
            >
              <ul class={styles.returns}>
                <For each={info.params}>{(multiplier, index) => {
                  const isJackpot = index() === PIPS.length;
                  return (
                    <li class={classNames(styles.return, isJackpot && styles.jackpot)}>
                      <span class={styles.faces}>
                        <For each={isJackpot ? [6, 6, 6] : [index() + 1]}>
                          {(value) => <DiceFace value={value} />}
                        </For>
                      </span>
                      <span dir="ltr">{`×${multiplier / 1000}`}</span>
                    </li>
                  );
                }}</For>
              </ul>
            </Section>
            <Section>
              <StarGiftPriceInputField
                ton
                label="EmojiStake.YourStake"
                value={amount()}
                onValueChange={setAmount}
                errorLabel={error()?.[0]}
                errorLabelOptions={error()?.[1]}
                instanceRef={(ref) => {
                  inputRef = ref.input;
                }}
              />
              <Show when={presets().length}>
                <div class={styles.presets}>
                  <For each={presets()}>{(preset) => (
                    <Button
                      primaryTransparent
                      class={styles.preset}
                      aria-label={paymentsWrapExactPrice(preset, TON_CURRENCY, true)}
                      onClick={() => void setAmount(formatGrams(preset, NANOTON_DECIMALS, false))}
                    >
                      {paymentsWrapExactPrice(preset, TON_CURRENCY)}
                    </Button>
                  )}</For>
                </div>
              </Show>
            </Section>
          </PopupElement.Body>
        </PopupElement.Scrollable>
        <PopupElement.Footer>
          <PopupElement.FooterButton
            disabled={!canSubmit()}
            pending={sending()}
            callback={handleSubmit}
          >
            <I18nTsx
              key="EmojiStake.SaveAndRoll"
              args={[paymentsWrapExactPrice(stake().toString(), TON_CURRENCY)]}
            />
          </PopupElement.FooterButton>
        </PopupElement.Footer>
      </PopupElement>
    );
  });
}
