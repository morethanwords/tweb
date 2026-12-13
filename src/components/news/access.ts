import {createMemo, createRoot} from 'solid-js';
import {appState} from '@stores/appState';
import usePremium from '@stores/premium';

/**
 * Whether this account may read News, as the app config's `news_feed` says and the server answers every `feed.*` by:
 * `enabled` every account, `premium` one with Telegram Premium, `disabled` none — and none while it says nothing of
 * it, as the iOS client reads it. Followed live: News comes and goes with the config and with a subscription.
 */
export const isNewsAvailable = createRoot(() => {
  const premium = usePremium();
  return createMemo(() => {
    switch(appState.appConfig?.news_feed) {
      case 'enabled': return true;
      case 'premium': return premium();
      default: return false;
    }
  });
});
