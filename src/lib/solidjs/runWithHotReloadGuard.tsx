import {createRoot} from 'solid-js';
import SolidJSHotReloadGuardProvider from '@lib/solidjs/hotReloadGuardProvider';

/** If your function creates and returns computations (signals, effects), wrap it in `createRoot`. */
export function runWithHotReloadGuard<T>(fn: () => T): T {
  let result: T;

  const dispose = createRoot((dispose) => {
    (
      <SolidJSHotReloadGuardProvider>
        {void (result = fn())}
      </SolidJSHotReloadGuardProvider>
    );

    return dispose;
  });

  dispose();

  return result;
}
