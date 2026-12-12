import type {AdminLog} from '@appManagers/appChatsManager';
import type {MyMessage} from '@appManagers/appMessagesManager';
import isEphemeralMessage from '@appManagers/utils/messages/isEphemeralMessage';

/** Where a bubble stands in a chat's timeline: kept in arrays sorted by binary search, which needs a total order, so every bubble gets one key made once, compared field by field (day, then `position`). Choosing the field per pair (ids for two history messages, dates once an ephemeral one is involved) is not an order: it lets a < b < c < a and the search files bubbles anywhere. Ephemeral and still-sending bubbles take their position from `BubbleGroups` (`raiseLaterSends`, `getLateSendPosition`) */
export type BubbleTimelineKey = {
  day: number,
  position: number,
  ephemeral: number,
  date: number,
  order: number,
  mid: number,
  pending: boolean
};

export function isPendingTimelineMessage(message: MyMessage | AdminLog) {
  return message._ !== 'channelAdminLogEvent' && !!message.pending;
}

export function makeBubbleTimelineKey(
  message: MyMessage | AdminLog,
  mid: number,
  day: number,
  position: number
): BubbleTimelineKey {
  const pending = isPendingTimelineMessage(message);
  const ephemeral = !pending && isEphemeralMessage(message);
  return {
    day,
    position,
    ephemeral: +ephemeral,
    date: message.date,
    order: ephemeral ? message.ephemeral_order || 0 : 0,
    mid,
    pending
  };
}

export function compareBubbleTimelineKeys(key1: BubbleTimelineKey, key2: BubbleTimelineKey) {
  return key1.day - key2.day ||
    key1.position - key2.position ||
    key1.ephemeral - key2.ephemeral ||
    key1.date - key2.date ||
    key1.order - key2.order ||
    key1.mid - key2.mid;
}
