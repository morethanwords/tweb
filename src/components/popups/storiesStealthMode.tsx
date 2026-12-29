import showFeatureDetailsPopup, {FeatureDetailsButton} from '@components/popups/featureDetails';
import {i18n} from '@lib/langPack';
import {useAppConfig} from '@stores/appState';
import {wrapSingleUnitDuration} from '@components/wrappers/wrapDuration';
import usePremium from '@stores/premium';
import rootScope from '@lib/rootScope';
import {getServerTime} from '@stores/serverTime';
import {slowModeTimer} from '@components/chat/utils';
import {createMemo, createSignal, onCleanup} from 'solid-js';
import createFeatureDetailsIconSticker from '@components/featureDetailsIconSticker';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export default async function showStoriesStealthModePopup(props: {
  onActivate?: () => void,
  onClose?: () => void
} = {}) {
  const appConfig = useAppConfig();
  const isPremium = usePremium();

  const stealthMode = await rootScope.managers.appStoriesManager.getStealthMode();
  const getLeftCooldown = () => (stealthMode.cooldown_until_date || 0) - getServerTime();

  const [cooldownEnded, setCooldownEnded] = createSignal(false);

  const getButton = (): FeatureDetailsButton => {
    if(!isPremium()) {
      return {
        text: i18n('Stories.StealthMode.Unlock'),
        onClick: () => {
          hotReloadGuard.showPremiumPopup({feature: 'stories'});
        }
      };
    } else if(!cooldownEnded() && getLeftCooldown() > 0) {
      const {element, dispose} = slowModeTimer(getLeftCooldown, () => setCooldownEnded(true));
      onCleanup(dispose);
      return {
        text: i18n('Stories.StealthMode.Cooldown', [element])
      };
    } else {
      return {
        text: i18n('Stories.StealthMode.Button'),
        onClick: async() => {
          const needToActivate = (stealthMode.active_until_date || 0) <= getServerTime();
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
          wrapSingleUnitDuration(appConfig.stories_stealth_past_period ?? 0)
        ])
      },
      {
        icon: 'forward_25',
        title: i18n('Stories.StealthMode.Row2.Title'),
        subtitle: i18n('Stories.StealthMode.Row2.Subtitle', [
          wrapSingleUnitDuration(appConfig.stories_stealth_future_period ?? 0)
        ])
      }
    ],
    sticker: {
      element: createFeatureDetailsIconSticker('eye2_filled', 'background-gradient-stories')
    },
    title: i18n('Stories.StealthMode.Title'),
    subtitle: i18n('Stories.StealthMode.Subtitle'),
    get buttons() {
      // one object for the list: another would be another <button>, and a focused one would lose the focus
      const button = createMemo(getButton);
      return [{
        get text() { return button().text; },
        get onClick() { return button().onClick; }
      }];
    },
    onClose: props.onClose
  });
}
