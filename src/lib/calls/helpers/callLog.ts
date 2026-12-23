import {Message, MessageAction} from '@layer';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';

export type CallLogAction =
  | MessageAction.messageActionPhoneCall
  | MessageAction.messageActionConferenceCall;

export type CallLogMessage = Message.messageService & {action: CallLogAction};

export type CallLogDirection = 'in' | 'out' | 'missed';

export type CallLogGroup = {
  /** Names the newest call, so rows keep their identity when an older page is paged in. */
  id: string,
  peerId: PeerId,
  direction: CallLogDirection,
  video: boolean,
  /** Server id of the newest invite message when that call was a conference. */
  conferenceMsgId?: number,
  mids: number[],
  date: number
};

export function isCallLogMessage(message: Message): message is CallLogMessage {
  const action = (message as Message.messageService)?.action;
  return action?._ === 'messageActionPhoneCall' || action?._ === 'messageActionConferenceCall';
}

export function getCallLogDirection(message: CallLogMessage): CallLogDirection {
  // tdesktop checks `out()` before the discard reason.
  if(message.pFlags.out) {
    return 'out';
  }

  const action = message.action;
  if(action._ === 'messageActionConferenceCall') {
    return action.pFlags.missed ? 'missed' : 'in';
  }

  return action.duration === undefined && (
    action.reason._ === 'phoneCallDiscardReasonMissed' ||
    action.reason._ === 'phoneCallDiscardReasonBusy'
  ) ? 'missed' : 'in';
}

function getDayKey(dateSec: number) {
  const date = new Date(dateSec * 1000);
  return `${date.getFullYear()}_${date.getMonth()}_${date.getDate()}`;
}

// Pass messages in the server's descending order so each group starts with its newest call.
/** Non-adjacent calls never merge: A → B → A stays three rows, as in tdesktop and Android. */
export function groupCallLogMessages(messages: CallLogMessage[]): CallLogGroup[] {
  const groups: CallLogGroup[] = [];
  let group: CallLogGroup;
  let groupDayKey: string;

  for(const message of messages) {
    const direction = getCallLogDirection(message);
    const dayKey = getDayKey(message.date);

    if(
      !group ||
      group.peerId !== message.peerId ||
      group.direction !== direction ||
      groupDayKey !== dayKey
    ) {
      const {action} = message;
      group = {
        id: `${message.peerId}_${message.mid}`,
        peerId: message.peerId,
        direction,
        // Like tdesktop, take a mixed audio/video row's media kind from its newest call.
        video: !!action.pFlags.video,
        conferenceMsgId: action._ === 'messageActionConferenceCall' ?
          getServerMessageId(message.mid) :
          undefined,
        mids: [],
        date: message.date
      };
      groupDayKey = dayKey;
      groups.push(group);
    }

    group.mids.push(message.mid);
  }

  return groups;
}
