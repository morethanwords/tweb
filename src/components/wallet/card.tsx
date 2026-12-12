/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {Accessor, createEffect, createSignal, For, on, onCleanup, onMount, Show} from 'solid-js';
import {IconTsx} from '@components/iconTsx';
import liteMode from '@helpers/liteMode';
import {i18n} from '@lib/langPack';
import I18n from '@lib/langPack';
import classNames from '@helpers/string/classNames';
import {WalletCard} from '@components/wallet/visual/card/card';
import {cardGemCenter, CHIP_BOX, DESIGN} from '@components/wallet/visual/card/layout';
import {QR_PATH} from '@components/wallet/visual/card/textures';
import {addWalletFrameClient, requestWalletFrame} from '@components/wallet/frameLoop';
import {TICKER_CHIP_APPROACH, WalletCardScroll, WalletCardScrollHeader} from '@components/wallet/cardScroll';
import {formatFiat, groupAddress, splitGrams} from '@components/wallet/format';
import styles from '@components/wallet/wallet.module.scss';

export const WALLET_NO_FIAT = '—';

export function formatWalletBalanceFiat(nanos: string, fiatPerGram: number, currency: string) {
  return fiatPerGram ? formatFiat(nanos, fiatPerGram, currency, nanos === '0' ? 0 : undefined) : '';
}

export type WalletCardHandle = {
  root: HTMLElement,
  scroll?: WalletCardScroll,
  gem: () => {x: number, y: number, width: number},
  holdTilt: (held: boolean) => void
};

export default function WalletCardView(props: {
  balance: Accessor<string>,
  fiatPerGram: Accessor<number>,
  currency: Accessor<string>,
  name: Accessor<string>,
  address: Accessor<string>,
  visible: Accessor<boolean>,
  balanceParts?: (nanos: string) => {whole: string, fraction: string},
  scroller?: Accessor<HTMLElement>,
  header?: Accessor<WalletCardScrollHeader>,
  overlay?: Accessor<HTMLElement>,
  room?: Accessor<HTMLElement>,
  onReady?: (handle: WalletCardHandle) => void,
  onClick?: (e: MouseEvent) => void
}) {
  let root: HTMLDivElement, fold: HTMLDivElement, shadow: HTMLDivElement, background: HTMLCanvasElement,
    face: HTMLDivElement, design: HTMLDivElement, shading: HTMLDivElement, gem: HTMLCanvasElement,
    balance: HTMLDivElement, gemSlot: HTMLSpanElement, gemClip: HTMLDivElement, amount: HTMLSpanElement,
    fraction: HTMLSpanElement, currency: HTMLSpanElement, fiat: HTMLDivElement, fiatValue: HTMLSpanElement,
    name: HTMLDivElement, address: HTMLDivElement, chip: HTMLSpanElement;

  const [flat, setFlat] = createSignal(!liteMode.isAvailable('animations'));
  let card: WalletCard;

  const fiatText = (value: string) => value || WALLET_NO_FIAT;
  const balanceParts = props.balanceParts ?? splitGrams;
  const showStaticBalance = () => {
    const {whole, fraction: fractionText} = balanceParts(props.balance());
    amount.textContent = whole;
    fraction.textContent = fractionText;
    fiatValue.textContent = fiatText(formatWalletBalanceFiat(props.balance(), props.fiatPerGram(), props.currency()));
  };

  let flightRoot: HTMLDivElement, flightGroup: HTMLDivElement, flightPrimary: HTMLDivElement,
    flightIcon: HTMLDivElement, flightGem: HTMLCanvasElement, flightText: HTMLSpanElement,
    flightAmount: HTMLSpanElement, flightFraction: HTMLSpanElement, flightCurrency: HTMLSpanElement,
    flightSecondary: HTMLDivElement;
  const flight = (
    <div ref={flightRoot} class={styles.flight} hidden aria-hidden="true">
      <div ref={flightGroup} class={styles.flightGroup}>
        <div ref={flightPrimary} class={styles.flightPrimary}>
          <div ref={flightIcon} class={styles.flightIcon}>
            <Show
              when={!flat()}
              fallback={<IconTsx icon="gram_filled" class={styles.cardGemFallback} />}
            >
              <canvas ref={flightGem} class={styles.flightGem} />
            </Show>
          </div>
          <span ref={flightText} class={classNames(styles.cardAmount, styles.flightText)}>
            <span ref={flightAmount} />
            <span ref={flightFraction} class={styles.cardFraction} />
            <span ref={flightCurrency} class={styles.cardCurrency}>GRAM</span>
          </span>
        </div>
        <div ref={flightSecondary} class={classNames(styles.cardFiatText, styles.flightSecondary)} dir="ltr" />
      </div>
    </div>
  ) as HTMLDivElement;

  let scroll: WalletCardScroll;

  // A balance long enough to reach the flat card's chip drops the chip; a folding card's ticker comes nearer, so the balance must leave that room at every animation level.
  const fitFlatChip = () => {
    if(!root.clientWidth) return;
    const end = I18n.getIsRTL() ? DESIGN.width - balance.offsetLeft : balance.offsetLeft + balance.offsetWidth;
    chip.style.visibility = end > CHIP_BOX.x - (scroll ? TICKER_CHIP_APPROACH : 0) ? 'hidden' : '';
  };

  onMount(() => {
    if(!flat()) {
      try {
        card = new WalletCard({root, fold, shadow, background, face, design, gem, balance, amount, fraction, currency, fiat: fiatValue});
        card.setMirrored(I18n.getIsRTL());
      } catch(err) {
        console.warn('wallet: flat card, no WebGL2', err);
        setFlat(true);
      }
    }

    // the direction lands on the document after the signal changes, so the flight is measured again
    createEffect(on(I18n.isRTL, (rtl) => {
      const cancel = requestWalletFrame(() => {
        if(card) card.setMirrored(rtl);
        else fitFlatChip();
        scroll?.measure();
        scroll?.update();
      });
      onCleanup(cancel);
    }, {defer: true}));

    const scroller = props.scroller?.(), header = props.header?.(), overlay = props.overlay?.();
    if(scroller && header && overlay) {
      overlay.append(flight);
      scroll = new WalletCardScroll({
        scroller,
        room: props.room(),
        card: {
          root, fold, shadow, shading, design, balance, gemSlot, gemClip, amount, fraction, currency, fiat,
          details: [name, address, chip],
          card
        },
        flight: {
          root: flightRoot,
          group: flightGroup,
          primary: flightPrimary,
          icon: flightIcon,
          gem: card ? flightGem : undefined,
          text: flightText,
          amount: flightAmount,
          fraction: flightFraction,
          currency: flightCurrency,
          secondary: flightSecondary
        },
        header
      });

      onCleanup(() => {
        scroll.destroy();
        flight.remove();
      });
    }

    props.onReady?.({
      root,
      scroll,
      gem: () => {
        const s = root.offsetWidth / DESIGN.width;
        const [x, y] = card ? card.gemCenter() : cardGemCenter(I18n.getIsRTL());
        return {x: x * s, y: y * s, width: DESIGN.gemWidth * s};
      },
      holdTilt: (held) => card?.holdTilt(held)
    });

    if(!card) {
      const resizeObserver = new ResizeObserver(() => {
        if(!root.clientWidth) return;
        design.style.transform = `scale(${root.clientWidth / DESIGN.width})`;
        fitFlatChip();
      });
      resizeObserver.observe(root);
      // Observe the balance too because a late font can widen it while the card stays the same size.
      resizeObserver.observe(balance);
      onCleanup(() => resizeObserver.disconnect());
      createEffect(() => {
        showStaticBalance();
        scroll?.syncText();
        fitFlatChip();
      });
      return;
    }

    card.setBalanceFormatter(balanceParts);
    createEffect(on(props.balance, (nanos) => card.setBalance(nanos)));

    createEffect(() => {
      const perGram = props.fiatPerGram(), code = props.currency();
      card.setFiatFormatter((nanos) => fiatText(formatWalletBalanceFiat(nanos, perGram, code)));
    });

    const detach = addWalletFrameClient({
      frame: (now) => {
        card.frame(now);
        if(scroll?.isFlying) {
          scroll.syncText();
          scroll.onCardFrame();
        }
      },
      isVisible: props.visible,
      element: background,
      onHidden: () => card.resetClock()
    });

    onCleanup(() => {
      detach();
      card.destroy();
    });
  });

  let down: [number, number];
  const onPointerDown = (e: PointerEvent) => {
    down = [e.clientX, e.clientY];
  };

  const onClick = (e: MouseEvent) => {
    if(card?.pressedGem || (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 6)) {
      return;
    }

    props.onClick?.(e);
  };

  const addressLines = () => groupAddress(props.address() || '', 6);

  return (
    <div
      ref={root}
      class={classNames(styles.card, flat() && styles.cardFlat)}
      role="group"
      aria-label={I18n.format('Wallet.Card.Name', true)}
      onPointerDown={onPointerDown}
      onClick={onClick}
    >
      <div ref={fold} class={styles.cardFold}>
        <div ref={shadow} class={styles.cardShadow} />
        <canvas ref={background} class={styles.cardBackground} aria-hidden="true" />
        <div ref={face} class={styles.cardFace}>
          <div ref={design} class={styles.cardDesign}>
            {/* * the flat card's QR chip, iOS's picture of it where the metal is not drawn (the 3D card draws its own),
              * under the fold's shade and the balance as the 3D card's is */}
            <span
              ref={chip}
              class={styles.cardChip}
              style={{
                'inset-inline-start': CHIP_BOX.x + 'px',
                'top': CHIP_BOX.y + 'px',
                'width': CHIP_BOX.width + 'px',
                'height': CHIP_BOX.height + 'px'
              }}
              aria-hidden="true"
            >
              <svg viewBox={`0 0 ${CHIP_BOX.width} ${CHIP_BOX.height}`}>
                <path class={styles.cardChipLip} d={QR_PATH} transform="translate(0 1)" />
                <path d={QR_PATH} />
              </svg>
            </span>
            <div ref={shading} class={styles.cardShading} />
            <div ref={balance} class={styles.cardBalance}>
              <span ref={gemSlot} class={styles.cardGemSlot}>
                <IconTsx icon="gram_filled" class={styles.cardGemFallback} />
              </span>
              <span class={styles.cardAmount}>
                <span ref={amount} />
                <span ref={fraction} class={styles.cardFraction} />
                <span ref={currency} class={styles.cardCurrency}>GRAM</span>
              </span>
            </div>
            {/* * the direction goes on the text inside: on the line itself it would turn its inset-inline-start round */}
            <div ref={fiat} class={classNames(styles.cardFiat, styles.cardFiatText)}><span ref={fiatValue} dir="ltr" /></div>
            <div ref={name} class={styles.cardName}><span dir="auto">{props.name()}</span></div>
            {/* * the address's label beside the turned column, not in it: there it would stand at the lines' start, a
              * place the turn does not mirror */}
            <span class="sr-only">{i18n('Wallet.Card.Address')}</span>
            <div ref={address} class={styles.cardAddress}>
              <span dir="ltr">
                <For each={addressLines()}>{(line, index) => (
                  <>{index() > 0 && <br />}{line}</>
                )}</For>
              </span>
            </div>
            <div ref={gemClip} class={styles.cardGemClip}>
              <canvas ref={gem} class={styles.cardGem} aria-hidden="true" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
