import Icon from '@components/icon';
import Button from '@components/button';
import Modes from '@config/modes';
import StackedAvatars from '@components/stackedAvatars';
import {wrapCallDuration} from '@components/wrappers/wrapDuration';
import {formatTime} from '@helpers/date';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import {Middleware} from '@helpers/middleware';
import {_i18n, i18n, LangPackKey} from '@lib/langPack';
import {getConferenceCallLangKey, getConferenceCallState} from '@lib/calls/helpers/conferenceCallAction';
import {CallLogAction} from '@lib/calls/helpers/callLog';
import {CallType} from '@lib/calls/types';
import {MessageAction} from '@layer';

export type CallBubbleAction = CallLogAction;

const PARTICIPANT_AVATAR_SIZE = 16;

export function getConferenceCallParticipants(
  action: MessageAction.messageActionConferenceCall,
  fromId?: PeerId
): PeerId[] {
  if(!action.other_participants?.length) {
    return [];
  }

  const peerIds = [fromId, ...action.other_participants.map((peer) => getPeerId(peer))];
  return Array.from(new Set(peerIds.filter(Boolean)));
}

function getPhoneCallLangKey(
  action: MessageAction.messageActionPhoneCall,
  isOut: boolean
): LangPackKey {
  const video = !!action.pFlags.video;
  const reason = action.reason?._;
  if(isOut) {
    return reason === 'phoneCallDiscardReasonMissed' ?
      (video ? 'CallMessageVideoOutgoingMissed' : 'CallMessageOutgoingMissed') :
      (video ? 'CallMessageVideoOutgoing' : 'CallMessageOutgoing');
  }

  if(reason === 'phoneCallDiscardReasonMissed') {
    return video ? 'CallMessageVideoIncomingMissed' : 'CallMessageIncomingMissed';
  }

  if(reason === 'phoneCallDiscardReasonBusy') {
    return video ? 'CallMessageVideoIncomingDeclined' : 'CallMessageIncomingDeclined';
  }

  return video ? 'CallMessageVideoIncoming' : 'CallMessageIncoming';
}

export default function wrapCallBubble(options: {
  action: CallBubbleAction,
  isOut: boolean,
  mid: number,
  date: number,
  fromId?: PeerId,
  /** Without it the participants row is skipped: its avatars outlive the paint. */
  middleware?: Middleware,
  loadPromises?: Promise<any>[]
}) {
  const {action, isOut, mid, date, fromId, middleware, loadPromises} = options;
  const isConference = action._ === 'messageActionConferenceCall';

  let element: HTMLElement;
  if(Modes.a11y) {
    element = Button('bubble-call', {noRipple: true});
  } else {
    element = document.createElement('div');
    element.classList.add('bubble-call');
  }
  element.append(Icon(
    action.pFlags.video ? 'videocamera' : (isConference ? 'group' : 'phone'),
    'bubble-call-icon'
  ));

  const title = document.createElement('div');
  title.classList.add('bubble-call-title');

  const subtitle = document.createElement('div');
  subtitle.classList.add('bubble-call-subtitle');

  const status = document.createElement('span');
  status.classList.add('bubble-call-status');
  const time = formatTime(new Date(date * 1000));
  status.append(action.duration !== undefined ?
    i18n('Chat.CallMessage.TimeAndDuration', [time, wrapCallDuration(action.duration)]) :
    time);
  subtitle.append(status);

  let isMissed: boolean;
  if(action._ === 'messageActionConferenceCall') {
    const state = getConferenceCallState(action);
    isMissed = state === 'missed';
    element.dataset.conferenceMsgId = '' + getServerMessageId(mid);
    _i18n(title, getConferenceCallLangKey(state, isOut));

    const participants = getConferenceCallParticipants(action, fromId);
    if(participants.length && middleware) {
      const row = document.createElement('div');
      row.classList.add('bubble-call-participants');

      const avatars = new StackedAvatars({
        avatarSize: PARTICIPANT_AVATAR_SIZE,
        middleware
      });
      avatars.render(participants, loadPromises);

      const count = document.createElement('span');
      count.classList.add('bubble-call-participants-count');
      count.append(i18n('Chat.CallMessage.GroupCallParticipantCount', [participants.length]));

      row.append(avatars.container, count);
      status.append(',');
      subtitle.append(row);
    }
  } else {
    const type: CallType = action.pFlags.video ? 'video' : 'voice';
    element.dataset.type = type;
    isMissed = action.duration === undefined;

    _i18n(title, getPhoneCallLangKey(action, isOut));
  }

  subtitle.prepend(Icon('arrow_next', 'bubble-call-arrow', 'bubble-call-arrow-' + (isMissed ? 'red' : 'green')));

  element.append(title, subtitle);

  return {element};
}
