import type {GroupCallParticipant} from '@layer';
import type {LangPackKey} from '@lib/langPack';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import {UNMUTE_INTENT_TTL_MS} from '@lib/calls/constants';

type MicrophoneCall = Pick<GroupCallInstance, 'participant' | 'changeRaiseHand' | 'toggleMuted'>;

export enum GROUP_CALL_MICROPHONE_BUTTON_STATE {
  HAND,
  MUTED,
  UNMUTED
}

export type MicrophoneControlAccessibility = {
  disabled: boolean,
  label: LangPackKey
};

export function getGroupCallMicrophoneButtonState(
  participant?: GroupCallParticipant,
  muted = participant ? !!participant.pFlags.muted : true
) {
  if(participant && !participant.pFlags.can_self_unmute) {
    return GROUP_CALL_MICROPHONE_BUTTON_STATE.HAND;
  }

  return muted ?
    GROUP_CALL_MICROPHONE_BUTTON_STATE.MUTED :
    GROUP_CALL_MICROPHONE_BUTTON_STATE.UNMUTED;
}

export function getMicrophoneControlAccessibility(
  participant?: GroupCallParticipant,
  muted = participant ? !!participant.pFlags.muted : true
): MicrophoneControlAccessibility {
  const state = getGroupCallMicrophoneButtonState(participant, muted);
  if(state === GROUP_CALL_MICROPHONE_BUTTON_STATE.HAND) {
    const handRaised = participant.raise_hand_rating !== undefined;
    return {
      disabled: handRaised,
      label: handRaised ? 'ConferenceCall.Controls.HandRaised' : 'ConferenceCall.Controls.RaiseHand'
    };
  }

  const isMuted = state === GROUP_CALL_MICROPHONE_BUTTON_STATE.MUTED;
  return {
    disabled: false,
    label: isMuted ? 'VoipUnmute' : 'Call.Mute'
  };
}

export type MicrophonePressBeforeListed = {muted: boolean, at: number};

/** An old press must not open the microphone by surprise. */
export function shouldCarryOutMicrophonePress(
  press: MicrophonePressBeforeListed,
  participant: GroupCallParticipant,
  muted: boolean,
  now = performance.now()
) {
  return now - press.at < UNMUTE_INTENT_TTL_MS &&
    press.muted !== muted &&
    getGroupCallMicrophoneButtonState(participant, muted) !== GROUP_CALL_MICROPHONE_BUTTON_STATE.HAND;
}

export function performMicrophoneControlAction(instance: MicrophoneCall, announced = false): Promise<void> {
  const {participant} = instance;
  if(!participant) return Promise.resolve();

  if(getGroupCallMicrophoneButtonState(participant) === GROUP_CALL_MICROPHONE_BUTTON_STATE.HAND) {
    if(participant.raise_hand_rating !== undefined) return Promise.resolve();
    return instance.changeRaiseHand(true);
  }

  return instance.toggleMuted(announced);
}
