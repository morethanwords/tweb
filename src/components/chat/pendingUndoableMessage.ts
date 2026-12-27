import {createRoot, createSignal} from 'solid-js';

import {releaseReservedStars} from '@stores/stars';

/** What sends each batch still waiting for its undo to run out, a closed chat's too: only this tab's timer does it otherwise */
export const PENDING_PAID_MESSAGES: Set<() => void> = new Set();

const createPendingUndoableMessage = () => createRoot(dispose => {
  const [messageCount, setMessageCount] = createSignal(0);
  const [sendTime, setSendTime] = createSignal(0);

  let reservations: string[] = [];
  let send: (() => void) | undefined;

  let abortController = new AbortController;

  return {
    timeoutId: 0,

    messageCount,
    setMessageCount,
    sendTime,
    setSendTime,
    addReservation(reservationId: string) {
      reservations.push(reservationId);
    },

    setSend(newSend: () => void) {
      send && PENDING_PAID_MESSAGES.delete(send);
      PENDING_PAID_MESSAGES.add(send = newSend);
    },

    sendNow() {
      send?.();
    },

    abort() {
      abortController.abort();
    },

    get signal() {
      return abortController.signal;
    },

    softReset() {
      self.clearTimeout(this.timeoutId);
      this.timeoutId = 0;

      abortController = new AbortController;
    },


    resetGlobalReserved() {
      reservations.forEach((reservationId) => releaseReservedStars(reservationId));
    },

    /**
     * Messages of the batch that another tab of the account sent first (the worker sends a repaid request once): the
     * `stars` held back for them under `reservationId` are let go, and the batch no longer counts them. One left with
     * nothing ends as it stands, its timer and tooltip with it - what it would send or undo is the other tab's
     */
    takeBack(reservationId: string, count: number, stars: number) {
      releaseReservedStars(reservationId, stars);
      // * the batch they were of is over (undone or sent) by the time the worker says so: the one now has none of them
      if(!reservations.includes(reservationId)) {
        return;
      }

      const left = messageCount() - count;
      if(left > 0) {
        setMessageCount(left);
      } else {
        this.reset();
      }
    },

    reset() {
      this.softReset();

      setSendTime(0);
      setMessageCount(0);

      reservations = [];
      send && PENDING_PAID_MESSAGES.delete(send);
      send = undefined;
    },

    dispose
  };
});

export default createPendingUndoableMessage;
