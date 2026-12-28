import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {ChatSetPeerOptions} from '@lib/appImManager';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import showSliderPopup from '@components/sliderPopup';

// a popup on its way: a click before it shows is dropped
let opening = false;

export default async function showPeerProfilePopup(options: {
  peerId: PeerId,
  stack?: ChatSetPeerOptions['stack']
}) {
  if(opening) {
    return;
  }

  const managers = bindManagersToSession(rootScope.managers);
  opening = true;
  try {
    const {default: AppSharedMediaTab} = await import('@components/sidebarRight/tabs/sharedMediaTab');

    const close = () => popup.close();
    const {appImManager} = hotReloadGuard;
    const popup = showSliderPopup({
      managers,
      navigationType: 'profile-popup',
      hidden: true,
      onClose: () => {
        appImManager.removeEventListener('peer_changing', close);
        appImManager.removeEventListener('web_app_opened', close);
      }
    });
    appImManager.addEventListener('peer_changing', close);
    // * an app under a popup is out of reach, and its questions are refused as those of one out of sight
    appImManager.addEventListener('web_app_opened', close);

    try {
      await AppSharedMediaTab.open(popup.slider, options.peerId, {
        isFirst: false,
        noProfile: false,
        // Use the peer's profile even for self. Dialog mode would show Saved Messages instead.
        isDialog: false,
        openChatStack: options.stack
      });
    } catch(err) {
      popup.close();
      throw err;
    }

    popup.show();
  } finally {
    opening = false;
  }
}
