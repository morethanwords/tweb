import IS_SCREEN_SHARING_SUPPORTED from '@environment/screenSharingSupport';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import {IS_MOBILE} from '@environment/userAgent';
import {attachClickEvent} from '@helpers/dom/clickEvent';
import ControlsHover from '@helpers/dom/controlsHover';
import findUpClassName from '@helpers/dom/findUpClassName';
import {addFullScreenListener, cancelFullScreen, isFullScreen, requestFullScreen} from '@helpers/dom/fullScreen';
import safePlay from '@helpers/dom/safePlay';
import toggleDisability from '@helpers/dom/toggleDisability';
import MovablePanel, {IS_MOVABLE_PANEL} from '@helpers/movablePanel';
import onMediaLoad from '@helpers/onMediaLoad';
import themeController from '@helpers/themeController';
import classNames from '@helpers/string/classNames';
import ListenerSetter from '@helpers/listenerSetter';
import CallInstance from '@lib/calls/callInstance';
import getHangUpReason from '@lib/calls/helpers/getHangUpReason';
import ConferenceInviteInstance from '@lib/calls/conferenceInviteInstance';
import isScreenPickCancelled from '@lib/calls/helpers/isScreenPickCancelled';
import CALL_STATE from '@lib/calls/callState';
import callsController from '@lib/calls/callsController';
import groupCallsController from '@lib/calls/groupCallsController';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import IS_CONFERENCE_CALL_SUPPORTED from '@environment/conferenceCallSupport';
import type {PhoneCall} from '@layer';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import addPeopleToCall from '@components/call/addPeopleToCall';
import {isGroupCallPopupShown} from '@components/groupCall/popupKind';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import {animateValue} from '@helpers/animateValue';
import animationIntersector from '@components/animationIntersector';
import {avatarNew} from '@components/avatarNew';
import ButtonIcon from '@components/buttonIcon';
import ChatBackgroundGradientRenderer from '@components/chat/gradientRenderer';
import GroupCallMicrophoneIconMini from '@components/groupCall/microphoneIconMini';
import {MovableState} from '@components/movableElement';
import PeerTitle from '@components/peerTitle';
import StackedAvatars from '@components/stackedAvatars';
import PopupElement, {createPopup, PopupContext} from '@components/popups/indexTsx';
import CallButton from '@components/call/button';
import CallDescriptionElement from '@components/call/description';
import EncryptionBadge from '@components/call/encryptionBadge';
import callVideoCanvasBlur from '@components/call/videoCanvasBlur';
import showCallSettingsPopup from '@components/call/settingsPopup';
import createCallNotice, {CallNotice} from '@components/call/notice';
import createCallSignalBars from '@components/call/signalBars';
import qualityStyles from '@components/call/callQuality.module.scss';
import {toastNew} from '@components/toast';
import {createEffect, createSignal, on, onCleanup, onMount, Show, untrack, useContext} from 'solid-js';
import createPressHold from '@helpers/dom/pressHold';

// 4 colours per state: ChatBackgroundGradientRenderer expects exactly 4 (iOS PrivateCallScreen palettes)
const GRADIENT_COLORS = {
  connecting: '568fd6,626ed5,a667d5,7664da',
  active:     'acbd65,459f8d,53a4d1,3e917a',
  weak:       'c0508d,f09536,ce5081,fc7c4c'
};
type GradientStateKey = keyof typeof GRADIENT_COLORS;

const className = 'call';

const BUSY_SHOWN_TIME = 2000;
const MIN_WIDTH = 400;
const MIN_HEIGHT = 580;

const INIT_STATE: MovableState = {
  width: MIN_WIDTH,
  height: MIN_HEIGHT
};

let previousState: MovableState = {...INIT_STATE};

type AnyCallInstance = CallInstance | ConferenceInviteInstance;

// The top bar and the calls controller can both request a panel for the same instance.
const shownInstances = new Set<AnyCallInstance>();

/** Opens the conference's panel when the 1-on-1's migration yields one, only while our panel is open (a closed one stays closed); a conference that replaces the one shown takes its place too */
function showConferenceInPlaceOf(instance: CallInstance) {
  const existing = groupCallsController.groupCall;
  if(existing && !existing.isClosing) {
    hotReloadGuard.showOngoingCall?.(existing);
    return;
  }

  const listenerSetter = new ListenerSetter();
  let shown: GroupCallInstance | undefined;
  const show = (conference: GroupCallInstance | null | undefined) => {
    if(conference && conference !== shown && !conference.isClosing) {
      shown = conference;
      hotReloadGuard.showOngoingCall?.(conference);
    }
  };

  listenerSetter.add(groupCallsController)('instance', (conference, isRecovery) => {
    if(!isRecovery) {
      show(conference);
    }
  });
  listenerSetter.add(callsController)('conferenceSuperseded', ({instance: migrating}) => {
    if(migrating === instance && !isGroupCallPopupShown()) {
      listenerSetter.removeAll();
    }
  });
  listenerSetter.add(callsController)('conferenceMigration', ({instance: migrating, state}) => {
    if(migrating === instance && state !== 'started') {
      listenerSetter.removeAll();
      if(state === 'completed') {
        show(groupCallsController.groupCall);
      }
    }
  });
}

export default function showCallPopup(instance: AnyCallInstance, options: {
  onClose?: () => void
} = {}) {
  if(shownInstances.has(instance)) {
    return;
  }

  shownInstances.add(instance);

  const inviteInstance = instance instanceof ConferenceInviteInstance ? instance : undefined;
  const callInstance = inviteInstance ? undefined : instance as CallInstance;
  const peerId = instance.interlocutorUserId.toPeerId();
  const {accountNumber} = instance;

  const [show, setShow] = createSignal(true);
  const [noVideo, setNoVideo] = createSignal(true);
  const [showControls, setShowControls] = createSignal(false);
  const [isFull, setIsFull] = createSignal(false);
  const [twoButtonRows, setTwoButtonRows] = createSignal(false);
  const [canAddPeople, setCanAddPeople] = createSignal(false);

  let containerEl!: HTMLDivElement;

  let description: CallDescriptionElement;
  let microphoneIcon: GroupCallMicrophoneIconMini;
  let mutedIcon: GroupCallMicrophoneIconMini;
  let btnSettings: HTMLButtonElement;
  let btnFullScreen: HTMLButtonElement;
  let btnExitFullScreen: HTMLButtonElement;

  let movablePanel: MovablePanel;
  let controlsHover: ControlsHover;

  let gradientRenderers: Record<GradientStateKey, ChatBackgroundGradientRenderer> | undefined;
  let gradientCanvases: Record<GradientStateKey, HTMLCanvasElement>;
  let gradientCancels: Partial<Record<GradientStateKey, () => void>> = {};
  let gradientState: GradientStateKey = 'connecting';
  let gradientHideTimeout: number | undefined;

  const videoContainers: {
    input?: HTMLElement,
    output?: HTMLElement
  } = {};

  // Ambient drift, chained via animateValue's onEnd. Progress is pre-warped (v = 1 - sqrt(1 - t)) to undo the renderer's easeOutQuadApply (2v - v²): else the drift slows and jumps at each tick. Only the shown canvas drifts: faded-out ones keep their picture and restart when shown
  const tickGradient = (state: GradientStateKey) => {
    const renderer = gradientRenderers?.[state];
    if(!renderer || gradientCancels[state]) return;
    let progress = 0;
    gradientCancels[state] = animateValue(0, 1, 2000, (t) => {
      progress = 1 - Math.sqrt(1 - t);
    }, {
      easing: (p) => p,
      onEnd: () => {
        gradientCancels[state] = undefined;
        if(gradientCanvases?.[state]?.classList.contains('is-hidden')) return;
        tickGradient(state);
      }
    });
    renderer.toNextPosition(() => progress);
  };

  // Crossfade: raise the new canvas by z-index, never by re-appending it (moving it commits the previous opacity in the same paint and the transition snaps); the previous canvas stays opaque underneath until the new one has faded in. The hide timeout is tracked so a rapid follow-up change cancels it
  const setGradientState = (next: GradientStateKey) => {
    if(next === gradientState) return;
    const prev = gradientState;
    gradientState = next;

    const prevCanvas = gradientCanvases?.[prev];
    const nextCanvas = gradientCanvases?.[next];
    if(!prevCanvas || !nextCanvas) return;

    // Both stay below the video container (z -1) and the avatar/buttons/header (z 0+): the SCSS default is z -3, the next gradient is promoted to -2
    for(const key of Object.keys(gradientCanvases) as GradientStateKey[]) {
      const canvas = gradientCanvases[key];
      canvas.style.zIndex = key === next ? '-2' : '';
    }

    // Force a read so the current `is-hidden` (opacity 0) is committed as the transition baseline before it is toggled off
    void nextCanvas.offsetWidth;
    nextCanvas.classList.remove('is-hidden');
    tickGradient(next);

    if(gradientHideTimeout !== undefined) {
      clearTimeout(gradientHideTimeout);
      gradientHideTimeout = undefined;
    }

    const FADE_MS = 600;
    gradientHideTimeout = window.setTimeout(() => {
      gradientHideTimeout = undefined;
      if(gradientState === prev) return;
      // * its drift goes on to the end of the move it is in (cut short, the renderer's own loop would
      // * wait for the rest of it for good), and no other starts (tickGradient)
      prevCanvas.classList.add('is-hidden');
    }, FADE_MS + 50);
  };

  const runControlAction = (
    action: () => Promise<void>,
    errorKey: 'ConferenceCall.Media.CameraError' |
      'ConferenceCall.Media.ScreenError' |
      'ConferenceCall.Media.MicrophoneError' |
      'Error.AnError',
    restoreControls?: () => void
  ): void => {
    void (async() => {
      try {
        await action();
      } catch(err) {
        if(errorKey === 'ConferenceCall.Media.ScreenError' && isScreenPickCancelled(err)) return;
        console.error('P2P call control action failed', err);
        toastNew({langPackKey: errorKey});
      } finally {
        restoreControls?.();
      }
    })();
  };

  const resizeVideoContainers = () => {
    Object.values(videoContainers).forEach((container) => {
      const isSmall = container.classList.contains('small');
      if(isSmall) {
        const video = container.querySelector('video');
        if(!video) return;
        const popupWidth = movablePanel.state;
        const MAX_WIDTH_PX = 240;
        const MAX_HEIGHT_PX = 240;

        const isVertical = video.videoHeight > video.videoWidth;
        const MAX_SIZE = isVertical ? MAX_HEIGHT_PX : MAX_WIDTH_PX;

        const biggestSideSize = 1 / 3 * (isFullScreen() ? 0xFFFF : (isVertical ? popupWidth.height : popupWidth.width));
        const widthRatio = isVertical ? video.videoWidth / video.videoHeight : 1;
        const heightRatio = isVertical ? 1 : video.videoHeight / video.videoWidth;
        container.style.width = biggestSideSize * widthRatio + 'px';
        container.style.height = biggestSideSize * heightRatio + 'px';
        container.style.maxWidth = MAX_SIZE * widthRatio + 'px';
        container.style.maxHeight = MAX_SIZE * heightRatio + 'px';
      } else {
        container.style.cssText = '';
      }
    });
  };

  const createVideoContainer = (video: HTMLVideoElement) => {
    const _className = className + '-video';
    const container = document.createElement('div');
    container.classList.add(_className + '-container');

    video.classList.add(_className);
    if(video.paused) {
      safePlay(video);
    }

    attachClickEvent(container, () => {
      if(!container.classList.contains('small')) {
        return;
      }

      const big = Object.values(videoContainers).find((container) => !container.classList.contains('small'));
      if(big) {
        big.classList.add('small');
        big.style.cssText = container.style.cssText;
      }
      container.classList.remove('small');
      container.style.cssText = '';

      resizeVideoContainers();
    });

    const canvas = callVideoCanvasBlur(video);
    canvas.classList.add(_className + '-blur');

    container.append(canvas, video);

    return container;
  };

  function Inner() {
    // a hot update opens the popup again with no close before it
    if(import.meta.hot) onCleanup(release);
    const context = useContext(PopupContext);
    if(!context) throw new Error('PopupContext is required');
    const middleware = untrack(() => context.middlewareHelper).get();
    const listenerSetter = new ListenerSetter();

    const avatarContainer = document.createElement('div');
    avatarContainer.classList.add(className + '-avatar');

    const {node} = avatarNew({
      middleware,
      isBig: true,
      peerId,
      size: 'full',
      accountNumber
    });
    avatarContainer.append(node);

    const title = new PeerTitle({
      peerId,
      accountNumber
    }).element;

    title.classList.add(className + '-title');
    title.setAttribute('data-popup-title', '');

    const subtitle = document.createElement('div');
    subtitle.classList.add(className + '-subtitle');

    const [signalBars, setSignalBars] = createSignal<number>();
    if(callInstance) {
      subtitle.classList.add(qualityStyles.subtitle);
      subtitle.append(createCallSignalBars(signalBars));
    }

    description = new CallDescriptionElement(subtitle);

    const [fingerprintShown, setFingerprintShown] = createSignal(false);
    const [fingerprint, setFingerprint] = createSignal<readonly string[]>();
    let fingerprintRequested = false, fingerprintFailed = false;
    const fingerprintPeerName = () => {
      const name = document.createElement('span');
      name.dir = 'auto';
      name.append(new PeerTitle({peerId, onlyFirstName: true, accountNumber}).element);
      return name;
    };
    const requestFingerprint = () => {
      if(!callInstance) return;
      fingerprintRequested = true;
      const onEmojis = (emojis: readonly string[]) => {
        if(gradientRenderers) {
          setFingerprint(emojis);
        }
      };

      const onError = (err: unknown) => {
        fingerprintFailed = true;
        setFingerprintShown(false);
        console.error('P2P emoji fingerprint failed', err);
      };

      let result: ReturnType<CallInstance['getEmojisFingerprint']>;
      try {
        result = callInstance.getEmojisFingerprint();
      } catch(err) {
        onError(err);
        return;
      }

      setFingerprintShown(true);
      if(result instanceof Promise) {
        result.then(onEmojis, onError).finally(() => fingerprintRequested = false);
      } else {
        fingerprintRequested = false;
        onEmojis(result);
      }
    };

    gradientRenderers = {} as Record<GradientStateKey, ChatBackgroundGradientRenderer>;
    gradientCanvases = {} as Record<GradientStateKey, HTMLCanvasElement>;
    for(const key of Object.keys(GRADIENT_COLORS) as GradientStateKey[]) {
      const created = ChatBackgroundGradientRenderer.create(GRADIENT_COLORS[key]);
      created.canvas.classList.add(className + '-gradient');
      if(key !== gradientState) {
        created.canvas.classList.add('is-hidden');
      }
      gradientCanvases[key] = created.canvas;
      gradientRenderers[key] = created.gradientRenderer;
      if(key === gradientState) {
        tickGradient(key);
      }
    }

    const constructConferenceParticipants = (inviteInstance: ConferenceInviteInstance) => {
      const peerIds = inviteInstance.participants;
      if(peerIds.length < 2) {
        return;
      }

      const container = document.createElement('div');
      container.classList.add(className + '-participants');

      const stackedAvatars = new StackedAvatars({
        avatarSize: 30,
        middleware,
        accountNumber
      });
      stackedAvatars.render(peerIds);

      const label = i18n('VoiceChat.Status.Members', [peerIds.length]);
      label.classList.add(className + '-participants-label');

      container.append(stackedAvatars.container, label);
      return container;
    };

    const info = document.createElement('div');
    info.classList.add(className + '-info');
    info.append(avatarContainer, title, subtitle);
    if(inviteInstance) {
      const participants = constructConferenceParticipants(inviteInstance);
      if(participants) {
        info.append(participants);
      }
    }

    const headerActions = document.createElement('div');
    headerActions.classList.add(className + '-header-actions');

    const onFullScreenChange = () => {
      const wasFullScreen = untrack(isFull);
      const isFullNow = isFullScreen();
      setIsFull(isFullNow);

      btnFullScreen && btnFullScreen.classList.toggle('hide', isFullNow);
      btnExitFullScreen && btnExitFullScreen.classList.toggle('hide', !isFullNow);

      if(isFullNow !== wasFullScreen) {
        animationIntersector.checkAnimations(isFullNow);

        themeController.setThemeColor(isFullNow ? '#000000' : undefined);

        resizeVideoContainers();
      }
    };

    if(callInstance) {
      btnSettings = ButtonIcon('settings_filled');
      attachClickEvent(btnSettings, () => {
        showCallSettingsPopup({mode: 'p2p', instance: callInstance});
      }, {listenerSetter});
      headerActions.append(btnSettings);

      if(!IS_MOBILE) {
        btnFullScreen = ButtonIcon('fullscreen');
        btnExitFullScreen = ButtonIcon('smallscreen hide');
        attachClickEvent(btnFullScreen, () => requestFullScreen(containerEl), {listenerSetter});
        attachClickEvent(btnExitFullScreen, () => cancelFullScreen(), {listenerSetter});
        headerActions.append(btnExitFullScreen, btnFullScreen);
      }
    }

    let partyStates: HTMLElement | undefined;
    let weakNetworkNotice: CallNotice;
    let mutedNotice: CallNotice;
    let lowBatteryNotice: CallNotice;
    if(!inviteInstance) {
      partyStates = document.createElement('div');
      partyStates.classList.add(className + '-party-states');

      weakNetworkNotice = createCallNotice({text: () => i18n('VoipWeakNetwork')});

      const peerName = () => new PeerTitle({peerId, onlyFirstName: true, limitSymbols: 18, accountNumber}).element;

      mutedIcon = new GroupCallMicrophoneIconMini(false, true, 36);
      mutedIcon.setState(false, false);
      mutedNotice = createCallNotice({
        text: () => i18n('VoipUserMicrophoneIsOff', [peerName()]),
        icon: mutedIcon.container
      });

      lowBatteryNotice = createCallNotice({
        text: () => i18n('Call.Toast.LowBattery', [peerName()]),
        icon: (
          <svg class={qualityStyles.batteryIcon} viewBox="0 0 29 13" fill="none" aria-hidden="true">
            <rect x="1.5" y=".5" width="24" height="12" rx="4" stroke="currentColor" />
            <path d="M27 4.67v4c.8-.34 1.33-1.13 1.33-2s-.53-1.66-1.33-2z" fill="currentColor" />
            <rect x="4.5" y="3.5" width="2" height="6" rx="1" fill="currentColor" />
          </svg>
        ) as SVGSVGElement
      });

      const notices = [weakNetworkNotice, mutedNotice, lowBatteryNotice];
      partyStates.append(
        ...notices.map((notice) => notice.element),
        ...notices.map((notice) => notice.announcement)
      );
    }

    const [isClosed, setIsClosed] = createSignal(false);
    const [canAccept, setCanAccept] = createSignal(false);
    // * a ringing call comes up by itself, under whatever is being pressed then (a Mini App, a game): Accept takes
    // * no press until the panel has been left alone a moment
    const acceptHold = createPressHold();
    createEffect(on(canAccept, (can) => can && acceptHold.start()));
    const [declineLabel, setDeclineLabel] = createSignal<LangPackKey>('Call.Decline');
    const [isMuted, setIsMuted] = createSignal(false);
    const [muteFilled, setMuteFilled] = createSignal(false);
    const [sharingVideo, setSharingVideo] = createSignal(false);
    const [sharingScreen, setSharingScreen] = createSignal(false);
    const [mediaBusy, setMediaBusy] = createSignal(false);

    const onMediaClick = (action: () => Promise<void>, errorKey: 'ConferenceCall.Media.CameraError' | 'ConferenceCall.Media.ScreenError') => {
      setMediaBusy(true);
      runControlAction(action, errorKey, () => setMediaBusy(false));
    };

    const [addPeopleBusy, setAddPeopleBusy] = createSignal(false);
    const onAddPeopleClick = () => {
      if(!callInstance) return;
      setAddPeopleBusy(true);
      runControlAction(() => addPeopleToCall(callInstance), 'Error.AnError', () => setAddPeopleBusy(false));
    };

    if(callInstance) {
      listenerSetter.add(callsController)('conferenceMigration', ({instance: migrating, state}) => {
        if(migrating === callInstance && state === 'started') {
          showConferenceInPlaceOf(callInstance);
        }
      });
    }

    let firstButtonsRow: HTMLElement | undefined;
    if(callInstance) {
      microphoneIcon = new GroupCallMicrophoneIconMini(true, true, 36);

      firstButtonsRow = (
        <div class={classNames(className + '-buttons', 'is-first')}>
          <CallButton
            class={className}
            label="Call.Camera"
            icon="videocamera_filled"
            active={sharingVideo()}
            pressed={sharingVideo()}
            disabled={isClosed()}
            busy={mediaBusy()}
            onClick={() => onMediaClick(() => callInstance.toggleVideoSharing(), 'ConferenceCall.Media.CameraError')}
          />
          {IS_SCREEN_SHARING_SUPPORTED && (
            <CallButton
              class={className}
              label="Call.Screen"
              icon="sharescreen_filled"
              active={sharingScreen()}
              pressed={sharingScreen()}
              disabled={isClosed()}
              busy={mediaBusy()}
              onClick={() => onMediaClick(() => callInstance.toggleScreenSharing(), 'ConferenceCall.Media.ScreenError')}
            />
          )}
          <CallButton
            class={className}
            label={isMuted() ? 'VoipUnmute' : 'Call.Mute'}
            active={muteFilled()}
            disabled={isClosed()}
            onClick={() => runControlAction(() => callInstance.toggleMuted(), 'ConferenceCall.Media.MicrophoneError')}
          >
            {microphoneIcon.container}
          </CallButton>
          <Show when={canAddPeople()}>
            <CallButton
              class={className}
              label="ConferenceCall.Invite.Title"
              icon="addmember_filled"
              disabled={isClosed()}
              busy={addPeopleBusy()}
              onClick={onAddPeopleClick}
            />
          </Show>
        </div>
      ) as HTMLElement;
    }

    const secondButtonsRow = (
      <div class={classNames(className + '-buttons', 'is-second')}>
        <CallButton
          class={className}
          label={declineLabel()}
          icon="endcall_filled"
          color="red"
          onClick={() => isClosed() ? context.hide() : runControlAction(
            () => instance instanceof ConferenceInviteInstance ?
              instance.hangUp() :
              instance.hangUp(getHangUpReason(instance)),
            'Error.AnError'
          )}
        />
        <CallButton
          class={className}
          label="Call.Accept"
          icon="phone_filled"
          color="green"
          containerClass={canAccept() ? undefined : 'hide-me'}
          disabled={!canAccept()}
          onClick={() => acceptHold.take() && runControlAction(() => instance.acceptCall(), 'Error.AnError')}
        />
      </div>
    ) as HTMLElement;

    const updateSignal = () => {
      if(!callInstance || callInstance.isClosing) {
        return;
      }

      const isConnected = callInstance.connectionState === CALL_STATE.CONNECTED;
      const bars = isConnected ? callInstance.signalBars : undefined;
      // Match iOS's weak-network threshold of 20%, represented here as zero bars.
      const isWeak = bars === 0;
      setSignalBars(bars);
      weakNetworkNotice.setVisible(isWeak);
      setGradientState(isConnected ? (isWeak ? 'weak' : 'active') : 'connecting');
    };

    let busyTimeout: number | undefined;
    const updateInstance = () => {
      const {connectionState} = instance;
      if(connectionState === CALL_STATE.CLOSED) {
        if(untrack(isFull)) {
          cancelFullScreen();
        }

        setIsClosed(true);

        // * closed at once, the panel would leave only a tone to say why (iOS keeps it as long)
        if(callInstance?.isOutgoing && callInstance.discardReason?._ === 'phoneCallDiscardReasonBusy') {
          description.update(callInstance);
          setDeclineLabel('Call.Close');
          toggleDisability(btnSettings, true);
          busyTimeout ??= window.setTimeout(() => context.hide(), BUSY_SHOWN_TIME);
          return;
        }

        context.hide();
        return;
      }

      if(!callInstance) {
        const isPending = connectionState === CALL_STATE.PENDING;
        setDeclineLabel(isPending ? 'Call.Decline' : 'Call.End');
        setCanAccept(isPending);
        description.update(instance);
        return;
      }

      updateSignal();

      const isPendingIncoming = !instance.isOutgoing && connectionState === CALL_STATE.PENDING;
      setDeclineLabel(isPendingIncoming ? 'Call.Decline' : 'CallSettings.EndCall');
      setCanAccept(isPendingIncoming);
      setTwoButtonRows(isPendingIncoming);
      // * tdesktop: shown as the server allows it, but not while the call rings unanswered here
      // * (calls_call.cpp:1106); a press before the call is up explains itself
      setCanAddPeople(
        IS_CONFERENCE_CALL_SUPPORTED &&
        !isPendingIncoming &&
        !!(callInstance.call as PhoneCall.phoneCall)?.pFlags?.conference_supported
      );

      const muted = callInstance.isMuted;
      const onFrame = () => setMuteFilled(muted);

      const player = microphoneIcon.getItem().player;
      microphoneIcon.setState(!muted, !muted, onFrame);
      if(!player) {
        onFrame();
      }

      setIsMuted(muted);
      setSharingVideo(callInstance.isSharingVideo);
      setSharingScreen(callInstance.isSharingScreen);

      const outputState = callInstance.getMediaState('output');
      mutedNotice.setVisible(!!outputState?.muted);
      lowBatteryNotice.setVisible(!!outputState?.lowBattery);

      const oldContainers = {...videoContainers};
      ['input' as const, 'output' as const].forEach((type) => {
        const mediaState = callInstance.getMediaState(type);
        const video = callInstance.getVideoElement(type) as HTMLVideoElement;

        const hasFrame = !!(video && video.videoWidth && video.videoHeight);
        if(video && !hasFrame && !video.dataset.hasPromise) {
          video.dataset.hasPromise = '1';
          let loaded = false;
          void (async() => {
            try {
              await onMediaLoad(video);
              loaded = true;
            } catch(err) {
              console.error('P2P call video failed to load', err);
            } finally {
              delete video.dataset.hasPromise;
              if(loaded && gradientRenderers) {
                updateInstance();
              }
            }
          })();
        }

        const isActive = !!video && hasFrame && !!(mediaState && (mediaState.videoState === 'active' || mediaState.screencastState === 'active'));
        let videoContainer = videoContainers[type];

        if(isActive && video && !videoContainer) {
          videoContainer = videoContainers[type] = createVideoContainer(video);
          containerEl.append(videoContainer);
        }

        if(!isActive && videoContainer) {
          videoContainer.remove();
          delete videoContainers[type];
        }
      });

      {
        const input = videoContainers.input;
        const output = videoContainers.output;
        if(Object.keys(oldContainers).length !== Object.keys(videoContainers).length && input) {
          input.classList.toggle('small', !!output);
        }

        if(output && !input) {
          output.classList.remove('small');
        }
      }

      resizeVideoContainers();

      setNoVideo(!Object.keys(videoContainers).length);

      if(
        !untrack(fingerprint) &&
        !fingerprintRequested &&
        !fingerprintFailed &&
        connectionState < CALL_STATE.EXCHANGING_KEYS
      ) {
        requestFingerprint();
      }

      description.update(instance);
    };

    if(inviteInstance) {
      listenerSetter.add(inviteInstance)('state', updateInstance);
    } else if(callInstance) {
      listenerSetter.add(callInstance)('state', updateInstance);
      listenerSetter.add(callInstance)('mediaState', updateInstance);
      listenerSetter.add(callInstance)('signalBars', updateSignal);
    }

    onMount(() => {
      if(!inviteInstance && !IS_MOBILE) {
        addFullScreenListener(containerEl, onFullScreenChange, listenerSetter);
      }

      movablePanel = new MovablePanel({
        listenerSetter,
        movableOptions: {
          minWidth: MIN_WIDTH,
          minHeight: MIN_HEIGHT,
          element: context.element!,
          verifyTouchTarget: (e) => {
            const target = e.target;
            if(findUpClassName(target, 'call-button') ||
              findUpClassName(target, 'btn-icon') ||
              findUpClassName(target, 'encryption-badge') ||
              isFullScreen()) {
              return false;
            }

            return true;
          }
        },
        previousState: !instance.wasTryingToJoin && !instance.isOutgoing ? {...INIT_STATE} : previousState
      });

      const movableElement = movablePanel.movable;
      if(movableElement) {
        listenerSetter.add(movableElement)('resize', () => {
          resizeVideoContainers();
        });
      }

      controlsHover = new ControlsHover();
      controlsHover.setup({
        element: containerEl,
        listenerSetter,
        showOnLeaveToClassName: 'call-buttons',
        ignoreClickClassName: ['encryption-badge', 'call-button'],
        // Faded controls take no press: they stay while the mouse rests on one, or it would have to press twice (tdesktop keeps them under the mouse)
        canHideControls: () => IS_TOUCH_SUPPORTED || !containerEl.querySelector('.call-button:hover, .popup-header:hover, .encryption-badge-card:hover')
      });
      // A button keeps the controls up for another 3 s, as on Android, and a click of a mouse at rest brings the faded ones back
      listenerSetter.add(containerEl)('click', (e) => {
        if(!IS_TOUCH_SUPPORTED || findUpClassName(e.target, 'call-button')) controlsHover.showControls();
      });
      // The first frame replaces the container's class while the button's hide timer is still running.
      listenerSetter.add(controlsHover)('toggleControls', setShowControls);

      updateInstance();
    });

    onCleanup(() => {
      clearTimeout(busyTimeout);
      listenerSetter.removeAll();
      // * the duration ticks no more, the call going on: detached with the listeners gone, as an update in the
      // * popup's fade-out would start it again
      description.detach();
    });

    return (
      <>
        <PopupElement.Header>
          <PopupElement.CloseButton class={isFull() ? 'hide' : undefined} />
          {headerActions}
        </PopupElement.Header>
        <Show when={fingerprintShown()}>
          <EncryptionBadge
            emojis={fingerprint()}
            caption={I18n.format('ConferenceEncrypted', true)}
            shortCaption={I18n.format('ConferenceEncryptedShort', true)}
            name={I18n.format('Call.EncryptionKeyTooltip', true)}
            tooltip={I18n.format('Call.EncryptionKeyTooltip', true)}
            title={i18n('Call.EncryptedAlertTitle')}
            text={i18n('Call.EncryptedAlertText', [fingerprintPeerName()])}
            onExpandedChange={(expanded) => {
              controlsHover.lockControls(expanded ? true : undefined);
              if(!expanded) controlsHover.showControls();
            }}
          />
        </Show>
        {Object.values(gradientCanvases)}
        {info}
        {partyStates}
        {firstButtonsRow}
        {secondButtonsRow}
      </>
    );
  }

  let released = false;
  const release = () => {
    if(released) return;
    released = true;
    shownInstances.delete(instance);

    if(movablePanel) {
      previousState = movablePanel.state;
      movablePanel.destroy();
    }

    microphoneIcon?.destroy();
    mutedIcon?.destroy();

    if(gradientHideTimeout !== undefined) {
      clearTimeout(gradientHideTimeout);
      gradientHideTimeout = undefined;
    }
    for(const key of Object.keys(gradientCancels) as GradientStateKey[]) {
      gradientCancels[key]?.();
    }
    gradientCancels = {};
    for(const renderer of Object.values(gradientRenderers || {})) {
      renderer.cleanup();
    }
    gradientRenderers = undefined;
  };
  const onClose = () => {
    release();
    options.onClose?.();
  };

  createPopup(() => (
    <PopupElement
      class={classNames('popup-call', IS_MOVABLE_PANEL && 'movable-element')}
      managers={instance.managers}
      keepOnAccountSwitch
      withoutOverlay
      closable
      show={show()}
      containerClass={classNames(
        className,
        'night',
        inviteInstance && 'is-conference-invite',
        noVideo() && 'no-video',
        showControls() && 'show-controls',
        !inviteInstance && !IS_SCREEN_SHARING_SUPPORTED && 'no-screen',
        isFull() && 'is-full-screen',
        twoButtonRows() && 'two-button-rows',
        canAddPeople() && 'has-add-people'
      )}
      containerProps={{ref: (element) => containerEl = element}}
      onClose={onClose}
    >
      <Inner />
    </PopupElement>
  ));

  return {
    hide: () => {
      setShow(false);
    }
  };
}
