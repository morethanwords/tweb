import {render} from 'solid-js/web';

import {AuthState} from '@types';

import AuthCardsHost, {preloadCard} from '@/pages/AuthCardsHost';
import {AuthFlowContextValue, CardSpec, navigateAuth} from '@/pages/authFlow';
import {AUTH_FLOW_ROOT_ID} from '@lib/bootSnapshot/pageMarks';
import noop from '@helpers/noop';
import {hotRef} from '@helpers/hotModule';

export type MountAuthFlowState = Exclude<AuthState, AuthState.signedIn>;

export type AuthFlowHost = {
  leave: () => Promise<void>,
  back: () => void
};

export type AuthFlowOptions = Pick<AuthFlowContextValue, 'accountNumber' | 'managers' | 'openAccount'> & {
  back?: (host: AuthFlowHost) => void | Promise<void>,
  toIm: (host: AuthFlowHost) => void | Promise<void>,
  overApp?: boolean,
  animateEnter?: boolean
};

let activeDispose: (() => void) | null = (import.meta.hot?.data as any)?.activeDispose ?? null;

export function mountAuthFlow(authState: MountAuthFlowState, options: AuthFlowOptions): AuthFlowHost & {dispose: () => void} {
  if(activeDispose) {
    activeDispose();
  }

  navigateAuth(authStateToCardSpec(authState));

  // Mount under a fresh container appended to body. `display: contents` lets
  // `#auth-pages` (rendered inside) inherit body's box for `.whole`'s 100%
  // height, while still giving us a single node to remove on dispose.
  const root = document.createElement('div');
  root.id = AUTH_FLOW_ROOT_ID;
  root.style.display = 'contents';
  document.body.appendChild(root);

  let host!: AuthFlowHost;
  const onHost = hotRef((value: AuthFlowHost) => host = value);
  const dispose = render(() => <AuthCardsHost {...options} ref={onHost}/>, root);

  let disposed = false;
  const disposeThis = activeDispose = () => {
    // * once: a host mounted after it disposes it too, and a delayed teardown may still come
    if(disposed) return;
    disposed = true;
    dispose();
    root.remove();
    // * one mounted after it is the active one by now
    if(activeDispose !== disposeThis) return;
    activeDispose = null;
    if(import.meta.hot) (import.meta.hot.data as any).activeDispose = null;
  };

  if(import.meta.hot) (import.meta.hot.data as any).activeDispose = activeDispose;

  return {leave: () => host.leave(), back: () => host.back(), dispose: disposeThis};
}

export function preloadAuthFlow(authState: MountAuthFlowState) {
  const loaded = preloadCard(authStateToCardSpec(authState).name);
  preloaded = {authState, loaded};
  return loaded;
}

let preloaded: {authState: MountAuthFlowState, loaded: Promise<unknown>};

/**
 * The flow opens on `authState`: if its card was loaded ahead for it and that failed, `onFailed` is told - the card's
 * render would load its code again, but not a stylesheet that failed (the bundler's loader takes it as loaded once
 * tried), and show it unstyled. A card loaded ahead for another state is not this flow's
 */
export function onPreloadedCardFailed(authState: MountAuthFlowState, onFailed: (err: unknown) => unknown) {
  if(preloaded?.authState === authState) {
    preloaded.loaded.catch(onFailed).catch(noop);
  }
}

/**
 * Tear down the currently mounted `<AuthCardsHost>` if any, after `delay` ms. Called
 * from `bootstrapIm` once the IM page has taken over. It is the host mounted now
 * that goes: one mounted in the meantime - an account added over the app the
 * moment it came up - is not the sign-in that led there.
 */
export function disposeActiveAuthFlow(delay = 0): void {
  const dispose = activeDispose;
  if(!dispose) return;
  if(delay) setTimeout(dispose, delay);
  else dispose();
}

function authStateToCardSpec(authState: MountAuthFlowState): CardSpec {
  switch(authState._) {
    case 'authStateSignIn':
      return {name: 'signIn'};
    case 'authStateSignQr':
      return {name: 'signQR'};
    case 'authStateAuthCode':
      return {name: 'authCode', payload: authState.sentCode};
    case 'authStateEmailSetup':
      return {
        name: 'emailSetup',
        payload: {
          phone_number: authState.phone_number,
          phone_code_hash: authState.phone_code_hash
        }
      };
    case 'authStateEmailSetupCode':
      return {
        name: 'emailSetupCode',
        payload: {
          phone_number: authState.phone_number,
          phone_code_hash: authState.phone_code_hash,
          sentCode: authState.sentCode
        }
      };
    case 'authStatePassword':
      return {name: 'password'};
    case 'authStateSignUp':
      return {name: 'signUp', payload: authState.authCode};
    case 'authStateSignImport':
      return {name: 'signImport', payload: authState.data};
    default: {
      const exhaustive: never = authState;
      throw new Error(`Unknown auth state: ${JSON.stringify(exhaustive)}`);
    }
  }
}

if(import.meta.hot) import.meta.hot.accept();
