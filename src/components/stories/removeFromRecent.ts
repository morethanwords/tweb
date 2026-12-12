import {toastNew} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import rootScope from '@lib/rootScope';

export default async function removeStoriesFromRecent(peerId: PeerId) {
  await rootScope.managers.appStoriesManager.removeTopPeerFromStories(peerId);
  toastNew({
    langPackKey: 'StoriesRemovedFromRecent',
    langPackArguments: [await wrapPeerTitle({peerId})]
  });
}
