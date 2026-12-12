/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {nextRandomUint} from '@helpers/random';
import ulongFromInts from '@helpers/long/ulongFromInts';
import {serverNow} from '@helpers/tsNow';

export class TimeManager {
  private lastMessageId: [number, number];
  public timeOffset: number;
  public onTimeOffsetChange: (timeOffset: number) => void;

  constructor() {
    this.lastMessageId = [0, 0];
    this.timeOffset = 0;
  }

  public getServerTimeOffset() {
    return this.timeOffset;
  }

  public getServerTime() {
    return serverNow(this.timeOffset);
  }

  /** A time of this device's clock (a message's date, as the managers keep it) by the server's clock */
  public toServerTime(time: number) {
    return time + this.timeOffset;
  }

  public generateId(): string {
    const timeTicks = Date.now(),
      timeSec = Math.floor(timeTicks / 1000) + this.timeOffset,
      timeMSec = timeTicks % 1000,
      random = nextRandomUint(16);

    let messageId: TimeManager['lastMessageId'] = [timeSec, (timeMSec << 21) | (random << 3) | 4];
    if(this.lastMessageId[0] > messageId[0] ||
      this.lastMessageId[0] === messageId[0] && this.lastMessageId[1] >= messageId[1]) {
      messageId = [this.lastMessageId[0], this.lastMessageId[1] + 4];
    }

    this.lastMessageId = messageId;

    const ret = ulongFromInts(messageId[0], messageId[1]).toString(10);

    return ret
  }

  public applyServerTime(serverTime: number, localTime?: number) {
    localTime = (localTime || Date.now()) / 1000 | 0;
    const newTimeOffset = serverTime - localTime;
    const changed = Math.abs(this.timeOffset - newTimeOffset) > 10;
    this.lastMessageId = [0, 0];

    if(this.timeOffset !== newTimeOffset) {
      this.timeOffset = newTimeOffset;
      this.onTimeOffsetChange?.(newTimeOffset);
    }

    return changed;
  }
}
