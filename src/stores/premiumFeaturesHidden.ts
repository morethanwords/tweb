import {createSignal} from 'solid-js';
import apiManagerProxy from '@lib/apiManagerProxy';
import usePremium from '@stores/premium';

/** Hidden until known, so nothing that offers Premium shows up only to be taken away */
export default function usePremiumFeaturesHidden() {
  const premium = usePremium();
  const [purchaseBlocked, setPurchaseBlocked] = createSignal(true);
  Promise.resolve(apiManagerProxy.isPremiumPurchaseBlocked()).then(setPurchaseBlocked);
  return () => purchaseBlocked() && !premium();
}
