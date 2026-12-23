import type {Update} from '@layer';

const never = new Promise<never>(() => {});

export function catchUpdates() {
  const listeners: Record<string, (update: Update) => void> = {};
  return {
    addMultipleEventsListeners: (handlers: typeof listeners) => Object.assign(listeners, handlers),
    dispatch: (update: Update) => listeners[update._]?.(update)
  };
}

export default function startManager(manager: object, stubs: object = {}) {
  const updates = catchUpdates();
  Object.assign(manager, {
    rootScope: {addEventListener: vi.fn()},
    apiUpdatesManager: {addMultipleEventsListeners: updates.addMultipleEventsListeners},
    appStateManager: {getState: () => never},
    appStoragesManager: {loadStorage: () => never},
    ...stubs
  });

  vi.useFakeTimers();
  try {
    (manager as any).after();
  } finally {
    vi.useRealTimers();
  }

  return updates.dispatch;
}
