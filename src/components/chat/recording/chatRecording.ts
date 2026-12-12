// `import type ChatInput` is intentionally TYPE-ONLY to avoid a runtime import
// cycle (ChatInput constructs this class at runtime).

import getKnownDuration from '@helpers/getKnownDuration';
import noop from '@helpers/noop';
import type ChatInput from '../input';
import {getAppWindow, getOverlayRoot} from '@helpers/appWindow';
import {POSTING_NOT_ALLOWED_MAP} from '@components/chat/postingNotAllowedMap';
import {ChatType} from '../chatType';
import {getMiddleware} from '@helpers/middleware';
import opusDecodeController from '@lib/opusDecodeController';
import VoiceWaveformAnalyser from '@helpers/voiceWaveformAnalyser';
import LiveWaveformAnalyser from '@helpers/voiceRecorder/liveWaveformAnalyser';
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
import {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import {createPosterFromMedia} from '@helpers/createPoster';
import type {MediaSize} from '@helpers/mediaSize';
import cancelEvent from '@helpers/dom/cancelEvent';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';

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
  private waveformAnalyser: VoiceWaveformAnalyser;
  private liveWaveformAnalyser: LiveWaveformAnalyser;
  public active = false;
  // Use the recorder chosen at session start so changing the saved voice or video preference cannot change which recorder is stopped.
  private recordingType: 'voice' | 'video' = 'voice';
  private recordPaused = false;
  private recordCanceled = false;
  // * a start still waiting for the microphone or the camera finds the chat gone (an account switch closes it)
  private destroyed = false;
  private recordStartTime = 0;
  private recordAccumulatedMs = 0;
  private recordingOverlayListener: Listener;
  private recordingTarget: () => boolean;
  private targetGeneration = 0;
  private recordingNavigationItem: NavigationItem;
  private recordingModeMenu: ReturnType<typeof createContextMenu>;
  private voiceRecordingPanel: VoiceRecordingPanel;
  private videoRecordingPanel: VideoRecordingPanelHandle;
  private playbackAudio: HTMLAudioElement;
  private playbackObjectUrl: string;
  private playbackRafId: number;
  private playbackMiddleware = getMiddleware();
  private voiceMenuClickGuard: (e: MouseEvent) => void;
  private videoPlaybackObjectUrl: string;
  // Audio tap for the live waveform during video recording. The MediaRecorder
  // doesn't expose PCM, so we open a parallel AudioContext on a CLONE of the
  // stream's audio track (tapping the original track that MediaRecorder is
  // recording starves both consumers → silent recording + flat waveform).
  private videoAudioContext: AudioContext;
  private videoWaveformStream: MediaStream;
  private videoPlaybackRafId: number;
  // The camera of a finished round video is let go after its preview has faded; a recording
  // started before that must not have its own camera let go by this timer.
  private videoReleaseTimeout: ReturnType<typeof setTimeout>;
  private videoLimitReached = false;
  // True from the moment a recording is requested until start() resolves —
  // blocks a duplicate start during the camera warm-up wait.
  private isStartingRecording = false;
  // Set when a left-button long-press on the record button opens the mode-switch
  // menu, so the click that ends the press doesn't also start a recording.
  private recordModeLongPressed = false;
  private pinnedEphemeralSendingParams: MessageSendingParams;
  // whether the recording goes as an ephemeral message, kept till it has stopped: the pinned params are taken
  // as its data comes, and the native recorders hand their data over before they say they have stopped
  private recordingEphemeral = false;

  private releaseMediaPlayback: () => void;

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
      this.videoRecordingPanel = createVideoRecordingPanel(isStory);
      getOverlayRoot().append(this.videoRecordingPanel.element);
    }

    this.setupRecordingModeMenu();
  }

  private isRecordingTargetGone() {
    return this.destroyed || !!this.recordingTarget && !this.recordingTarget();
  }

  /**
   * The composer was given another chat (`ChatInput.cleanup`, the chat's peer or topic changed at once): a recording
   * pressed in the one before is cancelled — never sent to the new one. One still waiting for its microphone or camera
   * finds it out as it starts
   */
  public onChatTargetChange() {
    if(this.active && this.isRecordingTargetGone()) {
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
   * pending — is the shown chat's no more, and nothing of it (a recording, a toast) happens later
   */
  public onTargetLeaving() {
    if(!this.active) ++this.targetGeneration;
    this.recordingModeMenu?.close();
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
        const circle = this.videoRecordingPanel?.element.querySelector<HTMLElement>('.video-recording-circle');
        if(circle && this.isStoppedToSend()) {
          this.input.chat.bubbles?.sendFlights?.captureRound({circle, video: this.videoRecordingPanel.previewVideo});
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

      this.videoRecorder.ondataavailable = async(blob: Blob) => {
        this.handMediaPlaybackBack();

        if(this.recordingOverlayListener) {
          this.input.listenerSetter.remove(this.recordingOverlayListener);
          this.recordingOverlayListener = undefined;
        }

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

        const sendingParams = {
          ...this.input.chat.getMessageSendingParams(),
          ...this.pinnedEphemeralSendingParams
        };
        const isEphemeral = !!sendingParams.ephemeral;
        this.pinnedEphemeralSendingParams = undefined;
        const duration = this.getRecordingElapsedMs() / 1000 | 0;
        if(!(await this.input.isSendingConfirmed())) {
          return;
        }

        if(!isEphemeral) {
          const preparedPaymentResult = await this.input.paidMessageInterceptor.prepareStarsForPayment(1);
          if(preparedPaymentResult === PAYMENT_REJECTED) return;
          sendingParams.confirmedPaymentResult = preparedPaymentResult;
        }

        const thumb = await thumbPromise;
        this.input.managers.appMessagesManager.sendFile({
          ...sendingParams,
          file: blob,
          isRoundMessage: true,
          isMedia: true,
          duration,
          width: 400,
          height: 400,
          objectURLBlob: blob,
          thumb,
          clearDraft: true
        });

        this.input.onMessageSent(false, true, isEphemeral);
      };
    }
  }

  private createVoiceRecorder() {
    let recorder: any;
    const config = {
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
      this.setRecording(false);
      this.input.chatInput.classList.remove('is-locked');

      if(this.waveformAnalyser) {
        this.waveformAnalyser.finish();
        this.waveformAnalyser = undefined;
      }
      this.teardownLiveWaveform();
      this.stopPlayback();
      this.setVoiceRecordingMenuGuard(false);
    };

    recorder.ondataavailable = async(typedArray: Uint8Array) => {
      this.handMediaPlaybackBack();

      if(this.recordingOverlayListener) {
        this.input.listenerSetter.remove(this.recordingOverlayListener);
        this.recordingOverlayListener = undefined;
      }

      if(this.recordingNavigationItem) {
        appNavigationController.removeItem(this.recordingNavigationItem);
        this.recordingNavigationItem = undefined;
      }

      const waveform = this.waveformAnalyser?.finish();
      this.waveformAnalyser = undefined;

      if(this.recordCanceled) {
        return;
      }

      const sendingParams = {
        ...this.input.chat.getMessageSendingParams(),
        ...this.pinnedEphemeralSendingParams
      };
      const isEphemeral = !!sendingParams.ephemeral;
      this.pinnedEphemeralSendingParams = undefined;
      const duration = this.getRecordingElapsedMs() / 1000 | 0;
      const middleware = this.input.chat.middlewareHelper.get();
      const isPaid = !!this.input.chat.starsAmount;
      // Snapshot the composer before decoding so finishing the send leaves a draft or reply started during decoding alone.
      const composerState = () => [this.input.isInputEmpty(), this.input.helperType, this.input.replyToMsgId].join();
      const recordedWith = composerState();

      if(!(await this.input.isSendingConfirmed())) {
        opusDecodeController.setKeepAlive(false);
        return;
      }

      const dataBlob = new Blob([typedArray as BlobPart], {type: 'audio/ogg'});
      // * the WAV is only for the sender's own bubble to play before the upload is done: on a failure the message goes
      // * without it, played as recorded where the browser plays Ogg. Decoded before the payment, whose Undo starts as
      // * it is prepared: the message has to be queued before that ends, and a decoder gives up only after 10 s
      const objectURLBlob = await opusDecodeController.decode(typedArray, false).then((result) => result.blob, (err) => {
        console.error('voice message decode error', err);
        return opusDecodeController.isPlaySupported() ? dataBlob : undefined;
      });
      opusDecodeController.setKeepAlive(false);

      // * the composer left it meanwhile (another chat opened, the account switched): it still goes where it was
      // * recorded, as it went before it waited for its preview - unless it is to be paid for there: the payment, and
      // * its Undo, go through the composer of that chat, which now shows another one (or another account's)
      const isShown = !!middleware();
      if(!isShown && isPaid && !isEphemeral) {
        return;
      }

      if(!isEphemeral && isShown) {
        const preparedPaymentResult = await this.input.paidMessageInterceptor.prepareStarsForPayment(1);
        if(preparedPaymentResult === PAYMENT_REJECTED) {
          return;
        }

        sendingParams.confirmedPaymentResult = preparedPaymentResult;
      }

      const isUntouched = composerState() === recordedWith;
      this.input.managers.appMessagesManager.sendFile({
        ...sendingParams,
        file: dataBlob,
        isVoiceMessage: true,
        isMedia: true,
        duration,
        waveform,
        objectURLBlob,
        clearDraft: !isShown || isUntouched
      });

      if(isShown) {
        this.input.onMessageSent(false, isUntouched, isEphemeral);
      }
    };
  }

  private onCancelRecordClick = (e?: Event) => {
    if(e) {
      cancelEvent(e);
    }

    this.recordCanceled = true;
    this.stopPlayback();
    this.stopVideoPlayback();
    this.getActiveRecorder()?.stop();
    if(this.recordingType === 'voice') {
      opusDecodeController.setKeepAlive(false);
    }
  };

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

  private handMediaPlaybackBack() {
    this.releaseMediaPlayback?.();
    this.releaseMediaPlayback = undefined;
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
      this.startRecordingTimerLoop();
    } else {
      if(typeof this.recorder.pause !== 'function') return;
      this.recordAccumulatedMs += Date.now() - this.recordStartTime;
      this.recordPaused = true;
      this.liveWaveformAnalyser?.setPaused(true);
      this.waveformAnalyser?.setPaused(true);
      const fullPeaks = this.waveformAnalyser?.getCurrentPeaks();
      if(fullPeaks && fullPeaks.length) {
        this.voiceRecordingPanel?.setPeaks(fullPeaks);
      }
      this.voiceRecordingPanel?.setMode('paused');
      this.voiceRecordingPanel?.setPlaybackProgress(undefined);
      this.voiceRecordingPanel?.setSeekable(true);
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
      this.videoRecordingPanel?.startLivePreview(this.videoRecorder.stream);
      this.startVideoRecordingTimerLoop();
    } else {
      this.recordAccumulatedMs += Date.now() - this.recordStartTime;
      this.recordPaused = true;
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
    return getKnownDuration(video?.duration) || this.recordAccumulatedMs / 1000;
  }

  private startVideoPlaybackFromSnapshot() {
    const snapshot = this.videoRecorder?.getSnapshot();
    if(!snapshot || !snapshot.size || !this.videoRecordingPanel) return;
    this.stopVideoPlayback();
    this.videoPlaybackObjectUrl = URL.createObjectURL(snapshot);
    const video = this.videoRecordingPanel.previewVideo;
    video.srcObject = null;
    // Unmute for preview (it was muted while mirroring the live camera to
    // avoid feedback). volume + removeAttribute guard against a sticky
    // muted-autoplay state.
    video.muted = false;
    video.volume = 1;
    video.removeAttribute('muted');
    video.loop = false;
    video.src = this.videoPlaybackObjectUrl;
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
  }

  // Match iOS at the duration cap by leaving the clip paused for preview, send or discard.
  private reachVideoLimit() {
    if(this.videoLimitReached) return;
    this.videoLimitReached = true;
    this.videoRecordingPanel?.setProgress(1);
    this.onVideoPauseToggleClick();
    this.voiceRecordingPanel?.setTimer(this.formatRecordingTimer(VIDEO_RECORD_MAX_MS));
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

    this.voiceMenuClickGuard = (e: MouseEvent) => {
      if(findUpClassName(e.target as HTMLElement, 'btn-menu')) return;
      cancelEvent(e);
      if(contextMenuController.isOpened()) contextMenuController.close();
    };
    // On the active window's document so the guard still works in a Document PiP window.
    getAppWindow().document.addEventListener('click', this.voiceMenuClickGuard, {capture: true});
  }

  // (Send Without Sound / Schedule / Send When Online). Must stop the ACTIVE
  // recorder — voice OR video — not always the voice one, or sending a round
  // video note from the menu does nothing. The silent/schedule flags are already
  // set by the caller and picked up via getMessageSendingParams on send.
  public finishRecordingFromMenu() {
    if(!this.active) return;
    this.stopPlayback();
    this.stopVideoPlayback();
    this.getActiveRecorder()?.stop();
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

    audio.addEventListener('play', () => {
      this.voiceRecordingPanel?.setPlaying(true);
      cancelAnimationFrame(this.playbackRafId);
      this.playbackRafId = requestAnimationFrame(onTick);
    });
    audio.addEventListener('pause', () => {
      this.voiceRecordingPanel?.setPlaying(false);
      cancelAnimationFrame(this.playbackRafId);
    });
    audio.addEventListener('ended', () => {
      this.voiceRecordingPanel?.setPlaying(false);
      this.voiceRecordingPanel?.setPlaybackProgress(undefined);
      this.voiceRecordingPanel?.setTimer(this.formatRecordingTimer(this.recordAccumulatedMs));
      cancelAnimationFrame(this.playbackRafId);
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
    } else {
      this.stopPlayback();
      this.getActiveRecorder()?.stop();
    }
  }

  public startActive() {
    this.startRecordingNow(this.getActiveRecordingMediaType());
  }

  public canSwitchRecordingMode(): boolean {
    return this.input.isInputEmpty() &&
      !this.active &&
      !this.input.forwarding &&
      !this.input.editMsgId &&
      !this.input.suggestedPost?.hasMedia &&
      !!this.recorder &&
      !!this.videoRecorder;
  }

  public setRecordingMediaType(type: 'voice' | 'video') {
    this.input.chat.setAppSettings('recordingMediaType', type);
    this.input.updateSendBtn();
  }

  private setupRecordingModeMenu() {
    if(!this.recorder || !this.videoRecorder) return;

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
        if(e.button !== 0 || !this.canSwitchRecordingMode()) return;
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
    if(this.active || this.isStartingRecording) return;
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
    this.recordingTarget = this.keepChatContext();
    this.isStartingRecording = true;
    const promise = type === 'video' ? this.startVideoRecording() : this.startVoiceRecording();
    Promise.resolve(promise).catch(() => {}).finally(() => {
      this.isStartingRecording = false;
    });
  }

  private async startVoiceRecording() {
    const isAnyChat = this.input.chat.peerId.isAnyChat();
    const isEphemeral = this.input.isEphemeralComposerMode();
    const isSameChat = this.keepChatContext();
    const {peerId} = this.input.chat;
    const flag: ChatRights = 'send_voices';
    const canSend = isEphemeral || !isAnyChat || await this.input.chat.canSend(flag);
    if(!isSameChat()) return;
    if(!canSend) {
      toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[flag]});
      return;
    }

    if(!isEphemeral && await this.input.showSlowModeTooltipIfNeeded()) {
      return;
    }

    if(!isSameChat()) {
      return;
    }

    this.input.chatInput.classList.add('is-locked');
    blurActiveElement();

    let restricted = false;
    if(!isAnyChat) {
      const userFull = await this.input.managers.appProfileManager.getProfile(peerId.toUserId());
      if(userFull?.pFlags.voice_messages_forbidden && isSameChat()) {
        toastNew({
          langPackKey: 'Chat.SendVoice.PrivacyError',
          langPackArguments: [await wrapPeerTitle({peerId})]
        });
        restricted = true;
      }
    }

    if(restricted || !isSameChat()) {
      this.input.chatInput.classList.remove('is-locked');
      return;
    }

    this.recordingType = 'voice';

    const microphoneId = appSettings.callDevices?.microphoneId;
    if(this.recorder.setMicrophoneId) {
      this.recorder.setMicrophoneId(microphoneId);
    } else if(this.recorder.config) {
      this.recorder.config.mediaTrackConstraints = microphoneId ? {deviceId: {exact: microphoneId}} : true;
    }

    // * returned: the press's guard (`startRecordingNow`) holds until the microphone is given or refused, so a second
    // * press never starts this take again (the native recorder hands both the same start)
    return this.recorder.start().then(() => {
      if(!isSameChat()) {
        this.recordCanceled = true;
        // * the composer is let go at once, as a refused start lets it go: the recorder's end, which would, may never come
        this.input.chatInput.classList.remove('is-locked');
        return this.stopStaleRecorder(this.recorder);
      }

      this.releaseMediaPlayback = appMediaPlaybackController.setSingleMedia();
      this.recordCanceled = false;
      this.recordPaused = false;
      this.recordAccumulatedMs = 0;

      this.setRecording(true);
      this.voiceRecordingPanel?.setMode('recording');
      this.voiceRecordingPanel?.clearPeaks();
      opusDecodeController.setKeepAlive(true);

      const showDiscardPopup = () => {
        showPeerPopup('popup-cancel-record', {
          titleLangKey: 'DiscardVoiceMessageTitle',
          descriptionLangKey: 'DiscardVoiceMessageDescription',
          buttons: [{
            langKey: 'DiscardVoiceMessageAction',
            callback: () => {
              simulateClickEvent(this.input.btnCancelRecord);
            }
          }, {
            langKey: 'Continue',
            isCancel: true
          }]
        });
      };

      this.recordingOverlayListener = this.input.listenerSetter.add(getOverlayRoot())('mousedown', (e) => {
        if(!findUpClassName(e.target, CLASS_NAME) && !findUpClassName(e.target, 'popup-cancel-record')) {
          cancelEvent(e);
          showDiscardPopup();
        }
      }, {capture: true, passive: false}) as any;

      appNavigationController.pushItem(this.recordingNavigationItem = {
        type: 'voice',
        onPop: () => {
          setTimeout(() => {
            showDiscardPopup();
          }, 0);

          return false;
        }
      });

      this.recordStartTime = Date.now();

      const sourceNode: MediaStreamAudioSourceNode = this.recorder.sourceNode;
      this.waveformAnalyser = new VoiceWaveformAnalyser(sourceNode);
      this.liveWaveformAnalyser = new LiveWaveformAnalyser(sourceNode);
      this.liveWaveformAnalyser.onpeak = (peak) => {
        this.voiceRecordingPanel?.pushPeak(peak);
      };

      this.startRecordingTimerLoop();
    }).catch((e: Error) => {
      switch(e.name as string) {
        case 'NotAllowedError': {
          toastNew({langPackKey: 'NoMicrophoneAccess'});
          break;
        }

        case 'NotReadableError': {
          toast(e.message);
          break;
        }

        default:
          console.error('Recorder start error:', e, e.name, e.message);
          toast(e.message);
          break;
      }

      this.setRecording(false);
      this.input.chatInput.classList.remove('is-locked');
    });
  }

  private async startVideoRecording() {
    if(!this.videoRecorder) return;
    const isAnyChat = this.input.chat.peerId.isAnyChat();
    const isEphemeral = this.input.isEphemeralComposerMode();
    const flag: ChatRights = 'send_roundvideos';
    const canSend = isEphemeral || !isAnyChat || await this.input.chat.canSend(flag);
    if(this.isRecordingTargetGone()) return;
    if(!canSend) {
      toastNew({langPackKey: POSTING_NOT_ALLOWED_MAP[flag]});
      return;
    }

    if(!isEphemeral && await this.input.showSlowModeTooltipIfNeeded()) {
      return;
    }

    if(this.isRecordingTargetGone()) return;

    this.input.chatInput.classList.add('is-locked');
    blurActiveElement();

    this.recordingType = 'video';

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
      const err = e as Error;
      switch(err.name) {
        case 'NotAllowedError':
          toastNew({langPackKey: 'NoMicrophoneAccess'});
          break;
        case 'NotReadableError':
          toast(err.message);
          break;
        default:
          console.error('VideoRecorder start error:', err);
          // err.message is empty for some errors (OverconstrainedError /
          // NotFoundError) — fall back to the name so the toast isn't blank.
          toast(err.message || err.name);
          break;
      }
      this.setRecording(false);
      this.input.chatInput.classList.remove('is-locked');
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

    this.releaseMediaPlayback = appMediaPlaybackController.setSingleMedia();
    this.recordCanceled = false;
    this.recordPaused = false;
    this.recordAccumulatedMs = 0;
    this.videoLimitReached = false;

    this.setRecording(true);
    this.voiceRecordingPanel?.setMode('recording');
    this.voiceRecordingPanel?.clearPeaks();
    this.videoRecordingPanel?.setProgress(0);

    // Pipe the live camera into the 360x360 preview and reveal the circle only
    // once the first frame is actually painted — revealing immediately would
    // fade in a black circle while the camera spins up.
    this.videoRecordingPanel?.startLivePreview(this.videoRecorder.stream);

    this.setupVideoWaveform();

    const showDiscardPopup = () => {
      showPeerPopup('popup-cancel-record', {
        titleLangKey: 'DiscardVoiceMessageTitle',
        descriptionLangKey: 'DiscardVoiceMessageDescription',
        buttons: [{
          langKey: 'DiscardVoiceMessageAction',
          callback: () => {
            simulateClickEvent(this.input.btnCancelRecord);
          }
        }, {
          langKey: 'Continue',
          isCancel: true
        }]
      });
    };

    this.recordingOverlayListener = this.input.listenerSetter.add(getOverlayRoot())('mousedown', (e) => {
      if(
        !findUpClassName(e.target, CLASS_NAME) &&
        !findUpClassName(e.target, 'popup-cancel-record') &&
        !findUpClassName(e.target, 'video-recording-stage')
      ) {
        cancelEvent(e);
        showDiscardPopup();
      }
    }, {capture: true, passive: false}) as any;

    appNavigationController.pushItem(this.recordingNavigationItem = {
      type: 'voice',
      onPop: () => {
        setTimeout(() => {
          showDiscardPopup();
        }, 0);

        return false;
      }
    });

    this.recordStartTime = Date.now();
    this.startVideoRecordingTimerLoop();
  }

  private setupVideoWaveform() {
    if(!this.videoRecorder?.stream || !this.voiceRecordingPanel) return;
    const audioTracks = this.videoRecorder.stream.getAudioTracks();
    if(!audioTracks.length) return;
    try {
      this.videoAudioContext = new AudioContext();
      // Created after `await getUserMedia`, i.e. outside the original click
      // gesture, so it may start suspended — without resuming, the
      // ScriptProcessor never fires and the waveform stays flat.
      if(this.videoAudioContext.state === 'suspended') {
        this.videoAudioContext.resume().catch(() => {});
      }
      // Clone the audio track because sharing it between MediaRecorder and Web Audio can silence either consumer.
      this.videoWaveformStream = new MediaStream([audioTracks[0].clone()]);
      const source = this.videoAudioContext.createMediaStreamSource(this.videoWaveformStream);
      this.waveformAnalyser = new VoiceWaveformAnalyser(source);
      this.liveWaveformAnalyser = new LiveWaveformAnalyser(source);
      this.liveWaveformAnalyser.onpeak = (peak) => {
        if(this.recordingType === 'video') this.voiceRecordingPanel?.pushPeak(peak);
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

  public destroy() {
    this.destroyed = true;
    if(this.active) {
      this.onCancelRecordClick();
    }

    // Releasing the camera below removes the recorder's stop callback, so destruction must release the playback lock itself.
    this.handMediaPlaybackBack();

    this.teardownVideoWaveform();
    // stopVideoPlayback before the panel goes away: cancels the playback rAF and
    // revokes videoPlaybackObjectUrl (it reads videoRecordingPanel.previewVideo).
    this.stopVideoPlayback();
    this.videoRecorder?.releaseStream();
    if(this.recordingNavigationItem) {
      appNavigationController.removeItem(this.recordingNavigationItem);
      this.recordingNavigationItem = undefined;
    }
    this.videoRecordingPanel?.destroy();
    this.videoRecordingPanel = undefined;
  }
}
