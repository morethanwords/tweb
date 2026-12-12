/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {createEffect, createRoot, on, onCleanup, onMount} from 'solid-js';
import liteMode from '@helpers/liteMode';
import {getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import isDocumentRTL from '@helpers/dom/isDocumentRTL';
import {useWallet, WalletContextValue} from '@components/wallet/context';
import {getWalletCardScroll} from '@components/wallet/cardScroll';
import type {WalletPendingTransfer, WalletStore} from '@components/wallet/store';
import {
  addWalletFrameClient,
  isWalletElementOnScreen,
  requestWalletFrame,
  watchWalletElement
} from '@components/wallet/frameLoop';
import {flyWalletGemIntoChat} from '@components/wallet/chatCard/flight';
import {Flight, SendFlow} from '@components/wallet/visual/flow/sendFlow';
import {TransferRow} from '@components/wallet/visual/flow/transferRow';
import {clock} from '@components/wallet/visual/clock';
import {GemView, Appearance} from '@components/wallet/visual/gem/stage';
import type {AmountSceneLaunch} from '@components/wallet/visual/amount/scene';
import type {Vec2} from '@components/wallet/visual/math';
import walletStyles from '@components/wallet/wallet.module.scss';
import styles from '@components/wallet/sendAnimation.module.scss';

const ROW_GEM_ICON_POP: Keyframe[] = [{transform: 'scale(0.2)', opacity: 0}, {transform: 'scale(1)', opacity: 1}];
/** The longest a confirmed transfer waits for its row to finish: frames may not come in a hidden tab. */
const SETTLE_TIMEOUT = 4000;
const ENTRANCE_WINDOW = 2000;
const RESTING_WIDTH = 32;
const RESTING_SPIN = 2 * Math.PI / 26;

type RowParts = {
  row: HTMLElement,
  plate: HTMLElement,
  overlay: HTMLCanvasElement,
  gem: HTMLCanvasElement,
  badge: HTMLElement,
  status?: HTMLElement,
  date?: HTMLElement
};

type Attached = {
  state?: FlightState,
  row: TransferRow,
  settled: Promise<void>,
  release: () => void
};

type FlightState = {
  wallet: WalletContextValue,
  flow: SendFlow,
  detachFrame: () => void,
  disposeRoot: () => void,
  disposed: boolean
};

const decors: Map<string, RowParts> = new Map();
const states: WeakMap<WalletStore, FlightState> = new WeakMap();
const attached: Map<string, Attached> = new Map();

export function WalletPendingRowDecor(props: {pending: WalletPendingTransfer}) {
  const wallet = useWallet();
  let plate: HTMLDivElement, overlay: HTMLCanvasElement, gem: HTMLCanvasElement, badge: HTMLSpanElement;

  onMount(() => {
    const id = props.pending.id;
    const row = plate.parentElement;
    const parts: RowParts = {
      row,
      plate,
      overlay,
      gem,
      badge,
      status: row.querySelector<HTMLElement>('[data-wallet-row-sending]'),
      date: row.querySelector<HTMLElement>('[data-wallet-row-date]')
    };
    decors.set(id, parts);
    onCleanup(() => {
      if(decors.get(id) === parts) decors.delete(id);
      attached.get(id)?.release();
    });
  });

  createEffect(on(() => props.pending.failed, (failed) => {
    if(failed) attached.get(props.pending.id)?.release();
  }, {defer: true}));

  createEffect(() => {
    if(props.pending.failed || !wallet.shown() || wallet.router.current()?.name !== 'main') return;
    const pending = props.pending;
    // Defer the standalone row animation by a frame so the send can attach its flight first.
    onCleanup(requestWalletFrame(() => startPendingRow(wallet, pending)));
  });

  return (
    <>
      <div ref={plate} class={styles.plate} hidden />
      <canvas ref={overlay} class={styles.overlay} hidden aria-hidden="true" />
      <canvas ref={gem} class={styles.gem} hidden aria-hidden="true" />
      <span ref={badge} class={styles.badge} hidden aria-hidden="true">
        <svg viewBox="0 0 17 17">
          <circle class={styles.badgeBackground} cx="8.5" cy="8.5" r="8.5" />
          <circle class={styles.badgeRing} cx="8.5" cy="8.5" r="5.6" />
          <g class={`${styles.hand} ${styles.hour}`}>
            <rect class={styles.badgeHand} x="7.85" y="8.5" width="1.3" height="3.6" rx="0.65" transform="rotate(180 8.5 8.5)" />
          </g>
          <g class={`${styles.hand} ${styles.minute}`}>
            <rect class={styles.badgeHand} x="7.85" y="5.95" width="1.3" height="3.2" rx="0.65" transform="rotate(90 8.5 8.5)" />
          </g>
        </svg>
      </span>
    </>
  );
}

function disposeState(state: FlightState) {
  if(state.disposed) return;
  state.disposed = true;
  for(const entry of [...attached.values()]) {
    if(entry.state === state) entry.release();
  }

  state.detachFrame();
  state.disposeRoot();
  state.flow.destroy();
  if(states.get(state.wallet.store) === state) states.delete(state.wallet.store);
}

function getFlightState(wallet: WalletContextValue, parts: RowParts): FlightState {
  const existing = states.get(wallet.store);
  if(existing && !existing.disposed) return existing;

  const flow = new SendFlow({
    list: parts.row.parentElement,
    // * the window is a fixed full-screen layer: the flying gem goes above its screens, not under them
    parent: parts.row.closest<HTMLElement>('.popup') || getOverlayRoot()
  });

  const state: FlightState = {wallet, flow, detachFrame: undefined, disposeRoot: undefined, disposed: false};
  state.detachFrame = addWalletFrameClient({
    frame: (now) => {
      flow.frame(now);
      if(!flow.active) disposeState(state);
    },
    isVisible: () => wallet.shown() && (
      flow.flights.some((flight) => !flight.landed) ||
      flow.rows.some((row) => isWalletElementOnScreen(row.row))
    ),
    isBusy: () => flow.active
  });

  createRoot((dispose) => {
    state.disposeRoot = dispose;
    createEffect(on(wallet.shown, (shown) => {
      if(!shown) queueMicrotask(() => disposeState(state));
    }, {defer: true}));
  });

  states.set(wallet.store, state);
  return state;
}

function restingLaunch(from: Vec2): AmountSceneLaunch {
  const gem = new GemView(document.createElement('canvas'), {appearance: Appearance.blue, rotationSpeed: RESTING_SPIN});
  return {gem, from, width: RESTING_WIDTH, spin: RESTING_SPIN};
}

function liftRow(parts: RowParts) {
  const {row, plate, overlay, gem, badge} = parts;
  const reduced = !liteMode.isAvailable('motion');
  const amount = row.querySelector<HTMLElement>('.currency-amount');
  const amountText = amount?.querySelector<HTMLElement>('span') || amount;
  const icon = amount?.querySelector<HTMLElement>('[data-wallet-amount-icon]');
  const media = row.querySelector<HTMLElement>('.row-media');

  plate.hidden = overlay.hidden = gem.hidden = badge.hidden = false;
  if(!reduced) row.classList.add(styles.lifted);
  if(media) {
    // * the clock sits on the avatar's bottom corner at its inline end, 3 px out: a physical place, measured
    const rowRect = row.getBoundingClientRect(), mediaRect = media.getBoundingClientRect();
    const x = isDocumentRTL(row.ownerDocument) ? mediaRect.left - 3 : mediaRect.right - 14;
    badge.style.left = `${x - rowRect.left}px`;
    badge.style.top = `${mediaRect.bottom - rowRect.top - 14}px`;
  } else {
    badge.hidden = true;
  }

  if(amountText) {
    amountText.style.display = 'inline-block';
    amountText.style.transformOrigin = 'var(--transform-origin-inline-end) 50%';
  }

  const hideIcon = () => {
    if(!icon) return;
    icon.style.opacity = '0';
    icon.style.transform = 'scale(0.2)';
  };

  const restore = () => {
    badge.getAnimations().forEach((animation) => animation.cancel());
    row.classList.remove(styles.lifted);
    row.style.transform = row.style.transformOrigin = '';
    plate.hidden = overlay.hidden = gem.hidden = badge.hidden = true;
    if(amountText) {
      amountText.style.display = amountText.style.transformOrigin = amountText.style.transform = '';
    }

    if(icon) {
      icon.getAnimations().forEach((animation) => animation.cancel());
      icon.style.opacity = icon.style.transform = '';
    }
  };

  return {amountText, icon, hideIcon, restore, reduced};
}

function revealIcon(icon: HTMLElement) {
  if(!icon) return;
  icon.style.opacity = icon.style.transform = '';
  icon.animate(ROW_GEM_ICON_POP, {duration: 450, easing: 'cubic-bezier(0.34, 1.9, 0.5, 1)', fill: 'backwards'});
}

const rowElements = (parts: RowParts, amountText: HTMLElement) => ({
  shell: parts.row,
  row: parts.row,
  plate: parts.plate,
  amountText,
  overlay: parts.overlay,
  gemCanvas: parts.gem,
  badge: parts.badge,
  status: parts.status,
  date: parts.date
});

function startPendingRow(wallet: WalletContextValue, pending: WalletPendingTransfer) {
  const parts = decors.get(pending.id);
  if(!parts?.row.isConnected || attached.has(pending.id) || pending.failed || !liteMode.isAvailable('animations')) {
    return;
  }

  const {amountText, icon, hideIcon, restore, reduced} = liftRow(parts);
  const elements = rowElements(parts, amountText);
  const callbacks = {onMorph: () => revealIcon(icon), onFinish: () => entry.release()};
  const entrance = Date.now() - pending.date < ENTRANCE_WINDOW;
  let transferRow: TransferRow;
  try {
    transferRow = new TransferRow(elements, clock.now(), callbacks, {gemless: !!pending.nft, noFlight: true, entrance, reduced});
  } catch(err) {
    transferRow = new TransferRow(elements, clock.now(), callbacks, {gemless: true, noFlight: true, entrance: false, reduced});
  }

  if(transferRow.gem) hideIcon();
  const detachFrame = addWalletFrameClient({
    frame: (now) => transferRow.frame(now),
    isVisible: () => wallet.shown(),
    isBusy: () => !transferRow.finished,
    element: parts.row
  });

  // * `entry` is read only once the row finishes, after it was made here
  const entry = trackRow(pending.id, transferRow, undefined, () => {
    detachFrame();
    restore();
  });
}

function revealRow(parts: RowParts) {
  requestWalletFrame(() => {
    const scroller = parts?.row.closest<HTMLElement>('.' + walletStyles.content);
    const scroll = getWalletCardScroll(scroller);
    if(scroll) scroll.reveal(parts.row);
    else if(scroller) scroller.scrollTop = 0;
  });
}

function trackRow(id: string, row: TransferRow, state: FlightState, cleanup: () => void) {
  let resolveSettled: () => void;
  const settled = new Promise<void>((resolve) => resolveSettled = resolve);
  let released = false;
  const entry: Attached = {
    state,
    row,
    settled,
    release: () => {
      if(released) return;
      released = true;
      if(attached.get(id) === entry) attached.delete(id);
      row.destroy();
      cleanup();
      resolveSettled();
    }
  };

  attached.set(id, entry);
  return entry;
}

function attachRow(state: FlightState, flight: Flight, id: string, parts: RowParts) {
  const {amountText, icon, hideIcon, restore} = liftRow(parts);
  hideIcon();
  const unwatch = watchWalletElement(parts.row);
  // * `entry` is read only once the row finishes, after it was made below
  const transferRow = state.flow.addRow(flight, rowElements(parts, amountText), {
    onMorph: () => revealIcon(icon),
    onFinish: () => entry.release()
  });

  const entry = trackRow(id, transferRow, state, () => {
    unwatch();
    state.flow.rows = state.flow.rows.filter((item) => item !== transferRow);
    for(const item of state.flow.flights) {
      if(item.row === transferRow) item.landed = true;
    }

    restore();
    queueMicrotask(() => !state.flow.active && disposeState(state));
  });
}

export function playWalletPendingRow(wallet: WalletContextValue, pending: WalletPendingTransfer) {
  wallet.router.pop('main');
  requestWalletFrame(() => {
    const parts = decors.get(pending.id);
    if(!parts) return;
    revealRow(parts);
    startPendingRow(wallet, pending);
  });
}

export type WalletSendFlightOptions = {
  pending: WalletPendingTransfer,
  launch?: AmountSceneLaunch,
  from?: Vec2,
  fromChat?: boolean
};

export function runWalletSendFlight(wallet: WalletContextValue, options: WalletSendFlightOptions) {
  if(options.fromChat && options.pending.draftRandomId) {
    if(options.launch && liteMode.isAvailable('motion')) flyWalletGemIntoChat(options.launch, options.pending.draftRandomId);
    wallet.close();
    return;
  }

  wallet.router.pop('main');
  const parts = decors.get(options.pending.id);
  if(parts) revealRow(parts);
  if(!parts?.row.isConnected || !liteMode.isAvailable('motion') || attached.has(options.pending.id)) {
    return;
  }

  let state: FlightState, launch = options.launch;
  try {
    state = getFlightState(wallet, parts);
    if(!launch) {
      const box = parts.row.closest<HTMLElement>('.popup')?.querySelector<HTMLElement>('.' + walletStyles.screens);
      const rect = box?.getBoundingClientRect();
      const win = getAppWindow();
      launch = restingLaunch(options.from ?? (rect ? [rect.left + rect.width / 2, rect.top + rect.height * 0.6] : [win.innerWidth / 2, win.innerHeight / 2]));
    }
  } catch(err) {
    startPendingRow(wallet, options.pending);
    return;
  }

  const flight = state.flow.launch(launch);
  if(!options.launch) launch.gem.destroy();
  attachRow(state, flight, options.pending.id, parts);
}

export function waitWalletSendSettled(pendingId: string): Promise<void> {
  const entry = attached.get(pendingId);
  if(!entry) return Promise.resolve();
  entry.row.complete();
  return Promise.race([entry.settled, new Promise<void>((resolve) => setTimeout(resolve, SETTLE_TIMEOUT))]);
}
