import {createSignal, Show} from 'solid-js';
import cancelEvent from '@helpers/dom/cancelEvent';
import Modes from '@config/modes';
import ListenerSetter from '@helpers/listenerSetter';
import replaceContent from '@helpers/dom/replaceContent';
import throttle from '@helpers/schedulers/throttle';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import getHangUpReason from '@lib/calls/helpers/getHangUpReason';
import CALL_STATE from '@lib/calls/callState';
import RTMP_STATE from '@lib/calls/rtmpState';
import rootScope from '@lib/rootScope';
import callsController from '@lib/calls/callsController';
import groupCallsController from '@lib/calls/groupCallsController';
import rtmpCallsController, {RtmpCallInstance} from '@lib/calls/rtmpCallsController';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import CallInstance from '@lib/calls/callInstance';
import apiManagerProxy from '@lib/apiManagerProxy';
import {TabManagers} from '@lib/managers';
import SetTransition from '@components/singleTransition';
import showGroupCallPopup from '@components/groupCall';
import {isGroupCallPopupShown} from '@components/groupCall/popupKind';
import showCallPopup from '@components/call';
import PeerTitle from '@components/peerTitle';
import GroupCallTitleElement from '@components/groupCall/title';
import GroupCallDescriptionElement from '@components/groupCall/description';
import CallDescriptionElement from '@components/call/description';
import RtmpDescriptionElement from '@components/rtmp/description';
import {AppMediaViewerRtmp} from '@components/mediaViewer/rtmp';
import Button from '@components/buttonTsx';
import {IconTsx} from '@components/iconTsx';
import TopbarPlate, {createTopbarPlate} from '@components/chat/topbarPlate';
import {StackedAvatarsTsx} from '@components/stackedAvatars';
import {toastNew} from '@components/toast';
import {getMuteButtonLabelKey} from '@helpers/dom/iconButtonLabel';
import {i18n, _i18n, LangPackKey} from '@lib/langPack';

function convertCallStateToGroupState(state: CALL_STATE, isMuted: boolean) {
  switch(state) {
    case CALL_STATE.CLOSING:
    case CALL_STATE.CLOSED:
      return GROUP_CALL_STATE.CLOSED;
    case CALL_STATE.CONNECTED:
      return isMuted ? GROUP_CALL_STATE.MUTED : GROUP_CALL_STATE.UNMUTED;
    default:
      return GROUP_CALL_STATE.CONNECTING;
  }
}

function convertRtmpStateToGroupState(state: RTMP_STATE) {
  switch(state) {
    case RTMP_STATE.CLOSED:
      return GROUP_CALL_STATE.CLOSED;
    case RTMP_STATE.CONNECTING:
    case RTMP_STATE.BUFFERING:
      return GROUP_CALL_STATE.CONNECTING;
    default:
      return GROUP_CALL_STATE.MUTED_BY_ADMIN;
  }
}

const CLASS_NAME = 'topbar-call';

type AnyInstance = GroupCallInstance | CallInstance | RtmpCallInstance;

const KIND_CLASSES: Array<[name: string, ctor: new(...args: any[]) => AnyInstance]> = [
  ['group-call', GroupCallInstance],
  ['call', CallInstance],
  ['rtmp', RtmpCallInstance]
];

const STATE_CLASSES: Array<[name: string, state: GROUP_CALL_STATE]> = [
  ['unmuted', GROUP_CALL_STATE.UNMUTED],
  ['muted', GROUP_CALL_STATE.MUTED],
  ['muted-by-admin', GROUP_CALL_STATE.MUTED_BY_ADMIN],
  ['connecting', GROUP_CALL_STATE.CONNECTING]
];

export type TopbarCallController = {
  container: HTMLElement,
  destroy: () => void
};

export function showOngoingCall(instance: AnyInstance) {
  if(instance instanceof RtmpCallInstance) {
    AppMediaViewerRtmp.closeActivePip();
  } else if(instance instanceof GroupCallInstance) {
    showGroupCallPopup();
  } else if(instance instanceof CallInstance) {
    showCallPopup(instance);
  }
}

export default function createTopbarCall(managers: TabManagers): TopbarCallController {
  const listenerSetter = new ListenerSetter();
  let instanceListenerSetter: ListenerSetter | undefined;

  const [instance, setInstance] = createSignal<AnyInstance | undefined>(undefined);
  const [isMuted, setIsMuted] = createSignal<boolean | undefined>(undefined);
  const [isRtmp, setIsRtmp] = createSignal(false);
  const [statusAnnouncementsEnabled, setStatusAnnouncementsEnabled] = createSignal(true);
  const [migratingInstance, setMigratingInstance] = createSignal<CallInstance | undefined>();

  let reopenGroupCallPopupAfterRecovery = false;
  let inCall = false;

  const [avatarPeers, setAvatarPeers] = createSignal<PeerId[]>([]);

  let titleEl!: HTMLDivElement;
  let statusEl!: HTMLDivElement;
  let extraEl!: HTMLDivElement;

  let groupCallTitle: GroupCallTitleElement | undefined;
  let groupCallDescription: GroupCallDescriptionElement | undefined;
  let callDescription: CallDescriptionElement | undefined;
  let rtmpDescription: RtmpDescriptionElement | undefined;
  let currentDescription: GroupCallDescriptionElement | CallDescriptionElement | RtmpDescriptionElement | undefined;

  const ensureWidgets = () => {
    if(groupCallTitle) return;
    groupCallTitle = new GroupCallTitleElement(titleEl);
    groupCallDescription = new GroupCallDescriptionElement(statusEl, true);
    callDescription = new CallDescriptionElement(statusEl);
    rtmpDescription = new RtmpDescriptionElement(statusEl, extraEl);
  };

  const setKindClasses = (inst: AnyInstance | undefined) => {
    for(const [name, ctor] of KIND_CLASSES) {
      plate.container.classList.toggle(`is-${name}`, !!inst && inst instanceof ctor);
    }
  };

  const setStateClass = (state: GROUP_CALL_STATE | undefined) => {
    for(const [name, s] of STATE_CLASSES) {
      plate.container.classList.toggle(`is-${name}`, state === s);
    }
  };

  // * the auto-lock waits while the plate shows a call, under one name whichever call it is: the plate goes from
  // * one call to the next without closing (a 1-on-1 moving into a conference), and a name of each kind of call
  // * left the first one's on for good
  const toggleActivity = (active: boolean) => {
    apiManagerProxy.invoke('toggleUninteruptableActivity', {
      activity: 'InCall',
      active
    });
  };

  const setTitle = (inst: AnyInstance) => {
    const {accountNumber} = inst;
    if(inst instanceof RtmpCallInstance) {
      replaceContent(titleEl, new PeerTitle({peerId: inst.peerId, accountNumber}).element);
    } else if(inst instanceof GroupCallInstance) {
      groupCallTitle!.update(inst);
    } else {
      replaceContent(titleEl, new PeerTitle({peerId: inst.interlocutorUserId.toPeerId(), accountNumber}).element);
    }
  };

  const detachInstance = () => {
    if(!instance()) return;
    setInstance(undefined);
    instanceListenerSetter?.removeAll();
    instanceListenerSetter = undefined;
    // Keep `currentDescription`: its mounted element stays in `statusEl` / `extraEl` until the next call wipes it.
  };

  const clearCurrentInstance = () => {
    if(!instance() && !currentDescription) return;
    titleEl?.replaceChildren();
    statusEl?.replaceChildren();
    extraEl?.replaceChildren();
    setAvatarPeers([]);

    if(currentDescription) {
      currentDescription.detach();
      currentDescription = undefined;
    }

    setInstance(undefined);
    setKindClasses(undefined);
    setStateClass(undefined);
    setIsMuted(undefined);
    setIsRtmp(false);
    setStatusAnnouncementsEnabled(true);

    instanceListenerSetter?.removeAll();
    instanceListenerSetter = undefined;
  };

  const refreshConferenceAvatars = (inst: GroupCallInstance) => {
    void inst.participants.then((participants) => {
      if(instance() !== inst) return;
      setAvatarPeers(Array.from(participants.keys()).filter(Boolean));
    }).catch(() => {});
  };

  const onState = () => {
    const inst = instance();
    if(inst instanceof GroupCallInstance && inst.state === GROUP_CALL_STATE.CLOSED) {
      reopenGroupCallPopupAfterRecovery = isGroupCallPopupShown();
    }
    updateInstance(inst);
  };

  const isConferenceMigration = (inst: AnyInstance | undefined) =>
    inst instanceof CallInstance && migratingInstance() === inst;

  const updateInstance = (newInstance: AnyInstance | undefined) => {
    ensureWidgets();

    const isChangingInstance = instance() !== newInstance;
    if(isChangingInstance) {
      clearCurrentInstance();

      setInstance(newInstance);

      if(newInstance) {
        instanceListenerSetter = new ListenerSetter();
        instanceListenerSetter.add(newInstance as GroupCallInstance)('state', onState);

        if(newInstance instanceof GroupCallInstance) {
          currentDescription = groupCallDescription;
        } else if(newInstance instanceof CallInstance) {
          currentDescription = callDescription;
          instanceListenerSetter.add(newInstance)('mediaState', onState);
        } else if(newInstance instanceof RtmpCallInstance) {
          currentDescription = rtmpDescription;
        }

        setKindClasses(newInstance);
      }
    }

    const inst = instance();
    const muted = inst instanceof RtmpCallInstance ?
      undefined :
      !inst || (inst instanceof GroupCallInstance ? inst.isMicrophoneMuted : inst.isMuted);

    let state: GROUP_CALL_STATE;
    if(!inst) state = GROUP_CALL_STATE.CLOSED;
    else if(inst instanceof GroupCallInstance) state = inst.state;
    else if(inst instanceof RtmpCallInstance) state = convertRtmpStateToGroupState(inst.state);
    else state = isConferenceMigration(inst) ?
      GROUP_CALL_STATE.CONNECTING :
      convertCallStateToGroupState(inst.connectionState, !!muted);

    // Keep the ticking duration out of the live region, or assistive technology announces it every second.
    setStatusAnnouncementsEnabled(!(
      inst instanceof CallInstance &&
      (inst.connectionState === CALL_STATE.CONNECTED || inst.connectionState === CALL_STATE.CLOSED)
    ));

    const isClosed = state === GROUP_CALL_STATE.CLOSED;
    const takesAudio = !isClosed && (inst instanceof GroupCallInstance ||
      (inst instanceof CallInstance && (inst.isOutgoing || inst.connectionState !== CALL_STATE.PENDING)));
    if(inCall !== takesAudio) {
      inCall = takesAudio;
      apiManagerProxy.updateTabState('inCall', inCall);
    }

    if(Modes.a11y) plate.container.inert = isClosed;
    plate.container.setAttribute('aria-hidden', String(isClosed));
    if((!document.body.classList.contains('is-calling') || isChangingInstance) || isClosed) {
      SetTransition({
        element: document.body,
        className: 'is-calling',
        forwards: !isClosed,
        duration: 250,
        // Only detach listeners + drop the instance reference at the end of
        // the hide. Don't touch the panel's DOM (title, status, avatars,
        // mic, classes) — that would leave a one-frame "empty panel" visible
        // if the CSS transition trails the JS timer by even a millisecond.
        // The DOM is wiped on the next incoming call by `clearCurrentInstance`
        // (inside the `isChangingInstance` branch), which fires while the
        // panel is still off-screen.
        onTransitionEnd: isClosed ? detachInstance : undefined
      });
    }

    if(isClosed || !inst) {
      toggleActivity(false);
      return;
    }

    toggleActivity(true);

    setStateClass(state);
    setTitle(inst);
    if(inst instanceof GroupCallInstance) {
      if(inst.chatId) {
        setAvatarPeers([inst.chatId.toPeerId(true)]);
      } else {
        refreshConferenceAvatars(inst);
      }
    } else if(inst instanceof CallInstance) {
      setAvatarPeers([inst.interlocutorUserId.toPeerId()]);
    } else if(inst instanceof RtmpCallInstance) {
      setAvatarPeers([inst.peerId]);
    }
    currentDescription?.update(inst as any);
    if(isConferenceMigration(inst)) {
      replaceContent(statusEl, i18n('ConferenceCall.Migrating'));
    }

    setIsMuted(muted);
    setIsRtmp(inst instanceof RtmpCallInstance);
  };

  listenerSetter.add(callsController)('instance', ({instance: i}) => {
    if(!instance()) {
      updateInstance(i);
    }
  });

  listenerSetter.add(callsController)('accepting', (i) => {
    if(instance() !== i) {
      updateInstance(i);
    }
  });

  listenerSetter.add(callsController)('conferenceMigration', ({instance: i, state}) => {
    if(state === 'started') {
      setMigratingInstance(i);
    } else if(migratingInstance() === i) {
      setMigratingInstance(undefined);
    }

    if(instance() === i) {
      updateInstance(i);
    }
  });

  listenerSetter.add(groupCallsController)('instance', (i, isRecovery) => {
    updateInstance(i);
    if(isRecovery && reopenGroupCallPopupAfterRecovery) {
      reopenGroupCallPopupAfterRecovery = false;
      onPlateClick();
    } else if(!isRecovery) {
      reopenGroupCallPopupAfterRecovery = false;
    }
  });

  listenerSetter.add(rootScope)('group_call_update', (groupCall) => {
    const i = groupCallsController.groupCall;
    // Compare as strings: instance.id is always stringified, but the dispatched
    // GroupCall.id is `string | number` and comes back as a number for ids that
    // fit a JS safe integer — a strict `===` here silently misses every update,
    // freezing the topbar's participant count at its connect-time value.
    if(i && String(i.id) === String(groupCall.id)) {
      updateInstance(i);
    }
  });

  listenerSetter.add(rootScope)('group_call_participant', ({groupCallId, participant}) => {
    const i = instance();
    if(i instanceof GroupCallInstance && !i.chatId && String(i.id) === String(groupCallId)) {
      if(participant.pFlags.self) {
        updateInstance(i);
      } else {
        // The 5s roster poll re-dispatches EVERY row; non-self rows only change the avatar stack, so skip the full updateInstance.
        refreshConferenceAvatars(i);
      }
    }
  });

  listenerSetter.add(rtmpCallsController)('currentCallChanged', (call) => {
    updateInstance(call);
  });

  // Fire-and-forget: awaiting the toggle and disabling the button turned every press into a round trip.
  const throttledMuteClick = throttle(() => {
    const inst = instance();
    if(inst && !(inst instanceof RtmpCallInstance)) {
      inst.toggleMuted().catch((err) => {
        console.error('topbar call microphone error', err);
        if(instance() === inst) toastNew({langPackKey: 'ConferenceCall.Media.MicrophoneError'});
      });
    }
  }, 600, true);

  // Ending a call must never be locked out: the in-flight flag only swallows a repeat press, it doesn't disable the button.
  let hangUpPromise: Promise<unknown> | undefined;
  const onHangUp = async() => {
    const inst = instance();
    if(!inst || hangUpPromise || isConferenceMigration(inst)) return;

    try {
      hangUpPromise = inst instanceof RtmpCallInstance ?
        rtmpCallsController.leaveCall() :
        (inst instanceof GroupCallInstance ?
          inst.hangUp() :
          inst.hangUp(getHangUpReason(inst)));
      await hangUpPromise;
    } catch(err) {
      console.error('topbar hang up failed', err);
      toastNew({langPackKey: 'Error.AnError'});
    } finally {
      hangUpPromise = undefined;
    }
  };

  const endCallLabel = (): LangPackKey => {
    const inst = instance();
    if(inst instanceof RtmpCallInstance) return 'Close';
    if(inst instanceof GroupCallInstance) return 'VoiceChat.Leave';
    return 'Call.End';
  };

  const onPlateClick = () => {
    const inst = instance();
    if(inst) showOngoingCall(inst);
  };

  const plate = createTopbarPlate({
    modifier: 'call',
    height: 24,
    // The plate is never `hide`-toggled: it lives parked above the topbar and
    // slides in on `body.is-calling` (`.pinned-call` transform in
    // _chatPinned.scss). Flipping `hide` alongside that class would put the
    // element back in flow in the same frame the transform flips, leaving the
    // transition no start value to animate from — the plate would jump in.
    initiallyHidden: false,
    render: () => (
      <TopbarPlate.Body onClick={onPlateClick} noRipple>
        <Show when={!isRtmp() && isMuted() !== undefined}>
          <Button
            class={`${CLASS_NAME}-side-btn ${CLASS_NAME}-mic-btn`}
            onClick={(e) => { cancelEvent(e); throttledMuteClick(); }}
            ariaLabel={getMuteButtonLabelKey(!!isMuted())}
            noRipple
          >
            <IconTsx icon={isMuted() ? 'microphone_crossed_filled' : 'microphone_filled'} />
          </Button>
        </Show>
        {/* A real button so the plate is reachable and operable from the
            keyboard; the click itself is handled by the plate, which stays
            clickable edge to edge the way it always was (Enter / Space on the
            button fire a click that bubbles there). */}
        <button
          type="button"
          class={`${CLASS_NAME}-center`}
          ref={(el) => _i18n(el, 'Call.Open', undefined, 'aria-label')}
          aria-describedby={`${CLASS_NAME}-status`}
        >
          <StackedAvatarsTsx peerIds={avatarPeers()} avatarSize={16} accountNumber={instance()?.accountNumber} />
          <div class={`${CLASS_NAME}-text`}>
            <div class={`${CLASS_NAME}-title`} ref={titleEl} />
            <div
              id={`${CLASS_NAME}-status`}
              class={`${CLASS_NAME}-status`}
              ref={statusEl}
              role={statusAnnouncementsEnabled() ? 'status' : undefined}
              aria-live={statusAnnouncementsEnabled() ? 'polite' : 'off'}
              aria-atomic="true"
            />
          </div>
          <div class={`${CLASS_NAME}-extra`} ref={extraEl} />
        </button>
        <Button.Icon
          icon={isRtmp() ? 'close' : 'endcall_filled'}
          class={`${CLASS_NAME}-side-btn ${CLASS_NAME}-end-btn${!isRtmp() ? ' endcall' : ''}`}
          onClick={(e) => { cancelEvent(e); return onHangUp(); }}
          disabled={isConferenceMigration(instance())}
          tabIndex={0}
          ariaLabel={endCallLabel()}
          noRipple
        />
      </TopbarPlate.Body>
    )
  });

  if(Modes.a11y) plate.container.inert = !instance();
  plate.container.setAttribute('aria-hidden', String(!instance()));

  // made anew by a hot update in the middle of a call
  if(import.meta.hot) {
    const current = groupCallsController.groupCall ?? callsController.currentCall ?? rtmpCallsController.currentCall;
    if(current) updateInstance(current);
  }

  return {
    container: plate.container,
    destroy: () => {
      listenerSetter.removeAll();
      instanceListenerSetter?.removeAll();
      currentDescription?.detach();
      plate.destroy();
    }
  };
}
