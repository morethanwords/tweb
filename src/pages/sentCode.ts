import type {AuthSentCode, AuthSentCodeType} from '@layer';
import type {LangPackKey} from '@lib/langPack';
import {toastNew} from '@components/toast';

import type {CardSpec} from '@/pages/authFlow';

export type SentCode = AuthSentCode.authSentCode & {
  phone_number?: string,
  resend_deadline?: number
};

export type CodeInputKind = 'digits' | 'text';

/** Falls back to 5 the way the other clients do when the type carries no length. */
const DEFAULT_CODE_LENGTH = 5;

/** `auth.resendCode` keeps the phone number, which only the tab (not the server) knows. */
export function withPhoneNumber(sentCode: AuthSentCode, phone_number: string): SentCode {
  return Object.assign(sentCode as AuthSentCode.authSentCode, {phone_number});
}

export function getCodeInputKind(type: AuthSentCodeType): CodeInputKind {
  return type._ === 'auth.sentCodeTypeSmsWord' || type._ === 'auth.sentCodeTypeSmsPhrase' ?
    'text' :
    'digits';
}

export function getCodeLength(type: AuthSentCodeType): number {
  return (type as AuthSentCodeType.authSentCodeTypeApp).length ?? DEFAULT_CODE_LENGTH;
}

export function getCodeBeginning(type: AuthSentCodeType): string | undefined {
  return type._ === 'auth.sentCodeTypeSmsWord' || type._ === 'auth.sentCodeTypeSmsPhrase' ?
    type.beginning :
    undefined;
}

export function beginsOk(value: string, beginning: string | undefined): boolean {
  if(!beginning) return true;
  const typed = value.trimStart().toLowerCase();
  const expected = beginning.toLowerCase();
  const length = Math.min(typed.length, expected.length);
  if(length <= 0) return true;
  return typed.slice(0, length) === expected.slice(0, length);
}

/**
 * The code is sent as `phone_code` everywhere except for a login email, where it
 * proves the email instead and travels in `email_verification`.
 */
export function isEmailCode(type: AuthSentCodeType): boolean {
  return type._ === 'auth.sentCodeTypeEmailCode';
}

export function isPhoneLoginExpired(err: ApiError): boolean {
  return err.type === 'PHONE_CODE_EXPIRED' ||
    err.type === 'PHONE_CODE_EMPTY' ||
    err.type === 'PHONE_CODE_INVALID';
}

export function restartLogin(navigate: (spec: CardSpec) => void, phone_number: string) {
  toastNew({langPackKey: 'PHONE_CODE_EXPIRED'});
  navigate({name: 'signIn', payload: {phone_number}});
}

export function restartLoginIfExpired(err: ApiError, navigate: (spec: CardSpec) => void, phone_number: string): boolean {
  if(!isPhoneLoginExpired(err)) {
    return false;
  }

  restartLogin(navigate, phone_number);
  return true;
}

// Route every fresh sent code through this check. Resend, email reset and email verification can switch the required card mid-flow.
export function sentCodeToCardSpec(sentCode: SentCode): CardSpec {
  if(sentCode.type._ === 'auth.sentCodeTypeSetUpEmailRequired') {
    return {
      name: 'emailSetup',
      payload: {
        phone_number: sentCode.phone_number ?? '',
        phone_code_hash: sentCode.phone_code_hash
      }
    };
  }

  return {name: 'authCode', payload: sentCode};
}

export function getResendLangKey(nextType: AuthSentCode.authSentCode['next_type']): LangPackKey | undefined {
  switch(nextType?._) {
    case 'auth.codeTypeSms':
      return 'Login.Code.ResendSms';
    case 'auth.codeTypeCall':
    case 'auth.codeTypeMissedCall':
    case 'auth.codeTypeFlashCall':
      return 'Login.Code.ResendCall';
    case 'auth.codeTypeFragmentSms':
      return 'Login.Code.ResendFragment';
    default:
      return undefined;
  }
}

export function getResendPendingLangKey(nextType: AuthSentCode.authSentCode['next_type']): LangPackKey {
  return nextType?._ === 'auth.codeTypeCall' ||
    nextType?._ === 'auth.codeTypeMissedCall' ||
    nextType?._ === 'auth.codeTypeFlashCall' ?
    'Login.Code.CallAvailableIn' :
    'Login.Code.SmsAvailableIn';
}

/**
 * Seconds until the next method is offered: the server's `timeout`, and none at
 * all when it names none, the way iOS does it. A code via Fragment is there to
 * be picked up the moment it is asked for, so it is offered straight away even
 * with a timeout, the way Android does it.
 */
export function getResendTimeout(sentCode: SentCode): number {
  if(sentCode.next_type?._ === 'auth.codeTypeFragmentSms') return 0;
  return sentCode.timeout || 0;
}
