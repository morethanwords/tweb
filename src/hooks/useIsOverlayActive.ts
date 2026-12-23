import {createSignal} from 'solid-js';
import overlayCounter from '@helpers/overlayCounter';
import {subscribeOn} from '@helpers/solid/subscribeOn';

export default function useIsOverlayActive() {
  const [overlaid, setOverlaid] = createSignal(overlayCounter.isOverlayActive);
  subscribeOn(overlayCounter)('change', setOverlaid);
  return overlaid;
}
