import type {EmojiStatus} from '@layer';
import {MAX_TIMEOUT} from '@lib/constants';
import {serverNowMs} from '@helpers/tsNow';

/**
 * A status set for a time is not taken off by the server when the time runs out, so the client takes it off itself,
 * as desktop does (`Data::EmojiStatuses::registerAutomaticClear`, a wait per peer).
 *
 * `until` is the server's time, so nothing runs out before the server has checked this device's clock
 * (`whenClockChecked`): till then the offset is the one kept on disk, which a clock set anew since makes wrong, and a
 * status taken off by it - from the peers kept on disk - would not come back. Every wait is counted again when the
 * offset changes.
 */
export default class EmojiStatusExpiry<Id extends string | number> {
  private untils: Map<Id, number> = new Map();
  private timers: Map<Id, ReturnType<typeof setTimeout>> = new Map();
  private clockChecked = false;
  private followingClock = false;

  constructor(private options: {
    /** The server's clock minus this one's, in seconds */
    getServerTimeOffset: () => number,
    /** Whether the server has answered requests sent by this clock (and corrected the offset if it was far off) */
    isClockChecked: () => boolean,
    /** Settles once it has */
    whenClockChecked: () => Promise<unknown>,
    /**
     * Calls back on the worker's events: a new offset (`server_time_offset`), and a sync (`state_synchronized`) - the
     * network coming back asks for one, so a wait the device's sleep held back is not held longer. Never on the network
     * alone: a sync is answered by the server, which corrects a clock set anew first (a reconnect is not, and a clock
     * set ahead by hand would take statuses off early)
     */
    listen: (event: 'server_time_offset' | 'state_synchronized', callback: () => void) => void,
    /** The peer's status has run out */
    onExpire: (id: Id) => void
  }) {}

  /**
   * Brings the status of a peer about to be saved to what it is now: an empty one is deleted, and one whose end has
   * come (by a checked clock) - else it is watched until its end
   */
  public sync(id: Id, peer: {emoji_status?: EmojiStatus}) {
    this.untrack(id);

    const status = peer.emoji_status;
    if(status?._ === 'emojiStatusEmpty') {
      delete peer.emoji_status;
      return;
    }

    const until = (status as EmojiStatus.emojiStatus)?.until;
    if(!until) {
      return;
    }

    this.followClock();
    if(!this.clockChecked) {
      // * counted once the clock is checked
      this.untils.set(id, until);
      return;
    }

    // * the peer is not saved yet: one whose end has come is not kept, rather than taken off after
    const delay = this.getDelay(until);
    if(!delay) {
      delete peer.emoji_status;
      return;
    }

    this.untils.set(id, until);
    this.wait(id, delay);
  }

  public untrack(id: Id) {
    this.untils.delete(id);
    this.clearTimer(id);
  }

  public clear() {
    for(const id of [...this.untils.keys()]) {
      this.untrack(id);
    }
  }

  private followClock() {
    if(this.followingClock) {
      return;
    }

    this.followingClock = true;
    const recheck = () => this.recheck();
    this.options.listen('server_time_offset', recheck);
    this.options.listen('state_synchronized', recheck);
    if(this.options.isClockChecked()) {
      this.clockChecked = true;
      return;
    }

    const onChecked = () => {
      this.clockChecked = true;
      this.recheck();
    };
    this.options.whenClockChecked().then(onChecked, onChecked);
  }

  /** Every wait counted again, by the clock as it is now; a status whose end has come is taken off */
  private recheck() {
    if(!this.clockChecked) {
      return;
    }

    for(const id of [...this.untils.keys()]) {
      this.check(id);
    }
  }

  private check(id: Id) {
    const until = this.untils.get(id);
    if(until === undefined) {
      return;
    }

    const delay = this.getDelay(until);
    if(!delay) {
      this.untrack(id);
      this.options.onExpire(id);
      return;
    }

    this.wait(id, delay);
  }

  private wait(id: Id, delay: number) {
    this.clearTimer(id);
    // * asked again when it fires: the clock may have been corrected, or the wait cut short
    this.timers.set(id, setTimeout(() => {
      this.timers.delete(id);
      this.check(id);
    }, Math.min(delay, MAX_TIMEOUT)));
  }

  private clearTimer(id: Id) {
    const timer = this.timers.get(id);
    if(timer !== undefined) {
      clearTimeout(timer);
      this.timers.delete(id);
    }
  }

  /** Milliseconds until `until` (the server's time), 0 when it has come */
  private getDelay(until: number) {
    return Math.max(0, until * 1000 - serverNowMs(this.options.getServerTimeOffset()));
  }
}
