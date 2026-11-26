import type {Update} from '@layer';

const never = new Promise<never>(() => {});

/**
 * A manager started as the worker starts it (`after()`, with its state and storages never loaded), `stubs` set on it
 * first. What it returns hands the manager an update as the updates manager hands one out: by its name, to whatever
 * listens for it - to nothing, when nothing does
 */
export default function startManager(manager: object, stubs: object = {}) {
  const listeners: Record<string, (update: Update) => void> = {};
  Object.assign(manager, {
    rootScope: {addEventListener: vi.fn()},
    apiUpdatesManager: {addMultipleEventsListeners: (handlers: typeof listeners) => Object.assign(listeners, handlers)},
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

  return (update: Update) => listeners[update._]?.(update);
}
