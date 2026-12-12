import {vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';

export function makeDeletingMessagesManager(stubs: Record<string, unknown> = {}) {
  const manager = new AppMessagesManager() as any;
  const appWidgetsManager = {deleteWidgetStorage: vi.fn(), deleteWidgetStorageByLegacyMids: vi.fn()};
  Object.assign(manager, {
    appWidgetsManager,
    appGroupCallsManager: {onMessagesDeleted: vi.fn()},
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
