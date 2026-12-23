import type {ReadingManagers} from '@lib/managers';
import {scaffoldSolidJSTab} from '@components/solidJsTabs/scaffoldSolidJSTab';
import showSliderPopup from '@components/sliderPopup';
import {isNewsCovered, isNewsOpen} from '@components/news/openState';

export type NewsSettingsPayload = {
  feedLanguages: ReadonlyMap<TranslatableLanguageISO, number>,
  canTranslateFeed: boolean,
  state: {changed: boolean}
};

/** Showing the toast before the settings window finishes closing would dismiss it too. */
const WINDOW_GONE = 350;

const loadSettings = () => import('@components/news/settings');

const NewsSettingsTab = scaffoldSolidJSTab<NewsSettingsPayload>({
  title: 'News.Settings',
  getComponentModule: loadSettings
});

export const preloadNewsSettings = () => loadSettings();

export default async function showNewsSettings(options: Omit<NewsSettingsPayload, 'state'> & {
  managers: ReadingManagers,
  onSaved: () => void,
  canShow?: () => boolean,
  onClose?: () => void
}) {
  // Topic saves can settle after the window closes. Notify once, after both close and a successful save.
  let changed = false, closed = false;
  const tell = () => setTimeout(options.onSaved, WINDOW_GONE);
  const state = {
    get changed() {
      return changed;
    },
    set changed(value: boolean) {
      if(value && !changed && closed) tell();
      changed = value;
    }
  };
  const popup = showSliderPopup({
    managers: options.managers,
    navigationType: 'settings-popup',
    hidden: true,
    fitContent: true,
    onClose: () => {
      options.onClose?.();
      closed = true;
      changed && tell();
    }
  });

  await popup.slider.createTab(NewsSettingsTab).open({
    feedLanguages: options.feedLanguages,
    canTranslateFeed: options.canTranslateFeed,
    state
  });
  if(!(options.canShow ?? (() => isNewsOpen() && !isNewsCovered()))()) {
    popup.close();
    return;
  }

  popup.show();
}
