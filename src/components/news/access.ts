import {createMemo, createRoot} from 'solid-js';
import {appState} from '@stores/appState';
import usePremium from '@stores/premium';

/** Like iOS, treat an absent `news_feed` setting as disabled. */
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
