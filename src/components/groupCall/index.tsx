import appNavigationController from '@components/appNavigationController';
import PopupElement, {createPopup, PopupContext} from '@components/popups/indexTsx';
import {GROUP_CALL_POPUP_KIND, isGroupCallPopupShown} from '@components/groupCall/popupKind';
import {hexToRgb} from '@helpers/color';
import customProperties from '@helpers/dom/customProperties';
import {GroupCall, GroupCallParticipant} from '@layer';
import isScreenPickCancelled from '@lib/calls/helpers/isScreenPickCancelled';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import {LottieColor} from '@lib/lottie/lottiePlayer';
import rootScope from '@lib/rootScope';
import ButtonIcon from '@components/buttonIcon';
import GroupCallMicrophoneIcon from '@components/groupCall/microphoneIcon';
import GroupCallParticipantsElement from '@components/groupCall/participants';
import GroupCallVideoGrid from '@components/groupCall/videoGrid';
import GroupCallMicrophoneBlobs from '@components/groupCall/microphoneBlobs';
import GroupCallDescriptionElement from '@components/groupCall/description';
import GroupCallTitleElement from '@components/groupCall/title';
import requestGroupCallLeave from '@components/groupCall/requestLeave';
import {addFullScreenListener, cancelFullScreen, isFullScreen, requestFullScreen} from '@helpers/dom/fullScreen';
import ControlsHover from '@helpers/dom/controlsHover';
import {refocusIfLost} from '@helpers/dom/focusTrap';
import {getOverlayRoot} from '@helpers/appWindow';
import Modes from '@config/modes';
import disableTransition from '@helpers/dom/disableTransition';
import {MovableState} from '@components/movableElement';
import animationIntersector from '@components/animationIntersector';
import {IS_APPLE_MOBILE} from '@environment/userAgent';
import throttle from '@helpers/schedulers/throttle';
import IS_SCREEN_SHARING_SUPPORTED from '@environment/screenSharingSupport';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import CallButton, {setCallButtonLabel} from '@components/call/button';
import MovablePanel, {IS_MOVABLE_PANEL} from '@helpers/movablePanel';
import ListenerSetter from '@helpers/listenerSetter';
import classNames from '@helpers/string/classNames';
import findUpClassName from '@helpers/dom/findUpClassName';
import themeController from '@helpers/themeController';
import groupCallsController from '@lib/calls/groupCallsController';
import {createEffect, createSignal, on, onCleanup, onMount, Show, untrack, useContext} from 'solid-js';
import FingerprintBadge from '@components/conferenceCall/fingerprintBadge';
import {wrapSolidComponent} from '@helpers/solid/wrapSolidComponent';
import showCallSettingsPopup from '@components/call/settingsPopup';
import {toastNew} from '@components/toast';
import {showCallAccount} from '@lib/calls/callAccount';
import I18n, {i18n, LangPackKey} from '@lib/langPack';
import {
  GROUP_CALL_MICROPHONE_BUTTON_STATE,
  getGroupCallMicrophoneButtonState,
  getMicrophoneControlAccessibility,
  performMicrophoneControlAction,
  shouldCarryOutMicrophonePress,
  MicrophonePressBeforeListed
} from '@components/groupCall/microphoneControl';
import {copyTextToClipboard} from '@helpers/clipboard';
import shareGroupCallInviteLink from '@components/call/shareInviteLink';
import pickConferenceInvitees, {countConferenceOccupiedSlots} from '@components/groupCall/pickConferenceInvitees';
import pickVideoChatInvitees from '@components/groupCall/pickVideoChatInvitees';
import {getPendingInvitesExcludedFromPicker} from '@components/groupCall/pendingInvites';
import {getVideoChatInviteAction, VideoChatInviteRights, watchVideoChatInviteRights} from '@components/groupCall/videoChatInvite';
import {
  GroupCallInviteKind,
  inviteIntoGroupCall
} from '@components/groupCall/inviteParticipants';
import {GroupCallMessageField, GroupCallMessages} from '@components/groupCall/messages';
import {GroupCallParticipantsActions} from '@components/groupCall/participantsSection';
import {GROUP_CALL_STAGE_GAP} from '@components/groupCall/videoLayout';

export enum GROUP_CALL_PARTICIPANT_MUTED_STATE {
  UNMUTED,
  MUTED,
  MUTED_FOR_ME,
  MUTED_BY_ADMIN,
  HAND,
  SPEAKING
}

export type GROUP_CALL_PARTICIPANT_CLEARED_MUTED_STATE = Exclude<
  GROUP_CALL_PARTICIPANT_MUTED_STATE,
  GROUP_CALL_PARTICIPANT_MUTED_STATE.MUTED_BY_ADMIN |
  GROUP_CALL_PARTICIPANT_MUTED_STATE.MUTED_FOR_ME |
  GROUP_CALL_PARTICIPANT_MUTED_STATE.SPEAKING
>;

export function getGroupCallParticipantMutedState(participant: GroupCallParticipant, speaking?: boolean) {
  const states = GROUP_CALL_PARTICIPANT_MUTED_STATE;
  if(participant.pFlags.muted_by_you) {
    return states.MUTED_FOR_ME;
  } else if(participant.raise_hand_rating !== undefined) {
    return states.HAND;
  } else if(participant.pFlags.muted) {
    return participant.pFlags.can_self_unmute ? states.MUTED : states.MUTED_BY_ADMIN;
  } else {
    return speaking ? states.SPEAKING : states.UNMUTED;
  }
}

export function clearMutedStateModifier(state: GROUP_CALL_PARTICIPANT_MUTED_STATE): GROUP_CALL_PARTICIPANT_CLEARED_MUTED_STATE {
  const states = GROUP_CALL_PARTICIPANT_MUTED_STATE;
  switch(state) {
    case states.MUTED_BY_ADMIN:
    case states.MUTED_FOR_ME:
      return states.MUTED;
    case states.SPEAKING:
      return states.UNMUTED;
    default:
      return state;
  }
}

export function getColorByMutedState(state: GROUP_CALL_PARTICIPANT_MUTED_STATE) {
  const states = GROUP_CALL_PARTICIPANT_MUTED_STATE;
  let colorStr: 'blue' | 'green' | 'secondary' | 'red';
  switch(state) {
    case states.HAND:
      colorStr = 'blue';
      break;
    case states.UNMUTED:
    case states.MUTED:
    case states.MUTED_FOR_ME:
    case states.MUTED_BY_ADMIN:
      colorStr = state === states.MUTED || state === states.UNMUTED ? 'secondary' : 'red';
      break;
    case states.SPEAKING:
      colorStr = 'green';
      break;
  }

  const propertyValue = customProperties.getProperty('gc-' + colorStr + '-text-color');
  const color: LottieColor = hexToRgb(propertyValue);

  return color;
}

let previousState: MovableState = {
  width: 420,
  height: 640
};

const className = 'group-call';

export {GROUP_CALL_POPUP_KIND};

export default function showGroupCallPopup() {
  if(isGroupCallPopupShown()) {
    return;
  }

  const _instance = groupCallsController.groupCall;
  if(!_instance) {
    return;
  }

  const instance: GroupCallInstance = _instance;

  const [show, setShow] = createSignal(true);
  const [isFull, setIsFull] = createSignal(false);
  const [isBigLayout, setIsBigLayout] = createSignal(false);
  const [isRightColumnShown, setIsRightColumnShown] = createSignal(true);
  const [showControls, setShowControls] = createSignal(false);
  const [isMessaging, setIsMessaging] = createSignal(false);
  const [messagesEnabled, setMessagesEnabled] = createSignal(false);
  // six buttons do not fit the narrow panel: the settings go to the header, where other clients keep them
  const settingsInHeader = () => messagesEnabled() && IS_SCREEN_SHARING_SUPPORTED;

  let containerEl!: HTMLDivElement;

  let videosCount = 0;
  let btnFullScreen: HTMLButtonElement;
  let btnFullScreen2: HTMLButtonElement;
  let btnExitFullScreen: HTMLButtonElement;
  let btnShowColumn: HTMLButtonElement;
  let btnMute: HTMLButtonElement;
  let btnMessage: HTMLButtonElement;
  let buttonsContainer: HTMLDivElement;
  let movablePanel: MovablePanel;
  let groupCallTitle: GroupCallTitleElement;
  let groupCallDescription: GroupCallDescriptionElement;
  let groupCallBodyHeaderDescription: GroupCallDescriptionElement;
  let groupCallParticipants: GroupCallParticipantsElement;
  let videoGrid: GroupCallVideoGrid;
  let microphoneBlobs: GroupCallMicrophoneBlobs;
  let updateBlobsVisibility: () => void;
  let groupCallMicrophoneIcon: GroupCallMicrophoneIcon;
  let bodyEl!: HTMLDivElement;
  let fingerprintBadge: HTMLElement;

  // read off offsets rather than boxes, so a column still sliding in reads where it is going
  const getColumnCover = () => {
    if(!untrack(isBigLayout) || !untrack(isRightColumnShown) || !bodyEl) {
      return 0;
    }

    const {stage} = videoGrid;
    const cover = I18n.getIsRTL() ?
      bodyEl.offsetLeft + bodyEl.offsetWidth - stage.offsetLeft :
      stage.offsetLeft + stage.offsetWidth - bodyEl.offsetLeft;
    return cover + GROUP_CALL_STAGE_GAP;
  };

  const updateGridMode = (animate: boolean) => {
    videoGrid?.setMode({wide: untrack(isBigLayout), columnWidth: getColumnCover()}, animate);
  };

  const toggleRightColumn = () => {
    setIsRightColumnShown((shown) => !shown);
    updateGridMode(true);
  };

  const toggleBigLayout = () => {
    const movable = movablePanel?.movable;
    const isBig = (isFullScreen() || !!(movable && movable.width >= 680)) && !!videosCount;

    const wasBig = untrack(isBigLayout);
    if(isBig !== wasBig && fingerprintBadge) {
      disableTransition(Array.from(fingerprintBadge.querySelectorAll<HTMLElement>(
        '.encryption-badge-track, .encryption-badge-card'
      )));
    }

    let buttons: HTMLElement[] | undefined;
    if(isBig && !wasBig) {
      buttons = Array.from(buttonsContainer.querySelectorAll<HTMLElement>('.' + className + '-button'));
      buttons.forEach((element) => {
        element.style.opacity = '0';
      });

      void buttonsContainer.offsetLeft;
    }

    setIsBigLayout(isBig);
    btnShowColumn.classList.toggle('hide', !isBig);
    // runs on every step of a panel resize drag: the stage the column covers changes with the layout only, so do not measure it
    if(isBig !== wasBig) {
      updateGridMode(false);
    }
    updateBlobsVisibility?.();

    if(buttons) {
      buttons.forEach((element) => {
        element.style.opacity = '';
      });
    }
  };

  const onFullScreenChange = () => {
    toggleBigLayout();
    const isFullNow = isFullScreen();

    const wasFullScreen = untrack(isFull);
    setIsFull(isFullNow);
    btnFullScreen && btnFullScreen.classList.toggle('hide', isFullNow);
    btnExitFullScreen && btnExitFullScreen.classList.toggle('hide', !isFullNow);
    updateGridMode(false);

    if(isFullNow !== wasFullScreen) {
      animationIntersector.checkAnimations2(isFullNow);

      themeController.setThemeColor(isFullNow ? '#000000' : undefined);

      // an emoji panel stays where it was opened, which may be outside of the call's one now
      const dropdown = appNavigationController.findItemByType('dropdown');
      if(dropdown) appNavigationController.backByItem(dropdown.item, dropdown.index);
    }
  };

  function Inner() {
    // a hot update opens the popup again with no close before it
    if(import.meta.hot) onCleanup(() => {
      if(!released) onClose();
      onCloseAfterTimeout();
    });
    const context = useContext(PopupContext);
    if(!context) {
      throw new Error('PopupContext is not available');
    }
    const middleware = untrack(() => context.middlewareHelper).get();
    const managers = untrack(() => context.managers);
    const listenerSetter = new ListenerSetter();

    const onFullScreenClick = () => requestFullScreen(containerEl);

    if(!IS_APPLE_MOBILE) {
      btnFullScreen = ButtonIcon('fullscreen');
      btnFullScreen2 = ButtonIcon('fullscreen ' + className + '-cfs');
      btnExitFullScreen = ButtonIcon('smallscreen');

      setCallButtonLabel(btnFullScreen, 'ConferenceCall.Controls.EnterFullscreen');
      setCallButtonLabel(btnFullScreen2, 'ConferenceCall.Controls.EnterFullscreen');
      setCallButtonLabel(btnExitFullScreen, 'ConferenceCall.Controls.ExitFullscreen');

      listenerSetter.add(btnFullScreen)('click', onFullScreenClick);
      listenerSetter.add(btnFullScreen2)('click', onFullScreenClick);

      listenerSetter.add(btnExitFullScreen)('click', () => {
        cancelFullScreen();
      });
    }

    btnShowColumn = ButtonIcon('rightpanel ' + className + '-only-big');

    setCallButtonLabel(btnShowColumn, 'ConferenceCall.Controls.ShowParticipants');
    listenerSetter.add(btnShowColumn)('click', toggleRightColumn);

    const headerInfo = document.createElement('div');
    headerInfo.classList.add(className + '-header-info');

    // everyone in the call is shown that it is recorded (tdesktop Panel::subscribeToChanges)
    const [recordingLabel, setRecordingLabel] = createSignal<LangPackKey>();
    const btnRecording = ButtonIcon(' ' + className + '-recording');
    listenerSetter.add(btnRecording)('click', () => {
      toastNew({langPackKey: recordingLabel()!});
    });
    createEffect(() => {
      const label = recordingLabel();
      btnRecording.hidden = !label;
      if(label) setCallButtonLabel(btnRecording, label);
    });

    // this header is duplicated into the participants column, so the title is a node this module owns and can clone
    const title = document.createElement('div');
    title.classList.add('popup-title', className + '-header-title');

    const subtitle = document.createElement('div');
    subtitle.classList.add(className + '-header-subtitle');

    headerInfo.append(title, subtitle);

    const newHeader = document.createElement('div');
    newHeader.classList.add('popup-header', className + '-header');
    const newHeaderInfo = headerInfo.cloneNode(false) as HTMLElement;
    const newHeaderTitle = title.cloneNode(false) as HTMLElement;

    newHeaderInfo.append(newHeaderTitle);

    const btnHideColumn = ButtonIcon('rightpanel');
    newHeader.append(...[btnHideColumn, newHeaderInfo, btnFullScreen2].filter(Boolean));

    setCallButtonLabel(btnHideColumn, 'ConferenceCall.Controls.HideParticipants');
    listenerSetter.add(btnHideColumn)('click', toggleRightColumn);

    videoGrid = new GroupCallVideoGrid({
      instance,
      listenerSetter,
      onCountChange: (count) => {
        videosCount = count;
        toggleBigLayout();
      }
    });

    createEffect(on(I18n.isRTL, () => videoGrid.relayout(), {defer: true}));

    groupCallTitle = new GroupCallTitleElement(title);
    groupCallDescription = new GroupCallDescriptionElement(subtitle);
    groupCallBodyHeaderDescription = new GroupCallDescriptionElement(newHeaderTitle);

    if(instance.e2e) {
      const [hash, setHash] = createSignal<Uint8Array | undefined>(
        instance.e2eStatus?.verification?.emojiHash
      );
      listenerSetter.add(instance)('e2eStatus', (status) => {
        setHash(status.verification?.emojiHash);
      });

      fingerprintBadge = wrapSolidComponent(() => (
        <FingerprintBadge emojiHash={hash()} />
      ), middleware);
    }

    const [sharingVideo, setSharingVideo] = createSignal(false);
    const [sharingScreen, setSharingScreen] = createSignal(false);
    const [mediaReady, setMediaReady] = createSignal(false);
    const [rejoining, setRejoining] = createSignal(false);
    const [videoBusy, setVideoBusy] = createSignal(false);
    const [screenBusy, setScreenBusy] = createSignal(false);
    const [microphoneLabel, setMicrophoneLabel] = createSignal<LangPackKey>('VoipUnmute');

    const runControlAction = async(
      setBusy: ((busy: boolean) => void) | undefined,
      action: () => MaybePromise<void>,
      errorKey: LangPackKey,
      didFail?: () => boolean
    ) => {
      setBusy?.(true);
      let failed = false;
      try {
        await action();
        failed = !!didFail?.();
      } catch(err) {
        console.error('group call control failed', err);
        failed = errorKey !== 'ConferenceCall.Media.ScreenError' || !isScreenPickCancelled(err);
      } finally {
        setBusy?.(false);
        updateInstance();
      }

      // * an action from before a rejoin acted on media that are gone: its outcome says nothing now
      if(failed && instance.state !== GROUP_CALL_STATE.CLOSED && !instance.isRejoining) {
        toastNew({langPackKey: errorKey});
      }
    };

    const onVideoClick = () => {
      const wasSharing = instance.isSharingVideo;
      return runControlAction(
        setVideoBusy,
        () => instance.toggleVideoSharing(),
        'ConferenceCall.Media.CameraError',
        () => instance.isSharingVideo === wasSharing
      );
    };

    const onScreenClick = () => {
      const wasSharing = instance.isSharingScreen;
      return runControlAction(
        setScreenBusy,
        () => instance.toggleScreenSharing(),
        'ConferenceCall.Media.ScreenError',
        () => instance.isSharingScreen === wasSharing
      );
    };

    // a press to unmute before the server lists us is carried out once we are listed (shouldCarryOutMicrophonePress)
    let pressBeforeListed: MicrophonePressBeforeListed | undefined;

    // fire-and-forget: the icon follows the instance's own state events, so waiting out a round trip only made muting sluggish
    const onMuteClick = (announced = false) => {
      if(instance.isRejoining) {
        void instance.toggleMuted(announced);
        return;
      }

      if(!instance.participant) {
        if(!instance.isMicrophoneMuted) {
          pressBeforeListed = undefined;
          void instance.toggleMuted(announced);
          return;
        }

        instance.announceUserMediaAction('microphone', false);
        pressBeforeListed = {muted: false, at: performance.now()};
        return;
      }

      performMicrophoneControlAction(instance, announced).catch((err) => {
        console.error('group call microphone action failed', err);
        if(instance.state !== GROUP_CALL_STATE.CLOSED) {
          toastNew({langPackKey: 'ConferenceCall.Media.MicrophoneError'});
        }
      });
    };

    const isInviteContextCurrent = (inviteInstance: GroupCallInstance): boolean => {
      return !context.destroyed &&
        instance === inviteInstance &&
        groupCallsController.groupCall === inviteInstance &&
        !inviteInstance.isClosing;
    };

    const runInvites = (inviteInstance: GroupCallInstance, kind: GroupCallInviteKind, peerIds: PeerId[]) => {
      return inviteIntoGroupCall(inviteInstance, kind, peerIds, () => isInviteContextCurrent(inviteInstance));
    };

    const onShareLinkClick = () => shareGroupCallInviteLink(instance, {
      isAlive: () => isInviteContextCurrent(instance)
    });

    const prepareInvitePicker = async() => {
      const [participants, shown] = await Promise.all([
        instance.participants,
        showCallAccount(instance.accountNumber)
      ]);
      return shown ? participants : undefined;
    };

    const pickConferenceAndInvite = async() => {
      // fetched with the participants, not on click: the clipboard only accepts a write in the same tick as the user gesture
      const [participants, link] = await Promise.all([
        prepareInvitePicker(),
        managers.appGroupCallsManager.exportGroupCallInvite(instance.id).catch((err): string | undefined => {
          console.error('export group call invite failed', err);
          return undefined;
        })
      ]);
      if(!participants || !isInviteContextCurrent(instance)) return;

      const memberWithAccessPeerIds = instance.memberWithAccessPeerIds;
      const callingPeerIds = getPendingInvitesExcludedFromPicker(instance.getPendingInvites(), 'conference');
      const peerIds = await pickConferenceInvitees({
        managers: instance.managers,
        accountNumber: instance.accountNumber,
        excludePeerIds: [...participants.keys(), ...memberWithAccessPeerIds, ...callingPeerIds],
        occupiedSlots: countConferenceOccupiedSlots({
          selfPeerId: rootScope.myId,
          participantPeerIds: participants.keys(),
          memberWithAccessPeerIds,
          callingPeerIds,
          participantsCount: (instance.groupCall as GroupCall.groupCall)?.participants_count
        }),
        onInviteViaLink: () => void onShareLinkClick(),
        onCopyLink: () => {
          if(!link) {
            toastNew({langPackKey: 'Error.AnError'});
            return;
          }

          copyTextToClipboard(link);
          toastNew({langPackKey: 'LinkCopied'});
        }
      });
      if(!peerIds || !isInviteContextCurrent(instance)) return;

      void runInvites(instance, 'conference', peerIds);
    };

    const pickVideoChatMembersAndInvite = async() => {
      const participants = await prepareInvitePicker();
      if(!participants || !isInviteContextCurrent(instance)) return;

      await pickVideoChatInvitees({
        managers: instance.managers,
        accountNumber: instance.accountNumber,
        chatId: instance.chatId,
        excludePeerIds: [
          ...participants.keys(),
          ...instance.memberWithAccessPeerIds,
          ...getPendingInvitesExcludedFromPicker(instance.getPendingInvites(), 'videoChat')
        ],
        isAlive: () => isInviteContextCurrent(instance),
        invite: (peerIds) => void runInvites(instance, 'videoChat', peerIds)
      });
    };

    // one picker at a time: the row that opens it stays clickable while the list loads
    let isPickingInvitees = false;
    function onInviteClick(kind: GroupCallInviteKind) {
      if(isPickingInvitees) return;
      isPickingInvitees = true;
      return runControlAction(
        undefined,
        kind === 'conference' ? pickConferenceAndInvite : pickVideoChatMembersAndInvite,
        'Error.AnError'
      ).finally(() => {
        isPickingInvitees = false;
      });
    }

    const [videoChatInviteRights, setVideoChatInviteRights] = createSignal<VideoChatInviteRights>();
    const [joinedAsSelf, setJoinedAsSelf] = createSignal(!instance.joinAsPeerId);
    if(!instance.e2e) {
      watchVideoChatInviteRights({
        managers: instance.managers,
        chatId: instance.chatId,
        listenerSetter,
        onChange: setVideoChatInviteRights
      });
    }

    const participantsActions = (): GroupCallParticipantsActions | undefined => {
      if(instance.e2e) return {
        addPeople: () => void onInviteClick('conference'),
        addPeopleLabel: 'ConferenceCall.Invite.Title',
        shareLink: () => void onShareLinkClick()
      };

      switch(getVideoChatInviteAction(videoChatInviteRights(), joinedAsSelf())) {
        case 'addMembers': return {
          addPeople: () => void onInviteClick('videoChat'),
          addPeopleLabel: 'VoipGroupInviteMember'
        };
        case 'shareLink': return {
          addPeople: () => void onShareLinkClick(),
          addPeopleLabel: 'VoipGroupInviteMember'
        };
      }
    };

    const onMoreClick = async() => {
      try {
        // conferences have no backing chat: hasRights(NULL_PEER_ID) is meaningless and may stop the settings/share surface from opening
        const canManage = instance.e2e ? false :
          await managers.appChatsManager.hasRights(instance.chatId, 'manage_call');
        showCallSettingsPopup({mode: 'groupCall', instance, canManage});
      } catch(err) {
        console.error('open group call settings failed', err);
        toastNew({langPackKey: 'Error.AnError'});
      }
    };

    const onLeaveClick = async() => {
      try {
        const canManage = !instance.e2e &&
          await managers.appChatsManager.hasRights(instance.chatId, 'manage_call');
        await requestGroupCallLeave(instance, canManage);
      } catch(err) {
        console.error('prepare group call leave failed', err);
        toastNew({langPackKey: 'Error.AnError'});
      }
    };

    groupCallMicrophoneIcon = new GroupCallMicrophoneIcon();

    // the participants' column covers the end of the panel's header, and has one of its own
    const [btnSettings, btnSettings2] = Array.from({length: 2}, () => {
      const button = ButtonIcon('settings_filled');
      setCallButtonLabel(button, 'CallSettings.Title');
      listenerSetter.add(button)('click', onMoreClick);
      return button;
    });
    newHeaderInfo.after(btnSettings2);
    createEffect(() => {
      const inHeader = settingsInHeader();
      btnSettings.classList.toggle('hide', !inHeader || (isBigLayout() && isRightColumnShown()));
      btnSettings2.classList.toggle('hide', !inHeader);
    });

    createEffect(() => {
      if(!messagesEnabled()) setIsMessaging(false);
    });

    const onMessageClick = async() => {
      const open = !isMessaging() && await showCallAccount(instance.accountNumber);
      setIsMessaging(open && messagesEnabled());
    };

    createEffect(() => {
      buttonsContainer.classList.toggle('show-controls', showControls() || isMessaging());
      updateBlobsVisibility();
    });

    buttonsContainer = (
      <div
        class={className + '-buttons'}
        role="toolbar"
        aria-label={i18n('ConferenceCall.Controls.Toolbar').textContent}
      >
        <CallButton
          class={className}
          label="Call.Camera"
          icon="videocamera_filled"
          pressed={sharingVideo()}
          // capture started before the canonical join and our participant update races negotiation or leaves a local-only indicator; an active share must stay stoppable if a transient update drops it
          disabled={!mediaReady() && !rejoining() && !sharingVideo()}
          // * an action from before the rejoin may wait on the transport that is gone for as long as it is gone
          busy={videoBusy() && !rejoining()}
          onClick={onVideoClick}
        />
        {IS_SCREEN_SHARING_SUPPORTED && (
          <CallButton
            class={className}
            label="Call.Screen"
            icon="sharescreen_filled"
            pressed={sharingScreen()}
            disabled={!mediaReady() && !sharingScreen()}
            busy={screenBusy()}
            onClick={onScreenClick}
          />
        )}
        {/* the waves go under the button (onMount), over the neighbours' backgrounds */}
        <CallButton
          class={className}
          label={microphoneLabel()}
          containerClass={className + '-microphone'}
          buttonClass={className + '-microphone-button'}
          noRipple
          onClick={throttle(() => onMuteClick(), 600, true)}
          ref={(button) => btnMute = button}
        >
          {groupCallMicrophoneIcon.container}
        </CallButton>
        <Show when={messagesEnabled()}>
          <CallButton
            class={className}
            ref={(button) => btnMessage = button}
            label="Message"
            icon="message_filled"
            pressed={isMessaging()}
            onClick={onMessageClick}
          />
        </Show>
        <Show when={!settingsInHeader()}>
          <CallButton
            class={className}
            label="CallSettings.Title"
            icon="settings_filled"
            onClick={onMoreClick}
          />
        </Show>
        <CallButton
          class={className}
          label="VoiceChat.Leave"
          icon="close"
          color="red"
          onClick={onLeaveClick}
        />
      </div>
    ) as HTMLDivElement;

    updateBlobsVisibility = () => {
      microphoneBlobs?.setHidden(
        !instance.participant ||
        instance.state === GROUP_CALL_STATE.CONNECTING ||
        (untrack(isBigLayout) && !untrack(showControls) && !untrack(isMessaging))
      );
    };

    const updateInstance = () => {
      if(instance.state === GROUP_CALL_STATE.CLOSED) {
        if(untrack(isFull)) {
          cancelFullScreen();
        }

        context.hide();
        return;
      }

      const {groupCall} = instance;
      setRecordingLabel(groupCall?._ === 'groupCall' && groupCall.record_start_date ?
        (groupCall.pFlags.record_video_active ? 'VoiceChat.Recording.ActiveVideo' : 'VoiceChat.Recording.Active') :
        undefined);

      groupCallTitle.update(instance);
      groupCallDescription.update(instance);
      groupCallBodyHeaderDescription.update(instance);
      setJoinedAsSelf(!instance.joinAsPeerId);

      setSharingVideo(instance.isSharingVideo);
      setSharingScreen(instance.isSharingScreen);
      setMediaReady(instance.isMediaRuntimeReady);
      setRejoining(instance.isRejoining);

      setMessagesEnabled(groupCall?._ === 'groupCall' && !!groupCall.pFlags.messages_enabled && !groupCall.pFlags.rtmp_stream);

      // before the server lists us the microphone is what capture says, not blank; the label names the next action, so the button has no pressed state
      const {participant} = instance;
      const muted = instance.isMicrophoneMuted;
      setMicrophoneLabel(getMicrophoneControlAccessibility(participant, muted).label);

      const microphoneButtonState = getGroupCallMicrophoneButtonState(participant, muted);
      const micState = microphoneButtonState === GROUP_CALL_MICROPHONE_BUTTON_STATE.HAND ? 'hand' : (microphoneButtonState === GROUP_CALL_MICROPHONE_BUTTON_STATE.MUTED ? 'muted' : 'unmuted');
      containerEl.dataset.micState = micState;
      microphoneBlobs?.setColors(micState);
      groupCallMicrophoneIcon.setState(microphoneButtonState);

      updateBlobsVisibility();

      // the call bar has opened it meanwhile: the press is carried out
      if(!participant && !muted) pressBeforeListed = undefined;

      if(participant && pressBeforeListed) {
        const press = pressBeforeListed;
        pressBeforeListed = undefined;
        if(shouldCarryOutMicrophonePress(press, participant, muted)) {
          onMuteClick(true);
        }
      }
    };

    listenerSetter.add(instance)('state', () => {
      updateInstance();
    });

    listenerSetter.add(rootScope)('group_call_update', (groupCall) => {
      if(instance.id === groupCall.id) {
        updateInstance();
      }
    });

    onMount(() => {
      if(!IS_APPLE_MOBILE) {
        addFullScreenListener(containerEl, onFullScreenChange, listenerSetter);
      }

      groupCallParticipants = new GroupCallParticipantsElement({
        appendTo: bodyEl,
        instance,
        listenerSetter,
        managers,
        videoList: videoGrid.list,
        videoGrid,
        actions: participantsActions
      });

      const controlsHover = new ControlsHover();
      controlsHover.setup({
        element: videoGrid.stage,
        listenerSetter,
        showOnLeaveToClassName: [className + '-buttons', className + '-message']
      });
      listenerSetter.add(controlsHover)('toggleControls', (show: boolean) => {
        setShowControls(show);
      });

      microphoneBlobs = new GroupCallMicrophoneBlobs(btnMute.offsetWidth / 2 || 27, () => {
        return instance.isMicrophoneMuted ? 0 : instance.connections.main?.streamManager.getInputAudioLevel();
      });
      btnMute.before(microphoneBlobs.canvas);

      const popupElement = context.element;
      if(popupElement) {
        movablePanel = new MovablePanel({
          listenerSetter,
          movableOptions: {
            minWidth: 400,
            minHeight: 480,
            element: popupElement,
            verifyTouchTarget: (e) => {
              const target = e.target;
              if(findUpClassName(target, 'chatlist') ||
                findUpClassName(target, 'group-call-button') ||
                findUpClassName(target, 'btn-icon') ||
                findUpClassName(target, 'group-call-message-field') ||
                findUpClassName(target, 'group-call-message-reactions') ||
                findUpClassName(target, 'group-call-message') ||
                findUpClassName(target, 'group-call-video-tile') ||
                isFullScreen()) {
                return false;
              }

              return true;
            }
          },
          onResize: () => toggleBigLayout(),
          previousState
        });
      }

      onFullScreenChange();

      updateInstance();
    });

    onCleanup(() => {
      listenerSetter.removeAll();
    });

    return (
      <>
        <PopupElement.Header class={className + '-header'}>
          <PopupElement.CloseButton class={isFull() ? 'hide' : undefined} />
          {[
            btnExitFullScreen,
            // * in front of the title: the participants column covers the end of the header in a wide call
            btnRecording,
            headerInfo,
            btnSettings,
            btnFullScreen,
            btnShowColumn
          ].filter(Boolean)}
        </PopupElement.Header>
        {fingerprintBadge}
        <PopupElement.Body ref={(element) => bodyEl = element}>
          {newHeader}
        </PopupElement.Body>
        {videoGrid.stage}
        {videoGrid.flight}
        <Show when={messagesEnabled()}>
          <GroupCallMessages instance={instance} effectsContainer={() => containerEl} />
        </Show>
        {buttonsContainer}
        <GroupCallMessageField
          instance={instance}
          open={isMessaging()}
          onClose={() => {
            setIsMessaging(false);
            if(Modes.a11y) refocusIfLost(btnMessage);
          }}
          overlayRoot={() => isFull() ? containerEl : getOverlayRoot()}
          onHeight={(height) => containerEl.style.setProperty('--gc-message-field-height', height + 'px')}
        />
      </>
    );
  }

  const onClose = () => {
    if(movablePanel) {
      previousState = movablePanel.state;
      movablePanel.destroy();
    }
  };

  let released = false;
  const onCloseAfterTimeout = () => {
    if(released) return;
    released = true;
    videoGrid?.destroy();
    groupCallParticipants?.destroy();
    groupCallMicrophoneIcon?.destroy();
    microphoneBlobs?.destroy();
  };

  createPopup(() => (
    <PopupElement
      class={classNames('popup-group-call', IS_MOVABLE_PANEL && 'movable-element')}
      kind={GROUP_CALL_POPUP_KIND}
      managers={instance.managers}
      keepOnAccountSwitch
      withoutOverlay
      closable
      show={show()}
      containerClass={classNames(
        className,
        'night',
        isFull() && 'is-full-screen',
        isBigLayout() && 'is-big-layout',
        isRightColumnShown() && 'is-right-column-shown',
        showControls() && 'show-controls',
        settingsInHeader() && 'has-header-settings',
        instance.e2e && 'is-conference'
      )}
      containerProps={{ref: (element) => containerEl = element}}
      onClose={onClose}
      onCloseAfterTimeout={onCloseAfterTimeout}
    >
      <Inner />
    </PopupElement>
  ));

  return {hide: () => {
    setShow(false);
  }};
}
