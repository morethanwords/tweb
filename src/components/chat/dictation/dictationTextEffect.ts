/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import {
  createTextLayer,
  DICTATION_WORD,
  getRevealLength,
  measureLetters,
  measureTextRangeLines,
  measureTextRanges,
  revealPiece,
  textRevealStyles,
  type MeasuredPiece,
  type RevealPiece,
  type TextStyle
} from '@components/chat/textReveal';
import {drawSheenBand, makeLettersFill, STOP_SWEEP} from '@components/chat/composerLight';
import {getDictationPalette, getDictationUnit, readDictationAccent, rgbString, type DictationPalette} from '@components/chat/dictation/dictationPalette';
import {createTextMask, type TextMask} from '@helpers/dom/textHighlight';
import removeWithAnimations from '@helpers/dom/removeWithAnimations';
import getCommonPrefixLength from '@helpers/string/commonPrefixLength';
import {isBidirectional} from '@helpers/string/isRTL';
import {splitWords} from '@lib/dictation/dictationWords';
import liteMode from '@helpers/liteMode';
import {FADE_OUT_KEYFRAMES} from '@helpers/dom/crossfadeContent';
import {createAppWindowFrameScheduler, setAppWindowTimeout} from '@helpers/appWindow';

const STRAY_ALPHA = .85;
// * a burst comes in within three quarters of a second, a word at most this far after the one before
const STAGGER = 60;
const BURST = 750;
// * the stop sweep starts 50 ms after the stop; once it has crossed, its light cools away over .7 s
const SWEEP_DELAY = 50;
const SWEEP_FADE = 700;
// * at most this many words in flight at once (those seen, of every batch): the oldest are just there past that
export const DICTATION_MAX_WORDS = 64;

const SEPARATOR = /\s/;
/**
 * `getTextRanges` gives the dictated text from `start` to `end` (offsets into the text given to `update`) as the surface
 * lays it out now: one range per text node it spans. `scrollContainer`'s rect is the view: only the words seen in it are
 * drawn coming in. `getScrollTarget` is read in a measure and the effect scrolls to it in the same frame (the card: its
 * bottom; the composer: its caret). `field` is what the stop sweep crosses (default: `root`).
 */
export type DictationTextSurface = {
  root: HTMLElement,
  getTextRanges: (start: number, end: number) => Range[],
  scrollContainer?: HTMLElement,
  getScrollTarget?: () => number,
  field?: HTMLElement
};

type Word = {
  start: number,
  end: number,
  ranges: Range[],
  group?: HTMLElement,
  timers: number[],
  shown?: boolean
};

type MeasuredWord = {word: Word, pieces: RevealPiece[]};

type Batch = {
  level: number,
  fresh: MeasuredWord[],
  scrollTop: number,
  scrollTo: number,
  palette: DictationPalette
};

type SweepMeasure = {
  pieces: MeasuredPiece[],
  width: number,
  height: number,
  offset: number,
  unit: number,
  rtl: boolean,
  palette: DictationPalette,
  scrollTop: number
};

export function getRewindPoint(previous: string, next: string) {
  const prefix = getCommonPrefixLength(previous, next);
  if(prefix >= next.length || SEPARATOR.test(next[prefix])) return prefix;
  let runStart = prefix, runEnd = prefix;
  while(runStart > 0 && !SEPARATOR.test(next[runStart - 1])) --runStart;
  if(runStart === prefix) return prefix;
  while(runEnd < next.length && !SEPARATOR.test(next[runEnd])) ++runEnd;
  const word = splitWords(next.slice(0, runEnd), runStart).find(({end}) => end > prefix);
  return word ? Math.min(word.start, prefix) : runStart;
}

export function getDictationStagger(count: number) {
  return count > 1 ? Math.min(STAGGER, BURST / count) : 0;
}

export function getVolatileWord(text: string, volatileFrom: number) {
  if(volatileFrom >= text.length) return;
  const words = splitWords(text, Math.max(0, volatileFrom));
  return words[words.length - 1];
}

/**
 * `update` takes the dictated text as it is now, already written into the surface: the words from the first changed one
 * on come in again; only the last word of the tail starting at `volatileFrom` is dimmed. `sweep` is the full level's
 * only. `relayout` (another width) puts every word in place at once and restarts a sweep that was asked for or crossing.
 */
export default class DictationTextEffect {
  private text = '';
  private words: Word[] = [];
  private pending: Word[] = [];
  private volatileWord: {start: number, end: number};
  private layer: HTMLElement;
  private probe: HTMLElement;
  private hidden: TextMask;
  private volatileMask: TextMask;
  private canHide: boolean;
  private scheduled = false;
  private generation = 0;
  private sweepElement: HTMLElement;
  private cancelSweepTimer: () => void;
  private sweepScheduled = false;
  private sweepFrameFor: number;
  /**
   * The frames the effect reads and draws in: of the window the app is in (a Document PiP window draws while the tab
   * under it is hidden, and the tab draws nothing), asked again of the new one when the app moves
   */
  private frame = createAppWindowFrameScheduler(() => this.onFrame());
  private disposed = false;
  private baseScroll: number;
  private unlisten: () => void;

  constructor(private surface: DictationTextSurface, private options: {onIdle?: () => void} = {}) {
    this.layer = createTextLayer(surface.root);
    this.probe = document.createElement('span');
    this.probe.className = textRevealStyles.probe;
    this.layer.append(this.probe);
    this.listen();
  }

  public get isBusy() {
    return !!(this.words.length || this.pending.length || this.sweepElement || this.sweepScheduled || this.scheduled);
  }

  public update(next: string, options: {volatileFrom?: number} = {}) {
    if(this.disposed) return;
    const previous = this.text;
    const rewind = getRewindPoint(previous, next);
    const grew = next.length > rewind;
    const cut = grew ? rewind : next.length;
    // * in a text of both directions a change may reorder the run before it (a Hebrew word said on in an English draft
    // * moves the Hebrew word before it): a word drawn where it stood may stand elsewhere now, so every one in flight
    // * settles at once, its glyphs back; the new words are measured where they are
    const reorders = next !== previous && (isBidirectional(next) || isBidirectional(previous));
    this.words = this.words.filter((word) => {
      if(!reorders && word.end <= cut) return true;
      this.removeWord(word);
      return false;
    });
    this.pending = this.pending.filter((word) => word.end <= cut);
    this.text = next;
    // Refresh even unchanged words' ranges because the editor may have replaced their text nodes.
    for(const word of [...this.words, ...this.pending]) word.ranges = this.surface.getTextRanges(word.start, word.end);
    if(grew && liteMode.getAnimationLevel() && (this.canHide ??= !!(this.hidden = createTextMask()))) {
      for(const {start, end} of splitWords(next, rewind)) {
        this.pending.push({start, end, ranges: this.surface.getTextRanges(start, end), timers: []});
      }
    }

    this.volatileWord = getVolatileWord(next, options.volatileFrom ?? next.length);
    this.updateMasks();
    this.schedule();
  }

  public sweep() {
    if(this.disposed || !this.text.trim() || liteMode.getAnimationLevel() < 2) return;
    this.removeSweep();
    this.sweepScheduled = true;
    const generation = this.generation;
    this.cancelSweepTimer = setAppWindowTimeout(() => {
      this.cancelSweepTimer = undefined;
      this.sweepFrameFor = generation;
      this.frame();
    }, SWEEP_DELAY);
  }

  public relayout() {
    const sweeping = this.sweepScheduled || !!this.sweepElement;
    this.cancel();
    if(sweeping) this.sweep();
  }

  public cancel() {
    ++this.generation;
    this.words.forEach(this.removeWord);
    this.words = [];
    this.pending = [];
    this.removeSweep();
    this.updateMasks();
    this.checkIdle();
  }

  public dispose() {
    if(this.disposed) return;
    this.disposed = true;
    this.cancel();
    this.frame.cancel();
    this.unlisten?.();
    this.hidden?.dispose();
    this.volatileMask?.dispose();
    this.hidden = this.volatileMask = undefined;
    this.layer.remove();
  }

  private schedule() {
    if(this.scheduled) return;
    this.scheduled = true;
    this.frame();
  }

  private onFrame() {
    const measureBatch = this.scheduled;
    const sweepFor = this.sweepFrameFor;
    this.scheduled = false;
    this.sweepFrameFor = undefined;
    if(this.disposed) return;
    const batch = measureBatch ? this.measure() : undefined;
    const sweep = sweepFor === this.generation ? this.measureSweep() : undefined;
    if(batch) this.draw(batch);
    if(sweepFor !== undefined) {
      this.sweepScheduled = false;
      if(sweep && sweepFor === this.generation) this.drawSweep(sweep);
    }

    this.checkIdle();
  }

  private getScroller() {
    const {scrollContainer, root} = this.surface;
    return scrollContainer && scrollContainer !== root ? scrollContainer : undefined;
  }

  private measure(): Batch {
    const level = liteMode.getAnimationLevel();
    const {root, scrollContainer, getScrollTarget} = this.surface;
    const viewElement = scrollContainer ?? root;
    const scrollTop = viewElement.scrollTop;
    const scrollTo = getScrollTarget ? getScrollTarget() : scrollTop;
    const pending = this.pending;
    this.pending = [];
    const batch: Batch = {level, fresh: [], scrollTop, scrollTo, palette: undefined};
    if(!level || !pending.length) {
      for(const word of pending) word.shown = true;
      return batch;
    }

    const scroller = this.getScroller();
    if(scroller && !this.words.length) this.baseScroll = scrollTop;
    const view = viewElement.getBoundingClientRect();
    const seen = new DOMRect(view.left, view.top + scrollTo - scrollTop, view.width, view.height);
    const styles = new Map<Element, TextStyle>();
    const fresh: MeasuredWord[] = [];
    for(let i = pending.length - 1; i >= 0; --i) {
      const word = pending[i];
      const pieces = fresh.length < DICTATION_MAX_WORDS ? measureTextRanges(word.ranges, root, seen, styles) : [];
      if(!pieces.length) {
        word.shown = true;
        if(fresh.length) {
          // Stopping here assumes the earlier words are above the viewport once a word above the visible run is clipped.
          for(let j = i - 1; j >= 0; --j) pending[j].shown = true;
          break;
        }
        continue;
      }

      if(level > 1) measureLetters(pieces, root);

      if(scroller) for(const piece of pieces) piece.top += scrollTop - this.baseScroll;
      fresh.unshift({word, pieces});
    }

    batch.fresh = fresh;
    if(fresh.length && level > 1) {
      const {accent, dark} = this.readAccent();
      batch.palette = getDictationPalette(accent, dark);
    }
    return batch;
  }

  private readAccent() {
    return readDictationAccent(this.surface.root, this.probe);
  }

  private draw({level, fresh, scrollTop, scrollTo, palette}: Batch) {
    const scrollElement = this.surface.scrollContainer ?? this.surface.root;
    if(Math.abs(scrollTo - scrollTop) >= 1) scrollElement.scrollTop = scrollTo;
    if(palette) {
      this.layer.style.setProperty('--dictation-glow', rgbString(palette.glow));
      this.layer.style.setProperty('--dictation-stray', rgbString(palette.glow, STRAY_ALPHA));
    }

    const over = this.words.length + fresh.length - DICTATION_MAX_WORDS;
    if(over > 0) this.words.splice(0, over).forEach(this.removeWord);
    const stagger = getDictationStagger(fresh.length);
    fresh.forEach(({word, pieces}, index) => {
      const delay = index * stagger;
      const group = word.group = document.createElement('div');
      group.className = textRevealStyles.group;
      for(const piece of pieces) revealPiece(group, piece, delay, level, DICTATION_WORD);
      this.layer.append(group);
      this.words.push(word);
      word.timers.push(window.setTimeout(() => this.finishWord(word), delay + getRevealLength(level, DICTATION_WORD)));
    });

    this.updateMasks();
    this.place(scrollTo);
  }

  private finishWord(word: Word) {
    const index = this.words.indexOf(word);
    if(index === -1) return;
    this.words.splice(index, 1);
    this.removeWord(word);
    this.updateMasks();
    this.checkIdle();
  }

  private removeWord = (word: Word) => {
    word.timers.forEach((timer) => clearTimeout(timer));
    word.timers = [];
    if(word.group) removeWithAnimations(word.group);
    word.group = undefined;
  };

  private updateMasks() {
    this.hidden?.set([...this.words, ...this.pending].filter((word) => !word.shown).flatMap((word) => word.ranges));
    const volatileWord = this.volatileWord;
    for(const word of this.words) {
      const isVolatile = !!volatileWord && word.start === volatileWord.start;
      word.group?.classList.toggle(textRevealStyles.volatile, isVolatile);
    }

    if(!volatileWord && !this.volatileMask) return;
    this.volatileMask ??= createTextMask('volatile');
    this.volatileMask?.set(volatileWord ? this.surface.getTextRanges(volatileWord.start, volatileWord.end) : []);
  }

  private place(scrollTop: number) {
    if(!this.getScroller()) return;
    const shift = this.words.length || this.sweepElement ? this.baseScroll - scrollTop : 0;
    const transform = shift ? `translateY(${shift}px)` : '';
    if(this.layer.style.transform !== transform) this.layer.style.transform = transform;
  }

  private listen() {
    const scroller = this.getScroller();
    const onScroll = () => this.place(scroller.scrollTop);
    scroller?.addEventListener('scroll', onScroll, {passive: true});
    this.unlisten = () => scroller?.removeEventListener('scroll', onScroll);
  }

  private measureSweep(): SweepMeasure {
    const {root, field = root, scrollContainer} = this.surface;
    const view = (scrollContainer ?? root).getBoundingClientRect();
    const pieces = measureTextRangeLines(this.surface.getTextRanges(0, this.text.length), root, view);
    if(!pieces.length) return;
    const fieldRect = field.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const scroller = this.getScroller();
    const scrollTop = scroller?.scrollTop ?? 0;
    if(scroller && !this.words.length) this.baseScroll = scrollTop;
    if(scroller) for(const piece of pieces) piece.top += scrollTop - this.baseScroll;
    const {accent, dark} = this.readAccent();
    return {
      pieces,
      width: fieldRect.width,
      height: Math.max(...pieces.map((piece) => piece.top + piece.height)),
      offset: rootRect.left - fieldRect.left,
      unit: getDictationUnit(field, fieldRect.height),
      rtl: pieces[0].style.direction === 'rtl',
      palette: getDictationPalette(accent, dark),
      scrollTop
    };
  }

  private drawSweep({pieces, width, height, offset, unit, rtl, palette, scrollTop}: SweepMeasure) {
    const element = this.sweepElement = document.createElement('div');
    element.className = textRevealStyles.layer;
    const crossing = drawSheenBand(element, {
      pass: STOP_SWEEP,
      width,
      height: height + 8,
      offset,
      unit,
      rtl,
      palette,
      fill: makeLettersFill(pieces)
    });
    this.layer.append(element);
    this.place(scrollTop);

    void crossing.finished.then(() => {
      if(this.sweepElement !== element) return;
      const fade = element.animate(FADE_OUT_KEYFRAMES, {duration: SWEEP_FADE, easing: 'ease-out', fill: 'forwards'});
      return fade.finished;
    }).catch(() => {}).then(() => {
      if(this.sweepElement !== element) return;
      this.removeSweep();
      this.checkIdle();
    });
  }

  private removeSweep() {
    this.cancelSweepTimer?.();
    this.cancelSweepTimer = undefined;
    this.sweepFrameFor = undefined;
    this.sweepScheduled = false;
    if(this.sweepElement) removeWithAnimations(this.sweepElement);
    this.sweepElement = undefined;
  }

  private checkIdle() {
    if(this.isBusy || this.disposed) return;
    this.place(0);
    this.options.onIdle?.();
  }
}
