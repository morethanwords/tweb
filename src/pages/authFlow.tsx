import {Accessor, createContext, createRoot, createSignal, getOwner, useContext} from 'solid-js';

import {useIsCleaned} from '@hooks/useIsCleaned';

import type {ActiveAccountNumber} from '@lib/accounts/types';
import type {AppManagers, TabManagers} from '@lib/managers';
import {AuthState} from '@types';
import {AccountSentEmailCode, AuthSentCode} from '@layer';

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
  signIn: {phone_number: string} | undefined;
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

export type CardSpec = {
  [K in CardName]: undefined extends CardPayloadMap[K]
    ? {name: K, payload?: CardPayloadMap[K]}
    : {name: K, payload: CardPayloadMap[K]};
}[CardName];

export type AuthFlowContextValue = {
  accountNumber: ActiveAccountNumber;
  // Use these managers for auth calls. During Add Account, rootScope.managers still points at the signed-in account below.
  managers: TabManagers | AppManagers;
  current: Accessor<CardSpec | null>;
  navigate(spec: CardSpec): void;
  back(): void;
  toIm(): Promise<void>;
  openAccount(accountNumber: ActiveAccountNumber): void;
  isLeaving(): boolean;
};

const [currentCard, setCurrentCard] = createRoot(() => createSignal<CardSpec | null>(null));

export {currentCard};

export function navigateAuth(spec: CardSpec): void {
  setCurrentCard(spec);
}

export const AuthFlowContext = createContext<AuthFlowContextValue>();

/**
 * Its `navigate` is the asking component's: once that one is gone or the screens are on their way out, it takes the
 * login nowhere — a late answer is no step of the login any more.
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
