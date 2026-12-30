import {createRoot, createSignal} from 'solid-js';
import rootScope from '@lib/rootScope';
import sessionStorage from '@lib/sessionStorage';
import {serverNow, serverNowMs} from '@helpers/tsNow';
import {hotListen} from '@helpers/hotModule';
import latestAnswer from '@helpers/latestAnswer';
import noop from '@helpers/noop';

/*
 * The server's clock in the tab: a live copy of the worker's offset (`TimeManager`). Dates the managers move into device time as they save them (messages, statuses, polls, calls) are compared with the device's clock, not with this.
 */

const [offset, setOffset] = createRoot(() => createSignal(0));

let known = false;
const answers = latestAnswer<number>((value) => {
  known = true;
  setOffset(value || 0);
});
let asked = false;
const ask = () => {
  asked = true;
  answers.take(Promise.resolve(rootScope.managers.apiManager?.getServerTimeOffset?.())).catch(() => {
    asked = false;
  });
};

hotListen(import.meta.hot, rootScope, 'server_time_offset', (value) => {
  asked = true;
  answers.report(value);
});
function askAgain() {
  answers.report(0);
  ask();
}
hotListen(import.meta.hot, rootScope, 'account_switched', askAgain);
hotListen(import.meta.hot, rootScope, 'managers_replaced', askAgain);

function ensureAsked() {
  if(!asked && rootScope.managers) {
    ask();
  }
}

sessionStorage.get('server_time_offset').then((value) => {
  if(!known && value) setOffset(value);
}, noop);
ensureAsked();

export function getServerTimeOffset() {
  ensureAsked();
  return offset();
}

/**
 * The offset for a time picked by the minute. Whole minutes only: the offset is counted in whole seconds, so a right clock is often a second off, and a message picked for 14:30 would go at 14:29:59
 */
export function getPickedTimeOffset() {
  return Math.round(getServerTimeOffset() / 60) * 60;
}

/** Undo only the seconds that saving a message subtracted beyond the picker's whole-minute offset. */
export function getPickedTime(timestamp: number) {
  return timestamp + getServerTimeOffset() - getPickedTimeOffset();
}

export function getServerTime() {
  return serverNow(getServerTimeOffset());
}

export function getServerTimeMs() {
  return serverNowMs(getServerTimeOffset());
}
