import {createSignal} from 'solid-js';
import overlayCounter from '@helpers/overlayCounter';
import {subscribeOn} from '@helpers/solid/subscribeOn';

/** Whether something stands over the app — a popup, the media viewer — for as long as the owner lives. */
export default function useIsOverlayActive() {
  const [overlaid, setOverlaid] = createSignal(overlayCounter.isOverlayActive);
  subscribeOn(overlayCounter)('change', setOverlaid);
  return overlaid;
}
