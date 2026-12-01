import {createRoot} from 'solid-js';
import {createStore, reconcile, SetStoreFunction, unwrap} from 'solid-js/store';
import {State} from '@config/state';
import rootScope from '@lib/rootScope';
import {joinDeepPath} from '@helpers/object/setDeepProperty';
import getDeepProperty from '@helpers/object/getDeepProperty';

const [appState, _setAppState] = createRoot(() => createStore<State>({} as any));

// * what is set goes to the worker by its own path, not with the whole key: that would carry this tab's copy of the rest
// * of it, which another tab may have changed meanwhile (a map by chat), over what is kept
const setAppState: SetStoreFunction<State, Promise<void>> = (...args: any[]) => {
  const keys = args.slice(0, -1);
  // @ts-ignore
  _setAppState(...args);
  return rootScope.managers.appStateManager.setByKey(joinDeepPath(...keys), getDeepProperty(unwrap(appState), keys));
};

const setAppStateSilent = (key: any, value?: any) => {
  if(typeof(key) === 'object') {
    _setAppState(key);
    return;
  }

  _setAppState(key, reconcile(value));
};

// * the whole state of another account, when the tab switches to it
const replaceAppStateSilent = (state: State) => {
  _setAppState(reconcile(state));
};

const useAppState = () => [appState, setAppState] as const;

const useAppConfig = () => appState.appConfig;

const useIsFrozen = () => !!useAppConfig().freeze_since_date;

export {
  appState,
  useAppState,
  setAppState,
  setAppStateSilent,
  replaceAppStateSilent,
  useAppConfig,
  useIsFrozen
};
