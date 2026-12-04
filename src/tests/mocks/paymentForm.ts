import EventListenerBase from '@helpers/eventListenerBase';
import type {PopupPaymentResult} from '@components/popups/payment';

/** A payment form as its opener holds it: its `finish` is its end */
export const makePaymentForm = () => Object.assign(
  new EventListenerBase<{finish: (result: PopupPaymentResult) => void}>(),
  {cancelIfUnshown: vi.fn<() => void>()}
);
