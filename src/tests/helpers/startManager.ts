import type {Update} from '@layer';

const never = new Promise<never>(() => {});

/**
 * Catches the update handlers a manager registers (`addMultipleEventsListeners`); `dispatch` hands it an update as the
 * updates manager hands one out: by its name, to whatever listens for it - to nothing, when nothing does
 */
export function catchUpdates() {
  const listeners: Record<string, (update: Update) => void> = {};
  return {
    addMultipleEventsListeners: (handlers: typeof listeners) => Object.assign(listeners, handlers),
    dispatch: (update: Update) => listeners[update._]?.(update)
  };
}

/**
 * A manager started as the worker starts it (`after()`, with its state and storages never loaded), `stubs` set on it
 * first. What it returns hands the manager an update as the updates manager hands one out: by its name, to whatever
 * listens for it - to nothing, when nothing does
 */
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
