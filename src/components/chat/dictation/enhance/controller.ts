/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {RichMessage, TextWithEntities} from '@layer';
import type {AppManagers} from '@lib/managers';
import type {ComposeMessageWithAiArgs, ComposeMessageWithAiResult} from '@appManagers/aiTonesManager';
import type {ChatInputRichMessage} from '@components/chat/inputEditor/types';
import {ENHANCE_STYLE, EnhanceStyle, getEnhanceBusyLabel, getEnhanceStyleRequest} from '@components/chat/dictation/enhance/styles';
import pause from '@helpers/schedulers/pause';
import withTimeout from '@helpers/schedulers/withTimeout';

export type EnhanceTarget = {
  getText(): TextWithEntities;
  takeText?(): TextWithEntities;
  getRichMessage?(): ChatInputRichMessage | undefined;
  /**
   * The text as it is now, kept as a check: whether it is still unchanged (not edited since). Taken when a style or
   * the AI editor takes the text; a result for a text edited since is dropped, the edit kept
   */
  capture?(): () => boolean;
  /**
   * Writes `next` in place of the text (as one step of the editor's history) and animates the change (`how`: a style
   * made it, or it goes back to the text before the first style). `source`: the text it was made of, as `getText` gave
   * it (for a revert, the text before the first style) — whenever that was asked, whatever was asked since.
   * `extra.richMessage`: the same as a rich message (`getRichMessage`), to be written instead; `extra.isUnchanged`: the
   * text is still the one the style was made for — checked right before it is replaced; `extra.onWritten`: called right
   * after the new text is in place, before any animation of it ends (what `capture` takes then is the style's text, not
   * an edit made while it shows). `false`: it could not be
   * written (the text is not the one the control was given any more) — the control then forgets the change as if it
   * had not been asked for.
   */
  applyText(
    next: TextWithEntities,
    how: 'enhance' | 'revert',
    source: TextWithEntities,
    extra?: EnhanceApplyExtra
  ): Promise<boolean | void>;
  /**
   * All Styles opened the AI editor over the app: the owner lets it take presses (a recording's outside-press guard
   * steps aside); the returned function is called once it has closed
   */
  onPopupOpen?(): () => void;
  refuses?(): boolean;
  setBusy(busy: boolean, label?: string): void;
  peerId: PeerId;
  managers: AppManagers;
};

export type EnhanceFailure = 'limit' | 'error';

export type EnhanceApplyExtra = {richMessage?: RichMessage, isUnchanged?: () => boolean, onWritten?: () => void};

type EnhancePrevious = {style: EnhanceStyle, check: () => boolean, hadOriginal: boolean};

/** the "Enhancing…" shows at least this long before the new text comes (Android's `MIN_THINK`) */
export const ENHANCE_MIN_BUSY = 1200;
/** a request the server has not answered by then has failed (Android's `DictationAi.TIMEOUT_MS`) */
export const ENHANCE_TIMEOUT = 25e3;

const isSameText = (a: TextWithEntities, b: TextWithEntities) => {
  return a.text === b.text && JSON.stringify(a.entities || []) === JSON.stringify(b.entities || []);
};

const isBlank = (text: TextWithEntities) => !text?.text?.trim();

type Options = {
  target: EnhanceTarget;
  onFailure: (failure: EnhanceFailure) => void;
  onChange: () => void;
};

export default class EnhanceController {
  public lastStyle: EnhanceStyle = ENHANCE_STYLE;
  /**
   * the text before the first style applied, while one is; and it as a rich message, where it was one. Forgotten once
   * the person edits the text a style wrote: Revert and the next style would throw the edit away
   */
  public get original() {
    this.forgetIfEdited();
    return this._original;
  }

  private _original: TextWithEntities;
  private originalRich: ChatInputRichMessage;
  private writtenCheck: () => boolean;
  public busyStyle: EnhanceStyle;
  public writing = false;

  private generation = 0;

  constructor(private options: Options) {}

  public get isBusy() {
    return !!this.busyStyle || this.writing;
  }

  public get canRevert() {
    return !this.isBusy && !!this.original;
  }

  public get isApplied() {
    return !!this.original;
  }

  public get hasText() {
    return !isBlank(this.options.target.getText());
  }

  public get busyLabel() {
    return this.busyStyle ? getEnhanceBusyLabel(this.busyStyle) : undefined;
  }

  public take() {
    const {target} = this.options;
    const text = this.original ?? (target.takeText ? target.takeText() : target.getText());
    const richMessage = this.original ? this.originalRich : target.getRichMessage?.();
    return {text, richMessage, isUnchanged: target.capture?.()};
  }

  public async apply(style: EnhanceStyle) {
    if(this.isBusy) return;
    const {target} = this.options;
    const hadOriginal = !!this.original;
    const previousCheck = this.writtenCheck;
    const {text: source, richMessage: sourceRich, isUnchanged} = this.take();
    if(isBlank(source) || target.refuses?.()) return;

    const generation = ++this.generation;
    const previousStyle = this.lastStyle;
    this.setOriginal(source, sourceRich);
    this.writtenCheck = undefined;
    this.lastStyle = style;
    this.busyStyle = style;
    const started = Date.now();
    target.setBusy(true, getEnhanceBusyLabel(style));
    this.options.onChange();

    const request = getEnhanceStyleRequest(style, source);
    if(sourceRich) request.richMessage = sourceRich.input;
    const result = await this.compose(request);
    if(generation !== this.generation) return;

    const data = result?.ok === true ? result.data : undefined;
    const edited = isUnchanged && !isUnchanged();
    const previous: EnhancePrevious = {style: previousStyle, check: previousCheck, hadOriginal};
    if(isBlank(data?.resultText) || edited) {
      this.busyStyle = undefined;
      this.restore(previous);
      target.setBusy(false);
      this.options.onChange();
      if(!edited) this.options.onFailure(result?.ok === false && result.isPremiumFlood ? 'limit' : 'error');
      return;
    }

    await pause(Math.max(0, started + ENHANCE_MIN_BUSY - Date.now()));
    if(generation !== this.generation) return;
    this.busyStyle = undefined;
    target.setBusy(false);
    await this.writeAndSettle(generation, data.resultText, source, {
      richMessage: sourceRich ? data.resultRichMessage : undefined,
      isUnchanged
    }, previous);
  }

  public async applyExternal(text: TextWithEntities, options: {
    source?: {text: TextWithEntities, richMessage?: ChatInputRichMessage},
    richMessage?: RichMessage,
    isUnchanged?: () => boolean,
    style?: EnhanceStyle
  } = {}) {
    if(this.isBusy || isBlank(text) || (options.isUnchanged && !options.isUnchanged())) return false;
    const {target} = this.options;
    const current = target.getText();
    if(!options.richMessage && isSameText(text, current)) return true;
    const hadOriginal = !!this.original;
    const previousStyle = this.lastStyle;
    const previousCheck = this.writtenCheck;
    if(!hadOriginal) {
      const source = options.source ?? {text: current, richMessage: target.getRichMessage?.()};
      this.setOriginal(source.text, source.richMessage);
    }

    this.writtenCheck = undefined;
    if(options.style) this.lastStyle = options.style;
    const generation = ++this.generation;
    const applied = await this.writeAndSettle(generation, text, this.original, {
      richMessage: options.richMessage,
      isUnchanged: options.isUnchanged
    }, {style: previousStyle, check: previousCheck, hadOriginal});
    return applied !== false;
  }

  private async writeAndSettle(
    generation: number,
    text: TextWithEntities,
    source: TextWithEntities,
    extra: Omit<EnhanceApplyExtra, 'onWritten'>,
    previous: EnhancePrevious
  ) {
    const written = this.watchWritten();
    const applied = await this.write(generation, text, 'enhance', source, {...extra, onWritten: written.onWritten});
    if(generation !== this.generation) return applied;
    if(applied === false) {
      this.restore(previous);
      this.options.onChange();
    } else {
      this.writtenCheck = written.check();
    }

    return applied;
  }

  private restore(previous: EnhancePrevious) {
    this.lastStyle = previous.style;
    if(!previous.hadOriginal) this.setOriginal(undefined);
    else this.writtenCheck = previous.check;
  }

  /**
   * The check of the text a style wrote (`capture`): taken right as it is written (`onWritten`, the owner's call), not
   * once its animation is over — an edit made while it shows is the person's, never the style's. An owner that does not
   * say is asked once the write is done.
   */
  private watchWritten() {
    const {target} = this.options;
    let taken = false, check: () => boolean;
    return {
      onWritten: () => {
        taken = true;
        check = target.capture?.();
      },
      check: () => taken ? check : target.capture?.()
    };
  }

  public async revert() {
    if(!this.canRevert || this.options.target.refuses?.()) return;
    const {original, originalRich, writtenCheck} = this;
    const generation = ++this.generation;
    const previousStyle = this.lastStyle;
    const isUnchanged = this.options.target.capture?.();
    this.setOriginal(undefined);
    this.lastStyle = ENHANCE_STYLE;
    const applied = await this.write(generation, original, 'revert', original, {richMessage: originalRich?.output, isUnchanged});
    if(applied === false && generation === this.generation) {
      if(!isUnchanged || isUnchanged()) {
        this.setOriginal(original, originalRich);
        this.writtenCheck = writtenCheck;
      }
      this.lastStyle = previousStyle;
      this.options.onChange();
    }
  }

  public reset() {
    ++this.generation;
    const wasBusy = !!this.busyStyle;
    this.setOriginal(undefined);
    this.lastStyle = ENHANCE_STYLE;
    this.busyStyle = undefined;
    this.writing = false;
    if(wasBusy) this.options.target.setBusy(false);
    this.options.onChange();
  }

  private setOriginal(text: TextWithEntities, richMessage?: ChatInputRichMessage) {
    this._original = text;
    this.originalRich = text ? richMessage : undefined;
    if(!text) this.writtenCheck = undefined;
  }

  private forgetIfEdited() {
    if(this._original && !this.isBusy && this.writtenCheck && !this.writtenCheck()) {
      this.setOriginal(undefined);
    }
  }

  private async write(generation: number, text: TextWithEntities, how: 'enhance' | 'revert', source: TextWithEntities, extra: EnhanceApplyExtra) {
    this.writing = true;
    this.options.onChange();
    let applied: boolean | void = false;
    try {
      applied = await this.options.target.applyText(text, how, source, extra);
    } catch{
      applied = false;
    }

    if(generation === this.generation) {
      this.writing = false;
      this.options.onChange();
    }

    return applied;
  }

  private async compose(args: ComposeMessageWithAiArgs): Promise<ComposeMessageWithAiResult> {
    const failed: ComposeMessageWithAiResult = {ok: false, isPremiumFlood: false};
    try {
      return await withTimeout(this.options.target.managers.aiTonesManager.composeMessageWithAi(args), ENHANCE_TIMEOUT, failed);
    } catch{
      return {ok: false, isPremiumFlood: false};
    }
  }
}
