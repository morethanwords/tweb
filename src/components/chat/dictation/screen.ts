/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import ListenerSetter from '@helpers/listenerSetter';
import createAppWindowIntersectionObserver, {type AppWindowIntersectionObserver} from '@helpers/dom/createAppWindowIntersectionObserver';
import {observeResize} from '@components/resizeObserver';
import styles from '@components/chat/dictation/screen.module.scss';
import {
  createDictationButton,
  createDictationIsland,
  createDictationSettingsButton,
  DictationLanguagePill,
  dictationIslandStyles
} from '@components/chat/dictation/languagePill';
import {
  animateIslandIn,
  animateIslandOut,
  ENHANCE_MOTION,
  EXIT_EASE,
  EXIT_FADE,
  ISLAND_MOTION,
  REDUCED_IN,
  type IslandMotion
} from '@components/chat/dictation/exitTiming';
import {CROSS_FADE_KEYFRAMES, FADE_OUT_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import liteMode from '@helpers/liteMode';
import sequentialDom from '@helpers/sequentialDom';
import {createWaveGlyph, DictationSendWave} from '@components/chat/dictation/liveTextSend';

const ROOM_VISIBLE = .99;

export type DictationScreenHost = {
  field: HTMLElement,
  sendButton: HTMLElement,
  emojiButton?: HTMLElement
};

export type DictationScreenActions = {
  onStop: () => void,
  onDiscard: () => void,
  onSettings: () => void,
  hasSettings: () => boolean,
  attachLanguageMenu: (pill: HTMLElement) => () => void,
  onFocusLost: () => void
};

export type DictationScreenPhase = 'listening' | 'finishing' | 'ready';

// * the Stop comes in over 320 ms (CSS ease) and folds in 150 ms, to .6
const STOP_IN = 320;
const STOP_OUT = 150;
const CSS_EASE = 'cubic-bezier(.25, .1, .25, 1)';
// * the bin grows into the emoji button's place in 170 ms
const BIN_IN = 170;
const BIN_OUT = 200;

const SCALED: Pick<IslandMotion, 'in' | 'out'> = {
  in: [{opacity: 0, transform: 'scale(.6)'}, {opacity: 1, transform: 'none'}],
  out: [{opacity: 1, transform: 'none'}, {opacity: 0, transform: 'scale(.6)'}]
};

const STOP_MOTION: IslandMotion = {
  ...SCALED,
  inTiming: {duration: STOP_IN, easing: CSS_EASE},
  outTiming: {duration: STOP_OUT, easing: 'ease-out'}
};

const BIN_MOTION: IslandMotion = {
  ...SCALED,
  inTiming: {duration: BIN_IN, easing: 'ease-out'},
  outTiming: {duration: BIN_OUT, easing: 'ease-in'}
};

// * the send button's own face makes way for the dictation's (`DictationSendWave`) and comes back as Android's arrow
// * does (`DictationControlsView`'s `sendT`: 200 ms, ease both, from .6 of its size, the wave fading on the same frames);
// * a crossfade at the reduced level. From where it is to it: the button's own icon swap stays under it
const SEND_FACE_SWAP = 200;
const SEND_FACE_REDUCED = 150;
const SEND_FACE_OUT: Keyframe[] = [{opacity: 0, scale: .6}];
const SEND_FACE_FADE_OUT: Keyframe[] = [{opacity: 0}];

const FADE_IN = CROSS_FADE_KEYFRAMES;
const FADE_OUT = FADE_OUT_KEYFRAMES;

// * the bin's exit, after Android's (`DictationController.endListening`, ~420 ms in steps): the wave, the bin and the light
// * go at once, the emoji button fading in under the bin in its place; 30 ms on the islands fade (`EASE_OUT`, 240 ms)
const EXIT_STEP = 30;
const BIN_EXIT_MOTION: IslandMotion = {...BIN_MOTION, out: FADE_OUT, outTiming: {duration: EXIT_FADE, easing: EXIT_EASE}};
const ISLAND_EXIT_MOTION: IslandMotion = {...ISLAND_MOTION, out: FADE_OUT, outTiming: {duration: EXIT_FADE, delay: EXIT_STEP, easing: EXIT_EASE}};

export default class DictationScreen {
  private phase: DictationScreenPhase;
  private overlay: HTMLElement;
  private row: HTMLElement;
  private gear: HTMLElement;
  private pill: DictationLanguagePill;
  private stop: HTMLElement;
  private bin: HTMLElement;
  private wave: DictationSendWave;
  /** the send face fading out, taken off as the next take builds its own or the screen goes */
  private leaving: HTMLElement;
  private enhance: HTMLElement;
  private busy = false;
  private detachMenu: () => void;
  private listeners: ListenerSetter;
  private roomObserver: AppWindowIntersectionObserver;
  private unwatchFit: () => void;
  private inside = false;
  private fits = false;
  private sendFaceHolds: Animation[];
  private handedBack = false;
  private glyphFade: Animation;

  constructor(private host: DictationScreenHost, private actions: DictationScreenActions) {}

  public get currentPhase() {
    return this.phase;
  }

  public setPhase(phase: DictationScreenPhase, cancellable = false) {
    if(this.phase === phase && (phase !== 'finishing' || !!this.bin === cancellable)) return;
    const was = this.phase;
    this.phase = phase;
    if(!was) this.build();

    const listening = phase === 'listening';
    this.toggleStop(listening);
    this.toggleBin(listening || (phase === 'finishing' && cancellable));
    this.updateSendFace();
  }

  public setLanguage(lang: string | undefined) {
    this.pill?.setLanguage(lang);
  }

  public setBusy(busy: boolean) {
    if(!this.phase) return;
    this.busy = busy;
    this.updateSendFace();
  }

  /** the voice's level, 0…1 (`peakToVoiceLevel`) */
  public setLevel(level: number) {
    this.wave?.setLevel(level);
  }

  private updateSendFace() {
    const listening = this.phase === 'listening';
    const busy = !!this.phase && (this.phase === 'finishing' || this.busy);
    const {sendButton} = this.host;
    if(busy) sendButton.setAttribute('aria-busy', 'true');
    else sendButton.removeAttribute('aria-busy');
    if(!listening && !busy) {
      this.dropWave();
      return;
    }

    if(!this.wave) this.buildWave(listening);
    this.wave.setListening(listening);
    this.wave.setBusy(busy);
    this.syncSendFace();
  }

  /** At rest on the glyph the wave gives way to the button's own glyph, whatever decorates it (AI sparkles, the clock, the check) */
  private syncSendFace() {
    const {wave} = this;
    if(!wave) return;
    const handed = wave.isOnGlyph && !wave.isBusy;
    if(handed === this.handedBack) return;
    this.handedBack = handed;
    const {glyph} = wave;
    this.glyphFade?.cancel();
    this.glyphFade = undefined;
    const level = liteMode.getAnimationLevel();
    if(handed && level) {
      // * the button's own icon fades in over the same time, so the button is never without a glyph
      const fade = this.glyphFade = glyph.animate(FADE_OUT, {
        duration: level > 1 ? SEND_FACE_SWAP : SEND_FACE_REDUCED,
        easing: 'ease-in-out',
        fill: 'forwards'
      });
      const settle = () => {
        if(this.glyphFade !== fade) return;
        this.glyphFade = undefined;
        glyph.style.visibility = 'hidden';
        fade.cancel();
      };
      fade.finished.then(settle, () => {});
    } else {
      glyph.style.visibility = handed ? 'hidden' : '';
    }

    this.toggleSendFace(!handed);
  }

  private buildWave(fresh: boolean) {
    const {sendButton} = this.host;
    this.leaving?.remove();
    this.leaving = undefined;
    const glyph = (['edit', 'schedule'] as const).find((type) => sendButton.classList.contains(type)) ?? 'send';
    const wave = this.wave = new DictationSendWave(createWaveGlyph(glyph));
    sendButton.append(wave.element);
    this.handedBack = false;
    this.toggleSendFace(true);
    wave.onGlyphChange = () => this.syncSendFace();
    wave.show(fresh);
    const level = liteMode.getAnimationLevel();
    if(level) wave.element.animate(FADE_IN, {duration: level > 1 ? SEND_FACE_SWAP : SEND_FACE_REDUCED, easing: 'ease-in-out'});
  }

  private dropWave(now?: boolean) {
    const {wave} = this;
    if(!wave) return;
    this.wave = undefined;
    this.handedBack = false;
    this.glyphFade?.cancel();
    this.glyphFade = undefined;
    wave.onGlyphChange = undefined;
    wave.dispose();
    const {element} = wave;
    if(!now) this.toggleSendFace(false);
    const fading = now ? undefined : wave.fadeOut();
    const remove = () => {
      element.remove();
      if(this.leaving === element) this.leaving = undefined;
    };
    if(!fading) remove();
    else {
      this.leaving = element;
      fading.finished.then(remove, remove);
    }
  }

  public refreshSettings() {
    const {row} = this;
    if(!row) return;
    const wanted = this.actions.hasSettings();
    if(wanted && !this.gear) {
      const gear = this.gear = createDictationSettingsButton(() => this.actions.onSettings(), this.listeners);
      row.prepend(gear);
      animateIslandIn(gear);
    } else if(!wanted && this.gear) {
      const {gear} = this;
      this.gear = undefined;
      const hadFocus = gear.contains(gear.ownerDocument.activeElement);
      gear.remove();
      if(hadFocus) this.actions.onFocusLost();
    }
  }

  public setEnhance(element: HTMLElement | undefined) {
    if(this.enhance === element) return;
    if(this.enhance) void animateIslandOut(this.enhance, ENHANCE_MOTION);
    this.enhance = element;
    if(element && this.row) this.row.append(element);
  }

  public async hide(how?: 'discard') {
    if(!this.phase) return;
    this.phase = undefined;
    const {overlay, bin} = this;
    // Close the pill's menu before checking focus because closing it can return focus to the pill.
    this.release();
    const lostFocus = [overlay, bin].some((element) => element?.contains(element.ownerDocument.activeElement));
    this.unwatchRoom();
    this.busy = false;
    this.updateSendFace();
    const discarded = how === 'discard';
    const level = liteMode.getAnimationLevel();
    const crossfade = discarded && !!level && !!bin?.isConnected && !!this.host.emojiButton?.classList.contains(styles.replaced);
    if(crossfade) {
      const {offsetLeft, offsetTop} = bin;
      Object.assign(bin.style, {position: 'absolute', left: `${offsetLeft}px`, top: `${offsetTop}px`, margin: '0'});
    }

    this.restoreEmoji();
    if(crossfade) {
      this.host.emojiButton.animate(FADE_IN, level > 1 ?
        {duration: EXIT_FADE, easing: EXIT_EASE} :
        {duration: REDUCED_IN, easing: 'ease-out'});
    }

    this.overlay = this.row = this.gear = this.pill = this.stop = this.bin = this.enhance = undefined;
    if(lostFocus) this.actions.onFocusLost();
    const going: Promise<void>[] = [];
    if(bin) going.push(animateIslandOut(bin, discarded ? BIN_EXIT_MOTION : BIN_MOTION));
    if(overlay) {
      const islands = [...overlay.querySelectorAll<HTMLElement>(`.${dictationIslandStyles.island}`)];
      const motion = (island: HTMLElement) => discarded ? ISLAND_EXIT_MOTION : island.classList.contains(styles.stop) ? STOP_MOTION : ISLAND_MOTION;
      going.push(Promise.all(islands.map((island) => animateIslandOut(island, motion(island)))).then(() => overlay.remove()));
    }

    await Promise.all(going);
  }

  /**
   * The send button's own face goes as the wave comes and comes back as it goes, from wherever it is (a turn midway goes
   * back on the same curve): held by animations of their own, over the button's icon swap, so a face it swaps in
   * meanwhile stays hidden too
   */
  private toggleSendFace(hidden: boolean) {
    const level = liteMode.getAnimationLevel();
    let holds = this.sendFaceHolds;
    if(!holds) {
      if(!hidden) return;
      const icons = [...this.host.sendButton.querySelectorAll<HTMLElement>('.animated-button-icon-icon')];
      holds = this.sendFaceHolds = icons.map((icon) => icon.animate(level > 1 ? SEND_FACE_OUT : SEND_FACE_FADE_OUT, {
        duration: level > 1 ? SEND_FACE_SWAP : SEND_FACE_REDUCED,
        easing: 'ease-in-out',
        fill: 'forwards'
      }));
    } else {
      holds.forEach((animation) => {
        animation.playbackRate = hidden ? 1 : -1;
        animation.play();
      });
    }

    if(!level) holds.forEach((animation) => animation.finish());
    if(hidden) return;
    Promise.all(holds.map((animation) => animation.finished)).then(() => {
      if(this.sendFaceHolds !== holds || holds[0]?.playbackRate > 0) return;
      holds.forEach((animation) => animation.cancel());
      this.sendFaceHolds = undefined;
    }, () => {});
  }

  public dispose() {
    this.release();
    this.unwatchRoom();
    this.overlay?.remove();
    this.bin?.remove();
    this.dropWave(true);
    this.leaving?.remove();
    this.leaving = undefined;
    this.sendFaceHolds?.forEach((animation) => animation.cancel());
    this.sendFaceHolds = undefined;
    this.restoreEmoji();
    this.host.sendButton.removeAttribute('aria-busy');
    this.phase = undefined;
    this.busy = false;
    this.overlay = this.row = this.gear = this.pill = this.stop = this.bin = this.enhance = undefined;
  }

  private release() {
    this.detachMenu?.();
    this.detachMenu = undefined;
    this.listeners?.removeAll();
    this.listeners = undefined;
  }

  private build() {
    const {field} = this.host;
    const listenerSetter = this.listeners = new ListenerSetter();
    const overlay = this.overlay = document.createElement('div');
    overlay.className = styles.overlay;
    const row = this.row = document.createElement('div');
    row.className = styles.row;
    overlay.append(row);

    const pill = this.pill = new DictationLanguagePill(listenerSetter);
    this.detachMenu = this.actions.attachLanguageMenu(pill.element);

    row.append(pill.element);
    if(this.enhance) row.append(this.enhance);
    this.refreshSettings();
    field.append(overlay);
    animateIslandIn(pill.element);
    this.placeStop();
    this.watchRoom(overlay);
  }

  private watchRoom(overlay: HTMLElement) {
    this.watchFit(overlay);
    if(typeof(IntersectionObserver) === 'undefined') return;
    // Keep the observed band's position fixed relative to the field so moving the controls cannot change the measured room.
    const room = document.createElement('div');
    room.className = styles.room;
    room.setAttribute('aria-hidden', 'true');
    overlay.append(room);
    const observer = this.roomObserver = createAppWindowIntersectionObserver(([entry]) => {
      if(this.overlay !== overlay || !entry) return;
      this.inside = entry.intersectionRatio < ROOM_VISIBLE;
      this.place();
    }, {threshold: [ROOM_VISIBLE]});
    observer.observe(room);
  }

  private watchFit(overlay: HTMLElement) {
    if(typeof(ResizeObserver) === 'undefined') return;
    const slot = document.createElement('div');
    slot.className = styles.slot;
    slot.setAttribute('aria-hidden', 'true');
    overlay.append(slot);
    const widths = new Map<Element, number>();
    const onResize = (entry: ResizeObserverEntry) => {
      if(this.overlay !== overlay) return;
      widths.set(entry.target, entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width);
      const row = widths.get(this.row), free = widths.get(slot);
      this.fits = row !== undefined && free !== undefined && row <= free;
      this.place();
    };
    const unwatch = [observeResize(slot, onResize), observeResize(this.row, onResize)];
    this.unwatchFit = () => unwatch.forEach((callback) => callback());
  }

  private place() {
    const {overlay} = this;
    if(!overlay) return;
    overlay.classList.toggle(styles.inside, this.inside);
    overlay.classList.toggle(styles.fits, this.fits);
    this.host.field.classList.toggle(styles.reserveRoom, this.inside && !this.fits);
  }

  private unwatchRoom() {
    this.roomObserver?.disconnect();
    this.roomObserver = undefined;
    this.unwatchFit?.();
    this.unwatchFit = undefined;
    this.inside = this.fits = false;
    this.host.field.classList.remove(styles.reserveRoom);
  }

  private placeStop() {
    const {field, sendButton} = this.host;
    const overlay = this.overlay;
    let inset: number;
    void sequentialDom.measure(() => {
      if(this.overlay !== overlay) return;
      const fieldRect = field.getBoundingClientRect();
      const sendRect = sendButton.getBoundingClientRect();
      if(!sendRect.width) return;
      const rtl = getComputedStyle(field).direction === 'rtl';
      const center = sendRect.left + sendRect.width / 2;
      inset = rtl ? center - fieldRect.left : fieldRect.right - center;
    });
    void sequentialDom.mutate(() => {
      if(this.overlay !== overlay || inset === undefined) return;
      overlay.style.setProperty('--dictation-stop-inset', `${inset.toFixed(1)}px`);
    });
  }

  private toggleStop(shown: boolean) {
    if(!!this.stop === shown || !this.overlay) return;
    if(!shown) {
      const {stop} = this;
      this.stop = undefined;
      if(stop.contains(stop.ownerDocument.activeElement)) this.actions.onFocusLost();
      void animateIslandOut(stop, STOP_MOTION);
      return;
    }

    const stop = this.stop = createDictationIsland(styles.stop, {ariaLabel: 'Dictation.Stop', listenerSetter: this.listeners});
    attachClickEvent(stop, () => this.actions.onStop(), {listenerSetter: this.listeners});
    this.overlay.append(stop);
    animateIslandIn(stop, STOP_MOTION);
  }

  private toggleBin(shown: boolean) {
    if(!!this.bin === shown) return;
    const {emojiButton, sendButton} = this.host;
    const {listeners: listenerSetter} = this;
    if(!shown) {
      const {bin} = this;
      this.bin = undefined;
      if(bin.contains(bin.ownerDocument.activeElement)) this.actions.onFocusLost();
      this.restoreEmoji();
      void animateIslandOut(bin, BIN_MOTION);
      return;
    }

    const bin = this.bin = createDictationButton(styles.bin, {icon: 'delete', ariaLabel: 'Delete', listenerSetter, ripple: true});
    attachClickEvent(bin, () => this.actions.onDiscard(), {listenerSetter});
    if(emojiButton?.parentElement) {
      emojiButton.before(bin);
      emojiButton.classList.add(styles.replaced);
    } else {
      (sendButton.parentElement ?? sendButton).before(bin);
    }

    animateIslandIn(bin, BIN_MOTION);
  }

  private restoreEmoji() {
    this.host.emojiButton?.classList.remove(styles.replaced);
  }
}
