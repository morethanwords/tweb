import {createRoot, createSignal} from 'solid-js';

import {releaseReservedStars} from '@stores/stars';


const createPendingUndoableMessage = () => createRoot(dispose => {
  const [messageCount, setMessageCount] = createSignal(0);
  const [sendTime, setSendTime] = createSignal(0);

  // * the stars the batch holds back, by reservation
  let reservations: string[] = [];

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

    reset() {
      this.softReset();

      setSendTime(0);
      setMessageCount(0);

      reservations = [];
    },

    dispose
  };
});

export default createPendingUndoableMessage;
