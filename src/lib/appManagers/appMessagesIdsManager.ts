import {MESSAGE_ID_OFFSET} from '@appManagers/constants';
import getServerMessageId from '@appManagers/utils/messageId/getServerMessageId';
import isEphemeralMessageId from '@appManagers/utils/messageId/isEphemeralMessageId';
import isLegacyMessageId from '@appManagers/utils/messageId/isLegacyMessageId';

export class AppMessagesIdsManager {
  public generateTempMessageId(messageId: number, channelId: ChatId) {
    return +(this.generateMessageId(messageId, channelId) + 0.0001).toFixed(4);
  }

  public generateMessageId(messageId: number, channelId?: ChatId) {
    if(
      isEphemeralMessageId(messageId) ||
      !channelId ||
      !Number.isInteger(messageId) ||
      messageId <= 0
    ) {
      return messageId;
    }

    messageId = getServerMessageId(messageId);
    const localStart = MESSAGE_ID_OFFSET;

    return localStart + messageId;
  }

  public incrementMessageId(messageId: number, increment: number) {
    return this.generateMessageId(getServerMessageId(messageId) + increment, isLegacyMessageId(messageId) ? 0 : 1);
  }

  public getMessageIdInfo(mid: number, channelId?: ChatId) {
    const messageId = getServerMessageId(mid);
    return {messageId, channelId: mid === messageId ? undefined : channelId};
  }

  public splitMessageIdsByChannels(mids: number[], _channelId?: ChatId) {
    const out: Array<[ChatId, {mids: number[], messageIds: number[]}]> = [];
    let prevItem: typeof out[0];
    for(let i = 0, length = mids.length; i < length; ++i) {
      const mid = mids[i];
      const {messageId, channelId} = this.getMessageIdInfo(mid, _channelId);
      if(!prevItem || prevItem[0] !== channelId) {
        prevItem = [channelId, {mids: [], messageIds: []}];
        out.push(prevItem);
      }

      prevItem[1].mids.push(mid);
      prevItem[1].messageIds.push(messageId);
    }

    return out;
  }
}
