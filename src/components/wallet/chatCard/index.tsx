/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {createMemo, createRoot, createSignal, For, JSX, onCleanup, onMount, Show} from 'solid-js';
import type {Message, MessageAction} from '@layer';
import type {Appearance, GemView} from '@components/wallet/visual/gem/stage';
import type WalletGem from '@components/wallet/gem';
import type {CardGemHold} from '@components/wallet/chatCard/gemHold';
import type {Middleware} from '@helpers/middleware';
import {AnimationItemGroup} from '@components/animationIntersector';
import useAnimationPlaying from '@hooks/useAnimationPlaying';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import {toFriendlyTonAddress} from '@lib/wallet/tonAddress';
import {SERVICE_PEER_ID} from '@appManagers/constants';
import Modes from '@config/modes';
import liteMode from '@helpers/liteMode';
import classNames from '@helpers/string/classNames';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import {isWalletReleased} from '@lib/wallet/release';
import idleController from '@helpers/idleController';
import {PeerTitleTsx} from '@components/peerTitleTsx';
import {absNanos, formatGrams, gramsToNumber, groupAddress} from '@components/wallet/format';
import {trackWalletCardAngle} from '@components/wallet/chatCard/angle';
import watchSendingTransfer from '@components/wallet/watchSendingTransfer';
import {
  decryptTransferComment,
  encryptedCommentCoverLength,
  isTransferCommentSighted,
  prepareTransferComment,
  showCommentDecryptError,
  wrapCommentCover
} from '@components/wallet/transferComment';
import WalletCommentText, {
  commentPressPoint,
  CommentRevealFrom,
  createCommentReveal,
  WALLET_COMMENT_CELL_CLASS,
  WalletCommentCover
} from '@components/wallet/commentReveal';
import changeBubble from '@components/chat/changeBubble';
import {playWalletCardBurst} from '@components/wallet/chatCard/burst';
import {liftCardGlyphs, riseAt, takeFreshTransfer} from '@components/wallet/chatCard/arrival';
import {registerWalletChatCardTarget} from '@components/wallet/chatCard/targets';
import createAppWindowIntersectionObserver, {AppWindowIntersectionObserver} from '@helpers/dom/createAppWindowIntersectionObserver';
import {
  bumpDuration, bumpShape, GEM_COMPLETION, GEM_TURN, gemTransferPresentation, GemTransferPhase, GLARE_DURATION, GLARE_PAUSE,
  joinReadLine, READ_POP_AMPLITUDE, READ_PRESS, READ_PRESS_DEPTH, READ_ROLL_DURATION, readRollLands, readRollProgress,
  readRollSteps, REVEAL_CLOCK, REVEAL_COLOR, REVEAL_COLOR_DELAY, REVEAL_FILL, REVEAL_WORD, REVEAL_WORD_DELAY,
  sampleKeyframes, SENDING_SPEED, SETTLE_AMPLITUDE, SETTLE_BUMP, SPIN_DURATION
} from '@components/wallet/chatCard/motion';
import sequentialDom from '@helpers/sequentialDom';
import watchCommentSight from '@components/wallet/chatCard/commentSight';
import styles from '@components/wallet/chatCard/chatCard.module.scss';
import stylesCommon from '@components/chat/bubbles/service.module.scss';
import {hotListen} from '@helpers/hotModule';
import getTextWidth from '@helpers/canvas/getTextWidth';
import {FontFamily, FontWeightBold} from '@config/font';
import rootScope from '@lib/rootScope';

type GramTransfer = MessageAction.messageActionGramTransfer;
type Look = 'rest' | 'sending' | 'roll' | 'reveal';
type BurstPlace = Omit<Parameters<typeof playWalletCardBurst>[0], 'canvas'>;

const TICKER_COLOR = '#0fddff';
const IOS_POINT = 22 / 18;
const GEM_CANVAS = 78;
const GEM_WIDTH = 46;
const GEM_FLOAT = 1.5 * IOS_POINT;
const GEM_HOLD_STYLE = {growDamping: .62, releaseDecay: 1.1};
const HOLD_LANDING = 1000;
const holdLanding = (power: number, elapsed: number) => {
  const t = elapsed / 1000;
  return elapsed >= HOLD_LANDING ? 1 : 1 - .05 * power * Math.sin(2 * Math.PI * 2.4 * t) * Math.exp(-t / .2);
};
const GEM_RELEASE_SPIN = 11;
const GEM_LANDING_SPIN = 4.5;
const GEM_SPIN_DECAY = .7;
const SPIN_TURN = 360;
const SENDING_TURN = SPIN_TURN / SENDING_SPEED * 1000;
const EASE_OUT_CUBIC = 'cubic-bezier(.33, 1, .68, 1)';
const EASE_OUT_QUAD = 'cubic-bezier(.5, 1, .89, 1)';
const RIBBON_FONT_SIZE = 11;
const RIBBON_WORD_WIDTH = 52;
const GEM_RETURN = 150;
const LANDING_DURATION = 1200;
const landingImpact = (elapsed: number) => {
  const t = elapsed / 1000;
  return elapsed >= LANDING_DURATION ? 0 : Math.sin(2 * Math.PI * 2.2 * t) * Math.exp(-t / .2);
};

let propertiesRegistered = false;
function registerProperties() {
  if(propertiesRegistered) return;
  propertiesRegistered = true;
  const register = (definition: PropertyDefinition) => {
    try {
      CSS.registerProperty(definition);
    } catch(err) {}
  };

  // * registered so that it animates: the glare's position, read by the border and by the address
  register({name: '--wallet-card-glare', syntax: '<length-percentage>', inherits: true, initialValue: '-100px'});
}

function isSending(message: Message.messageService) {
  return !!message.pFlags.is_outgoing && !(message as any).error;
}

function isFailed(message: Message.messageService) {
  return !!(message as any).error;
}

const [languageChanges, setLanguageChanges] = createRoot(() => createSignal(0));
hotListen(import.meta.hot, rootScope, 'language_change', () => setLanguageChanges((count) => count + 1));

type GemKit = {WalletGem: typeof WalletGem, cool: Appearance, CardGemHold: typeof CardGemHold, holdGrow: number};
let gemKit: Promise<GemKit>;
function loadGemKit() {
  return gemKit ??= Promise.all([
    import('@components/wallet/gem'),
    import('@components/wallet/visual/gem/stage'),
    import('@components/wallet/chatCard/gemHold')
  ]).then(([{default: WalletGem}, {Appearance}, {CardGemHold, CARD_GEM_HOLD_GROW}]) => ({
    WalletGem,
    cool: Appearance.cool,
    CardGemHold,
    holdGrow: CARD_GEM_HOLD_GROW
  }));
}

export default function WalletChatCard(props: {
  message: Message.messageService,
  animationGroup?: AnimationItemGroup,
  middleware?: Middleware
}) {
  registerProperties();

  const [message, setMessage] = createSignal(props.message);
  const transfer = () => message().action as GramTransfer;
  const out = !!props.message.pFlags.out;
  const anonymous = props.message.peerId === SERVICE_PEER_ID;
  const counterpartyId = anonymous ? undefined : (out ? props.message.peerId : props.message.fromId);
  const animated = liteMode.isAvailable('animations');

  const [look, setLook] = createSignal<Look>(isSending(props.message) ? 'sending' : 'rest');
  const [bursting, setBursting] = createSignal(false);
  const [rollAt, setRollAt] = createSignal<number>();
  const [awaitingGem, setAwaitingGem] = createSignal(false);

  const initial = props.message.action as GramTransfer;
  // Use the served amount once it arrives. A whole-balance transfer delivers what remains after the actual fee.
  const nanos = createMemo(() => absNanos(transfer().amount));
  const digits = createMemo(() => {
    const [whole, fraction = ''] = formatGrams(nanos(), 9, true).split('.');
    return {whole, fraction};
  });
  const whole = () => digits().whole, fraction = () => digits().fraction;
  const sign = out ? '−' : '+';
  const ticker = () => I18n.format('Wallet.Card.Ticker', true, [gramsToNumber(nanos())]);
  const address = toFriendlyTonAddress(initial.peer_address) || initial.peer_address;
  const addressLines = address ? groupAddress(address, 6) : [];

  const ribbon = (): {key: LangPackKey, class: string} => {
    if(!out) return {key: 'WalletTransferStatusReceived', class: styles.isReceived};
    if(isFailed(message())) return {key: 'WalletTransferStatusFailed', class: styles.isFailed};
    return {key: 'WalletTransferStatusSent', class: styles.isSent};
  };
  const ribbonFontSize = createMemo(() => {
    languageChanges();
    const width = getTextWidth(I18n.format(ribbon().key, true), `${FontWeightBold} ${RIBBON_FONT_SIZE}px ${FontFamily}`);
    return width > RIBBON_WORD_WIDTH ? RIBBON_FONT_SIZE * RIBBON_WORD_WIDTH / width + 'px' : undefined;
  });

  let wrap: HTMLDivElement, card: HTMLDivElement, sweep: HTMLDivElement, gemBox: HTMLDivElement;
  let mark: HTMLDivElement, amountLine: HTMLDivElement, tickerElement: HTMLSpanElement, identity: HTMLDivElement;
  let addressElement: HTMLDivElement;
  let burstCanvas: HTMLCanvasElement, ribbonFill: HTMLDivElement, ribbonWord: HTMLSpanElement, clockFace: HTMLDivElement;
  let spin: Animation, glare: Animation;
  let destroyed = false;
  const timeouts: number[] = [];
  const later = (callback: () => void, delay: number) => {
    timeouts.push(window.setTimeout(() => !destroyed && callback(), Math.max(0, delay)));
  };

  const awaitingRead = !out && !!props.message.pFlags.unread && animated;
  const rising = awaitingRead && takeFreshTransfer(props.message) && liteMode.isAvailable('motion') && !idleController.isIdle;

  const [gemParts, setGemParts] = createSignal<GemKit>();
  loadGemKit().then((kit) => !destroyed && setGemParts(kit));

  const [gemPlays, observeGemPlays] = useAnimationPlaying();

  let gem: GemView;
  let gemTransfer: {phase: GemTransferPhase, start?: number} = look() === 'sending' ? {phase: 'sending'} : undefined;
  const setGemTransfer = (phase?: GemTransferPhase) => gemTransfer = phase && {phase};

  let gemHold: CardGemHold;
  const [holdable, setHoldable] = createSignal(false);
  const canHoldGem = () => look() !== 'sending' && look() !== 'roll' && !awaitingGem();
  const takeGem = (live: GemView) => {
    gem = live;
    gemHold = new (gemParts().CardGemHold)(live, gemBox, {
      point: IOS_POINT,
      restingCanvas: GEM_CANVAS,
      amount: () => Array.from(amountLine.children) as HTMLElement[],
      canHold: canHoldGem,
      onLand: landHeldGem
    });
    setHoldable(true);
    const hold = gemHold;
    return () => {
      hold.destroy();
      if(gem !== live) return;
      gem = undefined;
      gemHold = undefined;
      setHoldable(false);
    };
  };

  const moveGem = (live: GemView) => {
    let energy = 0, scale = 1, offset = 0;
    if(gemTransfer) {
      gemTransfer.start ??= live.elapsed;
      const t = live.elapsed - gemTransfer.start;
      ({energy, scale, offset} = gemTransferPresentation(gemTransfer.phase, t));
      if(gemTransfer.phase === 'completion' && t >= GEM_COMPLETION) {
        gemTransfer = undefined;
      }
    }

    const style = live.style;
    style.rotationSpeed = GEM_TURN * (1 + 5 * energy);
    style.swayScale = 1 + 1.4 * energy;
    style.widthPoints = GEM_WIDTH * scale;
    style.verticalOffset = offset * IOS_POINT + (gemHold?.frame() ?? 0);
    style.floatAmplitude = GEM_FLOAT * (1 - (gemHold?.strength ?? 0));
  };

  const releaseGem = (spins: boolean) => {
    setGemTransfer('completion');
    if(spins) gem?.kick(GEM_RELEASE_SPIN, GEM_SPIN_DECAY);
  };

  const landHeldGem = (power: number) => {
    if(destroyed || look() === 'sending' || !liteMode.isAvailable('motion')) return;
    bump(HOLD_LANDING, (elapsed) => holdLanding(power, elapsed));
  };

  let sendingObserver: AppWindowIntersectionObserver;
  const startSendingLook = () => {
    if(!liteMode.isAvailable('motion')) return;
    spin = sweep.animate({transform: ['rotate(0deg)', 'rotate(360deg)']}, {
      duration: SENDING_TURN,
      iterations: Infinity
    });
    const cycle = GLARE_DURATION + GLARE_PAUSE;
    glare = card.animate([
      {'--wallet-card-glare': '-45px', 'offset': 0},
      {'--wallet-card-glare': 'calc(100% + 45px)', 'offset': GLARE_DURATION / cycle},
      {'--wallet-card-glare': 'calc(100% + 45px)', 'offset': 1}
    ] as Keyframe[], {duration: cycle, iterations: Infinity});
    sendingObserver = createAppWindowIntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      for(const animation of [spin, glare]) {
        if(!animation) continue;
        entry.isIntersecting ? animation.play() : animation.pause();
      }
    });
    sendingObserver.observe(card);
  };

  const settleSpin = (from: number, delay = 0) => {
    const turn = SPIN_TURN + ((SPIN_TURN - (from % SPIN_TURN)) % SPIN_TURN);
    sweep.animate({transform: [`rotate(${from}deg)`, `rotate(${from + turn}deg)`]}, {
      duration: SPIN_DURATION,
      delay,
      easing: EASE_OUT_CUBIC
    });
  };

  const stopSendingLook = () => {
    sendingObserver?.disconnect();
    sendingObserver = undefined;
    let from = 0;
    if(spin) {
      from = ((+spin.currentTime || 0) % SENDING_TURN) / SENDING_TURN * SPIN_TURN;
      spin.cancel();
      spin = undefined;
    }

    if(glare) {
      const cycle = GLARE_DURATION + GLARE_PAUSE;
      glare.effect.updateTiming({iterations: Math.floor((+glare.currentTime || 0) / cycle) + 1});
      glare = undefined;
    }

    return from;
  };

  const glarePass = (delay = 0) => {
    card.animate({'--wallet-card-glare': ['-45px', 'calc(100% + 45px)']} as PropertyIndexedKeyframes, {
      duration: GLARE_DURATION,
      delay
    });
  };

  const bump = (duration: number, scale: (elapsed: number) => number, delay = 0) => {
    wrap.animate(sampleKeyframes(duration, (elapsed) => ({transform: `scale(${scale(elapsed)})`})), {
      duration,
      delay,
      easing: 'linear'
    });
  };

  /** `then` runs in a write phase after `stars` is read in a read phase: with several cards settling, every read goes before every write. */
  const afterBurstRead = (stars: boolean, then: (place?: BurstPlace) => void) => {
    if(!stars) {
      then();
      return;
    }

    let place: BurstPlace;
    sequentialDom.measure(() => {
      if(destroyed || !card.isConnected) return;
      const width = card.offsetWidth;
      place = {
        width,
        height: card.offsetHeight,
        originX: width / 2,
        originY: mark.offsetTop + gemBox.offsetTop + gemBox.offsetHeight / 2,
        emitter: gemBox.offsetHeight * 2 / 3
      };
    });
    sequentialDom.mutate(() => !destroyed && then(place));
  };

  const burst = (place: BurstPlace) => {
    if(!place) return;
    setBursting(true);
    playWalletCardBurst({canvas: burstCanvas, ...place}).then(() => !destroyed && setBursting(false));
  };

  const reveal = (fromClock: boolean) => {
    setLook('reveal');
    ribbonFill.animate({transform: ['scale(.15)', 'scale(1)']}, {duration: REVEAL_FILL, fill: 'forwards'});
    ribbonFill.animate([{backgroundColor: TICKER_COLOR, offset: 0}], {
      delay: REVEAL_COLOR_DELAY,
      duration: REVEAL_COLOR,
      easing: EASE_OUT_QUAD,
      fill: 'both'
    });
    ribbonWord.animate(liteMode.isAvailable('motion') ? {opacity: [0, 1], transform: ['translateY(8px)', 'none']} : {opacity: [0, 1]}, {
      delay: REVEAL_WORD_DELAY,
      duration: REVEAL_WORD,
      easing: EASE_OUT_QUAD,
      fill: 'backwards'
    });
    if(fromClock && clockFace) {
      clockFace.animate({transform: ['scale(1)', 'scale(0)']}, {duration: REVEAL_CLOCK, fill: 'forwards'});
    }

    later(() => setLook('rest'), REVEAL_COLOR_DELAY + REVEAL_COLOR);
  };

  const settle = () => {
    if(look() !== 'sending') return;
    const failed = isFailed(message());
    if(!animated) {
      setGemTransfer();
      setLook('rest');
      return;
    }

    const motion = liteMode.isAvailable('motion');
    afterBurstRead(motion && !failed, (place) => {
      const from = stopSendingLook();
      reveal(true);
      releaseGem(!failed);
      if(!motion) return;
      settleSpin(from);
      burst(place);
      bump(bumpDuration(SETTLE_BUMP), (elapsed) => 1 + SETTLE_AMPLITUDE * bumpShape(SETTLE_BUMP, elapsed));
    });
  };

  let readTurn: ReturnType<typeof joinReadLine>;
  const read = () => {
    const height = rising ? wrap.offsetHeight : 0;
    readTurn = joinReadLine();
    const at = readTurn.at;
    const delay = at - performance.now();
    if(!liteMode.isAvailable('motion')) {
      later(() => reveal(false), delay);
      return;
    }

    setRollAt(at);
    setLook('roll');
    later(() => {
      setGemTransfer('receiving');
      glarePass();
      if(liteMode.isAvailable('motion')) liftGlyphs();
    }, delay);

    sweep.animate([
      {transform: 'rotate(0deg)', offset: 0, easing: 'linear'},
      {transform: `rotate(${SENDING_SPEED * READ_ROLL_DURATION / 1000}deg)`, offset: READ_ROLL_DURATION / (READ_ROLL_DURATION + SPIN_DURATION), easing: EASE_OUT_CUBIC},
      {transform: `rotate(${2 * SPIN_TURN}deg)`, offset: 1}
    ], {duration: READ_ROLL_DURATION + SPIN_DURATION, delay});

    const pressAt = READ_ROLL_DURATION;
    const press = (elapsed: number) => READ_PRESS_DEPTH * bumpShape(READ_PRESS, elapsed - pressAt);
    if(rising) {
      const duration = pressAt + bumpDuration(READ_PRESS);
      wrap.animate(sampleKeyframes(duration, (elapsed) => {
        const {y, scale, opacity} = riseAt(elapsed, height);
        return {transform: `translateY(${y}px) scale(${scale * (1 - press(elapsed))})`, opacity};
      }), {duration, delay, easing: 'linear', fill: 'backwards'});
      wrap.style.opacity = '';
    } else {
      bump(pressAt + bumpDuration(READ_PRESS), (elapsed) => 1 +
        READ_POP_AMPLITUDE * bumpShape(SETTLE_BUMP, elapsed) -
        press(elapsed), delay);
    }

    later(() => afterBurstRead(true, (place) => {
      setRollAt(undefined);
      reveal(false);
      releaseGem(true);
      burst(place);
    }), delay + READ_ROLL_DURATION);
  };

  const liftGlyphs = () => {
    if(!card.isConnected) return;
    const {restoreAt, restore} = liftCardGlyphs({
      card,
      amountGlyphs: Array.from(amountLine.querySelectorAll<HTMLElement>('.' + styles.glyph)),
      amountTexts: [tickerElement],
      texts: [identity],
      address: addressElement,
      glyphClass: styles.glyph,
      liftingClass: styles.isLifting,
      delay: 0,
      sheenDuration: GLARE_DURATION
    });
    later(restore, restoreAt);
  };

  const watchRead = () => {
    const observer = createAppWindowIntersectionObserver((entries) => {
      if(!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      idleController.getFocusPromise().then(() => !destroyed && card.isConnected && read());
    }, {threshold: .5});
    observer.observe(card);
    onCleanup(() => observer.disconnect());
  };

  const stopWatchingSend = props.message.pFlags.is_outgoing ? watchSendingTransfer(props.message, {
    onSent: (served) => {
      setMessage(served);
      settle();
    },
    onError: (error) => {
      if(look() !== 'sending') return;
      setMessage({...message(), error} as Message.messageService);
      settle();
    }
  }) : undefined;

  const gemSlot = () => {
    if(!card.isConnected) return;
    const rect = gemBox.getBoundingClientRect();
    if(!rect.width) return;
    return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width * GEM_WIDTH / GEM_CANVAS};
  };

  const awaitGem = (awaiting: boolean) => {
    if(awaitingGem() === awaiting) return;
    setAwaitingGem(awaiting);
    if(!awaiting && liteMode.isAvailable('animations')) {
      mark.animate({opacity: [0, 1]}, {duration: GEM_RETURN});
    }
  };

  const landGem = (flying: GemView) => {
    setAwaitingGem(false);
    if(gem) {
      gem.adopt(flying);
      gem.kick(GEM_LANDING_SPIN, GEM_SPIN_DECAY);
      if(gemTransfer?.phase === 'sending') setGemTransfer('sending');
    }

    if(liteMode.isAvailable('motion')) {
      card.animate(sampleKeyframes(LANDING_DURATION, (elapsed) => {
        const impact = landingImpact(elapsed);
        return {transform: `translateY(${4 * impact}px) scale(${1 - .025 * impact})`};
      }), {duration: LANDING_DURATION, easing: 'linear'});
    }
  };

  onMount(() => {
    onCleanup(trackWalletCardAngle(card));
    observeGemPlays({
      group: props.animationGroup,
      observeElement: gemBox,
      controlled: props.middleware,
      type: 'dots'
    });
    if(look() === 'sending') {
      startSendingLook();
    } else if(awaitingRead) {
      if(rising) wrap.style.opacity = '0';
      watchRead();
    }

    if(isSending(props.message) && props.message.random_id) {
      onCleanup(registerWalletChatCardTarget(String(props.message.random_id), {
        slot: gemSlot,
        await: awaitGem,
        land: landGem
      }));
    }
  });

  onCleanup(() => {
    destroyed = true;
    timeouts.forEach((timeout) => clearTimeout(timeout));
    sendingObserver?.disconnect();
    spin?.cancel();
    glare?.cancel();
    readTurn?.leave();
    stopWatchingSend?.();
  });

  const released = isWalletReleased();

  const openDetails = async() => {
    const [{showWalletFirstGramsIfPending}, {default: showWalletTransactionPopup}] = await Promise.all([
      import('@components/wallet/firstGrams'),
      import('@components/wallet/transactionPopup')
    ]);
    await showWalletFirstGramsIfPending().catch(() => {});
    showWalletTransactionPopup({
      message: message(),
      decryptComment: () => decryptTransferComment(message(), out),
      prepareComment: prepareTransferComment,
      openWallet: () => import('@components/wallet').then(({default: showWalletPopup}) => showWalletPopup())
    });
  };

  const label = () => `${sign}${whole()}${fraction() ? '.' + fraction() : ''} ${ticker()}, ${I18n.format(look() === 'sending' ? 'WalletSending' : ribbon().key, true)}`;

  return (
    <div ref={wrap} class={classNames(stylesCommon.addon, styles.wrap)}>
      <div
        ref={card}
        class={classNames(styles.card, !released && styles.isPlain)}
        role={released ? 'button' : 'group'}
        tabindex={released && Modes.a11y ? 0 : undefined}
        aria-label={label()}
        onClick={released ? (event: MouseEvent) => !gemHold?.tookClick(event) && openDetails() : undefined}
        onKeyDown={released ? buttonKeyDown : undefined}
      >
        <div class={styles.backdrop} aria-hidden="true">
          <div class={styles.sweepTurn}>
            <div ref={sweep} class={styles.sweep} />
          </div>
          <div class={styles.soft} />
        </div>
        <div class={styles.glare} />
        <div ref={mark} class={classNames(styles.mark, awaitingGem() && styles.isHidden)}>
          <div ref={gemBox} class={classNames(styles.gem, holdable() && canHoldGem() && styles.isHoldable)}>
            <Show when={gemParts()}>{(parts) => {
              const {WalletGem, cool, holdGrow} = parts();
              return (
                <WalletGem
                  size={GEM_CANVAS}
                  widthPoints={GEM_WIDTH}
                  appearance={cool}
                  visible={() => gemPlays() && !awaitingGem()}
                  holdStill={() => !liteMode.isAvailable('stickers_chat')}
                  style={{rotationSpeed: GEM_TURN, floatAmplitude: GEM_FLOAT, lightBackground: false, dragGrow: holdGrow, ...GEM_HOLD_STYLE}}
                  fallbackClass={styles.gemFlat}
                  pointerByHost
                  onGem={takeGem}
                  beforeFrame={moveGem}
                />
              );
            }}</Show>
          </div>
        </div>
        {/* * the signed digits read left to right in either direction; the ticker reads after them (chatCard.module.scss) */}
        <div ref={amountLine} class={styles.amount} dir="ltr" aria-hidden="true">
          <Show
            when={rollAt() !== undefined}
            fallback={<>
              <span class={styles.whole}>{sign}{whole()}</span>
              {fraction() && <span class={styles.fraction}>.{fraction()}</span>}
            </>}
          >
            <RollingAmount sign={sign} whole={whole()} fraction={fraction()} at={rollAt()} />
          </Show>
          <span ref={tickerElement} class={styles.ticker}>{ticker()}</span>
        </div>
        <div ref={identity} class={styles.identity}>
          <Show
            when={counterpartyId}
            fallback={i18n(anonymous ? 'Wallet.Card.Anonymous' : (out ? 'WalletRecipient' : 'WalletSender'))}
          >
            <PeerTitleTsx peerId={counterpartyId} class={styles.name} />
          </Show>
        </div>
        <Show when={addressLines.length}>
          <div ref={addressElement} class={styles.address}>{addressLines.join('\n')}</div>
        </Show>
        <Show when={bursting()}>
          <canvas ref={burstCanvas} class={styles.burst} />
        </Show>
        <div
          class={classNames(
            styles.ribbon,
            ribbon().class,
            look() !== 'rest' && styles.isBare,
            look() === 'roll' && styles.isHidden
          )}
        >
          <Show when={look() === 'reveal'}>
            <div ref={ribbonFill} class={styles.ribbonFill} />
          </Show>
          <Show when={look() === 'sending' || (look() === 'reveal' && out)}>
            <div ref={clockFace} class={classNames(styles.clock, animated && styles.isTicking)}>
              <span class={styles.clockMinute} />
              <span class={styles.clockHour} />
            </div>
          </Show>
          <div class={styles.ribbonText} style={{'font-size': ribbonFontSize()}}>
            <span
              ref={ribbonWord}
              class={classNames(styles.ribbonWord, look() === 'sending' && styles.isHidden)}
            >
              {i18n(ribbon().key)}
            </span>
          </div>
        </div>
      </div>
      <Show when={transfer().comment || transfer().pFlags.comment_encrypted}>
        <TransferComment message={message()} out={out} />
      </Show>
    </div>
  );
}

function RollingAmount(props: {sign: string, whole: string, fraction: string, at: number}) {
  const text = props.whole + (props.fraction ? '.' + props.fraction : '');
  const {steps, rolling} = readRollSteps(text);
  const strips: Array<{element: HTMLElement, count: number, lands: number}> = [];
  let index = 0;
  const cells = [...text].map((char, i) => {
    const count = steps[i];
    if(count <= 0) {
      return {char: count === 0 ? '0' : char, count: 0};
    }

    return {char, count, lands: readRollLands(index++, rolling)};
  });

  onMount(() => {
    const delay = props.at - performance.now();
    for(const {element, count, lands} of strips) {
      element.animate(sampleKeyframes(lands, (elapsed) => ({
        transform: `translateY(${-100 * count / (count + 1) * readRollProgress(elapsed / lands)}%)`
      }), 1000 / 30), {duration: lands, delay, fill: 'both', easing: 'linear'});
    }
  });

  const cell = (item: typeof cells[0]) => {
    if(!item.count) {
      return <span class={styles.glyph}>{item.char}</span>;
    }

    return (
      <span class={classNames(styles.drum, styles.glyph)}>
        <span
          ref={(element) => strips.push({element, count: item.count, lands: item.lands})}
          class={styles.strip}
        >
          {Array.from({length: item.count + 1}, (_, i) => i % 10).join('\n')}
        </span>
      </span>
    );
  };

  const wholeCells = cells.slice(0, props.whole.length);
  const fractionCells = cells.slice(props.whole.length);
  return (
    <>
      <span class={styles.whole}><span class={styles.glyph}>{props.sign}</span><For each={wholeCells}>{cell}</For></span>
      {props.fraction && <span class={styles.fraction}><For each={fractionCells}>{cell}</For></span>}
    </>
  );
}

function TransferComment(props: {message: Message.messageService, out: boolean}) {
  const transfer = () => props.message.action as GramTransfer;
  const encrypted = () => !!transfer().pFlags.comment_encrypted;
  const own = () => encrypted() && !!props.message.pFlags.is_outgoing;
  const [busy, setBusy] = createSignal(false);
  const [settled, setSettled] = createSignal(false);
  let container: HTMLDivElement;
  const reveal = createCommentReveal(() => container);
  const show = (text: string, point: CommentRevealFrom) => {
    setSettled(false);
    setBusy(true);
    changeBubble(container, () => {
      reveal.open(text, point);
      setBusy(false);
    }).then(() => setSettled(true));
  };

  onMount(() => {
    if(!encrypted() || own() || !isWalletReleased() || isTransferCommentSighted()) return;
    onCleanup(watchCommentSight(container));
  });

  const coverText = createMemo(() => {
    if(!encrypted()) return;
    return own() ? transfer().comment : 'x'.repeat(encryptedCommentCoverLength(transfer().comment));
  });

  const cover = createMemo<JSX.Element>((shown) => {
    const text = coverText();
    if(text === undefined || !reveal.covered()) return;
    // Keep the same cover while its dust clears. The served transfer can change the cover text mid-reveal.
    if(shown && reveal.blowing()) return shown;
    return wrapCommentCover(text, 'white');
  });

  const open = async(event?: MouseEvent) => {
    if(busy() || reveal.text() !== undefined) return;
    const point = commentPressPoint(event, container);
    if(own()) {
      show(transfer().comment, point);
      return;
    }

    setBusy(true);
    let text: string;
    try {
      text = await decryptTransferComment(props.message, props.out);
    } catch(err) {
      try {
        const {isUserCancel} = await import('@components/wallet/send');
        if(!isUserCancel(err)) showCommentDecryptError(err, () => open());
      } finally {
        setBusy(false);
      }

      return;
    }

    if(text === undefined) setBusy(false);
    else show(text, point);
  };

  const released = isWalletReleased();

  return (
    <div
      ref={container}
      class={classNames(
        WALLET_COMMENT_CELL_CLASS,
        styles.comment,
        settled() && reveal.blowing() && styles.isCut
      )}
      tabindex={Modes.a11y ? -1 : undefined}
    >
      <Show when={encrypted()} fallback={<WalletCommentText text={transfer().comment} />}>
        <Show when={reveal.text() !== undefined}>
          <WalletCommentText text={reveal.text()} from={reveal.from()} cover={reveal.cover} onUncovered={reveal.uncover} />
        </Show>
        <Show when={reveal.covered()}>
          <WalletCommentCover
            reveal={reveal}
            class={classNames(styles.cover, !released && styles.isPlain)}
            plain={!released}
            busy={busy()}
            onPrepare={own() ? undefined : prepareTransferComment}
            onOpen={(event) => {
              event.stopPropagation();
              open(event);
            }}
          >
            {cover()}
          </WalletCommentCover>
        </Show>
      </Show>
    </div>
  );
}
