import type {AppManagers} from '@lib/managers';
import {setAppState} from '@stores/appState';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

export default function setNewsHiddenChannels(managers: AppManagers, peerIds: PeerId[]) {
  // Once this session starts leaving, writes to the tab's store can reach the next account.
  if(isSessionLeaving(getManagersSession(managers))) return;
  setAppState('newsHiddenChannels', peerIds);
  managers.appNewsManager.keepHiddenChannels(peerIds);
}
