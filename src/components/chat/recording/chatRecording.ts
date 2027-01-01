// `import type ChatInput` is intentionally TYPE-ONLY to avoid a runtime import
// cycle (ChatInput constructs this class at runtime).

import getKnownDuration from '@helpers/getKnownDuration';
import noop from '@helpers/noop';
import type ChatInput from '../input';
import {getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import {POSTING_NOT_ALLOWED_MAP} from '@components/chat/postingNotAllowedMap';
import {ChatType} from '../chatType';
import {getMiddleware, type Middleware} from '@helpers/middleware';
import opusDecodeController from '@lib/opusDecodeController';
import VoiceWaveformAnalyser from '@helpers/voiceWaveformAnalyser';
import LiveWaveformAnalyser from '@helpers/voiceRecorder/liveWaveformAnalyser';
import getMicrophoneConstraints from '@helpers/voiceRecorder/microphoneConstraints';
import startAudioContext from '@helpers/startAudioContext';
import NativeVoiceRecorder, {isNativeVoiceRecorderSupported} from '@helpers/voiceRecorder/nativeVoiceRecorder';
import NativeVideoRecorder, {isNativeVideoRecorderSupported} from '@helpers/videoRecorder/nativeVideoRecorder';
import VoiceRecordingPanel from '@components/chat/voiceRecording/voiceRecordingPanel';
import {createVideoRecordingPanel, VideoRecordingPanelHandle} from '@components/chat/recording/videoRecordingPanel';
import {appSettings} from '@stores/appSettings';
import {toast, toastNew} from '@components/toast';
import {Listener} from '@helpers/listenerSetter';
import appNavigationController, {NavigationItem} from '@components/appNavigationController';
import findUpClassName from '@helpers/dom/findUpClassName';
import blurActiveElement from '@helpers/dom/blurActiveElement';
import {getChatTarget, isSameChatTarget} from '@components/chat/chatTarget';
import {attachClickEvent, simulateClickEvent} from '@helpers/dom/clickEvent';
import {fastRaf} from '@helpers/schedulers';
import showPeerPopup from '@components/popups/peer';
import appMediaPlaybackController from '@components/appMediaPlaybackController';
import toHHMMSS from '@helpers/string/toHHMMSS';
import contextMenuController from '@helpers/contextMenuController';
import {ChatRights} from '@appManagers/appChatsManager';
import type {MessageSendingParams} from '@appManagers/appMessagesManager';
import createContextMenu from '@helpers/dom/createContextMenu';
import {PAYMENT_REJECTED, PaymentConfirmation, UserConfirmationResult} from '@components/chat/paidMessagesInterceptor';
import {createPosterFromMedia} from '@helpers/createPoster';
import type {MediaSize} from '@helpers/mediaSize';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import type VoiceLiveText from '@components/chat/dictation/liveText';
import type {LiveTextSource} from '@components/chat/dictation/liveText';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import openSettingsTab from '@components/openSettingsTab';
import rootScope from '@lib/rootScope';
import Modes from '@config/modes';

const RECORD_MIN_TIME = 500;
// Match the official clients' 60-second limit for round video notes.
const VIDEO_RECORD_MAX_MS = 60_000;
// * how long a recorder let go before it was shown may take to report its end before the next press is let through
const STALE_RECORDER_STOP_TIMEOUT = 5000;

// Mirrors the module-local CLASS_NAME in input.ts (`'chat-input'`). The
// outside-click guards installed while recording test the click target against
// this class to decide whether a click is "inside" the chat input.
const CLASS_NAME = 'chat-input';

export default class ChatRecording {
  private recorder: any;
  private videoRecorder: NativeVideoRecorder;
  private waveformAnalyser: VoiceWaveformAnalyser | undefined;
  private liveWaveformAnalyser: LiveWaveformAnalyser | undefined;
  public active = false;
  // Use the recorder chosen at session start so changing the saved voice or video preference cannot change which recorder is stopped.
  private recordingType: 'voice' | 'video' = 'voice';
  private recordPaused = false;
  private recordCanceled = false;
  private recordStopRequested = false;
  // * a start still waiting for the microphone or the camera finds the chat gone (an account switch closes it)
  private destroyed = false;
  private recordStartTime = 0;
  private recordAccumulatedMs = 0;
  private recordingOverlayListener: Listener | undefined;
  private outsideGuardHolds = new Map<object, (() => Element) | undefined>();
  private recordingTarget: () => boolean;
  private targetGeneration = 0;
  private recordingNavigationItem: NavigationItem | undefined;
  private discardPopup: ReturnType<typeof showPeerPopup> | undefined;
  private recordingModeMenu: ReturnType<typeof createContextMenu>;
  private voiceRecordingPanel: VoiceRecordingPanel;
  private videoRecordingPanel: VideoRecordingPanelHandle | undefined;
  private playbackAudio: HTMLAudioElement | undefined;
  private playbackObjectUrl: string | undefined;
  private playbackRafId: number | undefined;
  private playbackMiddleware = getMiddleware();
  private voiceMenuClickGuard: ((e: MouseEvent) => void) | undefined;
  private videoPlaybackObjectUrl: string | undefined;
  // Audio tap for the live waveform during video recording. The MediaRecorder
  // doesn't expose PCM, so we open a parallel AudioContext on a CLONE of the
  // stream's audio track (tapping the original track that MediaRecorder is
  // recording starves both consumers → silent recording + flat waveform).
  private videoAudioContext: AudioContext | undefined;
  private videoWaveformStream: MediaStream | undefined;
  private videoPlaybackRafId: number | undefined;
  // The camera of a finished round video is let go after its preview has faded; a recording
  // started before that must not have its own camera let go by this timer.
  private videoReleaseTimeout: ReturnType<typeof setTimeout> | undefined;
  private videoLimitReached = false;
  // True from the moment a recording is requested until start() resolves —
  // blocks a duplicate start during the camera warm-up wait.
  private isStartingRecording = false;

  public get busy() {
    return this.active || this.isStartingRecording;
  }
  // Set when a left-button long-press on the record button opens the mode-switch
  // menu, so the click that ends the press doesn't also start a recording.
  private recordModeLongPressed = false;
  private pinnedEphemeralSendingParams: MessageSendingParams | undefined;
  // whether the recording goes as an ephemeral message, kept till it has stopped: the pinned params are taken
  // as its data comes, and the native recorders hand their data over before they say they have stopped
  private recordingEphemeral = false;
  private sendSnapshot: ReturnType<ChatRecording['takeSendSnapshot']> | undefined;
  private isConfirmingPayment = false;

  private releaseMediaPlayback: (() => void) | undefined;
  private liveText: VoiceLiveText | undefined;
  private liveTextNode: AudioNode | undefined;
  private afterStop: (() => void)[] = [];
  private voiceForbidden: 'rights' | 'privacy' | false | undefined;
  private voiceForbiddenRequest = 0;

  constructor(private input: ChatInput) {
    this.constructRecorder();

    const isStory = this.input.chat.type === ChatType.Stories;
    this.voiceRecordingPanel = new VoiceRecordingPanel({
      onCancel: () => this.onCancelRecordClick(),
      onPauseToggle: () => this.onPauseToggleClick(),
      onPlayToggle: () => this.onPlayToggleClick(),
      onSeek: (progress) => this.onPlaybackSeek(progress)
    });
    if(isStory) {
      this.voiceRecordingPanel.element.classList.add('night');
    }
    // The panel is an absolutely-positioned overlay inside the input row.
    // It sits *under* btnSendContainer in DOM order so the send button stays
    // on top while everything else (attach, input, emoji) is hidden via CSS.
    this.input.newMessageWrapper.insertBefore(this.voiceRecordingPanel.element, this.input.btnSendContainer);

    if(this.videoRecorder) {
      // * a story's reply is recorded over the stories viewer, which stands above the chat
      const panel = this.videoRecordingPanel = createVideoRecordingPanel(isStory);
      getOverlayRoot().append(panel.element);
    }

    this.setupRecordingModeMenu();
    this.watchVoiceForbidden();
  }

  private watchVoiceForbidden() {
    const {input} = this;
    const {listenerSetter} = input;
    const refresh = (): void => void this.refreshVoiceForbidden();
    listenerSetter.add(rootScope)('user_full_update', (userId) => {
      if(input.chat.peerId === userId.toPeerId(false)) refresh();
    });
    listenerSetter.add(rootScope)('chat_update', (chatId) => {
      if(input.chat.peerId === chatId.toPeerId(true)) refresh();
    });
  }

  public async refreshVoiceForbidden(revalidate?: boolean): Promise<void> {
    const request = ++this.voiceForbiddenRequest;
    if(!revalidate) this.voiceForbidden = undefined;
    let forbidden: 'rights' | 'privacy' | false;
    try {
      forbidden = (await this.getVoiceRestriction(false)) || false;
    } catch{
      return;
    }

    if(request !== this.voiceForbiddenRequest || this.destroyed) return;
    if(revalidate && forbidden === this.voiceForbidden) return;
    this.voiceForbidden = forbidden;
    this.input.updateSendBtn();
  }

  private async getVoiceRestriction(exemptEphemeral = true): Promise<'rights' | 'privacy' | undefined> {
    const {chat} = this.input;
    if(chat.peerId.isAnyChat()) {
      if(exemptEphemeral && this.input.isEphemeralComposerMode()) return;
      return !(await chat.canSend('send_voices')) ? 'rights' : undefined;
    }

    const userFull = await this.input.managers.appProfileManager.getProfile(chat.peerId.toUserId());
    return userFull?.pFlags.voice_messages_forbidden ? 'privacy' : undefined;
  }

  private isRecordingTargetGone() {
    return this.destroyed || !!this.recordingTarget && !this.recordingTarget();
  }

  /**
   * The composer was given another chat (`ChatInput.cleanup`, the chat's peer or topic changed at once): a recording
   * pressed in the one before is cancelled — never sent to the new one, though one whose Send was pressed goes where it
   * was to (`sendSnapshot`). One still waiting for its microphone or camera
   * finds it out as it starts
   */
  public onChatTargetChange() {
    ++this.voiceForbiddenRequest;
    this.voiceForbidden = undefined;
    if(this.active && !this.recordStopRequested && this.isRecordingTargetGone()) {
      this.onCancelRecordClick();
    }
  }

  private keepChatContext() {
    const {chat} = this.input;
    const target = getChatTarget(chat);
    const middleware = chat.middlewareHelper.get();
    const generation = this.targetGeneration;
    return () => !this.destroyed &&
      generation === this.targetGeneration &&
      middleware() &&
      isSameChatTarget(chat, target);
  }

  /**
   * The composer stops writing to what it shows (`ChatInput.onTargetLeaving`: another chat covers it, which keeps its
   * peer, topic and middleware, or its chat goes elsewhere): a press not recording yet — its checks or its device still
   * pending — is the shown chat's no more, and nothing of it (a recording, a dictation instead, a toast) happens later
   */
  public onTargetLeaving() {
    if(!this.active) ++this.targetGeneration;
    this.recordingModeMenu?.close();
  }

  public isDictationInstead(): boolean {
    const restriction = this.voiceForbidden;
    return !!restriction &&
      (restriction !== 'rights' || !this.input.isEphemeralComposerMode()) &&
      this.getActiveRecordingMediaType() === 'voice' &&
      this.input.isDictationAvailable();
  }

  private constructRecorder() {
    this.recorder = this.createVoiceRecorder();

    if(isNativeVideoRecorderSupported()) {
      try {
        this.videoRecorder = new NativeVideoRecorder({
          width: 400,
          height: 400,
          frameRate: 30,
          videoBitsPerSecond: 1_200_000,
          audioBitsPerSecond: 64_000
        });
      } catch(err) {
        console.error('NativeVideoRecorder constructor error:', err);
      }
    }

    if(!this.recorder) {
      return;
    }

    attachClickEvent(this.input.btnCancelRecord, this.onCancelRecordClick, {listenerSetter: this.input.listenerSetter});

    this.wireVoiceRecorder(this.recorder);

    if(this.videoRecorder) {
      this.videoRecorder.onstop = () => {
        const videoPanel = this.videoRecordingPanel;
        const circle = videoPanel?.element.querySelector<HTMLElement>('.video-recording-circle');
        if(videoPanel && circle && this.isStoppedToSend()) {
          this.input.chat.bubbles?.sendFlights?.captureRound({circle, video: videoPanel.previewVideo});
        }

        this.setRecording(false);
        this.videoLimitReached = false;
        this.input.chatInput.classList.remove('is-locked');
        this.stopVideoPlayback();
        this.teardownVideoWaveform();
        // Reset the voice panel (in place) + fade out the round preview. The
        // camera is kept alive through the fade (see NativeVideoRecorder), so
        // the last frame fades instead of cutting to black — release it after.
        this.voiceRecordingPanel?.setMode('recording');
        this.voiceRecordingPanel?.clearPeaks();
        this.videoRecordingPanel?.reset();
        this.videoReleaseTimeout = setTimeout(() => {
          this.videoReleaseTimeout = undefined;
          this.videoRecorder?.releaseStream();
        }, 300);
        this.setVoiceRecordingMenuGuard(false);
      };

      this.videoRecorder.ondataavailable = (blob: Blob) => this.sendRoundVideo(blob);
    }
  }

  private async sendRoundVideo(blob: Blob) {
    this.handMediaPlaybackBack();

    this.removeOutsideGuard();

    if(this.recordingNavigationItem) {
      appNavigationController.removeItem(this.recordingNavigationItem);
      this.recordingNavigationItem = undefined;
    }

    if(this.recordCanceled) {
      return;
    }

    // Grab a poster from the still-live camera frame *before* anything
    // awaits — gives the optimistic (uploading) bubble something to show
    // instead of a black circle while the upload runs.
    const thumbPromise = this.captureVideoPoster();
    const {dictationTurn, sendingParams, isEphemeral, duration, isShown, isUntouched, clearsDraft, isConfirmed, preparePayment} = this.sendSnapshot ?? this.takeSendSnapshot();
    if(!(await isConfirmed())) {
      return;
    }

    // * before the payment, whose Undo starts as it is prepared: the message has to be queued before that ends
    const thumb = await thumbPromise;
    if(!(await preparePayment())) return;

    // * the draft and the reply it went with are cleared, not one begun while it waited, nor a dictation's started
    // * since, nor anything of a chat the composer shows now
    const shown = isShown(), untouched = isUntouched();
    if(untouched && !isEphemeral) this.input.expectOwnDraftClears(1);
    // The Blob already carries the recorder's mime type. We hand it to
    // sendFile with isRoundMessage=true so the documentAttributeVideo flag
    // gets `round_message=true` (see appMessagesManager.sendFile).
    this.input.managers.appMessagesManager.sendFile({
      ...sendingParams,
      file: blob,
      isRoundMessage: true,
      isMedia: true,
      duration,
      // The capture is square at the configured size; appMessagesManager
      // reads w/h off the file when omitted here, but providing them makes
      // the optimistic message render correctly.
      width: 400,
      height: 400,
      objectURLBlob: blob,
      thumb,
      clearDraft: clearsDraft()
    });

    if(shown) this.onRecordingSent(untouched, isEphemeral, dictationTurn);
  }

  private createVoiceRecorder() {
    let recorder: any;
    const config = {
      // encoderBitRate: 32,
      // encoderPath: "../dist/encoderWorker.min.js",
      encoderSampleRate: 48000,
      monitorGain: 0,
      numberOfChannels: 1,
      recordingGain: 1,
      reuseWorker: true
    };

    if(isNativeVoiceRecorderSupported()) {
      try {
        recorder = new NativeVoiceRecorder(config);
      } catch(err) {
        console.error('NativeVoiceRecorder constructor error:', err);
      }
    }

    if(!recorder) {
      const Recorder = (window as any).Recorder;
      if(Recorder) try {
        recorder = new Recorder(config);
      } catch(err) {
        console.error('Recorder constructor error:', err);
      }
    }

    return recorder;
  }

  private wireVoiceRecorder(recorder: any) {
    recorder.onstop = () => {
      this.closeLiveText();
      this.setRecording(false);
      this.input.chatInput.classList.remove('is-locked');
      this.afterStop.splice(0).forEach((callback) => callback());

      if(this.waveformAnalyser) {
        this.waveformAnalyser.finish();
        this.waveformAnalyser = undefined;
      }
      this.teardownLiveWaveform();
      this.stopPlayback();
      // Any menu-open click guard from the SendMenu is now meaningless —
      // recording is over.
      this.setVoiceRecordingMenuGuard(false);
    };

    // * as in tdesktop, a take that can no longer be recorded is discarded
    recorder.onerror = (err: Error) => {
      toast(err.message || err.name);
      this.onCancelRecordClick();
    };

    recorder.ondataavailable = async(typedArray: Uint8Array) => {
      this.handMediaPlaybackBack();

      this.removeOutsideGuard();

      if(this.recordingNavigationItem) {
        appNavigationController.removeItem(this.recordingNavigationItem);
        this.recordingNavigationItem = undefined;
      }

      const waveform = this.waveformAnalyser?.finish();
      this.waveformAnalyser = undefined;

      if(this.recordCanceled) {
        return;
      }

      // * the dictation of the composer as the recording ends: one started while it decodes is the next message's, and
      // * the duration is as long as it was recorded, not as long as the questions below kept it waiting
      const {dictationTurn, sendingParams, isEphemeral, duration, isShown, isUntouched, clearsDraft, isConfirmed, preparePayment} = this.sendSnapshot ?? this.takeSendSnapshot();

      // * what is not sent lets the decoder go too, as the send does once it is decoded
      if(!(await isConfirmed())) {
        opusDecodeController.setKeepAlive(false);
        return;
      }

      const dataBlob = new Blob([typedArray as BlobPart], {type: 'audio/ogg'});
      // тут objectURL ставится уже с audio/wav
      // * the WAV is only for the sender's own bubble to play before the upload is done: on a failure the message goes
      // * without it, played as recorded where the browser plays Ogg. Decoded before the payment, whose Undo starts as
      // * it is prepared: the message has to be queued before that ends, and a decoder gives up only after 10 s
      const objectURLBlob = await opusDecodeController.decode(typedArray, false).then((result) => result.blob, (err) => {
        console.error('voice message decode error', err);
        return opusDecodeController.isPlaySupported() ? dataBlob : undefined;
      });
      opusDecodeController.setKeepAlive(false);

      if(!(await preparePayment())) return;

      const shown = isShown(), untouched = isUntouched();
      // * the clear comes back after the field moved on to the next message (a dictation started since among them): it
      // * is this send's, not that message's to take (`ChatInput.expectOwnDraftClears`)
      if(untouched && !isEphemeral) this.input.expectOwnDraftClears(1);
      this.input.managers.appMessagesManager.sendFile({
        ...sendingParams,
        file: dataBlob,
        isVoiceMessage: true,
        isMedia: true,
        duration,
        waveform,
        objectURLBlob,
        clearDraft: clearsDraft()
      });

      // * the field, the reply and the read mark are the chat's it was sent in, not another one's shown since
      if(shown) this.onRecordingSent(untouched, isEphemeral, dictationTurn);
    };
  }

  private onCancelRecordClick = (e?: Event) => {
    if(e) {
      cancelEvent(e);
    }

    this.recordCanceled = true;
    this.stopPlayback();
    this.stopVideoPlayback();
    this.stopActiveRecorder();
    if(this.recordingType === 'voice') {
      opusDecodeController.setKeepAlive(false);
    }
  };

  private handMediaPlaybackBack() {
    this.releaseMediaPlayback?.();
    this.releaseMediaPlayback = undefined;
  }

  /**
   * A recording went from the composer that still shows its chat: the server's clear of the draft is taken as this send's
   * (`expectOwnDraftClears`), so the field lets go here of what it clears (a draft from another device that filled it
   * meanwhile), as it would on that clear - and is not filled again from the draft the worker keeps, which a send that
   * can be undone (a paid one) clears only once it goes
   */
  private onRecordingSent(untouched: boolean, isEphemeral: boolean, dictationTurn: number) {
    this.input.onMessageSent(untouched && !isEphemeral, untouched, isEphemeral, dictationTurn, false);
  }

  private takeSendSnapshot(paymentConfirmation?: PaymentConfirmation) {
    const {input} = this;
    const {keepsChatDraft, confirmSending} = input;
    const dictationTurn = input.getDictationTurn();
    const sendingParams = {
      ...input.chat.getMessageSendingParams(),
      ...this.pinnedEphemeralSendingParams
    };
    const isEphemeral = !!sendingParams.ephemeral;
    this.pinnedEphemeralSendingParams = undefined;
    // * the clock goes on while the device sleeps, the recording does not
    const elapsedMs = this.getRecordingElapsedMs();
    const recordedMs: number = this.recordingType === 'video' ?
      Math.min(elapsedMs, VIDEO_RECORD_MAX_MS) :
      this.recorder?.recordedMs ?? elapsedMs;
    const duration = recordedMs / 1000 | 0;
    const isPaid = !!input.chat.starsAmount;
    const middleware = input.chat.middlewareHelper.get();
    const composerState = () => [input.isInputEmpty(), input.helperType, input.replyToMsgId].join();
    const recordedWith = composerState();
    const isShown = () => !!middleware();
    const isUntouched = () => isShown() && composerState() === recordedWith && !input.isDictationNewerThan(dictationTurn);
    // * the draft of a chat left by now can be the next message's: the text typed after the recording
    const clearsDraft = () => !keepsChatDraft && isUntouched();
    // * a story's viewer closed meanwhile takes its question away, and the recording still goes
    const isConfirmed = () => input.isSendingConfirmed(confirmSending);
    /**
     * The composer may have left it meanwhile (another chat opened, the account switched): it still goes where it was
     * recorded. Its price was agreed to before it was stopped, and there is no Undo to show: the composer is another
     * chat's by now (or another account's)
     */
    const preparePayment = async() => {
      if(isEphemeral) return true;
      if(!isShown()) {
        if(isPaid && !paymentConfirmation) return false;
        if(isPaid) sendingParams.confirmedPaymentResult = {starsAmount: paymentConfirmation!.starsAmount, canUndo: false};
        return true;
      }

      const preparedPaymentResult = await input.paidMessageInterceptor.prepareStarsForPayment(1, paymentConfirmation);
      if(preparedPaymentResult === PAYMENT_REJECTED) return false;
      sendingParams.confirmedPaymentResult = preparedPaymentResult;
      return true;
    };
    return {dictationTurn, sendingParams, isEphemeral, duration, isShown, isUntouched, clearsDraft, isConfirmed, preparePayment};
  }

  private getRecordingElapsedMs() {
    if(this.recordPaused) return this.recordAccumulatedMs;
    return this.recordAccumulatedMs + (Date.now() - this.recordStartTime);
  }

  private teardownLiveWaveform() {
    if(this.liveWaveformAnalyser) {
      this.liveWaveformAnalyser.destroy();
      this.liveWaveformAnalyser = undefined;
    }
  }

  // * told as the sound comes (as tdesktop VoiceRecordBar::recordUpdated): in a hidden tab too, and not on a pause
  private announceRecording() {
    if(this.recordingEphemeral || this.recordStopRequested || this.isRecordingTargetGone()) return;
    this.input.announceActivity(this.recordingType === 'video' ? 'sendMessageRecordRoundAction' : 'sendMessageRecordAudioAction');
  }

  private onPauseToggleClick = () => {
    if(!this.active) return;
    if(this.recordingType === 'video') {
      this.onVideoPauseToggleClick();
      return;
    }
    if(!this.recorder) return;

    if(this.recordPaused) {
      this.stopPlayback();
      if(typeof this.recorder.resume === 'function') {
        this.recorder.resume();
      }
      this.recordPaused = false;
      this.recordStartTime = Date.now();
      this.voiceRecordingPanel?.setMode('recording');
      this.voiceRecordingPanel?.setSeekable(false);
      this.liveWaveformAnalyser?.setPaused(false);
      this.waveformAnalyser?.setPaused(false);
      this.liveText?.resume();
      this.startRecordingTimerLoop();
    } else {
      if(typeof this.recorder.pause !== 'function') return;
      this.recordAccumulatedMs += Date.now() - this.recordStartTime;
      this.recordPaused = true;
      this.input.announceActivity();
      this.liveWaveformAnalyser?.setPaused(true);
      this.waveformAnalyser?.setPaused(true);
      const fullPeaks = this.waveformAnalyser?.getCurrentPeaks();
      if(fullPeaks && fullPeaks.length) {
        this.voiceRecordingPanel?.setPeaks(fullPeaks);
      }
      this.voiceRecordingPanel?.setMode('paused');
      this.voiceRecordingPanel?.setPlaybackProgress(undefined);
      this.voiceRecordingPanel?.setSeekable(true);
      this.liveText?.pause();
      Promise.resolve(this.recorder.pause()).catch(() => {});
    }
  };

  private onVideoPauseToggleClick() {
    if(!this.videoRecorder) return;

    if(this.recordPaused) {
      if(this.videoLimitReached) {
        toastNew({langPackKey: 'Chat.Input.Record.VideoLimitReached'});
        return;
      }
      this.stopVideoPlayback();
      this.videoRecorder.resume();
      this.recordPaused = false;
      this.recordStartTime = Date.now();
      this.voiceRecordingPanel?.setMode('recording');
      this.voiceRecordingPanel?.setSeekable(false);
      this.liveWaveformAnalyser?.setPaused(false);
      this.waveformAnalyser?.setPaused(false);
      if(this.videoRecorder.stream) {
        this.videoRecordingPanel?.startLivePreview(this.videoRecorder.stream);
      }
      this.startVideoRecordingTimerLoop();
    } else {
      this.recordAccumulatedMs += Date.now() - this.recordStartTime;
      this.recordPaused = true;
      this.input.announceActivity();
      this.liveWaveformAnalyser?.setPaused(true);
      this.waveformAnalyser?.setPaused(true);
      const fullPeaks = this.waveformAnalyser?.getCurrentPeaks();
      if(fullPeaks && fullPeaks.length) this.voiceRecordingPanel?.setPeaks(fullPeaks);
      this.voiceRecordingPanel?.setMode('paused');
      this.voiceRecordingPanel?.setPlaybackProgress(undefined);
      this.voiceRecordingPanel?.setSeekable(true);
      this.videoRecordingPanel?.setMode('paused');
      Promise.resolve(this.videoRecorder.pause()).catch(() => {});
    }
  }

  private onPlayToggleClick = () => {
    if(!this.active || !this.recordPaused) return;
    if(this.recordingType === 'video') {
      this.onVideoPlayToggleClick();
      return;
    }
    if(this.playbackAudio && !this.playbackAudio.paused) {
      this.playbackAudio.pause();
      return;
    }
    if(this.playbackAudio && this.playbackAudio.currentTime > 0 && this.playbackAudio.currentTime < this.playbackAudio.duration) {
      this.playbackAudio.play().catch(() => {});
      return;
    }
    this.startPlaybackFromSnapshot();
  };

  private onVideoPlayToggleClick() {
    if(!this.videoRecordingPanel || !this.videoRecorder) return;
    const video = this.videoRecordingPanel.previewVideo;
    if(!video.srcObject && video.src) {
      if(video.paused) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
      return;
    }
    this.startVideoPlaybackFromSnapshot();
  }

  // The mid-recording snapshot is a non-finalized webm/mp4, so video.duration
  // is usually Infinity/NaN — fall back to the elapsed recording time we
  // already track for progress + seeking math.
  private getVideoPreviewDurationSec() {
    const video = this.videoRecordingPanel?.previewVideo;
    return getKnownDuration(video?.duration ?? 0) || this.recordAccumulatedMs / 1000;
  }

  private startVideoPlaybackFromSnapshot() {
    const snapshot = this.videoRecorder?.getSnapshot();
    if(!snapshot || !snapshot.size || !this.videoRecordingPanel) return;
    this.stopVideoPlayback();
    const videoPlaybackObjectUrl = this.videoPlaybackObjectUrl = URL.createObjectURL(snapshot);
    const video = this.videoRecordingPanel.previewVideo;
    video.srcObject = null;
    // Unmute for preview (it was muted while mirroring the live camera to
    // avoid feedback). volume + removeAttribute guard against a sticky
    // muted-autoplay state.
    video.muted = false;
    video.volume = 1;
    video.removeAttribute('muted');
    video.loop = false;
    video.src = videoPlaybackObjectUrl;
    const setPlaying = (p: boolean) => {
      this.videoRecordingPanel?.setPlaying(p);
      this.voiceRecordingPanel?.setPlaying(p);
    };
    // Per-frame tick — `timeupdate` only fires every ~250ms, which looks jerky;
    // a rAF loop reading currentTime each frame keeps the timer/ring/playhead
    // smooth.
    const tick = () => {
      if(this.videoPlaybackRafId === undefined) return;
      const dur = this.getVideoPreviewDurationSec();
      if(dur) {
        const progress = Math.max(0, Math.min(1, video.currentTime / dur));
        this.voiceRecordingPanel?.setPlaybackProgress(progress);
        this.videoRecordingPanel?.setProgress(progress);
        this.voiceRecordingPanel?.setTimer(this.formatRecordingTimer(video.currentTime * 1000));
      }
      this.videoPlaybackRafId = requestAnimationFrame(tick);
    };
    const startTick = () => {
      if(this.videoPlaybackRafId === undefined) this.videoPlaybackRafId = requestAnimationFrame(tick);
    };
    const stopTick = () => {
      if(this.videoPlaybackRafId !== undefined) {
        cancelAnimationFrame(this.videoPlaybackRafId);
        this.videoPlaybackRafId = undefined;
      }
    };
    video.onplay = () => {
      setPlaying(true);
      startTick();
    };
    video.onpause = () => {
      setPlaying(false);
      stopTick();
    };
    video.onended = () => {
      setPlaying(false);
      stopTick();
      this.voiceRecordingPanel?.setPlaybackProgress(undefined);
      this.voiceRecordingPanel?.setTimer(this.formatRecordingTimer(this.recordAccumulatedMs));
      this.videoRecordingPanel?.setProgress(this.recordAccumulatedMs / VIDEO_RECORD_MAX_MS);
    };
    video.play().catch(() => {
      this.stopVideoPlayback();
    });
  }

  private stopVideoPlayback() {
    if(this.videoPlaybackRafId !== undefined) {
      cancelAnimationFrame(this.videoPlaybackRafId);
      this.videoPlaybackRafId = undefined;
    }
    if(!this.videoRecordingPanel) return;
    const video = this.videoRecordingPanel.previewVideo;
    try {
      video.pause();
    } catch(e) {}
    video.onplay = null;
    video.onpause = null;
    video.onended = null;
    video.muted = true;
    if(this.videoPlaybackObjectUrl) {
      try {
        URL.revokeObjectURL(this.videoPlaybackObjectUrl);
      } catch(e) {}
      this.videoPlaybackObjectUrl = undefined;
    }
    if(video.src) {
      video.removeAttribute('src');
      try {
        video.load();
      } catch(e) {}
    }
    this.videoRecordingPanel.setPlaying(false);
    this.voiceRecordingPanel?.setPlaying(false);
  }

  private startVideoRecordingTimerLoop() {
    const r = () => {
      if(!this.active || this.recordPaused) return;
      if(this.recordingType !== 'video') return;
      const elapsed = this.getRecordingElapsedMs();
      if(elapsed >= VIDEO_RECORD_MAX_MS) {
        this.reachVideoLimit();
        return;
      }
      if(!this.voiceRecordingPanel?.getIsPlaying()) {
        this.voiceRecordingPanel?.setTimer(this.formatRecordingTimer(elapsed));
      }
      this.videoRecordingPanel?.setProgress(elapsed / VIDEO_RECORD_MAX_MS);
      fastRaf(r);
    };
    r();

    // frames stop in a hidden tab, the recording does not. It comes once, so a bit late: the clock may be behind the timer
    setTimeout(() => {
      if(
        this.active &&
        !this.recordPaused &&
        this.recordingType === 'video' &&
        this.getRecordingElapsedMs() >= VIDEO_RECORD_MAX_MS
      ) {
        this.reachVideoLimit();
      }
    }, VIDEO_RECORD_MAX_MS - this.getRecordingElapsedMs() + 100);
  }

  // Match iOS at the duration cap by leaving the clip paused for preview, send or discard.
  private reachVideoLimit() {
    if(this.videoLimitReached) return;
    this.videoLimitReached = true;
    this.videoRecordingPanel?.setProgress(1);
    this.onVideoPauseToggleClick();
    this.voiceRecordingPanel?.setTimer(this.formatRecordingTimer(VIDEO_RECORD_MAX_MS));
  }

  /** Whether what is recorded would be lost by leaving the chat: it is asked about then, and `proceed` leaves once it is discarded */
  public preventsClose(proceed: () => void) {
    if(!this.active || this.recordStopRequested) return false;
    this.showDiscardVoicePopup(proceed);
    return true;
  }

  private showDiscardVoicePopup(proceed?: () => void) {
    // * a notification can be clicked with the question open already
    this.discardPopup?.hide();
    const isVideo = this.recordingType === 'video';
    this.discardPopup = showPeerPopup('popup-cancel-record', {
      titleLangKey: isVideo ? 'DiscardVideoMessageTitle' : 'DiscardVoiceMessageTitle',
      descriptionLangKey: isVideo ? 'DiscardVideoMessageDescription' : 'DiscardVoiceMessageDescription',
      buttons: [{
        langKey: 'DiscardVoiceMessageAction',
        callback: () => {
          simulateClickEvent(this.input.btnCancelRecord);
          proceed?.();
        }
      }, {
        langKey: 'Continue',
        isCancel: true
      }]
    });
  }

  /**
   * While a voice message is recorded, a press outside the composer asks whether to discard it — but not one in what
   * the recording itself opened: a menu opened from the composer (the live card's language and Enhance menus, mounted
   * outside it) or its backdrop, where a press only closes the menu; or what its card opens over the app — the Speech
   * to Text settings (in their own screen, the popups over it and the menus either opens), Enhance's All Styles —
   * while that is open (`holdOutsideGuard`).
   */
  private installVoiceOutsideGuard() {
    if(this.recordingOverlayListener || this.isOutsideGuardHeldWhole()) return;
    this.recordingOverlayListener = this.input.listenerSetter.add(getOverlayRoot())('mousedown', (e) => {
      const target = e.target as HTMLElement;
      if(
        findUpClassName(target, CLASS_NAME) ||
        findUpClassName(target, 'popup') ||
        contextMenuController.isInMenuOpenedFrom(target, this.input.chatInput) ||
        this.isInHeldSurface(target)
      ) {
        return;
      }

      this.askInsteadOfPress(e);
    }, {capture: true, passive: false}) as any;
  }

  /** The press goes nowhere, its click included: a voice message's Play and a link act on the click alone */
  private askInsteadOfPress(e: MouseEvent) {
    cancelEvent(e);
    cancelClickOrNextIfNotClick(e);
    this.showDiscardVoicePopup();
  }

  /**
   * What the recording opened takes presses while it is open: only in `getSurface()`'s element (and the popups over
   * it) when given — the rest of the page still asks — or anywhere (the guard is off) for what covers the whole page.
   * The returned release puts the guard back once nothing holds it any more, the voice recording still going
   */
  private holdOutsideGuard(getSurface?: () => Element) {
    const hold = {};
    this.outsideGuardHolds.set(hold, getSurface);
    if(!getSurface) this.removeOutsideGuard();
    return () => {
      if(!this.outsideGuardHolds.delete(hold) || this.isOutsideGuardHeldWhole()) return;
      if(!this.destroyed && this.active && this.recordingType === 'voice') this.installVoiceOutsideGuard();
    };
  }

  private isOutsideGuardHeldWhole() {
    for(const getSurface of this.outsideGuardHolds.values()) if(!getSurface) return true;
    return false;
  }

  private isInHeldSurface(target: HTMLElement) {
    if(!this.outsideGuardHolds.size) return false;
    // * a menu a held screen (or a popup over it) opened is mounted in the overlay root, not in the screen: a language
    // * variant of the settings, its backdrop
    return this.isInHeldScreen(target) ||
      contextMenuController.isInMenuOpenedFrom(target, (openTarget) => this.isInHeldScreen(openTarget));
  }

  private isInHeldScreen(target: HTMLElement) {
    // * a popup a held screen opened (a confirmation, a sheet) stands over the page, not in the screen; so does a toast
    // * it shows (the settings' offer of Premium, whose View opens it)
    if(findUpClassName(target, 'popup') || findUpClassName(target, 'toast')) return true;
    for(const getSurface of this.outsideGuardHolds.values()) {
      if(getSurface?.()?.contains(target)) return true;
    }

    return false;
  }

  private removeOutsideGuard() {
    if(!this.recordingOverlayListener) return;
    this.input.listenerSetter.remove(this.recordingOverlayListener);
    this.recordingOverlayListener = undefined;
  }

  // active. Without this guard, a left-click would close the menu and also
  // hit the underlying button (cancel/pause/send) on the way through — every
  // visible button while recording is its own action target. Capture phase so
  // we beat the buttons' own bubble-phase click listeners.
  public setVoiceRecordingMenuGuard(active: boolean) {
    if(this.voiceMenuClickGuard) {
      getAppWindow().document.removeEventListener('click', this.voiceMenuClickGuard, {capture: true});
      this.voiceMenuClickGuard = undefined;
    }
    if(!active || !this.active) return;

    const guard = this.voiceMenuClickGuard = (e: MouseEvent) => {
      if(findUpClassName(e.target as HTMLElement, 'btn-menu')) return;
      cancelEvent(e);
      if(contextMenuController.isOpened()) contextMenuController.close();
    };
    // On the active window's document so the guard still works in a Document PiP window.
    getAppWindow().document.addEventListener('click', guard, {capture: true});
  }

  // (Send Without Sound / Schedule / Send When Online). Must stop the ACTIVE
  // recorder — voice OR video — not always the voice one, or sending a round
  // video note from the menu does nothing. The silent/schedule flags are already
  // set by the caller and picked up via getMessageSendingParams on send.
  public finishRecordingFromMenu() {
    if(this.active) this.sendRecording();
  }

  /**
   * In a chat that charges for messages the price is asked about while the recording is only paused: refused, or short of
   * stars, it stays there to be sent later
   */
  private async sendRecording() {
    const {input} = this;
    let confirmation: PaymentConfirmation | undefined;
    if(input.chat.starsAmount && !this.recordingEphemeral) {
      if(this.isConfirmingPayment) return;
      if(!this.recordPaused) this.onPauseToggleClick();
      this.isConfirmingPayment = true;
      try {
        confirmation = await input.paidMessageInterceptor.confirmPayment(1);
      } finally {
        this.isConfirmingPayment = false;
      }

      if(!this.active) return;
      if(confirmation.result === UserConfirmationResult.Rejected) {
        // * the menu's choice (silent, scheduled) goes with the refused send
        input.resetSendingFlags();
        return;
      }
    }

    // * the chat is on its way to another one, and what is sent now would go there: its cleanup cancels the recording
    if(this.isRecordingTargetGone()) return;

    // * a round video's playback is stopped with its recorder (`onstop`): its frame is the message's poster
    this.stopPlayback();
    // * the recorder gives its data a moment later, when the composer may show another chat already
    this.sendSnapshot = this.takeSendSnapshot(confirmation);
    this.stopActiveRecorder();
  }

  /**
   * A take let go before it was shown (its chat went while the device was asked for): the press's guard
   * (`startRecordingNow`) holds until its recorder has stopped — its end (`onstop`, flushing and closing what it
   * recorded with) would land on a take started meanwhile. A recorder that never reports its end lets go after a while.
   */
  private stopStaleRecorder(recorder: {stop: () => unknown, onstop: () => void, ondataavailable: (...args: any[]) => unknown}) {
    return new Promise<void>((resolve) => {
      const {onstop} = recorder;
      const done = () => {
        clearTimeout(timeout);
        if(recorder.onstop === stopped) recorder.onstop = onstop;
        resolve();
      };
      const stopped = () => {
        onstop();
        done();
      };
      // * one that has not ended by then is retired: whatever it hands over or reports later goes nowhere, and the next
      // * take records with a recorder of its own (its late end would otherwise land on that take, its data be sent)
      const retire = () => {
        recorder.onstop = recorder.ondataavailable = noop;
        const fresh = this.recorder === recorder && this.createVoiceRecorder();
        if(fresh) {
          this.recorder = fresh;
          this.wireVoiceRecorder(fresh);
        } else {
          this.wireVoiceRecorder(recorder);
        }

        done();
      };
      const timeout = setTimeout(retire, STALE_RECORDER_STOP_TIMEOUT);
      recorder.onstop = stopped;
      try {
        const result = recorder.stop();
        // A voice recorder that returns a stop promise has either delivered its end event by settlement or will never deliver it.
        if(result instanceof Promise) result.then(done, done);
      } catch(err) {
        console.error('stale recorder stop error:', err);
        done();
      }
    });
  }

  private stopActiveRecorder() {
    const recorder = this.getActiveRecorder();
    if(!recorder) return;
    this.recordStopRequested = true;
    this.input.announceActivity();
    recorder.stop();
  }

  private onPlaybackSeek(progress: number) {
    if(!this.recordPaused) return;
    if(this.recordingType === 'video') {
      this.onVideoPlaybackSeek(progress);
      return;
    }
    if(this.playbackAudio && this.playbackAudio.duration && !isNaN(this.playbackAudio.duration)) {
      const target = Math.max(0, Math.min(this.playbackAudio.duration, progress * this.playbackAudio.duration));
      this.playbackAudio.currentTime = target;
      this.voiceRecordingPanel?.setPlaybackProgress(progress);
      if(this.playbackAudio.paused) this.playbackAudio.play().catch(() => {});
      return;
    }
    this.startPlaybackFromSnapshot(progress);
  }

  private async startPlaybackFromSnapshot(seekProgress?: number) {
    if(!this.recorder || typeof this.recorder.getSnapshot !== 'function') return;
    const snapshot: Uint8Array = this.recorder.getSnapshot();
    if(!snapshot || !snapshot.length) return;

    this.stopPlayback();
    const middleware = this.playbackMiddleware.get();

    let url: string;
    try {
      const {blob} = await opusDecodeController.decode(snapshot, false);
      url = URL.createObjectURL(blob);
    } catch(err) {
      console.error('[ChatInput] voice playback decode error:', err);
      return;
    }
    if(!this.recordPaused || !middleware()) {
      URL.revokeObjectURL(url);
      return;
    }

    this.playbackObjectUrl = url;
    const audio = this.playbackAudio = new Audio(url);
    audio.preload = 'auto';

    const onTick = () => {
      if(this.playbackAudio !== audio) return;
      if(!audio.duration || isNaN(audio.duration)) {
        this.playbackRafId = requestAnimationFrame(onTick);
        return;
      }
      const progress = audio.currentTime / audio.duration;
      this.voiceRecordingPanel?.setPlaybackProgress(progress);

      const playedMs = audio.currentTime * 1000;
      const playedSec = playedMs / 1000;
      const ms = playedMs % 1000;
      this.voiceRecordingPanel?.setTimer(toHHMMSS(playedSec) + ',' + ('00' + Math.round(ms / 10)).slice(-2));

      this.playbackRafId = requestAnimationFrame(onTick);
    };

    const cancelPlaybackRaf = () => {
      if(this.playbackRafId !== undefined) {
        cancelAnimationFrame(this.playbackRafId);
        this.playbackRafId = undefined;
      }
    };

    audio.addEventListener('play', () => {
      this.voiceRecordingPanel?.setPlaying(true);
      cancelPlaybackRaf();
      this.playbackRafId = requestAnimationFrame(onTick);
    });
    audio.addEventListener('pause', () => {
      this.voiceRecordingPanel?.setPlaying(false);
      cancelPlaybackRaf();
    });
    audio.addEventListener('ended', () => {
      this.voiceRecordingPanel?.setPlaying(false);
      this.voiceRecordingPanel?.setPlaybackProgress(undefined);
      this.voiceRecordingPanel?.setTimer(this.formatRecordingTimer(this.recordAccumulatedMs));
      cancelPlaybackRaf();
    });

    if(seekProgress != null) {
      const seek = () => {
        if(audio.duration && !isNaN(audio.duration)) {
          audio.currentTime = Math.max(0, Math.min(audio.duration, seekProgress * audio.duration));
          this.voiceRecordingPanel?.setPlaybackProgress(seekProgress);
          audio.removeEventListener('loadedmetadata', seek);
        }
      };
      audio.addEventListener('loadedmetadata', seek);
      seek();
    }

    audio.play().catch((err) => {
      // a preview torn down for a newer one rejects its play() too: that one is not to be stopped
      if(this.playbackAudio !== audio) return;
      console.error('[ChatInput] voice playback play() error:', err);
      this.stopPlayback();
    });
  }

  private formatRecordingTimer(totalMs: number) {
    const seconds = totalMs / 1000;
    const ms = totalMs % 1000;
    return toHHMMSS(seconds) + ',' + ('00' + Math.round(ms / 10)).slice(-2);
  }

  // The loop pauses (returns without re-scheduling) when recording is paused
  // so we don't burn ~60 rAFs per second writing the same string to the DOM —
  // resume() restarts it from onPauseToggleClick.
  private startRecordingTimerLoop() {
    const r = () => {
      if(!this.active || this.recordPaused) return;
      const elapsed = this.getRecordingElapsedMs();
      const formatted = this.formatRecordingTimer(elapsed);
      if(!this.voiceRecordingPanel?.getIsPlaying()) {
        this.voiceRecordingPanel?.setTimer(formatted);
      }
      fastRaf(r);
    };
    r();
  }

  private stopPlayback() {
    this.playbackMiddleware.clean();
    if(this.playbackRafId) {
      cancelAnimationFrame(this.playbackRafId);
      this.playbackRafId = undefined;
    }
    if(this.playbackAudio) {
      try {
        this.playbackAudio.pause();
      } catch(e) {}
      this.playbackAudio.src = '';
      this.playbackAudio = undefined;
    }
    if(this.playbackObjectUrl) {
      try {
        URL.revokeObjectURL(this.playbackObjectUrl);
      } catch(e) {}
      this.playbackObjectUrl = undefined;
    }
    this.voiceRecordingPanel?.setPlaying(false);
    this.voiceRecordingPanel?.setPlaybackProgress(undefined);
  }

  private setRecording(value: boolean) {
    if(this.active === value) {
      return;
    }

    if(value) this.input.setMessageInputExpanded(false);

    this.active = value;
    if(value) this.recordStopRequested = false;
    this.input.inputState.set({isRecording: value});
    this.input.setShrinking(this.active, ['is-recording']);
    this.input.onRecordingChange(value);
    this.input.updateSendBtn();
  }

  public consumeLongPressSuppression(): boolean {
    if(this.recordModeLongPressed) {
      this.recordModeLongPressed = false;
      return true;
    }
    return false;
  }

  public hasAnyRecorder(): boolean {
    return !!(this.recorder || this.videoRecorder);
  }

  public hasVoiceRecorder(): boolean {
    return !!this.recorder;
  }

  private isStoppedToSend() {
    return !this.recordCanceled && !this.input.scheduleDate && !this.recordingEphemeral;
  }

  public handleSendButtonClick() {
    if(this.getRecordingElapsedMs() < RECORD_MIN_TIME) {
      this.onCancelRecordClick();
    } else if(this.input.chat.type === ChatType.Scheduled) {
      this.scheduleRecording();
    } else {
      this.sendRecording();
    }
  }

  /** Paused while the date is picked: what is said meanwhile is not for the message */
  public scheduleRecording() {
    if(!this.recordPaused) this.onPauseToggleClick();
    this.input.scheduleSending(() => this.finishRecordingFromMenu());
  }

  private dictateInstead(restriction: 'rights' | 'privacy'): boolean {
    if(this.destroyed || !this.input.isDictationAvailable()) return false;
    ++this.voiceForbiddenRequest;
    this.voiceForbidden = restriction;
    this.input.updateSendBtn();
    this.input.startDictation();
    return true;
  }

  public startActive() {
    if(this.isStartingRecording) return;
    if(this.isDictationInstead()) {
      this.input.startDictation();
      // Refresh the cached voice restriction here so later presses can record if the recipient has since allowed voice messages.
      void this.refreshVoiceForbidden(true);
      return;
    }

    this.startRecordingNow(this.getActiveRecordingMediaType());
  }

  public canSwitchRecordingMode(): boolean {
    return this.isIdleRecordButton() && !!this.recorder && !!this.videoRecorder;
  }

  // the send button records (empty field, not recording / editing / forwarding). Not while a press waits for its checks
  // or its microphone: it would take the composer from a dictation (or a mode) chosen meanwhile
  private isIdleRecordButton(): boolean {
    return this.input.isInputEmpty() &&
      !this.busy &&
      !this.input.forwarding &&
      !this.input.editMsgId &&
      !this.input.suggestedPost?.hasMedia;
  }

  private canDictateFromMenu(): boolean {
    return this.isIdleRecordButton() && this.input.isDictationAvailable();
  }

  public setRecordingMediaType(type: 'voice' | 'video') {
    this.input.chat.setAppSettings('recordingMediaType', type);
    this.input.updateSendBtn();
  }

  private setupRecordingModeMenu() {
    if(!this.recorder && !this.videoRecorder) return; // no record button

    const contextMenu = this.recordingModeMenu = createContextMenu({
      buttons: [{
        icon: 'microphone',
        text: 'Chat.Input.Record.Voice',
        onClick: () => this.setRecordingMediaType('voice'),
        verify: () => this.canSwitchRecordingMode() && this.getActiveRecordingMediaType() !== 'voice'
      }, {
        icon: 'recordround_filled',
        text: 'Chat.Input.Record.Video',
        onClick: () => this.setRecordingMediaType('video'),
        verify: () => this.canSwitchRecordingMode() && this.getActiveRecordingMediaType() !== 'video'
      }, {
        icon: 'transcribe',
        text: 'SpeechToText.FeatureDictationTitle',
        onClick: () => this.canDictateFromMenu() && this.input.startDictation(),
        verify: () => this.canDictateFromMenu()
      }],
      listenTo: this.input.btnSend,
      listenerSetter: this.input.listenerSetter
    });

    // Touch long-press already opens this menu through the context-menu listener.
    if(!IS_TOUCH_SUPPORTED) {
      let pressTimer: number;
      const clearPressTimer = () => {
        if(pressTimer) {
          clearTimeout(pressTimer);
          pressTimer = 0;
        }
      };

      this.input.listenerSetter.add(this.input.btnSend)('mousedown', (e: MouseEvent) => {
        this.recordModeLongPressed = false;
        // left button, idle record state, something in the menu
        if(e.button !== 0 || !(this.canSwitchRecordingMode() || this.canDictateFromMenu())) return;
        clearPressTimer();
        pressTimer = window.setTimeout(() => {
          pressTimer = 0;
          this.recordModeLongPressed = true;
          contextMenu.open(e);
        }, 400);
      });
      this.input.listenerSetter.add(this.input.btnSend)('mouseup', clearPressTimer);
      this.input.listenerSetter.add(this.input.btnSend)('mouseleave', clearPressTimer);
    }
  }

  public getActiveRecordingMediaType(): 'voice' | 'video' {
    if(this.active) return this.recordingType;
    const persisted = this.input.chat?.appSettings?.recordingMediaType ?? 'voice';
    if(persisted === 'video' && !this.videoRecorder) return 'voice';
    if(persisted === 'voice' && !this.recorder) return 'video';
    return persisted;
  }

  private getActiveRecorder(): {stop: () => void, pause?: () => void | Promise<void>, resume?: () => void, getSnapshot?: () => unknown} | undefined {
    if(!this.active) return undefined;
    return this.recordingType === 'video' ? this.videoRecorder : this.recorder;
  }

  private startRecordingNow(type: 'voice' | 'video') {
    // `active` stays false until the recorder starts, so a second press during camera warm-up needs its own guard.
    if(this.busy) return;
    if(type === 'video' && !this.videoRecorder) return;
    if(!this.input.verifyEphemeralCommand()) return;
    const sendingParams = this.input.chat.getMessageSendingParams();
    this.pinnedEphemeralSendingParams = sendingParams.ephemeral ? {
      ephemeral: true,
      ephemeralReceiverId: sendingParams.ephemeralReceiverId,
      peerId: sendingParams.peerId,
      threadId: sendingParams.threadId,
      replyToMsgId: sendingParams.replyToMsgId,
      replyTo: sendingParams.replyTo
    } : undefined;
    this.recordingEphemeral = !!sendingParams.ephemeral;
    this.sendSnapshot = undefined;
    this.recordingTarget = this.keepChatContext();
    this.isStartingRecording = true;
    const promise = type === 'video' ? this.startVideoRecording() : this.startVoiceRecording();
    Promise.resolve(promise).catch(() => {}).finally(() => {
      this.isStartingRecording = false;
    });
  }

  private async startVoiceRecording() {
    this.prewarmLiveText();
    const isEphemeral = this.input.isEphemeralComposerMode();
    const isSameChat = this.keepChatContext();
    const {peerId} = this.input.chat;
    const restriction = await this.getVoiceRestriction();
    if(!isSameChat()) return;
    if(restriction) {
      if(this.dictateInstead(restriction)) return;
      if(restriction === 'rights') {
        const flag: ChatRights = 'send_voices';
        const langPackKey = POSTING_NOT_ALLOWED_MAP[flag];
        if(langPackKey) toastNew({langPackKey});
      } else {
        toastNew({
          langPackKey: 'Chat.SendVoice.PrivacyError',
          langPackArguments: [await wrapPeerTitle({peerId})]
        });
      }

      return;
    }

    if(!await ChatRecording.lockRecordingStart(this, 'voice', isEphemeral)) return;

    const microphoneId = appSettings.callDevices?.microphoneId;
    if(this.recorder.setMicrophoneId) {
      this.recorder.setMicrophoneId(microphoneId);
    } else if(this.recorder.config) {
      this.recorder.config.mediaTrackConstraints = getMicrophoneConstraints(microphoneId);
    }

    // * the text while it is recorded hears it from its first sample: the native recorder keeps what it records until
    // * the text is ready for it (never waiting for it)
    if('keepSamples' in this.recorder) this.recorder.keepSamples = this.canHaveLiveText();
    // * returned: the press's guard (`startRecordingNow`) holds until the microphone is given or refused, so a second
    // * press never starts this take again (the native recorder hands both the same start)
    return this.recorder.start().then(() => {
      if(this.isRecordingTargetGone()) {
        this.recordCanceled = true;
        // * the composer is let go at once, as a refused start lets it go: the recorder's end, which would, may never come
        this.input.chatInput.classList.remove('is-locked');
        return this.stopStaleRecorder(this.recorder);
      }

      ChatRecording.markRecordingStarted(this);
      opusDecodeController.setKeepAlive(true);

      this.installVoiceOutsideGuard();

      this.watchRecordingBack();

      const sourceNode: MediaStreamAudioSourceNode = this.recorder.sourceNode;
      this.waveformAnalyser = new VoiceWaveformAnalyser(sourceNode);
      const liveWaveformAnalyser = this.liveWaveformAnalyser = new LiveWaveformAnalyser(sourceNode);
      liveWaveformAnalyser.onpeak = (peak) => {
        this.announceRecording();
        this.voiceRecordingPanel?.pushPeak(peak);
        this.liveText?.setLevel(peak);
      };

      void this.startLiveText(sourceNode);
      this.startRecordingTimerLoop();
    }).catch((e: Error) => ChatRecording.onRecordingStartFailed(this, e));
  }

  private static async lockRecordingStart(host: ChatRecording, type: 'voice' | 'video', isEphemeral: boolean) {
    if(!isEphemeral && await host.input.showSlowModeTooltipIfNeeded()) return false;
    if(host.isRecordingTargetGone()) return false;

    host.input.chatInput.classList.add('is-locked');
    blurActiveElement();
    host.recordingType = type;
    return true;
  }

  private static markRecordingStarted(host: ChatRecording) {
    host.releaseMediaPlayback = appMediaPlaybackController.setSingleMedia();
    host.recordCanceled = false;
    host.recordPaused = false;
    host.recordAccumulatedMs = 0;

    host.setRecording(true);
    host.voiceRecordingPanel?.setMode('recording');
    host.voiceRecordingPanel?.clearPeaks();
  }

  private static onRecordingStartFailed(host: ChatRecording, e: Error) {
    if(e.name === 'NotAllowedError') {
      toastNew({langPackKey: 'NoMicrophoneAccess'});
    } else {
      if(e.name !== 'NotReadableError') console.error('Recorder start error:', e);
      if(e.name === 'Error') { // the app's own, not the browser's: its message is for the console
        toastNew({langPackKey: 'Rtmp.RecordPopup.Failed'});
      } else {
        // The message is empty for some errors (OverconstrainedError / NotFoundError): the name keeps the toast from being blank.
        toast(e.message || e.name);
      }
    }

    host.setRecording(false);
    host.input.chatInput.classList.remove('is-locked');
  }

  private async startVideoRecording() {
    if(!this.videoRecorder) return;
    const isAnyChat = this.input.chat.peerId.isAnyChat();
    const isEphemeral = this.input.isEphemeralComposerMode();
    const flag: ChatRights = 'send_roundvideos';
    const canSend = isEphemeral || !isAnyChat || await this.input.chat.canSend(flag);
    if(this.isRecordingTargetGone()) return;
    if(!canSend) {
      const langPackKey = POSTING_NOT_ALLOWED_MAP[flag];
      if(langPackKey) toastNew({langPackKey});
      return;
    }

    if(!await ChatRecording.lockRecordingStart(this, 'video', isEphemeral)) return;

    this.videoRecorder.setDeviceIds(appSettings.callDevices?.cameraId, appSettings.callDevices?.microphoneId);

    if(this.destroyed) {
      return;
    }

    // start() lets go of the previous camera itself - when it starts at all: a recorder still taken for recording
    // (its encoder failed with the camera on) returns at once, and the release stays due
    if(this.videoRecorder.state === 'inactive') {
      clearTimeout(this.videoReleaseTimeout);
      this.videoReleaseTimeout = undefined;
    }

    try {
      await this.videoRecorder.start();
    } catch(e) {
      ChatRecording.onRecordingStartFailed(this, e as Error);
      return;
    }

    // * (its end is let go with the camera — releaseStream() detaches the recorder's onstop — so nothing of it can land
    // * on a take started meanwhile, and the press's guard lets go at once: there is no end to wait for)
    if(this.isRecordingTargetGone()) {
      this.recordCanceled = true;
      this.videoRecorder.stop();
      this.videoRecorder.releaseStream();
      if(!this.destroyed) this.input.chatInput.classList.remove('is-locked');
      return;
    }

    this.videoLimitReached = false;
    ChatRecording.markRecordingStarted(this);
    this.videoRecordingPanel?.setProgress(0);

    // Pipe the live camera into the 360x360 preview and reveal the circle only
    // once the first frame is actually painted — revealing immediately would
    // fade in a black circle while the camera spins up.
    if(this.videoRecorder.stream) {
      this.videoRecordingPanel?.startLivePreview(this.videoRecorder.stream);
    }

    this.setupVideoWaveform();

    this.recordingOverlayListener = this.input.listenerSetter.add(getOverlayRoot())('mousedown', (e) => {
      if(
        !findUpClassName(e.target, 'popup') &&
        !findUpClassName(e.target, CLASS_NAME) &&
        !findUpClassName(e.target, 'video-recording-stage')
      ) {
        this.askInsteadOfPress(e);
      }
    }, {capture: true, passive: false}) as any;

    this.watchRecordingBack();
    this.startVideoRecordingTimerLoop();
  }

  private watchRecordingBack() {
    appNavigationController.pushItem(this.recordingNavigationItem = {
      type: 'voice',
      onPop: () => {
        setTimeout(() => {
          this.showDiscardVoicePopup();
        }, 0);

        return false;
      }
    });

    this.recordStartTime = Date.now();
  }

  private setupVideoWaveform() {
    if(!this.videoRecorder?.stream || !this.voiceRecordingPanel) return;
    const audioTracks = this.videoRecorder.stream.getAudioTracks();
    if(!audioTracks.length) return;
    try {
      const videoAudioContext = this.videoAudioContext = new AudioContext();
      // Created after `await getUserMedia`, i.e. outside the original click
      // gesture, so it may start suspended — without resuming, the
      // ScriptProcessor never fires and the waveform stays flat.
      startAudioContext(videoAudioContext).catch(() => {});
      // Clone the audio track because sharing it between MediaRecorder and Web Audio can silence either consumer.
      const videoWaveformStream = this.videoWaveformStream = new MediaStream([audioTracks[0].clone()]);
      const source = videoAudioContext.createMediaStreamSource(videoWaveformStream);
      this.waveformAnalyser = new VoiceWaveformAnalyser(source);
      const liveWaveformAnalyser = this.liveWaveformAnalyser = new LiveWaveformAnalyser(source);
      liveWaveformAnalyser.onpeak = (peak) => {
        if(this.recordingType !== 'video') return;
        this.announceRecording();
        this.voiceRecordingPanel?.pushPeak(peak);
      };
    } catch(e) {
      console.error('[ChatInput] video waveform setup error:', e);
    }
  }

  private teardownVideoWaveform() {
    this.teardownLiveWaveform();
    if(this.waveformAnalyser) {
      this.waveformAnalyser.finish();
      this.waveformAnalyser = undefined;
    }
    if(this.videoWaveformStream) {
      this.videoWaveformStream.getTracks().forEach((t) => t.stop());
      this.videoWaveformStream = undefined;
    }
    if(this.videoAudioContext) {
      const ctx = this.videoAudioContext;
      this.videoAudioContext = undefined;
      if(ctx.state !== 'closed') ctx.close().catch(() => {});
    }
  }

  // message. Must be called while the camera is still live (we keep it alive
  // through the stop fade-out).
  private async captureVideoPoster(): Promise<{blob: Blob, size: MediaSize} | undefined> {
    const v = this.videoRecordingPanel?.previewVideo;
    if(!v || !v.videoWidth || !v.videoHeight) return undefined;
    try {
      const poster = await createPosterFromMedia(v);
      if(!poster?.blob) return undefined;
      return {blob: poster.blob, size: poster.size};
    } catch(e) {
      return undefined;
    }
  }

  private onVideoPlaybackSeek(progress: number) {
    const video = this.videoRecordingPanel?.previewVideo;
    if(!video) return;
    const seekTo = () => {
      const dur = this.getVideoPreviewDurationSec();
      if(!dur) return;
      video.currentTime = Math.max(0, Math.min(dur, progress * dur));
      this.voiceRecordingPanel?.setPlaybackProgress(progress);
      this.videoRecordingPanel?.setProgress(progress);
    };
    if(video.srcObject || !video.src) {
      this.startVideoPlaybackFromSnapshot();
      const onMeta = () => {
        seekTo();
        video.removeEventListener('loadedmetadata', onMeta);
      };
      video.addEventListener('loadedmetadata', onMeta);
      return;
    }
    seekTo();
    if(video.paused) video.play().catch(() => {});
  }

  private async startLiveText(node: AudioNode) {
    if(node && this.liveText && this.liveTextNode === node) return;
    this.closeLiveText();
    const recorder = this.recorder;
    if(!node || !this.canHaveLiveText()) {
      recorder?.dropKeptSamples?.();
      return;
    }

    const middleware = this.input.chat.middlewareHelper.get();
    // * loaded with the first recording: the speech recognizer is none of the chat's own weight
    const {default: VoiceLiveText} = await import('@components/chat/dictation/liveText');
    if(
      this.destroyed ||
      !middleware() ||
      !this.active ||
      this.recordingType !== 'voice' ||
      recorder.sourceNode !== node ||
      this.liveText
    ) {
      if(recorder.sourceNode === node && !this.liveText) recorder.dropKeptSamples?.();
      return;
    }

    const liveText = this.liveText = new VoiceLiveText({
      container: this.input.inputContainer,
      managers: this.input.managers,
      peerId: this.input.chat.peerId,
      isEnhanceAllowed: () => this.input.hasAiEditor(),
      // Match Android by sending the transcript together with any draft that arrived while recording.
      onSend: (text, focused) => this.dropRecordingFor(middleware, () => {
        if(!this.input.appendInputValue(text, false)) return;
        void this.input.sendMessage();
        if(focused && Modes.a11y) this.input.focusMessageInput();
      }),
      onEdit: (text) => this.dropRecordingFor(middleware, () => this.input.appendInputValue(text, true)),
      // * Android pauses the voice before its settings open; the recording waits there for the person to come back
      onSettings: () => {
        if(!this.recordPaused) this.onPauseToggleClick();
        const tab = openSettingsTab(hotReloadGuard.appSidebarLeft, hotReloadGuard.tabs.AppSpeechToTextTab);
        // * the settings' screen takes presses while it is open, the rest of the page still asks (a chat opened from
        // * there would take the recording's composer); the guard is whole again once it closes, the recording going
        const release = this.holdOutsideGuard(() => tab.container);
        tab.middlewareHelper.get().onClean(release);
      },
      holdOutsideGuard: () => this.holdOutsideGuard(),
      getFocusFallbacks: () => [this.input.btnSend, this.input.btnCancelRecord]
    });
    this.liveTextNode = node;
    if(this.recordPaused) liveText.pause();
    const source: LiveTextSource = typeof(recorder.listenSamples) === 'function' ? {
      kind: 'samples',
      sampleRate: recorder.sampleRate,
      listen: (listener) => recorder.listenSamples(listener)
    } : {kind: 'node', node};
    await liveText.start(source);
    recorder.dropKeptSamples?.();
  }

  private canHaveLiveText() {
    return this.input.chat.type !== ChatType.Stories && !this.recordingEphemeral && this.input.canSendPlain();
  }

  private prewarmLiveText() {
    if(!this.canHaveLiveText()) return;
    void import('@components/chat/dictation/liveText').then(({prewarmLiveText}) => prewarmLiveText());
  }

  private closeLiveText() {
    this.liveText?.close();
    this.liveText = this.liveTextNode = undefined;
  }

  private dropRecordingFor(middleware: Middleware, callback: () => void) {
    if(!this.active || this.recordStopRequested || this.recordingType !== 'voice') return;
    // * the chat stopped taking text meanwhile (its rights changed, voice messages still allowed): the voice is kept to be
    // * sent as it is, and the card, whose text can go nowhere, goes
    if(!this.canHaveLiveText()) {
      this.closeLiveText();
      return;
    }

    this.afterStop.push(() => {
      if(!this.destroyed && middleware()) callback();
    });
    this.onCancelRecordClick();
  }

  public destroy() {
    this.destroyed = true;
    this.closeLiveText();
    // * its Send was pressed: it still goes, once the recorder has given its data
    const isEnding = this.active && this.recordStopRequested && !this.recordCanceled;
    if(this.active && !isEnding) {
      this.onCancelRecordClick();
    }

    // Releasing the camera below removes the recorder's stop callback, so destruction must release the playback lock itself.
    this.handMediaPlaybackBack();

    this.teardownVideoWaveform();
    // stopVideoPlayback before the panel goes away: cancels the playback rAF and
    // revokes videoPlaybackObjectUrl (it reads videoRecordingPanel.previewVideo).
    this.stopVideoPlayback();
    // * releases the camera itself as it stops
    if(!isEnding) this.videoRecorder?.releaseStream();
    if(this.recordingNavigationItem) {
      appNavigationController.removeItem(this.recordingNavigationItem);
      this.recordingNavigationItem = undefined;
    }
    this.videoRecordingPanel?.destroy();
    this.videoRecordingPanel = undefined;
  }
}
