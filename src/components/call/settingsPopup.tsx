import {createSignal, onMount, Setter, Show} from 'solid-js';
import PopupElement, {createPopup, useSnitchedPopupContext} from '@components/popups/indexTsx';
import Section from '@components/section';
import Row from '@components/rowTsx';
import CheckboxFieldTsx from '@components/checkboxFieldTsx';
import {i18n} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import {useAppSettings} from '@stores/appSettings';
import shareGroupCallInviteLink from '@components/call/shareInviteLink';
import {decideGroupCallShareInvite, GroupCallShareInviteAction} from '@components/call/shareInviteAction';
import {copyPendingTextToClipboard, copyTextToClipboard} from '@helpers/clipboard';
import {toastNew} from '@components/toast';
import {GroupCall} from '@layer';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import ListenerSetter from '@helpers/listenerSetter';
import MicrophoneLevelMeter from '@components/call/microphoneLevelMeter';
import CallCameraSection from '@components/call/cameraSection';
import {
  CallDeviceRow,
  useCallDeviceSettings
} from '@components/call/callDeviceSettings';
import {IS_NOISE_SUPPRESSION_SUPPORTED} from '@lib/calls/p2P/utils';
import getHangUpReason from '@lib/calls/helpers/getHangUpReason';
import {IS_RNNOISE_SUPPORTED, isCallNoiseSuppressionEnabled} from '@lib/calls/noiseSuppression/noiseSuppression';
import {changeCallDevice} from '@lib/calls/applyDeviceToActiveCall';
import type CallInstance from '@lib/calls/callInstance';
import CALL_STATE from '@lib/calls/callState';
import callsController from '@lib/calls/callsController';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';
import groupCallsController from '@lib/calls/groupCallsController';
import requestGroupCallLeave from '@components/groupCall/requestLeave';
import editGroupCallTitle from '@components/groupCall/editTitle';
import {canSwitchGroupCallJoinAs, switchGroupCallJoinAs} from '@components/groupCall/joinAs';
import type {GroupCallJoinAsOptions} from '@appManagers/appGroupCallsManager';
import {AvatarNewTsx} from '@components/avatarNew';
import PeerTitle from '@components/peerTitle';

import '@components/call/settingsPopup.scss';

export type CallSettingsPopupOptions = {
  mode: 'groupCall',
  instance: GroupCallInstance,
  canManage: boolean
} | {
  mode: 'p2p',
  instance: CallInstance
};

export default function showCallSettingsPopup(options: CallSettingsPopupOptions) {
  createPopup(() => {
    const isGroupCall = options.mode === 'groupCall';
    const groupCallInstance = isGroupCall ? options.instance : undefined;
    const p2pInstance = !isGroupCall ? options.instance : undefined;
    const [canManage, setCanManage] = createSignal(isGroupCall ? options.canManage : false);
    const [, setAppSettings] = useAppSettings();
    const callDevices = useCallDeviceSettings();
    const {SnitchPopupContext, popupContext} = useSnitchedPopupContext();
    const shareInviteMiddleware = () => {
      const popup = popupContext();
      return !!popup && !popup.destroyed && popup.middlewareHelper.get()() &&
        groupCallsController.groupCall === groupCallInstance &&
        groupCallInstance?.state !== GROUP_CALL_STATE.CLOSED;
    };

    const [joinMuted, setJoinMuted] = createSignal(
      !!(groupCallInstance?.groupCall as GroupCall.groupCall)?.pFlags?.join_muted
    );
    const canChangeMessages = (call?: GroupCall) => {
      return call?._ === 'groupCall' && !!call.pFlags.can_change_messages_enabled && !call.pFlags.rtmp_stream;
    };
    const [canToggleMessages, setCanToggleMessages] = createSignal(
      canChangeMessages(groupCallInstance?.groupCall as GroupCall)
    );
    const [messagesEnabled, setMessagesEnabled] = createSignal(
      !!(groupCallInstance?.groupCall as GroupCall.groupCall)?.pFlags?.messages_enabled
    );
    const [shareInviteBusy, setShareInviteBusy] = createSignal(false);
    const isVideoChat = !!groupCallInstance && !groupCallInstance.e2e;
    const [isBroadcast, setIsBroadcast] = createSignal(false);
    const [joinAsOptions, setJoinAsOptions] = createSignal<GroupCallJoinAsOptions>();
    const [shareAction, setShareAction] = createSignal<GroupCallShareInviteAction | undefined>(
      groupCallInstance && !isVideoChat ? {kind: 'call'} : undefined
    );
    if(isVideoChat) {
      const {managers, chatId} = groupCallInstance;

      let shareActionGeneration = 0;
      const resolveShareAction = async() => {
        const generation = ++shareActionGeneration;
        const [chat, cachedChatFull, canCreateInvite] = await Promise.all([
          managers.appChatsManager.getChat(chatId),
          managers.appProfileManager.getCachedFullChat(chatId),
          managers.appChatsManager.hasRights(chatId, 'invite_links')
        ]);
        const chatFull = cachedChatFull ?? await managers.appProfileManager.getChatFull(chatId);
        if(generation !== shareActionGeneration) return;
        setShareAction(decideGroupCallShareInvite({chat, chatFull, callId: groupCallInstance.id, canCreateInvite}));
      };
      const refreshShareAction = () => resolveShareAction().catch((err) => {
        console.error('group call share invite action failed', err);
      });
      refreshShareAction();
      subscribeOn(rootScope)('chat_full_update', (updatedChatId) => {
        if(updatedChatId === chatId) refreshShareAction();
      });
      managers.appChatsManager.isBroadcast(chatId).then(setIsBroadcast, (err) => {
        console.error('group call chat kind failed', err);
      });
      managers.appGroupCallsManager.getGroupCallJoinAs(chatId.toPeerId(true)).then(setJoinAsOptions, (err) => {
        console.error('group call join-as list failed', err);
      });

      let manageRightsGeneration = 0;
      subscribeOn(rootScope)('chat_update', (updatedChatId) => {
        if(updatedChatId !== chatId) return;
        refreshShareAction();
        const generation = ++manageRightsGeneration;
        managers.appChatsManager.hasRights(chatId, 'manage_call').then((value) => {
          if(generation === manageRightsGeneration) setCanManage(value);
        }, (err) => {
          console.error('group call manage rights failed', err);
        });
      });
    }

    const closePopup = () => popupContext()?.hide();

    onMount(() => {
      const popup = popupContext();
      if(!popup) return;

      const listenerSetter = new ListenerSetter();
      popup.middlewareHelper.get().onClean(() => listenerSetter.removeAll());
      let closed = false;
      const closeOnce = () => {
        if(closed || popup.destroyed) return;
        closed = true;
        listenerSetter.removeAll();
        popup.hide();
      };

      if(options.mode === 'groupCall') {
        const instance = options.instance;
        if(instance.state === GROUP_CALL_STATE.CLOSED ||
          (groupCallsController.groupCall && groupCallsController.groupCall !== instance)) {
          closeOnce();
          return;
        }

        listenerSetter.add(instance)('state', (state) => {
          if(state === GROUP_CALL_STATE.CLOSED) closeOnce();
        });
        listenerSetter.add(groupCallsController)('instance', (replacement) => {
          if(replacement !== instance) closeOnce();
        });
        listenerSetter.add(callsController)('accepting', closeOnce);
        return;
      }

      const instance = options.instance;
      if(instance.connectionState === CALL_STATE.CLOSED ||
        (callsController.currentCall && callsController.currentCall !== instance) ||
        groupCallsController.groupCall) {
        closeOnce();
        return;
      }

      listenerSetter.add(instance)('state', (state) => {
        if(state === CALL_STATE.CLOSED) closeOnce();
      });
      listenerSetter.add(callsController)('accepting', (replacement) => {
        if(replacement !== instance) closeOnce();
      });
      listenerSetter.add(callsController)('instance', ({instance: replacement, hasCurrent}) => {
        if(!hasCurrent && replacement !== instance) closeOnce();
      });
      listenerSetter.add(groupCallsController)('instance', closeOnce);
    });

    if(groupCallInstance) {
      subscribeOn(rootScope)('group_call_update', (call) => {
        if(call.id !== groupCallInstance.id) return;
        setJoinMuted(!!(call as GroupCall.groupCall)?.pFlags?.join_muted);
        setCanToggleMessages(canChangeMessages(call as GroupCall));
        setMessagesEnabled(!!(call as GroupCall.groupCall)?.pFlags?.messages_enabled);
      });
    }

    const onToggleNoiseSuppression = (checked: boolean) => {
      const previous = isCallNoiseSuppressionEnabled();
      setAppSettings('callDevices', 'noiseSuppression', checked);
      // Re-acquire the mic so the change takes effect mid-call: RNNoise wraps a fresh capture. It shares the transaction path of picker changes, so an older failure cannot roll back a newer device choice
      void changeCallDevice('microphone', callDevices.deviceId('microphone')).catch((err) => {
        setAppSettings('callDevices', 'noiseSuppression', previous);
        console.error('apply noise suppression failed', err);
        toastNew({langPackKey: 'ConferenceCall.Media.MicrophoneError'});
      });
    };

    const toggleSetting = (name: 'joinMuted' | 'messagesEnabled', setValue: Setter<boolean>) => (checked: boolean) => {
      if(!groupCallInstance) return;
      setValue(checked);
      groupCallInstance.managers.appGroupCallsManager.toggleGroupCallSettings(
        groupCallInstance.id,
        {[name]: checked}
      ).catch((err) => {
        setValue(!checked);
        console.error('toggleGroupCallSettings failed', err);
        toastNew({langPackKey: 'Error.AnError'});
      });
    };

    // * a link made on the click: the clipboard write starts within it, with the link still to come
    const copyNewChatInvite = async() => {
      if(!groupCallInstance) return;
      const {managers, chatId} = groupCallInstance;
      try {
        await copyPendingTextToClipboard(managers.appProfileManager.getChatInviteLink(chatId));
      } catch(err) {
        if(!shareInviteMiddleware()) return;
        console.error('copy chat invite link failed', err);
        toastNew({langPackKey: 'Error.AnError'});
        return;
      }

      if(shareInviteMiddleware()) toastNew({langPackKey: 'LinkCopied'});
    };

    let shareInvitePromise: Promise<void> | undefined;
    const onShareInviteLink = () => {
      const action = shareAction();
      if(!groupCallInstance || !action || shareInvitePromise || !shareInviteMiddleware()) return;

      if(action.kind === 'copy') {
        copyTextToClipboard(action.link);
        toastNew({langPackKey: 'LinkCopied'});
        return;
      }

      setShareInviteBusy(true);
      const operation = action.kind === 'createInvite' ?
        copyNewChatInvite() :
        shareGroupCallInviteLink(groupCallInstance, {isAlive: shareInviteMiddleware});
      const tracked = operation.finally(() => {
        if(shareInvitePromise === tracked) shareInvitePromise = undefined;
        if(shareInviteMiddleware()) setShareInviteBusy(false);
      });
      shareInvitePromise = tracked;
    };

    const onEditTitle = () => {
      if(!groupCallInstance) return;
      closePopup();
      void editGroupCallTitle({
        instance: groupCallInstance,
        isBroadcast: isBroadcast(),
        isAlive: () => groupCallsController.isCurrentGroupCall(groupCallInstance)
      });
    };

    const onSwitchJoinAs = () => {
      const options = joinAsOptions();
      if(!groupCallInstance || !options) return;
      closePopup();
      void switchGroupCallJoinAs({instance: groupCallInstance, joinAs: options, isBroadcast: isBroadcast()});
    };

    const leaveP2pCall = async() => {
      try {
        await p2pInstance!.hangUp(getHangUpReason(p2pInstance!));
      } catch(err) {
        console.error('leave call failed', err);
        toastNew({langPackKey: 'Error.AnError'});
      }
    };

    const onEnd = () => {
      if(groupCallInstance) {
        closePopup();
        void requestGroupCallLeave(groupCallInstance, canManage());
      } else if(p2pInstance) {
        closePopup();
        void leaveP2pCall();
      }
    };

    const endActionLabel = !isGroupCall ?
      'CallSettings.EndCall' :
      'VoiceChat.Leave';

    const switchableGroupCall = () => {
      const options = joinAsOptions();
      return groupCallInstance && options && canSwitchGroupCallJoinAs(options, groupCallInstance.myId) ?
        groupCallInstance :
        undefined;
    };

    return (
      <PopupElement
        class="call-settings-popup"
        closable
      >
        <SnitchPopupContext />
        <PopupElement.Header>
          <PopupElement.CloseButton />
          <PopupElement.Title>{i18n('CallSettings.Title')}</PopupElement.Title>
        </PopupElement.Header>
        <PopupElement.Body class="call-settings-popup-body">
          <PopupElement.Scrollable>
            <Show when={switchableGroupCall()}>
              {(instance) => (
                <Section>
                  <Row clickable={onSwitchJoinAs}>
                    <Row.Media size="abitbigger">
                      <AvatarNewTsx
                        peerId={instance().selfPeerId}
                        accountNumber={instance().accountNumber}
                        size={42}
                      />
                    </Row.Media>
                    <Row.Title>{i18n('VoipGroupDisplayAs')}</Row.Title>
                    <Row.Subtitle>
                      {new PeerTitle({peerId: instance().selfPeerId, accountNumber: instance().accountNumber}).element}
                    </Row.Subtitle>
                  </Row>
                </Section>
              )}
            </Show>

            <Show when={isGroupCall && canManage()}>
              <Section>
                <Show when={isVideoChat}>
                  <Row clickable={onEditTitle}>
                    <Row.Icon icon="edit" />
                    <Row.Title>{i18n(isBroadcast() ? 'VoipChannelEditTitle' : 'VoipGroupEditTitle')}</Row.Title>
                  </Row>
                </Show>
                <Row>
                  <Row.CheckboxFieldToggle>
                    <CheckboxFieldTsx
                      toggle
                      checked={joinMuted()}
                      onChange={toggleSetting('joinMuted', setJoinMuted)}
                    />
                  </Row.CheckboxFieldToggle>
                  <Row.Title>{i18n('CallSettings.MuteNewParticipants')}</Row.Title>
                </Row>
                <Show when={canToggleMessages()}>
                  <Row>
                    <Row.CheckboxFieldToggle>
                      <CheckboxFieldTsx
                        toggle
                        checked={messagesEnabled()}
                        onChange={toggleSetting('messagesEnabled', setMessagesEnabled)}
                      />
                    </Row.CheckboxFieldToggle>
                    <Row.Title>{i18n('CallSettings.EnableMessages')}</Row.Title>
                  </Row>
                </Show>
              </Section>
            </Show>

            <Section>
              <CallDeviceRow
                settings={callDevices}
                kind="speaker"
                icon="speaker_filled"
              />
              <CallDeviceRow
                settings={callDevices}
                kind="microphone"
                icon="microphone_filled"
              />
              <div class="call-settings-popup-meter-wrap">
                <MicrophoneLevelMeter deviceId={callDevices.deviceId('microphone')} />
              </div>
              <Show when={IS_RNNOISE_SUPPORTED || IS_NOISE_SUPPRESSION_SUPPORTED}>
                <Row>
                  <Row.CheckboxFieldToggle>
                    <CheckboxFieldTsx
                      toggle
                      checked={isCallNoiseSuppressionEnabled()}
                      onChange={onToggleNoiseSuppression}
                    />
                  </Row.CheckboxFieldToggle>
                  <Row.Title>{i18n('CallSettings.NoiseSuppression')}</Row.Title>
                </Row>
              </Show>
            </Section>

            <CallCameraSection settings={callDevices} />

            <Show when={shareAction()}>
              <Section>
                <Row
                  clickable={shareInviteBusy() ? false : onShareInviteLink}
                  disabled={shareInviteBusy()}
                  role="button"
                  tabIndex={shareInviteBusy() ? -1 : 0}
                >
                  <Row.Icon icon="forward_filled" />
                  <Row.Title>{i18n('CallSettings.ShareInviteLink')}</Row.Title>
                </Row>
              </Section>
            </Show>

            <Section>
              <Row color="danger" clickable={onEnd} role="button" tabIndex={0}>
                {/* The icon's own tile is orange, which fights the red this row is asking for. */}
                <Row.Icon icon="stop" class="danger" noBackground />
                <Row.Title class="danger">{i18n(endActionLabel)}</Row.Title>
              </Row>
            </Section>
          </PopupElement.Scrollable>
        </PopupElement.Body>
      </PopupElement>
    );
  });
}
