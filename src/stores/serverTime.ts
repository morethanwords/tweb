import {createRoot, createSignal} from 'solid-js';
import rootScope from '@lib/rootScope';
import sessionStorage from '@lib/sessionStorage';
import {serverNow, serverNowMs} from '@helpers/tsNow';
import {hotListen} from '@helpers/hotModule';
import latestAnswer from '@helpers/latestAnswer';
import noop from '@helpers/noop';

/*
 * The server's clock, in the tab. The dates the server sends - when an invite link expires, when slow mode lets the
 * next message go, when a gift may be sold, when a boost may be moved - are by its clock, and this device's may be
 * minutes or hours off. The worker knows by how much (`TimeManager`: found out from the server and kept on the
 * device; `apiManager.getServerTimeOffset` answers once what the device kept is in); the tab keeps a live copy of it here - the account's offset, asked for once something reads it and again
 * after an account switch, and every change the worker reports (`server_time_offset`). Until the worker answers it is
 * the offset the device kept (the worker starts from it too), and with none the device's clock, as before.
 *
 * Dates the managers move into the device's time as they save them (messages, user statuses, polls, calls) are
 * compared with the device's clock, not with this.
 */

const [offset, setOffset] = createRoot(() => createSignal(0));

// * whether the account's worker has answered or reported: what the device kept is older than that
let known = false;
const answers = latestAnswer<number>((value) => {
  known = true;
  setOffset(value || 0);
});
let asked = false;
const ask = () => {
  asked = true;
  // * the managers of the account the tab shows now (a switch makes the answer older); a stand-in of them may lack
  // * the clock, which leaves the device's
  answers.take(Promise.resolve(rootScope.managers.apiManager?.getServerTimeOffset?.())).catch(() => {
    // * asked again by the next read
    asked = false;
  });
};

hotListen(import.meta.hot, rootScope, 'server_time_offset', (value) => {
  // * the worker's value as it is now: as good as an answer
  asked = true;
  answers.report(value);
});
/*
 * Every account has a clock offset of its own (each found it out from its servers): the device's clock until the
 * account the tab's managers answer for now does - after an account switch, and once stand-ins answer instead (the
 * popup sandbox's, whose fixtures are dated by this device's clock) or the session again
 */
function askAgain() {
  answers.report(0);
  ask();
}
hotListen(import.meta.hot, rootScope, 'account_switched', askAgain);
hotListen(import.meta.hot, rootScope, 'managers_replaced', askAgain);

// * the tab's managers are there once the app is: a read before that has the device's clock
function ensureAsked() {
  if(!asked && rootScope.managers) {
    ask();
  }
}

sessionStorage.get('server_time_offset').then((value) => {
  if(!known && value) setOffset(value);
}, noop);
ensureAsked();

/**
 * The server's clock less this device's, in seconds. Reactive: what reads it in a reactive scope follows a change
 */
export function getServerTimeOffset() {
  ensureAsked();
  return offset();
}

/**
 * Now by the server's clock, in seconds - what the server's dates are compared with (as `TimeManager.getServerTime`
 * in the worker). Reactive in the offset, not in the time itself
 */
export function getServerTime() {
  return serverNow(getServerTimeOffset());
}

/** Now by the server's clock in milliseconds, as `Date.now()` is the device's: the clock of a date picker of the server's
 * dates (to the millisecond: a minute picked is over as it begins) */
export function getServerTimeMs() {
  return serverNowMs(getServerTimeOffset());
}
