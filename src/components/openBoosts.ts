import type SidebarSlider from '@components/slider';
import type {AppSidebarRight} from '@components/sidebarRight';
import {FormatterArguments, LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import type {AppManagers, TabManagers} from '@lib/managers';

/** Why the user was sent to boosting (a feature locked behind a level); without it the boost popup falls back to its generic "enable stories" copy */
export type BoostReason = {
  titleLangKey: LangPackKey,
  descriptionLangKey: LangPackKey,
  descriptionArgs?: FormatterArguments
};

export function getCustomReactionsBoostReason(customCount: number): BoostReason {
  return {
    titleLangKey: 'ReactionCustomReactions',
    descriptionLangKey: 'ReactionReachLvlForReactionShort',
    descriptionArgs: [customCount, customCount]
  };
}

export default async function openBoosts({peerId, slider, reason, managers = rootScope.managers, onClose, isAlive}: {
  peerId: PeerId,
  slider: SidebarSlider,
  reason?: BoostReason,
  managers?: AppManagers | TabManagers,
  // onClose runs after the member popup closes, or immediately when the admin tab opens.
  onClose?: () => void,
  // * the opener's lifetime: false once it is gone, and nothing is opened over what came after it
  isAlive?: () => boolean
}) {
  const isAdmin = await managers.appProfileManager.canViewStatistics(peerId);
  if(isAlive && !isAlive()) {
    return;
  }

  if(isAdmin) {
    const {default: AppBoostsTab} = await import('@components/sidebarRight/tabs/boosts');
    if(isAlive && !isAlive()) {
      return;
    }
    const current = slider.getHistory().slice(-1)[0];
    if(!(current instanceof AppBoostsTab && current.peerId === peerId)) {
      slider.createTab(AppBoostsTab).open(peerId);
    }

    (slider as AppSidebarRight).toggleSidebar?.(true);
    onClose?.();
    return;
  }

  const {default: showBoostPopup} = await import('@components/popups/boost');
  if(isAlive && !isAlive()) {
    return;
  }

  return showBoostPopup(peerId, {reason, managers, onClose});
}
