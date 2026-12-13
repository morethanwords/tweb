import type {ReadingManagers} from '@lib/managers';
import {scaffoldSolidJSTab} from '@components/solidJsTabs/scaffoldSolidJSTab';
import showSliderPopup from '@components/sliderPopup';
import {isNewsCovered, isNewsOpen} from '@components/news/openState';

/**
 * News's settings, behind the gear in its header: a screen of settings in the app's settings window (`showSliderPopup`,
 * as Settings opens over a collapsed sidebar). What is changed is kept at once, as everywhere in the settings; once the
 * window has gone, "Settings saved" says where they are (`onSaved`), if anything was.
 */

export type NewsSettingsPayload = {
  /** the languages of the feed's posts that would be translated, by how many posts */
  feedLanguages: ReadonlyMap<TranslatableLanguageISO, number>,
  /** whether the feed may be translated, as the server lets it */
  canTranslateFeed: boolean,
  /** set as anything is changed */
  state: {changed: boolean}
};

/** How long the window takes to go, before "Settings saved" can show: what it goes with would close it meanwhile. */
const WINDOW_GONE = 350;

const loadSettings = () => import('@components/news/settings');

const NewsSettingsTab = scaffoldSolidJSTab<NewsSettingsPayload>({
  title: 'News.Settings',
  getComponentModule: loadSettings
});

/** Its screen loaded before the gear is pressed: the window then opens at once. */
export const preloadNewsSettings = () => loadSettings();

/** Shown once its screen is drawn whole (the topics in), as tall as it is; settles as the window is shown. */
export default async function showNewsSettings(options: Omit<NewsSettingsPayload, 'state'> & {
  managers: ReadingManagers,
  onSaved: () => void,
  /** whether News is still on screen, as the window is ready to show: News open, and no chat over it, by default */
  canShow?: () => boolean,
  /** as the window starts going */
  onClose?: () => void
}) {
  // * said once: as the window goes, where anything was kept by then, or as a save the server takes after it has gone
  // * (the topics picked, sent a moment later) is kept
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
  // * not over what came while the topics did: News closed, or a chat opened over it
  if(!(options.canShow ?? (() => isNewsOpen() && !isNewsCovered()))()) {
    popup.close();
    return;
  }

  popup.show();
}
