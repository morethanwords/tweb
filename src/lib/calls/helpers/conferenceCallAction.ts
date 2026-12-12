import {LangPackKey} from '@lib/langPack';
import {MessageAction} from '@layer';

export type ConferenceCallState = 'invitation' | 'active' | 'missed' | 'hangup';

export function getConferenceCallState(
  action: MessageAction.messageActionConferenceCall
): ConferenceCallState {
  // In tdesktop's `ComputeCallData`, a duration takes precedence over the call flags.
  if(action.duration !== undefined) return 'hangup';
  if(action.pFlags.missed) return 'missed';
  if(action.pFlags.active) return 'active';
  return 'invitation';
}

// This label is shared by the call bubble and the plain-text previews in chat lists, replies and notifications.
export function getConferenceCallLangKey(state: ConferenceCallState, isOut: boolean): LangPackKey {
  if(state === 'invitation') return 'Chat.Service.ConferenceCall.Invitation';
  if(state === 'active') return 'Chat.Service.ConferenceCall.Ongoing';
  if(isOut) {
    return state === 'missed' ?
      'Chat.Service.ConferenceCall.Declined' :
      'Chat.Service.ConferenceCall.Outgoing';
  }

  return state === 'missed' ?
    'Chat.Service.ConferenceCall.Missed' :
    'Chat.Service.ConferenceCall.Incoming';
}
