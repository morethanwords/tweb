/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {DictationWrite} from '@components/chat/dictation/dictationWriter';
import DictationGlow from '@components/chat/dictation/dictationGlow';
import DictationTextEffect from '@components/chat/dictation/dictationTextEffect';
import {createTextLayer, drawPiece, measureTextRangeLines, textRevealStyles} from '@components/chat/textReveal';
import {observeResize} from '@components/resizeObserver';
import {getChatInputTextViewport} from '@components/chat/inputEditor/selectionVisibility';
import getVerticalVisibilityAdjustment from '@helpers/dom/getVerticalVisibilityAdjustment';
import {onAppWindowChange} from '@helpers/appWindow';
import liteMode from '@helpers/liteMode';
import {FADE_OUT_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import {EXIT_EASE, EXIT_FADE, REDUCED_OUT} from '@components/chat/dictation/exitTiming';

export type DictationEffectOptions = {
  field: HTMLElement,
  textBox: HTMLElement,
  input: HTMLElement,
  holdHeight: (hold: boolean) => void,
  onEnd?: () => void
};

/**
 * Anything that moves the text under the words coming in but a scroll (another width, the field moving between
 * windows; the person's own changes, which its owner watches for and `settle`s) puts every word in place at once; a
 * scroll moves them along.
 */
export default class DictationEffect {
  private glow: DictationGlow;
  private text: DictationTextEffect;
  private written: DictationWrite;
  private reader: (start: number, end: number) => Range[];
  private active = false;
  private held = false;
  private unlisten: () => void;
  private level: number;

  constructor(private options: DictationEffectOptions) {}

  public get isRunning() {
    return !!this.unlisten;
  }

  public start() {
    if(this.active) return;
    this.active = true;
    this.text?.cancel();
    this.written = undefined;
    this.listen();
    this.ensureText();
    if(!liteMode.getAnimationLevel()) return;
    this.hold(true);
    this.glow?.dispose();
    this.glow = new DictationGlow(this.options.field, {shape: 'composer'});
    this.glow.start();
    if(this.level !== undefined) this.glow.setLevel(this.level);
  }

  public write(write: DictationWrite) {
    if(!this.unlisten) return;
    this.written = write;
    this.reader = undefined;
    const volatile = write.volatile ?? 0;
    this.ensureText().update(write.after, {volatileFrom: write.after.length - volatile});
  }

  public setLevel(level: number | undefined) {
    if(this.level === level) return;
    this.level = level;
    this.glow?.setLevel(level);
  }

  public settle() {
    this.text?.cancel();
    this.endIfOver();
  }

  public fade() {
    this.active = false;
    this.text?.sweep();
    const {glow} = this;
    if(!glow) {
      this.endIfOver();
      return;
    }

    void glow.stop().then(() => {
      if(this.glow !== glow) return;
      this.glow = undefined;
      this.endIfOver();
    });
  }

  /**
   * The words in `ranges` are about to be taken out at once (the bin): their copies, drawn where they stand, fade out
   * over the field (Android's exit) — at the full level as the islands do, quicker at the reduced one; with animations
   * off nothing is drawn. Read now, before they go: once, on a press.
   */
  public fadeOutWords(ranges: Range[]) {
    const level = liteMode.getAnimationLevel();
    if(!level || !ranges.length) return;
    const {textBox, input} = this.options;
    const pieces = measureTextRangeLines(ranges, textBox, input.getBoundingClientRect());
    if(!pieces.length) return;
    const layer = createTextLayer(textBox);
    layer.append(...pieces.map((piece) => drawPiece(piece, piece.text, textRevealStyles.piece, true)));
    const animation = layer.animate(FADE_OUT_KEYFRAMES, level > 1 ?
      {duration: EXIT_FADE, easing: EXIT_EASE, fill: 'forwards'} :
      {duration: REDUCED_OUT, easing: 'ease-in', fill: 'forwards'});
    void animation.finished.catch(() => {}).then(() => layer.remove());
  }

  public dispose() {
    this.active = false;
    this.glow?.dispose();
    this.glow = undefined;
    this.end();
  }

  private ensureText() {
    const {textBox, input, field} = this.options;
    return this.text ??= new DictationTextEffect({
      root: textBox,
      scrollContainer: input,
      field,
      getTextRanges: (start, end) => {
        const write = this.written;
        if(!write) return [];
        return (this.reader ??= write.editor.getDocumentTextRangeReader(write.from, write.to))(start, end);
      },
      getScrollTarget: () => this.written ? getCaretScroll(input, this.written.editor, input.scrollTop) : input.scrollTop
    }, {onIdle: () => this.endIfOver()});
  }

  private hold(hold: boolean) {
    if(this.held === hold) return;
    this.held = hold;
    this.options.holdHeight(hold);
  }

  // * what moves the text under the words coming in: another width, another window; a jump past a screen at once (not
  // * the field following the words) leaves nothing of them to follow
  private listen() {
    if(this.unlisten) return;
    const {input} = this.options;
    let width: number;
    // * the Stop's controls going and Enhance coming change the field's width right as the sweep is to cross it: the
    // * sweep goes on, on the text as it lies then
    const unobserve = observeResize(input, (entry) => {
      const next = entry.contentRect.width;
      if(width !== undefined && next !== width) {
        this.text?.relayout();
        this.endIfOver();
      }
      width = next;
    });
    let lastScroll = input.scrollTop;
    const onScroll = () => {
      const {scrollTop} = input;
      if(Math.abs(scrollTop - lastScroll) > input.clientHeight) this.settle();
      lastScroll = scrollTop;
    };
    const unwatchWindow = onAppWindowChange(() => this.settle());
    input.addEventListener('scroll', onScroll, {passive: true});
    this.unlisten = () => {
      unobserve();
      unwatchWindow();
      input.removeEventListener('scroll', onScroll);
    };
  }

  private endIfOver() {
    if(!this.active && !this.glow && !this.text?.isBusy) this.end();
  }

  private end() {
    const wasRunning = !!this.unlisten;
    this.unlisten?.();
    this.unlisten = undefined;
    if(wasRunning) this.options.onEnd?.();
    this.hold(false);
    const {text} = this;
    this.text = undefined;
    this.written = this.reader = undefined;
    text?.dispose();
  }
}

function getCaretScroll(input: HTMLElement, editor: DictationWrite['editor'], scrollTop: number) {
  const max = input.scrollHeight - input.clientHeight;
  const caret = max > 0 && editor.getCaretCoords();
  const viewport = caret && getChatInputTextViewport(input);
  if(!viewport) return scrollTop;
  return Math.max(0, Math.min(max, scrollTop + getVerticalVisibilityAdjustment(caret, viewport)));
}
