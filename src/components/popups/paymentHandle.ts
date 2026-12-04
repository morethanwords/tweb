import EventListenerBase from '@helpers/eventListenerBase';
import type {PopupPaymentHandle, PopupPaymentResult} from '@components/popups/payment';

/** A payment form's handle as the form holds it: what its opener gets, and the end the form dispatches */
export type PaymentFormEmitter = PopupPaymentHandle & EventListenerBase<{finish: (result: PopupPaymentResult) => void}>;

/**
 * What a payment form - the card one or the Stars one - hands back: its end, told to a listener that comes after it too
 * (a form that ends at once ends before its opener listens), and the take-back of a form not shown yet, which `close`
 * closes. The form's popup calls `onShow` once it is on screen
 */
export function createPaymentHandle(close: () => void) {
  let shown = false;
  const handle: PaymentFormEmitter = Object.assign(new EventListenerBase(true), {cancelIfUnshown: () => !shown && close()});
  return {handle, onShow: () => shown = true};
}

/** How a payment form ended, once it has */
export function paymentFinished(handle: Pick<PopupPaymentHandle, 'addEventListener'>) {
  return new Promise<PopupPaymentResult>((resolve) => handle.addEventListener('finish', resolve));
}
