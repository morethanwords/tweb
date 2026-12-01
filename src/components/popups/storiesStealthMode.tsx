import showFeatureDetailsPopup, {FeatureDetailsButton} from '@components/popups/featureDetails';
import {i18n} from '@lib/langPack';
import {useAppConfig} from '@stores/appState';
import {wrapStoriesStealthModeDuration} from '@components/wrappers/wrapDuration';
import usePremium from '@stores/premium';
import rootScope from '@lib/rootScope';
import createServerTimeOffset from '@components/stories/serverTimeOffset';
import {slowModeTimer} from '@components/chat/utils';
import {createRoot, onCleanup} from 'solid-js';
import createFeatureDetailsIconSticker from '@components/featureDetailsIconSticker';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export default async function showStoriesStealthModePopup(props: {
  onActivate?: () => void,
  onClose?: () => void
} = {}) {
  const appConfig = useAppConfig();
  const isPremium = usePremium();

  // * its dates are the server's: now by the server's clock, set right while the popup loads and is open too - and the
  // * button made anew then, a cooldown it leaves behind gone with its timer
  const [serverTime, disposeServerTime] = createRoot((dispose) => [createServerTimeOffset(), dispose] as const);
  // * no popup without it: the offset's listener goes with the root
  const [stealthMode] = await Promise.all([
    rootScope.managers.appStoriesManager.getStealthMode(),
    serverTime.refresh()
  ]).catch((err) => {
    disposeServerTime();
    throw err;
  });
  const getLeftCooldown = () => (stealthMode.cooldown_until_date || 0) - serverTime.now();

  const getButton = (): FeatureDetailsButton => {
    if(!isPremium()) {
      return {
        text: i18n('Stories.StealthMode.Unlock'),
        onClick: () => {
          hotReloadGuard.showPremiumPopup({feature: 'stories'});
        }
      };
    } else if(getLeftCooldown() > 0) {
      const {element, dispose} = slowModeTimer(getLeftCooldown);
      onCleanup(dispose);
      return {
        text: i18n('Stories.StealthMode.Cooldown', [element])
      };
    } else {
      return {
        text: i18n('Stories.StealthMode.Button'),
        onClick: async() => {
          const needToActivate = (stealthMode.active_until_date || 0) <= serverTime.now();
          if(needToActivate) {
            await rootScope.managers.appStoriesManager.activateStealthMode();
          }

          props.onActivate?.();
        }
      };
    }
  };

  showFeatureDetailsPopup({
    rows: [
      {
        icon: 'backward_5',
        title: i18n('Stories.StealthMode.Row1.Title'),
        subtitle: i18n('Stories.StealthMode.Row1.Subtitle', [
          wrapStoriesStealthModeDuration(appConfig.stories_stealth_past_period)
        ])
      },
      {
        icon: 'forward_25',
        title: i18n('Stories.StealthMode.Row2.Title'),
        subtitle: i18n('Stories.StealthMode.Row2.Subtitle', [
          wrapStoriesStealthModeDuration(appConfig.stories_stealth_future_period)
        ])
      }
    ],
    sticker: {
      element: createFeatureDetailsIconSticker('eye2_filled', 'background-gradient-stories')
    },
    title: i18n('Stories.StealthMode.Title'),
    subtitle: i18n('Stories.StealthMode.Subtitle'),
    get buttons() {
      return [getButton()];
    },
    onClose: () => {
      disposeServerTime();
      props.onClose?.();
    }
  });
}
