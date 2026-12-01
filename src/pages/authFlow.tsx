import {Accessor, createContext, createRoot, createSignal, getOwner, useContext} from 'solid-js';

import {useIsCleaned} from '@hooks/useIsCleaned';

import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {AppManagers, TabManagers} from '@lib/managers';
import {AuthState} from '@types';
import {AccountSentEmailCode, AuthSentCode} from '@layer';

/**
 * Centralised auth-flow router & shared context.
 *
 * `<AuthCardsHost>` (see `AuthCardsHost.tsx`) renders one card at a time. Cards
 * mount/unmount on every navigation — there's no caching. Lifecycle (lottie,
 * listeners, polling, etc.) lives in `onMount` / `onCleanup` of the card.
 *
 * Two ways to navigate:
 * - inside a card: `useAuthFlow().navigate({name: '…', payload: …})`
 * - outside Solid (e.g. passkey button): `navigateAuth({name: '…', payload: …})`
 *
 * Both paths funnel into the same module-level signal.
 */

/* ------------------------------------------------------------------ */
/* Types                                                              */
/* ------------------------------------------------------------------ */

export type CardName =
  | 'signIn'
  | 'authCode'
  | 'emailSetup'
  | 'emailSetupCode'
  | 'password'
  | 'signUp'
  | 'emailRecover'
  | 'signQR'
  | 'signImport';

export type CardPayloadMap = {
  signIn: void;
  authCode: AuthSentCode.authSentCode & {phone_number?: string};
  emailSetup: {phone_number: string, phone_code_hash: string};
  emailSetupCode: {
    phone_number: string,
    phone_code_hash: string,
    sentCode: AccountSentEmailCode.accountSentEmailCode
  };
  password: void;
  signUp: {phone_number: string, phone_code_hash: string};
  emailRecover: {email_pattern: string};
  signQR: void;
  signImport: AuthState.signImport['data'];
};

/**
 * Discriminated union — `payload` is required iff the card has a non-void payload.
 *
 * ```ts
 * navigateAuth({name: 'signIn'});
 * navigateAuth({name: 'authCode', payload: sentCode});
 * ```
 */
export type CardSpec = {
  [K in CardName]: CardPayloadMap[K] extends void
    ? {name: K}
    : {name: K, payload: CardPayloadMap[K]};
}[CardName];

export type AuthFlowContextValue = {
  /**
   * The account being signed in to. The tab's own, or - when another account is added over the app of
   * this one (see `@lib/accounts/addAccount`) - the slot it goes into, while the tab stays on its account.
   */
  accountNumber: ActiveAccountNumber;
  /**
   * Async-proxy managers from the worker, of that account — use them for any MTProto call: when the
   * account is added over the app, `rootScope.managers` are the app's account.
   */
  managers: TabManagers | AppManagers;
  /** Currently mounted card (or `null` before bootstrap). */
  current: Accessor<CardSpec | null>;
  /** Switch to another card. The current card unmounts. */
  navigate(spec: CardSpec): void;
  /** Cancel auth flow and return to the previous account (used by the host's back button). */
  back(): void;
  /** Tear down the auth UI and bootstrap the IM page. */
  toIm(): Promise<void>;
  /** Open an account that is signed in already instead (a passkey of one). */
  openAccount(accountNumber: ActiveAccountNumber): void;
  /** Back or a sign-in is under way: the screens are on their way out, and open nothing more. */
  isLeaving(): boolean;
};

/* ------------------------------------------------------------------ */
/* Module-level state                                                 */
/* ------------------------------------------------------------------ */

/**
 * Owned by a stable root so the signal lives across the whole app session.
 * `<AuthCardsHost>` reads `currentCard()`; imperative callers write through
 * `navigateAuth()`.
 */
const [currentCard, setCurrentCard] = createRoot(() => createSignal<CardSpec | null>(null));

export {currentCard};

/**
 * Imperative navigation entry-point. Callable from non-Solid code (passkey button,
 * legacy adapter shims, error handlers) — the `<AuthCardsHost>` reacts to the same
 * signal regardless of who wrote to it.
 */
export function navigateAuth(spec: CardSpec): void {
  setCurrentCard(spec);
}

/**
 * Type-narrowed payload accessor — useful inside `<Match when={matchCard('authCode')}>`.
 * Returns the spec when the current card matches, else `null`.
 */
export function matchCard<K extends CardName>(name: K): Extract<CardSpec, {name: K}> | null {
  const c = currentCard();
  if(!c || c.name !== name) return null;
  return c as Extract<CardSpec, {name: K}>;
}

/* ------------------------------------------------------------------ */
/* Solid context                                                      */
/* ------------------------------------------------------------------ */

export const AuthFlowContext = createContext<AuthFlowContextValue>();

/**
 * Hook for cards to grab managers + navigation API.
 *
 * Throws if called outside `<AuthFlowProvider>` to fail fast — auth cards must
 * never be mounted standalone.
 *
 * Its `navigate` is the asking component's: once that one is gone (its card left
 * for another) or the screens are on their way out (signed in, or the sign-in
 * over the app closed), it takes the login nowhere. An answer that comes after —
 * the email checked after "edit email" was pressed, a code sent again after the
 * number was edited — is no step of the login any more, and the card it would
 * open is not the one the person is on.
 */
export function useAuthFlow(): AuthFlowContextValue {
  const ctx = useContext(AuthFlowContext);
  if(!ctx) {
    throw new Error('useAuthFlow() called outside of <AuthFlowProvider>');
  }

  const isCleaned = getOwner() ? useIsCleaned() : () => false;
  return {
    ...ctx,
    navigate: (spec) => {
      if(!isCleaned() && !ctx.isLeaving()) {
        ctx.navigate(spec);
      }
    }
  };
}

if(import.meta.hot) import.meta.hot.accept();
