import '@helpers/peerIdPolyfill';
import type {Chat} from '@layer';
import {AppChatsManager} from '@appManagers/appChatsManager';
import {AppPeersManager} from '@appManagers/appPeersManager';
import {makeContactsManager} from '@/tests/helpers/contactsManager';

export default function makeDialogPeers(chats: Record<number, Partial<Chat.chat | Chat.channel>>) {
  const {manager: appUsersManager} = makeContactsManager();
  // A self ID of 1 would make the archive look like Saved Messages.
  Object.assign(appUsersManager, {rootScope: {myId: (99).toPeerId()}});
  const appChatsManager = new AppChatsManager();
  Object.assign(appChatsManager, {chats});
  const appPeersManager = new AppPeersManager();
  Object.assign(appPeersManager, {appChatsManager, appUsersManager, appCommunitiesManager: {isCommunity: () => false}});
  return {appChatsManager, appPeersManager, appUsersManager};
}
