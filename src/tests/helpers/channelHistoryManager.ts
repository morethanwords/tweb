import {AppMessagesManager} from '@appManagers/appMessagesManager';
import type {AppMessagesIdsManager} from '@appManagers/appMessagesIdsManager';
import {logger, LogTypes} from '@lib/logger';

export default function makeChannelHistoryManager(idsManager: AppMessagesIdsManager, peers: object = {}) {
  const manager = new AppMessagesManager();
  manager.clear(true);
  Object.assign(manager as any, {
    log: logger('MESSAGES', LogTypes.None),
    appMessagesIdsManager: idsManager,
    appPeersManager: {
      isPeerRestricted: () => false,
      isBroadcast: () => false,
      isChannel: () => true,
      isMonoforum: () => false,
      isBotforum: () => false,
      isForum: () => false,
      getPeerMigratedTo: (): PeerId => undefined,
      ...peers
    },
    appChatsManager: {isForum: () => false},
    rootScope: {dispatchEvent: vi.fn()}
  });

  return manager;
}
