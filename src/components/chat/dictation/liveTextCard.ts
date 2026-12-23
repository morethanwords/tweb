/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import setAriaDisabled from '@helpers/dom/setAriaDisabled';
import type {ModelDownloadProgress} from '@lib/dictation/transcriptionTypes';
import styles from '@components/chat/dictation/liveTextCard.module.scss';
import DictationTextEffect from '@components/chat/dictation/dictationTextEffect';
import DictationGlow from '@components/chat/dictation/dictationGlow';
import {getDictationUnit} from '@components/chat/dictation/dictationPalette';
import LiveTextSend from '@components/chat/dictation/liveTextSend';
import {playLiveDrop, simulateLiveDrop} from '@components/chat/dictation/liveTextDrop';
import {getListeningText} from '@components/chat/dictation/modelDownloadText';
import {getLiveTextLanguageButtons} from '@components/chat/dictation/liveTextLanguage';
import {
  attachDictationLanguageMenu,
  createDictationSettingsButton,
  DictationLanguagePill
} from '@components/chat/dictation/languagePill';
import Modes from '@config/modes';
import {animateIslandIn, animateIslandOut, cancelIslandOut, ENHANCE_MOTION, ISLAND_MOTION} from '@components/chat/dictation/exitTiming';
import {CROSS_FADE_KEYFRAMES, FADE_OUT_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import {hasMouseMovedSinceDown, isKeyboardClick} from '@helpers/dom/clickEvent';
import buttonKeyDown from '@helpers/solid/buttonKeyDown';
import {getFocusableElements} from '@helpers/dom/focusTrap';
import {fadeOutAndRemove} from '@helpers/dom/fadeOutFromCurrent';
import liteMode from '@helpers/liteMode';
import contextMenuController from '@helpers/contextMenuController';
import {createAppWindowFrameScheduler, onAppWindowChange, setAppWindowTimeout} from '@helpers/appWindow';
import I18n from '@lib/langPack';

const RISE = 200;
const LEAVE = 150;
const REVEAL_FADE = 240;
const REVEAL_SCALE = 400;
const REVEAL_UNBLUR = 320;
const REVEAL_BLUR = 6;
// * iOS's `animateOut`: what it holds fades in 200 ms, the card sinks 8 pt and shrinks to .94 in 300 ms
const OUT_FADE = 200;
const OUT_MOVE = 300;
const BLINK: Keyframe[] = [
  {opacity: 1, offset: 0},
  {opacity: 1, offset: .42},
  {opacity: 0, offset: .5},
  {opacity: 0, offset: .92},
  {opacity: 1, offset: 1}
];
const BLINK_HOLD = 500;
const EDIT_TAP_SLOP = 4;
const EDIT_TAP_SLOP_TOUCH = 10;


export type LiveTextCardOptions = {
  onSend: () => void,
  onEdit: () => void,
  onSettings: () => void,
  onPickLanguage: (lang: string) => void,
  onAutoDetect: () => void,
  getFocusFallbacks?: () => HTMLElement[]
};

let idCounter = 0;

export default class LiveTextCard {
  public readonly element: HTMLElement;
  private field: HTMLElement;
  private bar: HTMLElement;
  private settingsButton: HTMLElement;
  private pill: DictationLanguagePill;
  private detachMenu: ReturnType<typeof attachDictationLanguageMenu>;
  private enhanceSlot: HTMLElement;
  private enhanceHidden = true;
  private scroller: HTMLElement;
  private status: HTMLElement;
  private busyStatus: HTMLElement;
  private textElement: HTMLElement;
  private textNode: Text;
  private caret: HTMLElement;
  private send: LiveTextSend;
  private effect: DictationTextEffect;
  private glow: DictationGlow;
  private fadingGlow: DictationGlow;
  private stableLength = 0;
  private lit = false;
  private busy = false;
  private removed = false;
  private opened = false;
  private risen = false;
  private rise: {animations: Animation[], cancelTimer: () => void, offWindow: () => void, drop?: HTMLElement};
  // * a point of iOS's, in px (read once)
  private pt: number;

  constructor(private options: LiveTextCardOptions) {
    const element = this.element = document.createElement('div');
    element.className = styles.card;
    element.setAttribute('role', 'group');
    element.setAttribute('aria-label', I18n.format('Dictation.LiveText', true));

    const bar = this.bar = document.createElement('div');
    bar.className = styles.bar;
    this.settingsButton = createDictationSettingsButton(() => {
      if(!this.removed) this.options.onSettings();
    });
    this.pill = new DictationLanguagePill();
    this.detachMenu = attachDictationLanguageMenu(this.pill.element, {
      getButtons: () => getLiveTextLanguageButtons({
        onPick: (lang) => !this.removed && this.options.onPickLanguage(lang),
        onAutoDetect: () => !this.removed && this.options.onAutoDetect()
      })
    });
    this.enhanceSlot = document.createElement('div');
    this.enhanceSlot.className = styles.enhance;
    this.enhanceSlot.hidden = true;
    bar.append(this.settingsButton, this.pill.element, this.enhanceSlot);

    const field = this.field = document.createElement('div');
    field.className = styles.field;
    const scroller = this.scroller = document.createElement('div');
    scroller.className = `${styles.scroller} no-scrollbar`;
    this.textElement = document.createElement('span');
    this.textElement.id = `live-text-${++idCounter}`;
    this.textElement.dir = 'auto';
    this.textNode = document.createTextNode('');
    this.caret = document.createElement('span');
    this.caret.className = styles.caret;
    this.caret.setAttribute('aria-hidden', 'true');
    this.textElement.append(this.textNode, this.caret);
    this.status = document.createElement('span');
    this.status.id = `live-text-status-${idCounter}`;
    this.status.className = styles.status;
    scroller.append(this.textElement, this.status);
    scroller.addEventListener('scroll', () => this.updateFade(), {passive: true});
    // * a tap on the text takes it to the composer (not the end of a selection made in it)
    if(Modes.a11y) {
      scroller.setAttribute('role', 'button');
      scroller.tabIndex = 0;
      scroller.setAttribute('aria-label', I18n.format('Edit', true));
    }
    this.updateStatusShown();

    // * where the pointer went down: a drag over the text is a selection's even when no selection is left of it (new
    // * words replace the text under it) and it ends on the span it started on
    let pressedAt: {x: number, y: number, slop: number};
    scroller.addEventListener('pointerdown', (e) => {
      pressedAt = {x: e.clientX, y: e.clientY, slop: e.pointerType === 'mouse' ? EDIT_TAP_SLOP : EDIT_TAP_SLOP_TOUCH};
    }, {passive: true});
    // * on the completed click, never the press (`attachClickEvent` takes a touch-capable device's mousedown): a drag
    // * that selects in the text starts with a press that must not take the text away
    scroller.addEventListener('click', (e) => {
      const pressed = pressedAt;
      pressedAt = undefined;
      if(this.removed || !this.textNode.data.trim()) return;
      // * a pointer's press that ends a selection in the text is that selection's; Enter or Space on the focused Edit
      // * (the a11y layer's) is the person's word whatever is selected
      if(!isKeyboardClick(e)) {
        const selection = scroller.ownerDocument.getSelection();
        if((selection && !selection.isCollapsed) || hasMouseMovedSinceDown(e)) return;
        if(pressed && Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > pressed.slop) return;
      }

      this.options.onEdit();
    });
    // * the a11y layer's Edit is no native button: Enter and Space click it
    if(Modes.a11y) scroller.addEventListener('keydown', (e) => buttonKeyDown(e));

    this.send = new LiveTextSend(() => {
      if(!this.removed) this.options.onSend();
    });
    field.append(scroller, this.send.element);

    this.busyStatus = document.createElement('span');
    this.busyStatus.className = 'sr-only';
    this.busyStatus.setAttribute('role', 'status');
    element.append(bar, field, this.busyStatus);

    this.effect = new DictationTextEffect({
      root: scroller,
      scrollContainer: scroller,
      field,
      getTextRanges: (start, end) => {
        const {textNode} = this;
        const range = textNode.ownerDocument.createRange();
        range.setStart(textNode, Math.min(start, textNode.length));
        range.setEnd(textNode, Math.min(end, textNode.length));
        return [range];
      },
      getScrollTarget: () => Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    });
    this.setStatus();
    this.updateControls();
  }

  public mount(container: HTMLElement) {
    container.prepend(this.element);
    const level = liteMode.getAnimationLevel();
    if(level < 2 || typeof(this.element.animate) !== 'function') {
      if(level) this.element.animate(CROSS_FADE_KEYFRAMES, {duration: RISE, easing: 'ease-out'});
      this.reveal(level, 0);
      this.landed();
      return;
    }

    this.element.classList.add(styles.rising, styles.unopened);
    if(Modes.a11y) this.element.setAttribute('inert', '');
    // * measured and drawn in a frame of the window the app is in: a Document PiP window draws while the tab under it is
    // * hidden (and the card, its Send with it, would never come up there)
    const frame = createAppWindowFrameScheduler(() => {
      frame.cancel();
      if(this.removed) return;
      const {width, height} = this.field.getBoundingClientRect();
      this.element.classList.remove(styles.unopened);
      if(!width || !height) {
        this.reveal(level, 0);
        this.landed();
        return;
      }

      const pt = this.pt = getDictationUnit(this.field, height);
      const path = simulateLiveDrop({width, height, gap: 8 * pt, pt, maxRadius: height / 2});
      const drop = document.createElement('div');
      drop.className = styles.drop;
      this.element.prepend(drop);
      const {animations, finished} = playLiveDrop(drop, path, this.field, width, height);
      const openAt = path.openAt * 1000;
      this.rise = {
        animations,
        drop,
        cancelTimer: setAppWindowTimeout(() => this.open(), openAt),
        // * the app going to another window (out of a closing Document PiP, whose timers and animations stop with it):
        // * the drop lands at once, rather than waiting there for an end that never comes
        offWindow: onAppWindowChange(() => !this.removed && this.landed())
      };
      this.reveal(level, openAt);
      void finished.then((done) => {
        if(!done || this.removed) return;
        this.landed();
      });
    });
    frame();
  }

  /** `download`: the packs still coming, said in the text's place; else "Listening…" */
  public setStatus(download?: ModelDownloadProgress) {
    this.status.replaceChildren(getListeningText(download));
    this.updateStatusShown();
  }

  /**
   * What it says stands in the text's place while there is none: with the a11y layer, Edit is described by whichever
   * of the two shows (a hidden status referenced would still be read).
   */
  private updateStatusShown() {
    const hidden = this.status.hidden = !!this.textNode.data || !this.status.firstChild;
    if(Modes.a11y) this.scroller.setAttribute('aria-describedby', (hidden ? this.textElement : this.status).id);
  }

  public setLanguage(lang: string | undefined) {
    this.pill.setLanguage(lang);
  }

  public setText(text: string, stableLength = text.length) {
    if(this.removed) return;
    const wasStable = this.stableLength;
    this.stableLength = Math.min(stableLength, text.length);
    if(text === this.textNode.data) {
      if(this.stableLength !== wasStable) this.effect.update(text, {volatileFrom: this.stableLength});
      this.updateControls();
      return;
    }

    const grew = text.length > this.textNode.data.length;
    this.textNode.data = text;
    this.updateStatusShown();
    this.effect.update(text, {volatileFrom: this.stableLength});
    if(grew) this.blink(BLINK_HOLD);
    this.updateControls();
  }

  public setLit(lit: boolean) {
    if(this.removed) return;
    if(this.lit && !lit) this.effect.sweep();
    this.lit = lit;
    const {element: pill} = this.pill;
    const back = lit && pill.hidden;
    if(!lit) {
      contextMenuController.closeIfOpenedFrom(pill);
      this.detachMenu.close();
      this.moveFocusFrom(pill, [this.settingsButton, this.scroller, ...this.getFocusFallbacks()]);
    }
    pill.hidden = !lit;
    if(back && this.opened) animateIslandIn(pill, ISLAND_MOTION, {fade: true});
    this.send.setListening(lit);
    this.element.classList.toggle(styles.listening, lit);
    this.blink(0);
    this.updateLight();
  }

  public setLevel(level: number) {
    if(this.removed) return;
    this.send.setLevel(level);
    if(this.lit) this.glow?.setLevel(level);
  }

  public setEnhance(control: HTMLElement | undefined, shown: boolean) {
    if(this.removed) return;
    const slot = this.enhanceSlot;
    if(control && control.parentElement !== slot) slot.replaceChildren(control);
    const hidden = !shown || !slot.firstChild;
    if(hidden === this.enhanceHidden) return;
    this.enhanceHidden = hidden;
    if(hidden) {
      contextMenuController.closeIfOpenedFrom(slot);
      this.moveFocusFrom(slot, [this.pill.element, this.settingsButton, this.scroller, ...this.getFocusFallbacks()]);
      void animateIslandOut(slot, ENHANCE_MOTION, () => slot.hidden = true);
      return;
    }

    cancelIslandOut(slot);
    const wasHidden = slot.hidden;
    slot.hidden = false;
    if(wasHidden && !control) animateIslandIn(slot, ENHANCE_MOTION, {delay: 0, fade: true});
  }

  public setBusy(busy: boolean, label?: string) {
    if(this.removed) return;
    this.busy = busy;
    this.busyStatus.textContent = busy && label ? label : '';
    if(busy) this.scroller.setAttribute('aria-busy', 'true');
    else this.scroller.removeAttribute('aria-busy');
    this.updateLight();
    this.glow?.setProcessing(busy);
  }

  private getFocusFallbacks() {
    return this.options.getFocusFallbacks?.() ?? [];
  }

  private moveFocusFrom(from: HTMLElement, targets: HTMLElement[]) {
    const doc = from.ownerDocument;
    if(!Modes.a11y || !from.contains(doc.activeElement)) return;
    const target = targets.find((control) =>
      control.ownerDocument === doc && control.parentElement && getFocusableElements(control.parentElement).includes(control)
    );
    target?.focus({preventScroll: true});
  }

  private handFocusOver() {
    this.moveFocusFrom(this.element, this.getFocusFallbacks());
  }

  public remove(immediate?: boolean) {
    if(this.removed) return;
    this.removed = true;
    // Close the menus while the card can still receive their restored focus, then hand focus to the recording controls.
    contextMenuController.closeIfOpenedFrom(this.pill.element);
    contextMenuController.closeIfOpenedFrom(this.enhanceSlot);
    this.handFocusOver();
    this.element.setAttribute('inert', '');
    this.stopRise();
    this.effect.dispose();
    for(const glow of [this.glow, this.fadingGlow]) glow?.dispose();
    this.glow = this.fadingGlow = undefined;
    this.send.dispose();
    this.caret.getAnimations?.().forEach((animation) => animation.cancel());
    this.detachMenu();
    const level = liteMode.getAnimationLevel();
    const {element} = this;
    if(immediate || !level || !element.isConnected) {
      element.remove();
      return;
    }

    if(level < 2) {
      void fadeOutAndRemove(element, LEAVE);
      return;
    }

    element.animate(FADE_OUT_KEYFRAMES, {duration: OUT_FADE, easing: 'ease-in-out', fill: 'forwards'});
    const sink = element.animate([
      {transform: 'none'},
      {transform: `translateY(${(8 * this.getPt()).toFixed(2)}px) scale(.94)`}
    ], {duration: OUT_MOVE, easing: 'ease-in-out', fill: 'forwards'});
    sink.finished.then(() => element.remove(), () => element.remove());
  }

  private reveal(level: number, delay: number) {
    const animations: Animation[] = [];
    if(level > 1) {
      const timing = {delay, fill: 'backwards' as FillMode};
      animations.push(
        this.scroller.animate(CROSS_FADE_KEYFRAMES, {...timing, duration: REVEAL_FADE, easing: 'ease-out'}),
        this.scroller.animate([{transform: 'scale(.92)'}, {transform: 'none'}], {...timing, duration: REVEAL_SCALE, easing: 'ease-in-out'}),
        this.scroller.animate([{filter: `blur(${(REVEAL_BLUR * this.getPt()).toFixed(2)}px)`}, {filter: 'none'}], {...timing, duration: REVEAL_UNBLUR, easing: 'ease-out'})
      );
    }

    animations.push(...[this.settingsButton, this.pill.element].map((island) => animateIslandIn(island, ISLAND_MOTION, {delay})).filter(Boolean));
    if(this.rise) this.rise.animations.push(...animations);
    if(!delay) this.open();
  }

  private open() {
    this.opened = true;
    if(!this.removed) this.element.removeAttribute('inert');
    this.updateLight();
  }

  private landed() {
    this.element.classList.remove(styles.rising);
    this.stopRise(false);

    this.risen = true;
    this.open();
    this.updateControls();
  }

  private stopRise(all = true) {
    const {rise} = this;
    if(!rise) return;
    this.rise = undefined;
    rise.cancelTimer();
    rise.offWindow();
    rise.animations.slice(0, all ? undefined : 2).forEach((animation) => animation.cancel());
    rise.drop?.remove();
  }

  private updateLight() {
    if(this.removed) return;
    if(!this.lit && !this.busy) {
      const {glow} = this;
      if(!glow) return;
      this.glow = undefined;
      this.fadingGlow = glow;
      void glow.stop().then(() => {
        if(this.fadingGlow === glow) this.fadingGlow = undefined;
      });
      return;
    }

    if(!this.opened || this.glow) return;
    this.glow = new DictationGlow(this.field, {shape: 'card'});
    this.glow.start();
    if(this.busy) this.glow.setProcessing(true);
  }

  private updateControls() {
    const empty = !this.textNode.data.trim();
    const shown = this.risen && !empty && !this.removed;
    if(!shown && this.send.isShown) this.moveFocusFrom(this.send.element, [this.scroller, ...this.getFocusFallbacks()]);

    this.send.setShown(shown);
    if(!Modes.a11y) return;
    setAriaDisabled(this.scroller, empty);
  }

  private getPt() {
    return this.pt ??= getDictationUnit(this.field, this.field.getBoundingClientRect().height);
  }

  private blink(delay: number) {
    const {caret} = this;
    if(typeof(caret.getAnimations) === 'function') caret.getAnimations().forEach((animation) => animation.cancel());
    if(!this.lit || liteMode.getAnimationLevel() < 1 || typeof(caret.animate) !== 'function') return;
    caret.animate(BLINK, {duration: 1000, delay, iterations: Infinity, easing: 'linear'});
  }

  private updateFade() {
    this.scroller.classList.toggle(styles.faded, this.scroller.scrollTop > 0);
  }
}
