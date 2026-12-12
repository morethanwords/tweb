import {vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {makeLocalTranscriptionsStorages} from '@/tests/helpers/localTranscriptionsStorage';

export function makeDeletingMessagesManager(stubs: Record<string, unknown> = {}) {
  const manager = new AppMessagesManager() as any;
  const appWidgetsManager = {deleteWidgetStorage: vi.fn(), deleteWidgetStorageByLegacyMids: vi.fn()};
  Object.assign(manager, {
    appWidgetsManager,
    appGroupCallsManager: {onMessagesDeleted: vi.fn()},
    appStoragesManager: makeLocalTranscriptionsStorages(),
    appMessagesIdsManager: {generateMessageId: (id: number) => id},
    rootScope: {dispatchEvent: () => {}},
    getMessageByPeer: (): undefined => undefined,
    getHistoryMessagesStorage: () => new Map(),
    getHistoryStorage: () => ({history: new Set(), count: 0}),
    getDialogOnly: (): undefined => undefined,
    clearSearchCountersCache: () => {},
    ...stubs
  });
  return {manager, appWidgetsManager};
}
