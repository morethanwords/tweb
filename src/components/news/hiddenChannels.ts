import type {AppManagers} from '@lib/managers';
import {setAppState} from '@stores/appState';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

/**
 * The channels whose posts News does not show, kept for the account — and the channels themselves with them: the
 * settings name them after a reload, though nothing else of the app may have them.
 */
export default function setNewsHiddenChannels(managers: AppManagers, peerIds: PeerId[]) {
  // * the tab's state is the next account's once this one is leaving: what was asked of this one is not written there
  if(isSessionLeaving(getManagersSession(managers))) return;
  setAppState('newsHiddenChannels', peerIds);
  managers.appNewsManager.keepHiddenChannels(peerIds);
}
