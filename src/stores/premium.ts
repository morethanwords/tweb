import {createRoot, createSignal} from 'solid-js';
import rootScope from '@lib/rootScope';
import {hotListen} from '@helpers/hotModule';

const [premium, setPremium] = createRoot(() => createSignal(rootScope.premium));

const onAuth = () => {
  rootScope.managers.rootScope.getPremium().then(setPremium);
};

hotListen(import.meta.hot, rootScope, 'premium_toggle', setPremium);
// the first time Premium is known is no `premium_toggle`, and a store read early asked the managers before they knew and would keep that answer
hotListen(import.meta.hot, rootScope, 'premium_toggle_private', ({isPremium}) => setPremium(isPremium));
if(rootScope.myId) {
  onAuth();
} else {
  hotListen(import.meta.hot, rootScope, 'user_auth', onAuth);
}

export default function usePremium() {
  return premium;
}
