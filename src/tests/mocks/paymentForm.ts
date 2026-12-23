import EventListenerBase from '@helpers/eventListenerBase';
import type {PopupPaymentResult} from '@components/popups/payment';

export const makePaymentForm = () => Object.assign(
  new EventListenerBase<{finish: (result: PopupPaymentResult) => void}>(),
  {cancelIfUnshown: vi.fn<() => void>()}
);
