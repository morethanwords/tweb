/*
 * https://github.com/morethanwords/tweb
 * Copyright (C) 2019-2021 Eduard Kuzmenko
 * https://github.com/morethanwords/tweb/blob/master/LICENSE
 */

import type {ChatInputEditor} from '@components/chat/inputEditor/types';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import type {AppManagers} from '@lib/managers';
import type {RichMessage, TextWithEntities} from '@layer';
import type {ModelDownloadProgress} from '@lib/dictation/transcriptionTypes';
import captureInputContent from '@components/chat/inputEditor/captureInputContent';
import showMediaUploadingError from '@components/chat/inputEditor/showMediaUploadingError';
import type {Middleware} from '@helpers/middleware';
import DictationWriter, {observeFieldChanges} from '@components/chat/dictation/dictationWriter';
import DictationEffect, {type DictationEffectOptions} from '@components/chat/dictation/dictationEffect';
import DictationScreen, {type DictationScreenHost} from '@components/chat/dictation/screen';
import {peakToVoiceLevel} from '@components/chat/dictation/liveTextSend';
import StreamRmsAnalyser from '@helpers/audio/streamRmsAnalyser';
import type {EnhanceControl} from '@components/chat/dictation/enhance/control';
import AiRewriteEffect from '@components/chat/aiRewriteEffect';
import getAiEditorRequest from '@components/richMessageInput/aiRequest';
import {toastNew} from '@components/toast';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import appNavigationController, {type NavigationItem} from '@components/appNavigationController';
import Modes from '@config/modes';
import getAudioConstraints from '@lib/calls/helpers/getAudioConstraints';
import acquireStream from '@lib/calls/helpers/acquireStream';
import {
  getLocalSpeechRecognition,
  getSpeechAvailability,
  getSpeechLanguages,
  getSpeechLanguagesAvailability,
  installSpeechRecognition
} from '@lib/dictation/speechRecognition';
import type {DictationSession} from '@lib/dictation/dictationSession';
import {
  getDictationModel,
  getDictationModelLanguages,
  getStopTimeout,
  pickDictationModel,
  planAutomaticDictation,
  planChosenDictation,
  punctuatesItself,
  startDictationEngine,
  type DictationPlan
} from '@lib/dictation/dictationEngine';
import {
  createCaptureContext,
  ensureTinyAsrSessionModels,
  getDownloadBytes,
  getInstalledTinyAsrModels,
  getTinyAsrModelStatus,
  isTinyAsrInstalled,
  isTinyAsrSupported,
  prewarmTinyAsr,
  refreshTinyAsrCatalog,
  type TinyAsrModel
} from '@lib/dictation/tinyasr';
import {isOnDeviceSpeechAvailable, isSpeechToTextAllowed, onSpeechToTextAvailabilityChange} from '@lib/dictation/speechAvailability';
import {getDictationCandidates} from '@lib/dictation/dictationLanguages';
import {
  getDictationTag,
  getPickedDictationLanguages,
  getWebSpeechTag,
  isDictationAutoDetect,
  onDictationPreferencesChange,
  readPickedDictationLanguages,
  selectDictationLanguage,
  setDictationAutoDetect,
  setDictationVariant
} from '@lib/dictation/dictationPreferences';
import {downloadDictationModel, getDownloadingDictationModels, onDictationDownloadsChange} from '@lib/dictation/modelDownloads';
import {getAccountSession, getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {getDictationLanguageName, getLanguageName} from '@components/chat/dictation/languageNames';
import {attachDictationLanguageMenu, getDictationLanguageButtons} from '@components/chat/dictation/languagePill';
import formatBytes from '@helpers/formatBytes';
import {getListeningText, getModelDownloadMb} from '@components/chat/dictation/modelDownloadText';
import {toastModelDownloadFailed} from '@components/chat/dictation/modelDownloadToast';
import noop from '@helpers/noop';
import isSendShortcutPressed from '@helpers/dom/isSendShortcutPressed';
import restorePunctuation, {preparePunctuation} from '@lib/dictation/autoPunctuation';
import formatDictation, {getUnfinishedCommand} from '@lib/dictation/spokenPunctuation';
import I18n, {LangPackKey} from '@lib/langPack';
import {readStoredText, storeChoice} from '@helpers/storedChoice';
import {logger} from '@lib/logger';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import openSettingsTab from '@components/openSettingsTab';

const log = logger('DICTATION');

type DictationState = 'idle' | 'preparing' | 'listening' | 'stopping';

const GOOGLE_CONSENT_STORAGE_KEY = 'tweb-dictation-google';
const LEVEL_PERIOD = 50;
const SILENCE_TIMEOUT = 30e3;
const QUIET_ERRORS = new Set(['aborted', 'no-speech']);

function createLevelContext() {
  try {
    return createCaptureContext();
  } catch{}
}

const NAVIGATION_KEYS = new Set([
  'Enter', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'
]);
function isEditKey(e: KeyboardEvent) {
  if(NAVIGATION_KEYS.has(e.key)) return true;
  if(e.ctrlKey || e.metaKey) return ['a', 'v', 'x', 'y', 'z'].includes(e.key.toLowerCase());
  return e.key.length === 1;
}

export type ComposerDictationOptions = {
  getEditor: () => ChatInputEditor | undefined,
  middleware: Middleware,
  managers?: AppManagers,
  visuals?: Pick<DictationEffectOptions, 'field' | 'textBox' | 'input' | 'holdHeight'>,
  canStart?: () => boolean,
  onActiveChange?: (active: boolean) => void,
  onStateChange?: () => void,
  onSendButtonChange?: () => void,
  onSendHeldChange?: (held: boolean) => void,
  setPlaceholder?: (placeholder: HTMLElement | undefined) => void,
  screen?: DictationScreenHost,
  /**
   * ⚙ may open the Transcription settings from here: not over a story (its reply's composer), whose viewer covers them -
   * Android and iOS have no dictation there at all
   */
  canOpenSettings?: () => boolean,
  /**
   * whether the end of the dictation may focus the field (with its caret at the end, as Android's): not where focusing it
   * means more than the caret (a story reply's focus pauses the story)
   */
  mayFocusField?: () => boolean,
  enhance?: {root: HTMLElement, isAllowed: () => boolean, peerId: () => PeerId},
  onAvailabilityChange?: () => void
};

export default class ComposerDictation {
  private state: DictationState = 'idle';
  private lang: string;
  private spokenLang: string;
  private detecting: boolean;
  private pickedLang: string | undefined;
  private candidates: string[] = [];
  private langs: string[] = [];
  private webSpeechLangs = new Set<string>();
  private serverLangs = new Set<string>();
  private webSpeechLang: string | undefined;
  private plan: DictationPlan | undefined;
  private abortController: AbortController | undefined;
  private loading = false;
  private modelLoad: object | undefined;
  private loaded: ModelDownloadProgress | undefined;
  private placeholderShown = false;
  private attempt = 0;
  // * bumped by every start only (`turn`): a cancel that starts nothing (an availability refresh, a covered chat) leaves
  // * the draft to the sends that began before it
  private ownership = 0;
  private switchGeneration = 0;
  private refreshGeneration = 0;
  private session: DictationSession | undefined;
  private stream: MediaStream | undefined;
  private disposeMicrophone: (() => void) | undefined;
  private captureContext: AudioContext | undefined;
  private levelContext: AudioContext | undefined;
  private levelAnalyser: StreamRmsAnalyser | undefined;
  private levelInterval: number | undefined;
  private hasText = false;
  private sendHeld = false;
  private writer: DictationWriter | undefined;
  private silenceTimeout: number;
  private stopTimeout: number;
  private handedOffAttempt: number | undefined;
  private effect: DictationEffect;
  private effectWriter: DictationWriter;
  private punctuating = false;
  private allowed = true;
  private unwatchEdits: (() => void) | undefined;
  private unwatchField: (() => void) | undefined;
  private screen: DictationScreen;
  private enhance: EnhanceControl | undefined;
  private rewrite: AiRewriteEffect | undefined;
  private rewriting = false;
  private enhanceBusy = false;
  private enhanceGeneration = 0;
  private unwatchReady: (() => void) | undefined;
  private escapeItem: NavigationItem | undefined;

  constructor(private options: ComposerDictationOptions) {
    const {middleware} = options;
    if(options.visuals) this.effect = new DictationEffect({
      ...options.visuals,
      onEnd: () => this.state === 'idle' && this.unwatchFieldChanges()
    });

    if(options.screen) this.screen = new DictationScreen(options.screen, {
      onStop: () => this.pressStop(),
      onDiscard: () => this.discard(),
      onSettings: () => this.openSettings(),
      hasSettings: () => options.canOpenSettings?.() !== false && isOnDeviceSpeechAvailable(),
      attachLanguageMenu: (pill) => this.attachLanguageMenu(pill, true),
      onFocusLost: () => this.onScreenFocusLost()
    });

    let downloading = 0;
    const unsubscribe = [
      onDictationPreferencesChange(() => void this.refresh()),
      onSpeechToTextAvailabilityChange(() => {
        this.screen?.refreshSettings();
        void this.refresh();
      }),
      onDictationDownloadsChange(() => {
        const now = getDownloadingDictationModels().length;
        if(now < downloading) void this.refresh();
        downloading = now;
      })
    ];

    middleware.onClean(() => {
      ++this.refreshGeneration;
      unsubscribe.forEach((unsubscribe) => unsubscribe());
      this.abort('remove');
      this.endScreen(true);
    });

    void this.refresh();
  }

  private onScreenFocusLost() {
    const editor = this.options.getEditor();
    const mayFocusField = this.options.mayFocusField?.() !== false;
    editor?.focusAtEnd(mayFocusField, true);
    if(!mayFocusField && Modes.a11y) this.options.screen?.sendButton.focus({preventScroll: true});
  }

  public isAvailable() {
    return this.allowed && !!this.langs.length && this.options.middleware();
  }

  public get isActive() {
    return this.state !== 'idle';
  }

  /** Stop was pressed and its last words are still being recognised: a hand-off now would lose them */
  public get isFinishing() {
    return this.state === 'stopping';
  }

  /**
   * Stop was pressed by the way to its own Speech to Text settings (`openSettings`) and the last words still come in:
   * the settings showing in the chat's place on a phone leave the draft where it is, so they still go into it
   */
  public get isFinishingForSettings() {
    return this.isFinishing && this.handedOffAttempt === this.attempt;
  }

  public get holdsSendButton() {
    return this.isActive || this.enhanceHoldsSend;
  }

  private get enhanceHoldsSend() {
    return this.enhanceBusy || this.rewriting;
  }

  private changeEnhanceHold(change: () => void) {
    const held = this.enhanceHoldsSend;
    change();
    this.updateSendHeld();
    if(held !== this.enhanceHoldsSend) this.options.onSendButtonChange?.();
  }

  public onSendPress() {
    if(this.state === 'idle') return this.enhanceHoldsSend;
    if(this.state === 'stopping' || this.state === 'preparing') return true;
    return !this.hasText;
  }

  private updateSendHeld() {
    const held = this.onSendPress();
    if(held === this.sendHeld) return;
    this.sendHeld = held;
    this.options.onSendHeldChange?.(held);
  }

  public async refresh() {
    const generation = ++this.refreshGeneration;
    if(!isSpeechToTextAllowed()) {
      this.langs = [];
      this.onAvailability();
      return;
    }

    if(isTinyAsrSupported()) refreshTinyAsrCatalog().catch(noop);

    const candidates = getDictationCandidates();
    const picked = (await readPickedDictationLanguages(isTinyAsrSupported())).picked
    .map((lang) => getDictationModel(lang) ? lang : getWebSpeechTag(lang));
    const asked = [...new Set([...picked, ...candidates])];

    const {onDevice, server} = await getSpeechLanguagesAvailability(asked);
    if(generation !== this.refreshGeneration) return;
    this.serverLangs = new Set(server);
    this.webSpeechLangs = new Set([...onDevice, ...server]);
    this.candidates = candidates;
    this.webSpeechLang = candidates.find((lang) => this.webSpeechLangs.has(lang));
    this.langs = asked.filter((lang) => this.webSpeechLangs.has(lang) || getDictationModel(lang));
    this.onAvailability();
    this.updateLanguage();
  }

  public setAllowed(allowed: boolean) {
    if(this.allowed === allowed) return;
    this.allowed = allowed;
    this.onAvailability();
  }

  public cancel() {
    this.abort('remove');
    this.endScreen();
  }

  public stopForHandOff() {
    if(this.state !== 'idle' || this.punctuating) this.cancel();
  }

  public get turn() {
    return this.ownership;
  }

  public settleForSend() {
    this.onDisturbed();
    this.effect?.settle();
  }

  /**
   * The message went with the draft: the dictation is settled as for the send (`settleForSend`), and its screen goes,
   * Enhance with it (Android's, once the field is empty). `turn`: the send began at that one (`turn`), and leaves one
   * started since alone (a voice message decoded late).
   */
  public finishForSend(turn?: number) {
    if(turn !== undefined && turn !== this.ownership) return;
    if(this.state !== 'idle' || this.punctuating) this.abort('fade');
    this.effect?.settle();
    this.endScreen();
  }

  private abort(light?: 'fade' | 'remove') {
    ++this.attempt;
    this.punctuating = false;
    this.abortController?.abort();
    this.abortController = undefined;
    this.session?.abort();
    this.release();
    if(light === 'fade') this.effect?.fade();
    else if(light === 'remove') this.effect?.dispose();
  }

  private onDisturbed() {
    const wasListening = this.state !== 'idle';
    const {writer} = this;
    if(wasListening || this.punctuating) this.abort('fade');
    if(wasListening) this.enterReady(writer, true);
  }

  public pressStop(): boolean {
    if(this.state === 'listening' && !this.loading) this.stop();
    else if(this.state !== 'idle' && this.state !== 'stopping') this.cancel();
    else return false;
    return true;
  }

  public async start() {
    if(this.state !== 'idle' || !this.isAvailable() || !this.canStart()) return;
    log('start');

    if(this.punctuating) this.abort('fade');
    this.endEnhance();
    const attempt = ++this.attempt;
    ++this.ownership;
    const abortController = this.abortController = new AbortController();
    const isCurrent = () => attempt === this.attempt && this.options.middleware();
    // * in the press itself, before anything is awaited: Firefox and Safari keep an AudioContext made later suspended
    const captureContext = this.captureContext = isTinyAsrSupported() ? createCaptureContext() : undefined;
    this.levelContext = captureContext ?? createLevelContext();
    this.setState('preparing');
    this.screen?.setPhase('listening');
    this.updateLanguage();
    const startEditor = this.options.getEditor();
    if(!startEditor) {
      this.cancel();
      return;
    }
    this.watchEdits(startEditor);

    let plan: DictationPlan | undefined, installed = false, chosen: string[] = [];
    try {
      chosen = await this.getChosen();
      plan = await (chosen.length ?
        planChosenDictation(chosen, this.candidates) :
        planAutomaticDictation(this.candidates, this.webSpeechLang));
      if(plan?.engine === 'tinyasr') installed = await isTinyAsrInstalled(plan.model.id);
    } catch(err) {
      log.warn('plan', err);
      if(!isCurrent()) return;
      plan = this.getWebSpeechPlan(chosen);
      if(!plan) {
        this.lang = chosen[0] || this.candidates[0];
        this.fail('Dictation.Failed');
        return;
      }
    }

    if(!isCurrent()) return;
    if(!plan) {
      this.release();
      this.endScreen();
      void this.refresh();
      return;
    }

    const {lang} = plan;
    this.lang = lang;
    const modelReady = plan.engine === 'tinyasr' && !installed ?
      this.loadModel(plan.model, isCurrent, abortController.signal) :
      undefined;
    if(plan.engine === 'tinyasr' && installed) {
      ensureTinyAsrSessionModels(plan.languages, {modelIds: [plan.model.id], explicit: true}).catch(noop);
      prewarmTinyAsr(plan.model.id, !!plan.lid);
    }
    const onGoogleServers = plan.engine === 'tinyasr' ? false : await this.prepareWebSpeech(lang, isCurrent);
    if(onGoogleServers === undefined || !isCurrent()) return;

    if(!this.canStart()) {
      this.cancel();
      return;
    }

    const microphone = acquireStream({audio: getAudioConstraints()});
    this.disposeMicrophone = microphone.dispose;
    let stream: MediaStream | undefined;
    try {
      stream = await microphone.promise;
    } catch(err) {
      log.warn('no microphone', err);
      if(isCurrent()) this.failStart('NoMicrophoneAccess');
      return;
    }

    if(!stream) return;
    const editor = this.options.getEditor();
    if(!isCurrent() || !this.canStart() || !editor || editor !== startEditor) {
      microphone.dispose();
      if(isCurrent()) this.cancel();
      return;
    }

    this.stream = stream;
    // * what plays would be heard as the person's words: it waits for as long as the microphone is held, as for a recording
    const releaseMediaPlayback = appMediaPlaybackController.setSingleMedia();
    this.disposeMicrophone = () => {
      microphone.dispose();
      // * what the person turned on meanwhile goes on: the song from before would play over it
      if(appMediaPlaybackController.getPlayingMedia()) appMediaPlaybackController.toggleSwitchers(true);
      else releaseMediaPlayback();
    };
    this.plan = plan;
    const {effect} = this;
    this.spokenLang = lang;
    this.pickedLang = undefined;
    this.detecting = plan.engine === 'tinyasr' && !!plan.lid;
    this.updateLanguage();
    // * the words go at the end of the draft, after what is there (Android's: a space between) - after a table, a photo,
    // * a map or a divider that ends it, on the line under it, never into its last cell or caption nor over the block
    editor.focusAtEnd(false, true);
    this.hasText = !editor.isEmpty();
    this.updateSendHeld();
    this.writer = this.effectWriter = new DictationWriter(
      editor,
      (text, before, after) => formatDictation(text, before, this.spokenLang, after),
      effect && ((write) => effect.write(write)),
      (text) => getUnfinishedCommand(text, this.spokenLang)
    );

    let session: DictationSession, started = false;
    const listen = () => {
      if(!session || !started || this.state !== 'preparing') return;
      this.setState('listening');
      this.updatePlaceholder();
      this.effect?.start();
      this.armSilenceTimeout();
      this.startLevel();
      if(!punctuatesItself(plan)) preparePunctuation(lang);
    };

    try {
      session = await startDictationEngine(plan, {
        track: stream.getAudioTracks()[0],
        onGoogleServers,
        context: captureContext,
        modelReady,
        signal: abortController.signal
      }, {
        onStart: () => {
          if(!isCurrent()) return;
          started = true;
          listen();
        },
        onUpdate: (finalText, interimText, joins, reset) => {
          if(!isCurrent()) return;
          const editor = this.options.getEditor();
          const {writer} = this;
          const written = editor && writer && (reset ?
            writer.rewrite(editor, finalText, interimText, joins) :
            writer.update(editor, finalText, interimText, false, joins));
          if(!written) {
            this.onDisturbed();
            return;
          }

          this.hasText = !editor.isEmpty();
          this.updateSendHeld();
          this.armSilenceTimeout();
        },
        onSpeech: (speaking) => {
          if(!isCurrent()) return;
          if(speaking) this.armSilenceTimeout();
        },
        onLanguage: (heard) => {
          if(!isCurrent()) return;
          this.spokenLang = heard;
          this.endDetection();
        },
        onNoDetection: () => isCurrent() && this.endDetection(),
        onBacklog: () => isCurrent() && this.state === 'listening' && this.stop(),
        onCaptured: () => isCurrent() && this.releaseMicrophone(),
        onEnd: (error) => isCurrent() && this.finish(error)
      });
    } catch(err) {
      log.error('start', lang, err);
      if(isCurrent()) this.failStart('Dictation.Failed');
      return;
    }

    if(!isCurrent()) {
      session.abort();
      return;
    }

    this.session = session;
    listen();
  }

  private async getChosen() {
    const {picked} = await readPickedDictationLanguages(isTinyAsrSupported());
    return picked.filter((lang) => !!getDictationModel(lang) || this.webSpeechLangs.has(getWebSpeechTag(lang)));
  }

  private getWebSpeechPlan(chosen: string[]): DictationPlan | undefined {
    const lang = chosen.length ? getLocalSpeechRecognition() && getWebSpeechTag(chosen[0]) : this.webSpeechLang;
    return lang ? {engine: 'webSpeech', lang} : undefined;
  }

  private async prepareWebSpeech(lang: string, isCurrent: () => boolean) {
    const status = await getSpeechAvailability(lang);
    if(!isCurrent()) return;
    // * a question the browser failed to answer says nothing of the device: never Google on it, and nothing downloads
    if(status === 'unknown') {
      this.fail('Dictation.Unavailable');
      return;
    }

    const onGoogleServers = status === 'unavailable' && this.serverLangs.has(lang);
    if(!onGoogleServers) this.serverLangs.delete(lang);

    if(onGoogleServers) {
      if(!readStoredText(GOOGLE_CONSENT_STORAGE_KEY)) {
        // * the popup's module only when it is asked: the composer's graph stays clear of the popups'
        const {default: askDictationViaGoogle} = await import('@components/chat/dictation/askDictationViaGoogle');
        if(!isCurrent()) return;
        const agreed = await askDictationViaGoogle(getLanguageName(lang), this.options.managers);
        if(!isCurrent()) return;
        if(!agreed) {
          this.release();
          this.endScreen();
          return;
        }

        storeChoice(GOOGLE_CONSENT_STORAGE_KEY, '1');
      }

      return true;
    }

    if(status === 'unavailable') {
      this.fail('Dictation.Unavailable');
      void this.refresh();
      return;
    }

    if(status !== 'available') {
      toastNew({langPackKey: 'Dictation.Downloading', langPackArguments: [getLanguageName(lang)]});
      const installed = await installSpeechRecognition(lang);
      if(!isCurrent()) return;
      if(!installed) {
        this.failDownload();
        return;
      }
    }

    return false;
  }

  private loadModel(model: TinyAsrModel, _isCurrent: () => boolean, signal: AbortSignal) {
    const load = this.modelLoad = {};
    const isCurrent = () => _isCurrent() && this.modelLoad === load;
    this.loading = true;
    this.loaded = undefined;
    this.updatePlaceholder();
    const ready = downloadDictationModel(model.id, {
      signal,
      missingOnly: true,
      onProgress: (loaded, total) => {
        if(!isCurrent() || !(total > 0)) return;
        const mb = getModelDownloadMb(loaded, total);
        const was = this.loaded && getModelDownloadMb(this.loaded.loaded, this.loaded.total);
        if(was?.[0] === mb[0] && was[1] === mb[1]) return;
        this.loaded = {loaded, total};
        this.updatePlaceholder();
      }
    }).then(() => {
      if(isCurrent()) this.endModelLoad();
    }, (err) => {
      if(isCurrent()) {
        log.warn('model download', model.id, err);
        this.abort('fade');
        this.failDownload();
      }

      throw err;
    });
    ready.catch(() => {});
    return ready;
  }

  private endModelLoad() {
    if(!this.modelLoad) return;
    this.modelLoad = undefined;
    this.loading = false;
    this.loaded = undefined;
    this.updatePlaceholder();
    if(this.state === 'stopping') this.screen?.setPhase('finishing');
    this.armSilenceTimeout();
  }

  private updatePlaceholder() {
    const {setPlaceholder} = this.options;
    if(!setPlaceholder) return;
    let placeholder: HTMLElement | undefined;
    if(this.state === 'idle') {
      if(!this.placeholderShown) return;
      placeholder = undefined;
    } else if(this.loading || this.state === 'listening') {
      placeholder = getListeningText(this.loading ? this.loaded ?? {loaded: 0, total: 0} : undefined);
    } else return;
    this.placeholderShown = !!placeholder;
    setPlaceholder(placeholder);
  }

  private canStart() {
    return this.allowed && !!this.options.getEditor() && this.options.canStart?.() !== false;
  }

  private stop() {
    this.setState('stopping');
    this.stopLevel();
    // Keep Discard available while the stopped recognizer is still waiting for its initial model download.
    this.screen?.setPhase('finishing', this.loading);
    this.session?.stop();
    const timeout = this.plan ? getStopTimeout(this.plan) : undefined;
    if(timeout === undefined) return;
    const attempt = this.attempt;
    this.stopTimeout = window.setTimeout(() => {
      if(attempt === this.attempt) this.finish();
    }, timeout);
  }

  private finish(error?: string) {
    const editor = this.options.getEditor();
    const {writer, lang, plan} = this;
    const handedOff = this.handedOffAttempt === this.attempt;
    this.handedOffAttempt = undefined;
    if(editor) writer?.commit(editor);
    this.abort();
    if(editor && writer && !(plan && punctuatesItself(plan))) void this.punctuate(editor, writer, lang);
    else this.effect?.fade();
    this.enterReady(writer, handedOff);

    if(!error || QUIET_ERRORS.has(error)) return;
    log.warn('ended with', error, this.lang);
    if(error === 'language-not-supported') {
      this.fail('Dictation.Unavailable');
      void this.refresh();
    } else if(error === 'not-allowed' || error === 'service-not-allowed') {
      this.fail('NoMicrophoneAccess');
    } else if(error === 'audio-capture' || error === 'audio') {
      this.fail('CallSettings.MicrophoneUnavailable');
    } else if(error === 'network') {
      this.fail('Dictation.Network');
    } else {
      this.fail('Dictation.Failed');
    }
  }

  private async punctuate(editor: ChatInputEditor, writer: DictationWriter, lang: string) {
    const attempt = this.attempt;
    const dictated = writer.getDictated(editor);
    if(dictated) {
      this.punctuating = true;
      const restored = await restorePunctuation(dictated.text, dictated.before, lang);
      if(attempt !== this.attempt) return;
      this.punctuating = false;
      if(restored && restored !== dictated.text && this.options.getEditor() === editor) {
        writer.replaceDictated(editor, restored);
      }
    }

    this.effect?.fade();
  }

  private endOnFailure() {
    this.release();
    if(this.screen?.currentPhase !== 'ready') this.endScreen();
  }

  private fail(langPackKey: LangPackKey) {
    this.endOnFailure();
    toastNew({langPackKey, langPackArguments: [getDictationLanguageName(this.lang)]});
  }

  private failDownload() {
    this.endOnFailure();
    toastModelDownloadFailed(this.lang);
  }

  private failStart(langPackKey: LangPackKey) {
    this.abort();
    this.fail(langPackKey);
  }

  /**
   * The person's own changes of the field stop the dictation; once its capture is over, the field is watched for as long
   * as the light over the last words is (`effect.onEnd`): a change then takes the punctuation still to come and the light
   */
  private watchEdits(editor: ChatInputEditor) {
    const {input} = editor;
    const stop = () => {
      if(!this.writer) {
        if(this.state === 'preparing') this.cancel();
        return;
      }

      this.onDisturbed();
    };
    // * Escape is not an edit: it is the Stop (`escapeItem`); nor is the send shortcut, which goes through the send
    // * button's guard (`onSendPress`, in the composer's send) and waits for the last words as a press of it does
    const intent = (e: Event) => {
      // * by the type: in Document PiP the event is not an instance of this window's KeyboardEvent
      if(e.type !== 'keydown') return stop();
      const key = e as KeyboardEvent;
      if(isEditKey(key) && !isSendShortcutPressed(key)) stop();
    };
    this.unwatchFieldChanges();
    const unobserve = this.unwatchField = observeFieldChanges(input, () => {
      if(this.unwatchField !== unobserve) return;
      if(this.state === 'preparing' && !this.writer) {
        this.cancel();
        return;
      }

      if(this.options.getEditor() === editor && this.effectWriter?.isIntact(editor)) return;
      this.onDisturbed();
      this.effect?.settle();
    });
    // * no `touchstart`: a touch may only scroll the draft; a tap sends its mousedown after it, before the caret moves
    const intents = ['keydown', 'beforeinput', 'compositionstart', 'mousedown', 'paste', 'cut', 'drop'];
    intents.forEach((type) => input.addEventListener(type, intent, true));
    this.unwatchEdits = () => intents.forEach((type) => input.removeEventListener(type, intent, true));
  }

  private unwatchFieldChanges() {
    this.unwatchField?.();
    this.unwatchField = undefined;
  }

  private releaseMicrophone() {
    this.disposeMicrophone?.();
    this.disposeMicrophone = this.stream = undefined;
  }

  private release() {
    this.unwatchEdits?.();
    this.unwatchEdits = undefined;
    if(!this.effect?.isRunning) this.unwatchFieldChanges();
    clearTimeout(this.silenceTimeout);
    clearTimeout(this.stopTimeout);
    this.loading = false;
    this.modelLoad = this.loaded = undefined;
    this.stopLevel();
    this.releaseMicrophone();
    if(this.levelContext && this.levelContext !== this.captureContext) this.levelContext.close().catch(noop);
    this.captureContext?.close().catch(noop);
    this.session = this.writer = this.plan = this.captureContext = this.levelContext = undefined;
    this.setState('idle');
    this.updatePlaceholder();
  }

  private startLevel() {
    this.stopLevel();
    const {levelContext, stream} = this;
    if(!stream) return;
    try {
      if(levelContext) this.levelAnalyser = new StreamRmsAnalyser(levelContext, stream, 512);
    } catch{}
    this.levelInterval = window.setInterval(() => {
      if(this.state !== 'listening') return;
      const level = peakToVoiceLevel(this.levelAnalyser?.getPeak() ?? 0);
      this.screen?.setLevel(level);
      this.effect?.setLevel(level);
    }, LEVEL_PERIOD);
  }

  private stopLevel() {
    clearInterval(this.levelInterval);
    this.levelInterval = undefined;
    this.levelAnalyser?.disconnect();
    this.levelAnalyser = undefined;
    this.effect?.setLevel(undefined);
  }

  private armSilenceTimeout() {
    clearTimeout(this.silenceTimeout);
    // Count silence only after the model loads. Until then the capture backlog limits how long audio can wait.
    if(this.loading) return;
    const attempt = this.attempt;
    this.silenceTimeout = window.setTimeout(() => {
      if(attempt === this.attempt && this.state === 'listening') this.stop();
    }, SILENCE_TIMEOUT);
  }

  private setState(state: DictationState) {
    const wasActive = this.state !== 'idle';
    if(this.state === state) return;
    this.state = state;
    this.toggleEscape(state === 'preparing' || state === 'listening');
    this.updateSendHeld();
    if(wasActive !== (state !== 'idle')) this.options.onActiveChange?.(state !== 'idle');
    this.options.onStateChange?.();
  }

  private toggleEscape(on: boolean) {
    if(on && !this.escapeItem && Modes.a11y) {
      const item: NavigationItem = this.escapeItem = {
        type: 'dictation',
        onPop: () => {
          if(this.escapeItem === item) this.escapeItem = undefined;
          this.pressStop();
        },
        noHistory: true,
        noBlurOnPop: true
      };
      appNavigationController.pushItem(item);
    } else if(!on && this.escapeItem) {
      const item = this.escapeItem;
      this.escapeItem = undefined;
      appNavigationController.removeItem(item);
    }
  }

  private onAvailability() {
    if(!this.isAvailable()) this.cancel();
    this.options.onAvailabilityChange?.();
  }

  private endDetection() {
    this.detecting = false;
    this.updateLanguage();
  }

  private updateLanguage() {
    const lang = this.pickedLang ?? this.spokenLang ?? this.lang;
    this.screen?.setLanguage((this.detecting && !this.pickedLang) ? undefined : lang);
  }

  private enterReady(writer: DictationWriter | undefined, keepCaret?: boolean) {
    const editor = this.options.getEditor();
    const wrote = !!writer && !!editor && writer.hasWritten() && !!editor.getRichValue(false).value.trim();
    if(!this.screen || !wrote) {
      this.endScreen();
      return;
    }

    this.screen.setPhase('ready');
    this.endDetection();
    if(!keepCaret) editor.focusAtEnd(this.options.mayFocusField?.() !== false, true);
    this.watchReady(editor);
    void this.showEnhance(editor);
  }

  private watchReady(editor: ChatInputEditor) {
    this.unwatchReady?.();
    const {input} = editor;
    const check = () => queueMicrotask(() => {
      if(this.screen?.currentPhase !== 'ready') return;
      if(this.options.getEditor() !== editor) this.endScreen();
      else if(!this.endReadyIfEmpty(editor)) this.enhance?.refresh();
    });
    input.addEventListener('input', check);
    this.unwatchReady = () => input.removeEventListener('input', check);
  }

  private async showEnhance(editor: ChatInputEditor) {
    const {enhance: enhanceOptions, managers} = this.options;
    if(this.enhance || !enhanceOptions || !managers || !enhanceOptions.isAllowed()) return;
    const generation = ++this.enhanceGeneration;
    const {visuals} = this.options;
    const input = visuals?.input ?? editor.input;
    const isCurrent = () => this.options.getEditor() === editor && this.screen?.currentPhase === 'ready';
    const {default: createEnhanceControl} = await import('@components/chat/dictation/enhance/control');
    if(generation !== this.enhanceGeneration || !isCurrent() || this.enhance) return;
    const getText = (): TextWithEntities => isCurrent() ? getAiEditorRequest(input, editor).text : {_: 'textWithEntities', text: '', entities: []};
    const control = this.enhance = createEnhanceControl({
      peerId: enhanceOptions.peerId(),
      managers,
      getText,
      // * a style is asked for the draft as it is shown: the punctuation still to be put in is not put in any more (it
      // * would change the draft under the style, whose answer would then be dropped as if the person had edited it)
      takeText: () => {
        if(this.punctuating) this.abort('fade');
        return getText();
      },
      getRichMessage: () => isCurrent() ? getAiEditorRequest(input, editor).richMessage : undefined,
      capture: () => {
        const isSame = captureInputContent(input, editor);
        return () => isSame(this.options.getEditor());
      },
      refuses: () => showMediaUploadingError(editor),
      setBusy: (busy) => this.setEnhanceBusy(busy, editor, enhanceOptions.root),
      applyText: (next, _how, _source, extra) => this.applyEnhanced(editor, next, enhanceOptions.root, () => {
        return isCurrent() && extra?.isUnchanged?.() !== false;
      }, extra?.richMessage, extra?.onWritten)
    });
    this.screen.setEnhance(control.element);
  }

  private startRewrite(visuals: NonNullable<ComposerDictationOptions['visuals']>, root: HTMLElement) {
    const rewrite = this.rewrite = new AiRewriteEffect({field: visuals.field, root, textBox: visuals.textBox, input: visuals.input});
    rewrite.start();
    return rewrite;
  }

  private setEnhanceBusy(busy: boolean, editor: ChatInputEditor, root: HTMLElement) {
    this.changeEnhanceHold(() => this.enhanceBusy = busy);
    this.screen?.setBusy(busy);
    const {visuals} = this.options;
    if(busy) {
      if(!visuals) return;
      this.rewrite?.stop();
      this.startRewrite(visuals, root);
      return;
    }

    const {rewrite} = this;
    // A successful style starts applying in the same task as the busy state clears, so defer turning off its light.
    queueMicrotask(() => {
      if(this.rewrite === rewrite && !this.rewriting) {
        rewrite?.stop();
        if(this.rewrite === rewrite) this.rewrite = undefined;
      }
    });
  }

  private async applyEnhanced(
    editor: ChatInputEditor,
    next: TextWithEntities,
    root: HTMLElement,
    isCurrent: () => boolean,
    richMessage?: RichMessage,
    onWritten?: () => void
  ) {
    if(!isCurrent()) return false;
    const {visuals} = this.options;
    let rewrite = this.rewrite;
    if(!rewrite && visuals) {
      rewrite = this.startRewrite(visuals, root);
    }

    const replace = () => {
      if(!isCurrent() || showMediaUploadingError(editor)) return false;
      const applied = editor.replaceAllAsHistoryStep(next, richMessage);
      if(applied) {
        onWritten?.();
        editor.focusAtEnd(false, true);
      }

      return applied;
    };

    this.changeEnhanceHold(() => this.rewriting = true);
    try {
      return rewrite ? await rewrite.reveal(replace) : replace();
    } finally {
      this.changeEnhanceHold(() => this.rewriting = false);
      if(this.rewrite === rewrite) this.rewrite = undefined;
    }
  }

  private endReadyIfEmpty(editor: ChatInputEditor) {
    if(editor.getRichValue(false).value.trim()) return false;
    this.endScreen();
    return true;
  }

  public refreshEnhance() {
    const editor = this.options.getEditor();
    if(this.screen?.currentPhase !== 'ready' || !editor || this.endReadyIfEmpty(editor)) return;
    if(this.isEnhanceAllowed()) void this.showEnhance(editor);
    else if(this.enhance && !this.enhanceHoldsSend) this.dropEnhance();
  }

  private isEnhanceAllowed() {
    const {enhance, managers} = this.options;
    return !!enhance && !!managers && enhance.isAllowed();
  }

  private endEnhance() {
    this.unwatchReady?.();
    this.unwatchReady = undefined;
    this.dropEnhance();
  }

  private dropEnhance() {
    ++this.enhanceGeneration;
    const {enhance} = this;
    this.enhance = undefined;
    this.changeEnhanceHold(() => this.enhanceBusy = false);
    this.rewrite?.stop();
    this.rewrite = undefined;
    if(!enhance) return;
    enhance.reset();
    this.screen?.setEnhance(undefined);
    enhance.dispose();
  }

  private endScreen(now?: boolean, how?: 'discard') {
    const {enhance} = this;
    if(enhance && !now) {
      this.enhance = undefined;
      enhance.reset();
      void enhance.leave().then(() => enhance.dispose());
    }

    this.endEnhance();
    if(now) this.screen?.dispose();
    else void this.screen?.hide(how);
  }

  private discard() {
    const editor = this.options.getEditor();
    if(editor && this.writer) {
      this.effect?.fadeOutWords(this.writer.getDictatedRanges(editor));
      this.writer.discard(editor);
    }

    this.abort('fade');
    this.effect?.settle();
    this.endScreen(false, 'discard');
  }

  private async getLanguageButtons(): Promise<ButtonMenuItemOptionsVerifiable[]> {
    if(!this.langs.length) return [];
    const {onDevice: browserOnDevice, server} = await getSpeechLanguages();
    const modelLanguages = getDictationModelLanguages();
    const installed = modelLanguages.length ? await getInstalledTinyAsrModels().catch((): string[] => []) : [];
    const sizes = new Map<string, Promise<number>>();
    const autoDetect = isDictationAutoDetect();
    return getDictationLanguageButtons({
      own: this.langs,
      onDevice: [...browserOnDevice, ...modelLanguages],
      server: server.filter((lang) => !getDictationModel(lang)),
      isOwnViaGoogle: (lang) => this.serverLangs.has(lang) && !getDictationModel(lang),
      label: async(lang, name) => {
        const model = pickDictationModel(lang, installed);
        if(!model || installed.includes(model.id)) return name;
        if(!sizes.has(model.id)) sizes.set(model.id, getDownloadBytes(model.id).catch(() => 0));
        const bytes = await sizes.get(model.id);
        return bytes ? I18n.format('Dictation.DownloadSize', true, [name, formatBytes(bytes).textContent]) : name;
      },
      autoDetect,
      chosen: getPickedDictationLanguages(installed, autoDetect),
      onAutoDetect: () => setDictationAutoDetect(true),
      onPick: (lang, onGoogleServers) => this.pick(lang, onGoogleServers),
      onPickVariant: (base, tag) => this.pickVariant(base, tag)
    });
  }

  private pick(lang: string, onGoogleServers: boolean) {
    const restart = this.state === 'listening' || this.state === 'preparing';
    if(onGoogleServers) this.serverLangs.add(lang);
    if(!getDictationModel(lang)) {
      this.webSpeechLangs.add(lang);
      if(!this.langs.includes(lang)) this.langs.unshift(lang);
    }

    selectDictationLanguage(lang);
    if(!restart) {
      void this.downloadModel(lang);
      return;
    }

    if(this.state === 'listening' && this.session?.setLanguage && getDictationModel(lang)) {
      void this.switchLanguage(lang, this.downloadModel(lang, this.abortController?.signal));
      return;
    }

    this.cancel();
    void this.start();
    void this.downloadModel(lang, this.abortController?.signal);
  }

  private async switchLanguage(lang: string, downloaded: Promise<void>) {
    const {attempt, session} = this;
    const generation = ++this.switchGeneration;
    const isCurrent = () => generation === this.switchGeneration && attempt === this.attempt && session === this.session && this.state === 'listening';
    this.pickedLang = getDictationTag(lang);
    this.updateLanguage();
    let plan: DictationPlan | undefined, installed = false;
    try {
      plan = await planChosenDictation([lang], this.candidates);
      await downloaded;
      installed = plan.engine === 'tinyasr' && await isTinyAsrInstalled(plan.model.id);
    } catch(err) {
      log.warn('switch language', lang, err);
    }

    if(!isCurrent()) return;
    this.pickedLang = undefined;
    if(!installed || plan?.engine !== 'tinyasr') {
      this.updateLanguage();
      toastModelDownloadFailed(getDictationTag(lang));
      return;
    }

    this.plan = plan;
    this.lang = this.spokenLang = plan.lang;
    this.endDetection();
    this.endModelLoad();
    this.updatePlaceholder();
    session?.setLanguage?.({modelId: plan.model.id, languages: plan.languages});
  }

  private pickVariant(base: string, tag: string) {
    setDictationVariant(base, tag);
    this.pick(base, false);
  }

  private async downloadModel(lang: string, signal?: AbortSignal) {
    if(!getDictationModel(lang)) return;
    // * the account the pick was made in: one the tab switched away from meanwhile downloads nothing through the next
    const accountSession = this.options.managers ? getManagersSession(this.options.managers) : getAccountSession();
    try {
      const model = pickDictationModel(lang, await getInstalledTinyAsrModels());
      if(!model || await getTinyAsrModelStatus(model.id) !== 'missing' || isSessionLeaving(accountSession)) return;
      await downloadDictationModel(model.id, {manual: true, missingOnly: true, signal});
    } catch(err) {
      if(signal?.aborted) return;
      log.warn('model download', lang, err);
      if(this.state === 'idle' && this.options.middleware()) toastModelDownloadFailed(getDictationTag(lang));
    }
  }

  public attachLanguageMenu(target: HTMLElement, click: boolean) {
    return attachDictationLanguageMenu(target, {
      getButtons: () => this.getLanguageButtons(),
      listenForClick: click,
      middleware: this.options.middleware
    });
  }

  private openSettings() {
    // The recognizer may finish after Settings opens, by which point Settings owns the focus.
    this.handedOffAttempt = this.attempt;
    this.pressStop();
    openSettingsTab(hotReloadGuard.appSidebarLeft, hotReloadGuard.tabs.AppSpeechToTextTab);
  }
}
