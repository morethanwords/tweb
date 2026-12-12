/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {ChatInputEditor, ChatInputEditorSelection} from '@components/chat/inputEditor/types';
import type {ChatInputHistoryStep} from '@components/chat/inputEditor/history';
import type {TinyAsrJoins} from '@lib/dictation/tinyasr/events';
import {continuesWord} from '@lib/dictation/spokenPunctuation';
import DictationTranscript, {type TranscriptFormat, type TranscriptUnfinished, type TranscriptUpdate} from '@components/chat/dictation/transcript';
import {CHAT_INPUT_EDITOR_SELECTION_UPDATE_EVENT} from '@components/chat/inputEditor/events';

export type DictationWrite = {
  editor: ChatInputEditor,
  from: number,
  to: number,
  before: string,
  after: string,
  volatile?: number
};

/**
 * `onChange` once a change of the field has settled (a microtask after it): its text, its caret, a composition started.
 * The dictation's own writes come through too — they leave the field as its writer expects (`isIntact`). Returns its
 * removal.
 */
export function observeFieldChanges(input: HTMLElement, onChange: () => void) {
  const changed = () => queueMicrotask(onChange);
  const types = ['input', CHAT_INPUT_EDITOR_SELECTION_UPDATE_EVENT, 'compositionstart'];
  types.forEach((type) => input.addEventListener(type, changed));
  return () => types.forEach((type) => input.removeEventListener(type, changed));
}

const spaceApart: TranscriptFormat = (text, before, after) =>
  (before && !/\s$/.test(before) ? ' ' : '') + text + (continuesWord(after) && !/\s$/.test(text) ? ' ' : '');

/**
 * Types what is being said into the field at the caret. The provisional text follows the speech in
 * place; it and the final phrase that replaces it are one step of Undo, which a single Undo takes
 * back, and the step ends with the final phrase. Whatever else changes the field comes after it.
 *
 * Positions are kept as numbers, so anything else that changes the field — the person typing,
 * moving the caret, sending, a new editor — makes `update` refuse, and the dictation ends there.
 */
export default class DictationWriter {
  private transcript: DictationTranscript;
  private start: number;
  private startBefore: string;
  // * `from` ends the transcript's stable text in the field (`written` long); what follows it, up to `to`, is `tail`
  private from: number;
  private to: number;
  private written = 0;
  private tail = '';
  private expected: ChatInputEditorSelection;
  private step: ChatInputHistoryStep;
  private rewriteStep: ChatInputHistoryStep;
  private closeStep() {
    this.step = this.rewriteStep = undefined;
    this.editor.asUserInput(() => this.editor.separateHistory());
  }

  constructor(
    private editor: ChatInputEditor,
    format: TranscriptFormat = spaceApart,
    private onWrite?: (write: DictationWrite) => void,
    getUnfinished?: TranscriptUnfinished
  ) {
    this.transcript = new DictationTranscript(format, getUnfinished);
    // * the words go after a table, a photo, a map or a divider that ends the draft, never into its last cell or caption
    // * nor over the block: where the composer put the caret, else where it would
    editor.placeInsertionCaret(true);
    let selection = editor.captureSelection();
    // * cells, a block or the whole field selected: the words go after everything
    if(selection.type) {
      editor.focusAtEnd(false, true);
      selection = editor.captureSelection();
    }

    this.from = selection.from;
    this.to = selection.to;
    this.expected = selection;
  }

  public isIntact(editor: ChatInputEditor) {
    if(editor !== this.editor || editor.isComposing) return false;
    const selection = editor.captureSelection();
    return !selection.type &&
      selection.from === this.expected.from &&
      selection.to === this.expected.to &&
      selection.revision === this.expected.revision;
  }

  /**
   * `last`: nothing more will be said, so the words a command may go on from stay as they are. A final phrase that
   * goes on from such words is typed in their place, together with them, as its step of Undo.
   */
  public update(editor: ChatInputEditor, finalText: string, interimText: string, last?: boolean, joins?: TinyAsrJoins) {
    if(!this.isIntact(editor)) return false;
    this.rewriteStep = undefined;
    return editor.asUserInput(() => this.apply(finalText, interimText, {joins, last}));
  }

  // Successive language replay results each replace the entire dictated span and share one Undo step.
  public rewrite(editor: ChatInputEditor, finalText: string, interimText: string, joins?: TinyAsrJoins) {
    if(!this.isIntact(editor)) return false;
    return editor.asUserInput(() => {
      this.step = this.rewriteStep ??= this.editor.beginHistoryStep();
      const applied = this.apply(finalText, interimText, {joins, reset: true});
      if(!interimText) this.step = undefined;
      return applied;
    });
  }

  private apply(finalText: string, interimText: string, options: TranscriptUpdate) {
    if(!finalText && !interimText && this.start === undefined) return true;
    this.begin();
    const before = this.read();
    const {transcript} = this;
    transcript.after = this.readAfter();
    const {from, final} = transcript.update(finalText, interimText, options);
    const {stable, separator} = transcript;
    if(final || from < this.written) {
      // * a held command has no line break in it, so the field has its characters one for one
      this.from = from ? this.from - (this.written - from) : this.start;
      this.write(stable.slice(from) + (separator ? ' ' : ''));
      this.from = this.to - (separator ? 1 : 0);
      this.tail = separator ? ' ' : '';
      if(final && !options.reset) this.step = undefined;
    }

    this.written = stable.length;
    const tail = transcript.text.slice(stable.length);
    if(tail !== this.tail) {
      this.write(tail);
      this.tail = tail;
    }

    this.report(before);
    return true;
  }

  public commit(editor: ChatInputEditor) {
    const {interim, interimJoin} = this.transcript;
    const intact = this.update(editor, interim, '', true, {final: interimJoin});
    if(intact) this.closeStep();
    return intact;
  }

  public hasWritten() {
    return !!(this.transcript.stable + this.transcript.interim).trim();
  }

  public getDictated(editor: ChatInputEditor) {
    const {text, interim} = this.transcript;
    if(!text || interim || !this.isIntact(editor)) return;
    return {text, before: this.startBefore};
  }

  public getDictatedRanges(editor: ChatInputEditor): Range[] {
    if(this.start === undefined || this.start === this.to || !this.isIntact(editor)) return [];
    return editor.getDocumentTextRanges(this.start, this.to, 0, Infinity);
  }

  public discard(editor: ChatInputEditor) {
    if(this.start === undefined || this.start === this.to || !this.isIntact(editor)) return false;
    this.editor.asUserInput(() => {
      this.editor.replaceDocumentRange(this.start, this.to, '', [], {historyStep: this.editor.beginHistoryStep(), focus: false});
      this.closeStep();
    });
    this.expected = this.editor.captureSelection();
    this.from = this.to = this.start;
    this.transcript.clear();
    this.written = 0;
    this.tail = '';
    return true;
  }

  public replaceDictated(editor: ChatInputEditor, text: string) {
    if(!this.getDictated(editor)) return false;
    const before = this.read();
    this.from = this.start;
    this.step = undefined;
    this.editor.asUserInput(() => {
      this.write(text);
      this.closeStep();
    });
    this.from = this.to;
    this.transcript.replace(text);
    this.written = text.length;
    this.tail = '';
    this.report(before);
    return true;
  }

  private readAfter() {
    // Read two UTF-16 units so a supplementary-plane letter immediately after the range can still be recognized as a letter.
    return this.editor.getDocumentText(this.to, this.to + 2);
  }

  private read() {
    return this.onWrite ? this.editor.getDocumentText(this.start, this.to) : '';
  }

  private report(before: string) {
    if(!this.onWrite) return;
    const after = this.read();
    const volatile = this.transcript.interim && this.from !== this.to ? this.editor.getDocumentText(this.from, this.to).length : 0;
    this.onWrite({editor: this.editor, from: this.start, to: this.to, before, after, volatile});
  }

  private begin() {
    if(this.start !== undefined) return;
    if(this.from !== this.to) {
      this.editor.replaceDocumentRange(this.from, this.to, '', [], {focus: false, historyStep: this.editor.beginHistoryStep()});
      this.expected = this.editor.captureSelection();
      this.from = this.to = this.expected.from;
    }

    const {value, caretPos} = this.editor.getRichValue(false, true);
    this.startBefore = this.transcript.lead = value.slice(0, Math.max(0, caretPos));
    this.start = this.from;
  }

  private write(text: string) {
    if(!text && this.from === this.to) return;
    this.step ??= this.editor.beginHistoryStep();
    this.editor.replaceDocumentRange(this.from, this.to, text, [], {historyStep: this.step, focus: false, joinLines: true});
    this.expected = this.editor.captureSelection();
    this.to = this.expected.to;
  }
}
