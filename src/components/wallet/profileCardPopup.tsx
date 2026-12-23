import {createEffect, createSignal, onCleanup, onMount, Show} from 'solid-js';
import {Portal} from 'solid-js/web';
import PopupElement, {createPopup, usePopupContext} from '@components/popups/indexTsx';
import WalletCardView, {formatWalletBalanceFiat, type WalletCardHandle} from '@components/wallet/card';
import {getWalletFiatRate, readWalletCurrency, refreshWalletFiatRate} from '@components/wallet/fiat';
import {ca, clamp01, projectRect, rect, smoothstep01} from '@components/wallet/visual/math';
import {spring} from '@components/wallet/visual/motion';
import {WalletCard} from '@layer';
import {AppManagers} from '@lib/managers';
import {bindManagersToSession, getSessionOf} from '@lib/accounts/bindManagersToAccount';
import {isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import rootScope from '@lib/rootScope';
import liteMode from '@helpers/liteMode';
import I18n, {i18n} from '@lib/langPack';
import noop from '@helpers/noop';
import loadFonts from '@helpers/dom/loadFonts';
import ensureButtonSemantics from '@helpers/dom/ensureButtonSemantics';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import Modes from '@config/modes';
import {centerX, centerY} from '@helpers/dom/boxGeometry';
import classNames from '@helpers/string/classNames';
import {lerp} from '@helpers/lerp';
import hermite from '@helpers/number/hermite';
import BezierEasing from '@vendor/bezierEasing';
import {compareNanos, formatGramsBalance, splitGramsBalance} from '@components/wallet/format';
import {wrapGramsWithUnit} from '@components/wallet/transferText';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import styles from '@components/wallet/profileCardPopup.module.scss';

export type WalletProfileCardOptions = {
  source: HTMLElement,
  peerId: PeerId,
  card: Pick<WalletCard, 'balance' | 'address'>,
  managers: AppManagers,
  canSend?: boolean,
  isOffered?: () => boolean,
  label?: HTMLElement
};

type WalletProfileCardHandle = {close: () => void};

const OPEN_DURATION = 650;
const CLOSE_DURATION = 340;
const SETTLE_FROM = .3;
const SETTLE_EASING = [.23, 1, .32, 1] as const;
/** frames of the path a second: in between, the browser goes straight from one to the next */
const FLIGHT_RATE = 60;
const SLOT_PITCH = 35;
const SLOT_FEATHER = 24;
const CLOSE_PEAK = .42;
const FLIGHT_STYLE = {
  '--wallet-card-open': `${OPEN_DURATION}ms`,
  '--wallet-card-settle-delay': `${OPEN_DURATION * SETTLE_FROM}ms`,
  '--wallet-card-settle': `${OPEN_DURATION * (1 - SETTLE_FROM)}ms`,
  '--wallet-card-settle-easing': `cubic-bezier(${SETTLE_EASING.join(', ')})`,
  '--wallet-card-close': `${CLOSE_DURATION}ms`,
  '--wallet-card-feather': `${SLOT_FEATHER}px`
};
const easeOut = BezierEasing(0, 0, .58, 1);
const easeOutQuint = BezierEasing(...SETTLE_EASING);
const androidSpring = (t: number) => spring(t, 7.5, 10 * Math.sqrt(1 - .75 * .75));
const lift = (progress: number, start: number, hold: number) => hermite(clamp01((progress - hold) / (1 - hold)), 0, start);
const closingTravel = (progress: number) => lift(progress, 1.2, .1);
const closingSpeed = (progress: number) => (closingTravel(progress + .004) - closingTravel(progress - .004)) / .008;

type WalletProfileCardFlight = {
  source: DOMRect,
  place: DOMRect,
  card: {width: number, height: number},
  slotTop: number,
  perspective: number,
  rtl: boolean,
  startScale: number
};

type WalletProfileCardPose = {pitch: number, yaw: number, roll: number, scale: number};

function projectCard(pose: WalletProfileCardPose, flight: Pick<WalletProfileCardFlight, 'card' | 'perspective'>) {
  const rad = Math.PI / 180;
  let matrix = ca.identity();
  matrix[11] = -1 / flight.perspective;
  matrix = ca.rotate(matrix, pose.pitch * rad, 1, 0, 0);
  matrix = ca.rotate(matrix, pose.yaw * rad, 0, 1, 0);
  matrix = ca.rotate(matrix, pose.roll * rad, 0, 0, 1);
  matrix = ca.scale(matrix, pose.scale, pose.scale);
  const {width, height} = flight.card;
  const bounds = projectRect(matrix, rect(-width / 2, -height / 2, width, height));
  return {top: bounds.y, bottom: bounds.y + bounds.h, half: Math.max(-bounds.x, bounds.x + bounds.w)};
}

function slotScale(flight: Omit<WalletProfileCardFlight, 'startScale'>) {
  const fit = Math.min(1, flight.source.width / flight.card.height);
  const reach = projectCard({pitch: SLOT_PITCH, yaw: 0, roll: flight.rtl ? 90 : -90, scale: fit}, flight).half;
  return Math.max(.2, fit * Math.min(1, flight.source.width * .45 / Math.max(1, reach)));
}

function flightFrame(progress: number, flight: WalletProfileCardFlight) {
  const {source, place, card, startScale} = flight;
  const slide = easeOut(clamp01(progress / .4));
  const settleT = clamp01((progress - SETTLE_FROM) / (1 - SETTLE_FROM));
  const settle = easeOutQuint(settleT);
  const bounce = androidSpring(settleT);
  const slotX = centerX(source), slotY = centerY(source);
  const standing = card.width * startScale;
  const startY = slotY - standing / 2 + standing * slide;
  const x = lerp(slotX, centerX(place), bounce), y = lerp(startY, centerY(place), bounce);
  const pivotX = lerp(slotX, x, settle), pivotY = lerp(slotY, y, settle);
  const slotShift = lerp(slotY, -SLOT_FEATHER, settle) - flight.slotTop;
  return {
    card: `translate(${pivotX - place.x}px, ${pivotY - place.y - slotShift}px) ` +
      `perspective(${flight.perspective}px) rotateX(${SLOT_PITCH * (1 - bounce)}deg) ` +
      `translate(${x - pivotX}px, ${y - pivotY}px) rotate(${(flight.rtl ? 90 : -90) * (1 - bounce)}deg) ` +
      `scale(${lerp(startScale, 1, bounce)}) translate(${-place.width / 2}px, ${-place.height / 2}px)`,
    slot: `translateY(${slotShift}px)`,
    label: `translateY(${-100 * slide}%)`
  };
}

function closingFrames(flight: WalletProfileCardFlight, steps: number) {
  const {source, place, startScale} = flight;
  const mirror = flight.rtl ? -1 : 1;
  const slotX = centerX(source), slotY = centerY(source);
  const endX = centerX(place), endY = centerY(place);
  const pose = (progress: number) => {
    const velocity = closingSpeed(progress) / 1.5 * smoothstep01((progress - .4) / .3);
    const turn = lift(progress, 0, .4);
    return {
      travel: closingTravel(progress),
      velocity,
      side: lift(progress, 0, .45),
      pose: {
        pitch: SLOT_PITCH * (1 - lift(progress, 0, .38)),
        yaw: velocity * 9 * mirror,
        roll: -90 * mirror * (1 - turn),
        scale: lerp(startScale, 1, turn)
      }
    };
  };
  const baseY = (projected: ReturnType<typeof projectCard>, travel: number) => lerp(slotY - projected.bottom, endY, travel);

  const peak = pose(CLOSE_PEAK), peakProjected = projectCard(peak.pose, flight);
  const clearance = Math.max(0, slotY + SLOT_FEATHER + 4 - (baseY(peakProjected, peak.travel) + peakProjected.top));
  const peakSlope = closingSpeed(CLOSE_PEAK) / peak.travel;

  return Array.from({length: steps + 1}, (_, i) => {
    const progress = 1 - i / steps;
    const {travel, velocity, side, pose: current} = pose(progress);
    const projected = projectCard(current, flight);
    const dip = progress < CLOSE_PEAK ?
      travel / peak.travel :
      hermite((progress - CLOSE_PEAK) / (1 - CLOSE_PEAK), 1, peakSlope * (1 - CLOSE_PEAK), 0);
    const x = lerp(slotX, endX, side) + flight.card.width * .055 * velocity * mirror;
    const y = baseY(projected, travel) + clearance * dip;
    const slotShift = progress < CLOSE_PEAK ? slotY - flight.slotTop : 0;
    return {
      card: `translate(${x - place.x}px, ${y - place.y - slotShift}px) perspective(${flight.perspective}px) ` +
        `rotateX(${current.pitch}deg) rotateY(${current.yaw}deg) rotate(${current.roll}deg) scale(${current.scale}) ` +
        `translate(${-place.width / 2}px, ${-place.height / 2}px)`,
      opacity: smoothstep01(progress / .045),
      slot: `translateY(${slotShift}px)`,
      label: `translateY(${-100 * smoothstep01(progress / .4)}%)`
    };
  });
}

let opened: WalletProfileCardHandle & {source: HTMLElement};
let describedCount = 0;

export default function showWalletProfileCard(options: WalletProfileCardOptions): WalletProfileCardHandle {
  if(opened?.source === options.source) return opened;
  opened?.close();
  const managers = bindManagersToSession(options.managers);
  const session = getSessionOf(managers);
  const peerId = options.peerId;
  const isSelf = peerId === rootScope.myId;
  const canSend = options.canSend !== false;
  const action: 'open' | 'send' | 'about' = isSelf ? (canSend ? 'open' : undefined) : canSend ? 'send' : 'about';
  const balance = String(options.card.balance);
  const address = options.card.address;
  const amount = formatGramsBalance(balance);
  const currency = readWalletCurrency();
  const source = options.source;
  let popupElement: HTMLElement;
  const isSourceShown = () => {
    if(!source.isConnected || source.closest('[inert], .popup.hiding') || options.isOffered?.() === false) {
      return false;
    }

    const rect = source.getBoundingClientRect();
    return [.5, .2, .8].some((y) => {
      const top = source.ownerDocument.elementsFromPoint(rect.x + rect.width / 2, rect.y + rect.height * y)
      .find((element) => !popupElement?.contains(element) && !element.closest('.popup.hiding'));
      return !!top && source.contains(top);
    });
  };

  const handle = opened = {close: () => close(), source};
  const release = () => {
    if(opened === handle) opened = undefined;
  };
  let cancelled = false;
  let close = () => {
    cancelled = true;
    release();
  };

  const show = (name: string, firstName: HTMLElement) => createPopup(() => {
    let card: HTMLDivElement, plane: HTMLDivElement, slot: HTMLDivElement;
    let animation: Animation, slotAnimation: Animation, labelAnimation: Animation;
    let flight: 'open' | 'back';
    const label = options.label;
    let pressed = false, closing = false, disposed = false, abandoned = false;
    const [settled, setSettled] = createSignal(false);
    const [fiatRate, setFiatRate] = createSignal(getWalletFiatRate(currency));
    onCleanup(() => {
      disposed = true;
      release();
    });

    const measureFlight = (): WalletProfileCardFlight => {
      if(!isSourceShown() || source.ownerDocument !== plane.ownerDocument || popupElement?.scrollTop) return;
      const from = source.getBoundingClientRect(), place = plane.getBoundingClientRect();
      const face = card.firstElementChild as HTMLElement;
      if(!from.width || !from.height || !place.width || !place.height || !face?.offsetWidth) return;
      slot.classList.add(styles.flying);
      const measures = {
        source: from,
        place,
        card: {width: face.offsetWidth, height: face.offsetHeight},
        slotTop: slot.getBoundingClientRect().top,
        perspective: Math.max(280, face.offsetWidth * 1.2),
        rtl: I18n.getIsRTL()
      };
      return {...measures, startScale: slotScale(measures)};
    };

    const openAddressMenu = (e?: Event) => import('@components/wallet/addressMenu').then(({default: openTonAddressMenu}) => {
      if(closing || disposed) return;
      openTonAddressMenu({
        address,
        element: card,
        event: e,
        isWanted: () => !closing && !disposed && !(session && isSessionLeaving(session)),
        ownersCard: true
      });
    });

    // Delay tab stops until landing. The slot clips the card's focus ring, and short popups cannot yet scroll to the button.
    const setReachable = (reachable: boolean) => {
      if(!Modes.a11y) return;
      for(const element of [card, plane.parentElement.querySelector<HTMLElement>('.popup-footer button')]) {
        if(element) element.tabIndex = reachable ? 0 : -1;
      }
    };

    let cardHandle: WalletCardHandle, tiltHeld = liteMode.isAvailable('motion');
    const holdTilt = (held: boolean) => {
      tiltHeld = held;
      cardHandle?.holdTilt(held);
    };

    const landed = () => {
      slotAnimation?.cancel();
      slotAnimation = undefined;
      slot.classList.remove(styles.flying);
      slot.style.transform = '';
    };

    const settleOn = (next: Animation) => next.finished.then(() => {
      if(animation !== next || closing) return;
      next.cancel();
      animation = flight = undefined;
      card.style.willChange = '';
      setReachable(true);
      landed();
      holdTilt(false);
    }, noop);

    // Paint the flight's first frame during the popup's hidden frames before it shows, so its first raster is not
    // part of the flight: the card in the slot, out of sight
    onMount(() => {
      setReachable(false);
      if(!liteMode.isAvailable('motion')) return;
      const geometry = measureFlight();
      if(!geometry) return;
      const frame = flightFrame(0, geometry);
      card.style.transform = frame.card;
      slot.style.transform = frame.slot;
      card.style.visibility = 'visible';
      card.style.willChange = 'transform';
    });

    const animate = (back: boolean) => {
      if(!card) return;
      if(back && flight === 'open' && animation?.playState === 'running') {
        flight = 'back';
        for(const running of [animation, slotAnimation, labelAnimation]) {
          running?.updatePlaybackRate(-OPEN_DURATION / CLOSE_DURATION);
        }

        holdTilt(true);
        return;
      }

      const fadingFrom = back && animation?.playState === 'running' ?
        card.ownerDocument.defaultView.getComputedStyle(card).opacity :
        undefined;
      animation?.cancel();
      labelAnimation?.cancel();
      animation = labelAnimation = flight = undefined;
      landed();
      card.style.transform = card.style.visibility = card.style.willChange = '';
      if(!liteMode.isAvailable('animations')) {
        if(!back) setReachable(true);
        return;
      }

      const geometry = liteMode.isAvailable('motion') ? measureFlight() : undefined;
      holdTilt(back || !!geometry);
      if(!geometry) {
        settleOn(animation = card.animate([{opacity: fadingFrom ?? (back ? 1 : 0)}, {opacity: back ? 0 : 1}], {
          duration: 150,
          easing: 'ease-out',
          fill: 'both'
        }));
        return;
      }

      const duration = back ? CLOSE_DURATION : OPEN_DURATION;
      const steps = Math.ceil(duration / 1000 * FLIGHT_RATE);
      const frames: {card: string, slot: string, label: string, opacity?: number}[] = back ?
        closingFrames(geometry, steps) :
        Array.from({length: steps + 1}, (_, i) => flightFrame(i / steps, geometry));
      const timing: KeyframeAnimationOptions = {duration, easing: 'linear', fill: 'both'};
      card.style.willChange = 'transform';
      flight = back ? 'back' : 'open';
      animation = card.animate(frames.map((frame) => ({
        transform: frame.card,
        ...(frame.opacity !== undefined && {opacity: frame.opacity})
      })), timing);
      slotAnimation = slot.animate(frames.map((frame) => ({transform: frame.slot})), timing);
      if(label?.isConnected) labelAnimation = label.animate(frames.map((frame) => ({transform: frame.label})), timing);
      settleOn(animation);
    };

    onCleanup(() => {
      animation?.cancel();
      labelAnimation?.cancel();
    });

    const caption = isSelf ?
      i18n('WalletPublicBalanceNote') :
      compareNanos(balance, 0) > 0 ?
        i18n('WalletProfileOwnsGrams', [
          firstName || '',
          <bdi class="no-wrap">{wrapGramsWithUnit(balance, amount)}</bdi> as HTMLElement
        ]) :
        i18n('WalletProfileOwnsNoGrams', [firstName || '']);

    const describedBy = 'wallet-profile-card-' + ++describedCount;
    const Content = () => {
      const popup = usePopupContext();
      close = popup.hide;
      createEffect(() => {
        popupElement = popup.element;
        for(const property in FLIGHT_STYLE) {
          popupElement?.style.setProperty(property, FLIGHT_STYLE[property as keyof typeof FLIGHT_STYLE]);
        }
      });
      return <>
        <Show when={popup.element}>{(element) => (
          <Portal mount={element()}>
            <div class={styles.backdrop} data-wallet-profile-card-backdrop aria-hidden="true" />
          </Portal>
        )}</Show>
        <PopupElement.Header class="sr-only">
          <PopupElement.Title title="Wallet.Card.Name" class="sr-only" />
        </PopupElement.Header>
        <div class={styles.caption} data-wallet-profile-card-caption dir="auto">{caption}</div>
        {/* * what the card shows, for a screen reader on the card: its balance with the unit and in money */}
        <span id={describedBy} class="sr-only">
          {wrapGramsWithUnit(balance, amount)}
          <Show when={formatWalletBalanceFiat(balance, fiatRate()?.perGram, currency)}>{(fiat) => <>, <span dir="ltr">{fiat()}</span></>}</Show>
        </span>
        <div ref={plane} class={styles.plane}>
          <div ref={slot} class={styles.slot}>
            {/* * with the keyboard layer the card is a button of its own: its click is the key's (no pointer's, which
              * comes through the card's own, telling a press from a drag, and none beside the card on its plane) */}
            <div
              ref={(element) => {
                card = element;
                ensureButtonSemantics(element);
              }}
              data-wallet-profile-card
              class={styles.card}
              aria-hidden={!popup.shown()}
              aria-label={I18n.format('Wallet.Card.Address', true)}
              aria-describedby={describedBy}
              aria-haspopup="menu"
              onKeyDown={buttonKeyDown}
              onClick={(e) => e.target === e.currentTarget && !e.detail && openAddressMenu()}
            >
              {/* * the Money window's card; drawn from the moment it is made, so it flies drawn */}
              <WalletCardView
                balance={() => balance}
                address={() => address}
                name={() => name}
                fiatPerGram={() => fiatRate()?.perGram}
                currency={() => currency}
                balanceParts={splitGramsBalance}
                visible={() => true}
                onClick={openAddressMenu}
                onReady={(handle) => {
                  cardHandle = handle;
                  handle.holdTilt(tiltHeld);
                }}
              />
            </div>
          </div>
        </div>
        <Show when={action}>
          <PopupElement.Footer>
            <PopupElement.Button
              class={classNames(styles.send, 'rp-overflow')}
              noDefaultClass
              iconLeft={action === 'send' ? 'gram_filled' : undefined}
              langKey={({open: 'WalletOpenMyMoney', send: 'WalletSendMoney', about: 'WalletHowItWorks'} as const)[action]}
              callback={() => { pressed = true; }}
            />
          </PopupElement.Footer>
        </Show>
      </>;
    };

    return <PopupElement
      managers={managers}
      class={classNames('popup-wallet-profile-card', styles.popup, settled() && styles.settled)}
      containerClass={styles.container}
      closeDuration={liteMode.isAvailable('motion') ? CLOSE_DURATION + 20 : undefined}
      closable
      onShow={() => {
        // * gone in the two frames the popup took to show: it goes as it came, at once, with no flight back to nowhere
        // * and none of the overlay's way out (it was laid out active already: the check measures), closed once the
        // * showing is through
        if(!isSourceShown()) {
          abandoned = true;
          popupElement.style.display = 'none';
          // * the popup takes the focus from where it was as it shows, and gives it back to nobody before its trap is
          // * on: the card that does not come puts it back
          const focused = Modes.a11y && popupElement.ownerDocument.activeElement as HTMLElement;
          void Promise.resolve().then(() => {
            close();
            if(focused?.isConnected) focused.focus({preventScroll: true});
          });
          return;
        }

        animate(false);
        // Once the card has landed: a window too short for it scrolls, and a late rate repaints its face, which it
        // must not while the surface is travelling
        (animation?.finished || Promise.resolve()).then(() => {
          if(disposed || closing) return;
          setSettled(true);
          const focused = popupElement?.ownerDocument.activeElement as HTMLElement;
          if(focused && focused !== popupElement && popupElement.contains(focused)) {
            focused.scrollIntoView({block: 'nearest'});
          }

          return refreshWalletFiatRate(currency);
        }).then((rate) => {
          if(rate && !disposed && !closing && rate.perGram !== fiatRate()?.perGram) setFiatRate(rate);
        }, noop);
      }}
      onClose={() => {
        release();
        closing = true;
        if(card) card.inert = true;
        popupElement?.querySelector<HTMLElement>('.popup-footer')?.toggleAttribute('inert', true);
        // Keep the scrolled layout through the close so the card stays where the user last saw it.
        if(!popupElement?.scrollTop) setSettled(false);
        if(abandoned) return;
        animate(true);
      }}
      onCloseAfterTimeout={() => {
        // * the wallet window is not given this popup's managers: it opens on the account the tab shows then
        if(!pressed || (session && isSessionLeaving(session))) return;
        if(action === 'about') {
          void import('@components/wallet/howItWorks').then(({default: showWalletHowItWorksPopup}) => showWalletHowItWorksPopup(managers));
          return;
        }

        void import('@components/wallet').then(({default: showWalletPopup}) => {
          if(session && isSessionLeaving(session)) return;
          void showWalletPopup(action === 'open' ? undefined : {send: {userId: peerId.toUserId()}, openChat: true});
        });
      }}
    ><Content /></PopupElement>;
  });

  // A late monospace font swaps the card's text and lays it out again during the flight: the subsets its name,
  // address and amount need come before there is a popup at all — a hidden one would already be the topmost modal,
  // its focus trap not on yet. Cached fonts add no wait. They are the fonts of the pill's window, a Document PiP one
  // included, where the popup shows
  Promise.all([
    getPeerTitle({peerId, plainText: true}),
    !isSelf && getPeerTitle({peerId, onlyFirstName: true})
  ]).then(([name, firstName]) => {
    if(cancelled) return;
    return loadFonts({monospace: [name.toUpperCase(), address, `${amount} GRAM ${currency}`]}, source.ownerDocument).then(() => {
      if(cancelled) return;
      if(!isSourceShown()) {
        release();
        return;
      }

      let firstNameElement: HTMLElement;
      if(firstName) {
        firstNameElement = document.createElement('bdi');
        firstNameElement.append(firstName);
      }

      show(name, firstNameElement);
    });
  }).catch(release);

  return {close: handle.close};
}
