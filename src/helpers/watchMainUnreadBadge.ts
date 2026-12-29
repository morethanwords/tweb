import type {StateSettings} from '@config/state';
import type {ReadingManagers} from '@lib/managers';
import type {BroadcastEvents} from '@lib/rootScope';
import {FOLDER_ID_ALL} from '@appManagers/constants';
import rootScope from '@lib/rootScope';
import {subscribeOn} from '@helpers/solid/subscribeOn';
import {createEffect, createRoot, on} from 'solid-js';

/**
 * The main unread counter - the app's icon, the back button - as Settings → Notifications → Badge Counter has it:
 * `onCount` gets it whenever it changes, or the settings do; `ask` is for when neither has, as after an account switch.
 * The chat of `getOpenPeerId` is left out of it
 */
export default function watchMainUnreadBadge(
  managers: ReadingManagers,
  getSettings: () => StateSettings['badgeCounter'],
  onCount: (count: number) => void,
  getOpenPeerId?: () => PeerId | undefined
) {
  const ask = async() => {
    const {includeMuted, countMessages} = getSettings();
    const openPeerId = getOpenPeerId?.();
    if(countMessages) {
      onCount(await managers.dialogsStorage.getFolderUnreadMessagesCount(FOLDER_ID_ALL, includeMuted, openPeerId));
      return;
    }

    const {unreadCount, unreadUnmutedCount} = await managers.dialogsStorage.getFolderUnreadCount(FOLDER_ID_ALL, false, openPeerId);
    onCount(includeMuted ? unreadCount : unreadUnmutedCount);
  };

  const onFolderUnread = (folder: BroadcastEvents['folder_unread']) => {
    if(folder.id !== FOLDER_ID_ALL) return;
    const {includeMuted, countMessages} = getSettings();
    if(countMessages) {
      void ask();
      return;
    }

    const peerIds = includeMuted ? folder.unreadPeerIds : folder.unreadUnmutedPeerIds;
    onCount(peerIds.size - +peerIds.has(getOpenPeerId?.()!));
  };

  const stop = createRoot((dispose) => {
    subscribeOn(rootScope)('folder_unread', onFolderUnread);
    createEffect(on(() => {
      const {includeMuted, countMessages} = getSettings();
      return [includeMuted, countMessages];
    }, () => void ask(), {defer: true}));
    return dispose;
  });

  return {ask, stop};
}
