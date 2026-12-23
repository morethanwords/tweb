import {ParentProps} from 'solid-js';
import {SolidJSHotReloadGuardContext, SolidJSHotReloadGuardContextValue} from '@lib/solidjs/hotReloadGuard';

/** The app's top level for code below it, which must not import it (see AGENTS.md): filled at startup, read at call time, never while modules are still being evaluated. */
export const hotReloadGuard: SolidJSHotReloadGuardContextValue = import.meta.hot?.data?.value ?? ({} as SolidJSHotReloadGuardContextValue);
let registered = !!hotReloadGuard.HotReloadGuard;

export function registerHotReloadGuard(values: Partial<Omit<SolidJSHotReloadGuardContextValue, 'HotReloadGuard'>>) {
  Object.assign(hotReloadGuard, values, {HotReloadGuard: SolidJSHotReloadGuardProvider});
  registered = true;
  if(import.meta.hot?.data) import.meta.hot.data.value = hotReloadGuard;
}

let load: () => Promise<unknown>;

export function setHotReloadGuardLoader(loader: () => Promise<unknown>) {
  load = loader;
}

/** The registry filled, through the root's loader: for code that can run before the app is up and mounts the provider (the media editor opened by the sign-up screen). `registered` would not tell: a singleton registers itself before the rest is in. */
export async function hotReloadGuardReady() {
  await load?.();
}

export default function SolidJSHotReloadGuardProvider(props: ParentProps) {
  if(!registered) {
    throw new Error('SolidJSHotReloadGuardProvider: nothing registered, import @lib/solidjs/hotReloadGuardValue at startup');
  }

  return (
    <SolidJSHotReloadGuardContext.Provider value={hotReloadGuard}>
      {props.children}
    </SolidJSHotReloadGuardContext.Provider>
  );
}
