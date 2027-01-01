/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {AppManagers} from '@lib/managers';
import type {TextWithEntities} from '@layer';
import LiveTextCard from '@components/chat/dictation/liveTextCard';
import {peakToVoiceLevel} from '@components/chat/dictation/liveTextSend';
import {getDictationCandidates} from '@lib/dictation/dictationLanguages';
import createEnhanceControl, {type EnhanceControl} from '@components/chat/dictation/enhance/control';
import {toastModelDownloadFailed} from '@components/chat/dictation/modelDownloadToast';
import {
  ensureTinyAsrSessionModels,
  getTinyAsrModelStatus,
  prewarmTinyAsr,
  startTinyAsr,
  type TinyAsrSource
} from '@lib/dictation/tinyasr';
import type {TinyAsrStartOptions} from '@lib/dictation/tinyasr/protocol';
import noop from '@helpers/noop';
import waitUntilAborted from '@helpers/waitUntilAborted';
import {
  canAutoDownloadSpeechModels,
  canOnDeviceSpeechBeAvailable,
  isOnDeviceSpeechAvailable,
  isTinyAsrCatalogPending,
  onSpeechToTextAvailabilityChange
} from '@lib/dictation/speechAvailability';
import {
  getDictationTag,
  isLiveTextEnabled,
  onDictationPreferencesChange,
  readPickedDictationLanguages,
  selectDictationLanguage,
  setDictationAutoDetect,
  setDictationVariant
} from '@lib/dictation/dictationPreferences';
import {getBaseLanguage} from '@lib/dictation/tinyasr/catalog';
import {planChosenDictation, planOnDeviceDictation, type DictationPlan} from '@lib/dictation/dictationEngine';
import formatDictation, {getUnfinishedCommand} from '@lib/dictation/spokenPunctuation';
import DictationTranscript, {type TranscriptSnapshot} from '@components/chat/dictation/transcript';
import {logger} from '@lib/logger';

const log = logger('LIVE-TEXT');

type TinyAsrPlan = Extract<DictationPlan, {engine: 'tinyasr'}>;
export type LiveTextSource = Exclude<TinyAsrSource, {kind: 'microphone'}>;
type LiveSession = Awaited<ReturnType<typeof startTinyAsr>>;

export function isLiveTextAvailable() {
  return isOnDeviceSpeechAvailable() && isLiveTextEnabled();
}

function whenLiveTextAvailable(signal: AbortSignal) {
  if(isLiveTextAvailable() || !mayLiveTextBeAvailable()) return Promise.resolve(isLiveTextAvailable());
  return new Promise<boolean>((resolve) => {
    const done = (available: boolean) => {
      unlisten();
      signal.removeEventListener('abort', onAbort);
      resolve(available);
    };
    const onAbort = () => done(false);
    const unlisten = onSpeechToTextAvailabilityChange(() => {
      if(!isTinyAsrCatalogPending()) done(isLiveTextAvailable());
    });
    signal.addEventListener('abort', onAbort, {once: true});
  });
}

function mayLiveTextBeAvailable() {
  return isLiveTextEnabled() && canOnDeviceSpeechBeAvailable() && isTinyAsrCatalogPending();
}

function canLiveTextStart() {
  return isLiveTextAvailable() || mayLiveTextBeAvailable();
}

export function prewarmLiveText() {
  if(isLiveTextAvailable()) prewarmTinyAsr();
}

export async function planLiveText(): Promise<TinyAsrPlan | undefined> {
  const candidates = getDictationCandidates();
  const {plan} = await planOnDeviceDictation(candidates, (await readPickedDictationLanguages()).picked);
  return plan?.engine === 'tinyasr' ? plan : undefined;
}

export type VoiceLiveTextOptions = {
  container: HTMLElement,
  managers: AppManagers,
  peerId: PeerId,
  onSend: (text: string, focused: boolean) => void,
  onEdit: (text: string, focused: boolean) => void,
  onSettings: () => void,
  isEnhanceAllowed: () => boolean,
  holdOutsideGuard?: () => () => void,
  getFocusFallbacks?: () => HTMLElement[]
};

type LiveTextState = 'idle' | 'starting' | 'live' | 'ended' | 'closed';

export default class VoiceLiveText {
  private state: LiveTextState = 'idle';
  private paused = false;
  private card: LiveTextCard | undefined;
  private session: LiveSession | undefined;
  private abortController = new AbortController();
  private transcript: DictationTranscript;
  private lang: string;
  private enhance: EnhanceControl | undefined;
  private enhanceBusy = false;
  private given = new Map<string, TranscriptSnapshot>();
  private pickGeneration = 0;
  private pick: Promise<boolean> | undefined;
  private queuedPick: string | undefined;
  private modelsReady = false;
  private prepareRetired = false;
  private listeningStopped = false;
  private pickedBases: string[];

  constructor(private options: VoiceLiveTextOptions) {}

  public async start(source: LiveTextSource) {
    if(this.state !== 'idle') return;
    this.state = 'starting';
    if(!canLiveTextStart()) {
      this.close();
      return;
    }

    const onChange = () => {
      if(!canLiveTextStart()) this.revoke();
    };
    const unlisten = [onSpeechToTextAvailabilityChange(onChange), onDictationPreferencesChange(onChange)];
    this.abortController.signal.addEventListener('abort', () => unlisten.forEach((callback) => callback()), {once: true});

    const {signal} = this.abortController;
    const plan = this.prepare(signal);
    plan.catch(noop);

    let session: LiveSession, startedPaused = false;
    try {
      session = await startTinyAsr({source, plan, signal, automatic: true, paused: () => startedPaused = this.paused}, {
        onStart: () => {},
        onUpdate: (finalText, interimText, joins, reset, words) => {
          if((this.state !== 'live' && this.state !== 'starting') || !this.transcript) return;
          this.transcript.update(finalText, interimText, {joins, reset, words});
          this.showText();
        },
        onLanguage: (lang) => this.onLanguage(lang),
        onNoDetection: () => this.endDetection(),
        onBacklog: () => this.stopListening(),
        onEnd: (error) => this.onEnd(error)
      });
    } catch(err) {
      if(this.state === 'starting') {
        log.warn('start', err);
        this.close();
      }

      return;
    }

    if(this.state !== 'starting') {
      session.abort();
      return;
    }

    this.session = session;
    this.state = 'live';
    if(this.listeningStopped) session.stop();
    else if(this.paused && !startedPaused) session.pause?.();
    else if(!this.paused && startedPaused) session.resume?.();

    const queued = this.queuedPick;
    this.queuedPick = undefined;
    if(queued) void this.pickLanguage(queued);
  }

  private get isListening() {
    return this.state === 'starting' || this.state === 'live';
  }

  /** Once asked for, a model comes to its end for the next recording, as in tdesktop and on the phones: only turning the text off stops it */
  private ensureModels(languages: string[], options: Omit<Parameters<typeof ensureTinyAsrSessionModels>[1], 'signal'>) {
    const controller = new AbortController();
    const unlisten = onDictationPreferencesChange(() => {
      if(!canLiveTextStart()) controller.abort();
    });
    const promise = ensureTinyAsrSessionModels(languages, {...options, signal: controller.signal}).finally(unlisten);
    return waitUntilAborted(promise, this.abortController.signal);
  }

  private async prepare(signal: AbortSignal): Promise<TinyAsrStartOptions> {
    const isCurrent = () => this.isListening && !this.prepareRetired;
    const giveUp: (reason?: unknown) => never = (reason) => {
      if(isCurrent()) {
        if(reason) log.warn(reason);
        this.close();
      }

      throw new Error('no live text');
    };

    const available = await whenLiveTextAvailable(signal);
    if(!this.isListening || !available) giveUp();

    let plan: TinyAsrPlan | undefined, status: Awaited<ReturnType<typeof getTinyAsrModelStatus>> | undefined;
    try {
      plan = await planLiveText();
      status = plan ? await getTinyAsrModelStatus(plan.model.id) : undefined;
    } catch(err) {
      log.warn('plan', err);
    }

    if(!this.isListening || !plan || (status === 'missing' && !canAutoDownloadSpeechModels())) return giveUp();

    this.lang = plan.lang;
    this.transcript = new DictationTranscript(
      (text, before) => formatDictation(text, before, this.lang),
      (text) => getUnfinishedCommand(text, this.lang)
    );
    this.card = new LiveTextCard({
      onSend: () => this.send(),
      onEdit: () => this.edit(),
      onSettings: () => this.options.onSettings(),
      onPickLanguage: (lang) => void this.pickLanguage(lang),
      onAutoDetect: () => setDictationAutoDetect(true),
      getFocusFallbacks: this.options.getFocusFallbacks
    });
    this.card.mount(this.options.container);
    this.card.setLit(!this.paused && !this.listeningStopped);

    // * what a session needs to start, as the composer's: the packs and the voice detector, there at once or downloaded
    // * as the downloads may go, the audio waiting for them meanwhile. The language detector is not waited for: the
    // * text starts in the planned language, and detection joins if its model is there or comes (`automatic`)
    let result: Awaited<ReturnType<typeof ensureTinyAsrSessionModels>> | undefined;
    let failure: unknown;
    try {
      result = await this.ensureModels(plan.languages, {
        modelIds: plan.lid?.modelIds ?? [plan.model.id],
        explicit: false,
        onProgress: (loaded, total) => {
          if(isCurrent()) this.card?.setStatus({loaded, total});
        }
      });
    } catch(err) {
      failure = err;
    }

    if(!isCurrent()) giveUp();
    if(failure || result !== 'ready') {
      await this.pickTakesOver();
      giveUp(failure ?? 'tinyasr models ' + result);
    }

    this.modelsReady = true;
    this.card?.setStatus();
    this.card?.setLanguage(plan.lid ? undefined : plan.lang);
    return {modelId: plan.model.id, languages: plan.languages, lid: plan.lid};
  }

  public setLevel(peak: number) {
    this.card?.setLevel(peakToVoiceLevel(peak));
  }

  public pause() {
    if(this.paused) return;
    this.paused = true;
    this.card?.setLit(false);
    if(this.state === 'live' && !this.listeningStopped) this.session?.pause?.();
    this.updateEnhance();
  }

  public resume() {
    if(!this.paused) return;
    this.paused = false;
    if((this.state !== 'live' && this.state !== 'starting') || this.listeningStopped) return;
    if(!canLiveTextStart()) {
      this.revoke();
      return;
    }

    this.card?.setLit(true);
    if(this.state === 'live') this.session?.resume?.();
    this.updateEnhance();
  }

  public close(immediate?: boolean) {
    if(this.state === 'closed') return;
    this.state = 'closed';
    ++this.pickGeneration;
    this.enhance?.dispose();
    this.enhance = undefined;
    this.abortController.abort();
    this.session?.abort();
    this.session = undefined;
    this.card?.remove(immediate);
    this.card = undefined;
  }

  private onEnd(error?: string) {
    if(this.state !== 'live' && this.state !== 'starting') return;
    this.session = undefined;
    if((error && error !== 'no-speech') || !this.transcript?.text.trim()) {
      if(error) log.warn('ended with', error);
      this.close();
      return;
    }

    this.state = 'ended';
    this.endDetection();
    this.card?.setLit(false);
    this.updateEnhance();
  }

  private onLanguage(lang: string) {
    // The outgoing recognizer can still deliver a language verdict after a language pick takes over.
    if(this.pickedBases && !this.pickedBases.includes(getBaseLanguage(lang))) return;
    this.lang = lang;
    if(this.pick) return;
    this.endDetection();
  }

  private endDetection() {
    this.card?.setLanguage(this.lang);
  }

  private revoke() {
    if(!this.isListening) return;
    if(!this.modelsReady) {
      this.close();
      return;
    }

    ++this.pickGeneration;
    this.stopListening();
  }

  private async pickTakesOver() {
    for(let pick = this.pick; pick; pick = this.pick) {
      if(await pick) return true;
      if(this.pick === pick) break;
    }

    return false;
  }

  private stopListening() {
    if(this.listeningStopped || (this.state !== 'live' && this.state !== 'starting')) return;
    this.listeningStopped = true;
    this.endDetection();
    this.card?.setLit(false);
    this.session?.stop();
    this.updateEnhance();
  }

  private showText() {
    this.card?.setText(this.transcript.text, this.transcript.stable.length);
    this.updateEnhance();
  }

  private takeText() {
    const text = this.transcript?.text.trim();
    if(!text || this.state === 'closed' || this.state === 'idle') return;
    const active = this.card?.element.ownerDocument.activeElement;
    const focused = !!active && !!this.card?.element.contains(active);
    this.close(true);
    return {text, focused};
  }

  private send() {
    const taken = this.takeText();
    if(taken) this.options.onSend(taken.text, taken.focused);
  }

  private edit() {
    const taken = this.takeText();
    if(taken) this.options.onEdit(taken.text, taken.focused);
  }

  private updateEnhance() {
    if(!this.card || this.state === 'closed') return;
    const resting = this.paused || this.listeningStopped || this.state === 'ended';
    const shown = this.enhanceBusy || (resting && !!this.transcript?.stable.trim() && this.options.isEnhanceAllowed());
    if(shown && !this.enhance) {
      this.enhance = createEnhanceControl({
        getText: () => toText(this.transcript.stable),
        takeText: () => toText(this.give().text),
        applyText: async(next, how, source) => this.applyText(next, how, source),
        setBusy: (busy, label) => this.setBusy(busy, label),
        onPopupOpen: this.options.holdOutsideGuard,
        peerId: this.options.peerId,
        managers: this.options.managers
      });
      this.card.setEnhance(this.enhance.element, true);
    } else {
      if(!shown) this.enhance?.closeMenu();
      this.card.setEnhance(undefined, shown);
    }

    this.enhance?.refresh();
  }

  private give() {
    const snapshot = this.transcript.snapshot();
    const {given} = this;
    given.forEach((kept, text) => {
      if(kept.generation !== snapshot.generation || kept.revision !== snapshot.revision) given.delete(text);
    });
    given.set(snapshot.text, snapshot);
    return snapshot;
  }

  private applyText(next: TextWithEntities, how: 'enhance' | 'revert', source: TextWithEntities) {
    if(!this.transcript || this.state === 'closed') return false;
    const applied = how === 'revert' ? this.transcript.revert() : this.transcript.applyStyle(this.given.get(source?.text), next.text);
    if(applied) this.showText();
    return applied;
  }

  private setBusy(busy: boolean, label?: string) {
    if(this.state === 'closed') return;
    this.enhanceBusy = busy;
    this.card?.setBusy(busy, label);
    this.updateEnhance();
  }

  private async pickLanguage(lang: string) {
    const base = getBaseLanguage(lang);
    if(lang !== base) setDictationVariant(base, lang);
    selectDictationLanguage(base);
    const {session} = this;
    if(this.state === 'starting') {
      this.queuedPick = lang;
      return;
    }

    if(this.state !== 'live' || this.listeningStopped || !session?.setLanguage) return;
    const generation = ++this.pickGeneration;
    let tookOver!: (value: boolean) => void;
    const pick = this.pick = new Promise<boolean>((resolve) => tookOver = resolve);
    try {
      tookOver(await this.loadPick(base, generation, session));
    } finally {
      tookOver(false);
      if(this.pick === pick) this.pick = undefined;
    }
  }

  private async loadPick(base: string, generation: number, session: LiveSession) {
    const tag = getDictationTag(base);
    this.card?.setLanguage(tag);
    this.card?.setStatus();

    let plan: DictationPlan | undefined, result: Awaited<ReturnType<typeof ensureTinyAsrSessionModels>> | undefined;
    try {
      plan = await planChosenDictation([base], getDictationCandidates());
      if(plan.engine === 'tinyasr') {
        result = await this.ensureModels(plan.languages, {modelIds: [plan.model.id], explicit: true});
      }
    } catch(err) {
      log.warn('pick language', base, err);
    }

    if(
      generation !== this.pickGeneration ||
      session !== this.session ||
      this.state !== 'live' ||
      this.listeningStopped
    ) return false;
    if(plan?.engine !== 'tinyasr' || result !== 'ready') {
      this.card?.setLanguage(this.lang);
      toastModelDownloadFailed(tag);
      return false;
    }

    this.lang = plan.lang;
    this.pickedBases = plan.languages.map(getBaseLanguage);
    this.card?.setLanguage(plan.lang);
    this.prepareRetired = true;
    this.modelsReady = true;
    session.setLanguage?.({modelId: plan.model.id, languages: plan.languages});
    return true;
  }
}

function toText(text: string): TextWithEntities {
  return {_: 'textWithEntities', text, entities: []};
}
