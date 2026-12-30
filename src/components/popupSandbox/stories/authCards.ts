import type {AuthSentCodeType} from '@layer';
import type {AuthState} from '@types';
import rootScope from '@lib/rootScope';
import pause from '@helpers/schedulers/pause';

import {defineStories} from '../registry';
import type {ManagerHandlers} from '../mockManagers';

const PHONE = '+99966 1234567';
const HASH = 'sandbox-phone-code-hash';
const EMAIL_PATTERN = 'jo**@gm***.com';

const refuse = (type: string) => () => {
  throw {type};
};

const refuseSignIn = (codeError: string, otherError: string) => ({
  signIn: refuse(codeError),
  sendCode: refuse(otherError),
  resendCode: refuse(otherError),
  resetLoginEmail: refuse(otherError),
  signUp: refuse(otherError),
  cancelCode: (): undefined => undefined
});

const managers: ManagerHandlers = {
  appStateManager: {
    pushToState: () => undefined
  },
  appAccountManager: {
    sendVerifyEmailCode: (_purpose: any, email: string) => ({
      _: 'account.sentEmailCode',
      email_pattern: email,
      length: 6
    }),
    verifyEmail: () => ({
      _: 'account.emailVerifiedLogin',
      email: 'someone@example.com',
      sent_code: {
        _: 'auth.sentCode',
        type: {_: 'auth.sentCodeTypeSms', length: 5},
        phone_code_hash: 'sandbox-verified-hash',
        next_type: {_: 'auth.codeTypeCall'},
        timeout: 20
      }
    }),
    ...refuseSignIn('PHONE_CODE_INVALID', 'FLOOD_WAIT_60')
  }
};

async function mount(authState: Exclude<AuthState, AuthState.signedIn>) {
  const {mountAuthFlow} = await import('@/pages/mountAuthFlow');

  return mountAuthFlow(authState, {
    accountNumber: 1,
    managers: rootScope.managers,
    toIm: () => {},
    openAccount: () => {}
  }).dispose;
}

function sentCode(type: AuthSentCodeType, rest?: {next_type?: any, timeout?: number}) {
  return {
    _: 'auth.sentCode',
    type,
    phone_code_hash: HASH,
    phone_number: PHONE,
    ...rest
  } as AuthState.authCode['sentCode'];
}

function code(type: AuthSentCodeType, rest?: {next_type?: any, timeout?: number}) {
  return () => mount({_: 'authStateAuthCode', sentCode: sentCode(type, rest)});
}

const phoneCardManagers = {
  initPasskeyLogin: () => ({_: 'auth.passkeyLoginOptions', options: {_: 'dataJSON', data: '{}'}}),
  getNearestDc: () => ({_: 'nearestDc', country: 'US', this_dc: 2, nearest_dc: 2})
};

const surface = '#auth-pages';

const passwordManager = {
  checkRecoveryPassword: () => true,
  recoverPassword: () => true,
  getState: () => ({_: 'account.password', pFlags: {has_password: true}, hint: 'hint'}),
  requestRecovery: async() => {
    await pause(1000);
    return {_: 'auth.passwordRecovery', email_pattern: EMAIL_PATTERN};
  }
};

const refusedPhone = (type: Parameters<typeof refuse>[0]) => ({
  ...managers,
  appAccountManager: {
    ...managers.appAccountManager,
    sendCode: refuse(type),
    initPasskeyLogin: phoneCardManagers.initPasskeyLogin
  },
  apiManager: {
    getNearestDc: phoneCardManagers.getNearestDc
  }
});

// Keep the auth cards fixture-only. They persist their step on mount, which could put a signed-in session back on the login screen.
defineStories('SIGN IN', [
  {
    id: 'auth/phoneFloodWait',
    title: 'Phone number: too many attempts',
    surface,
    fixtureOnly: true,
    managers: refusedPhone('FLOOD_WAIT_22098'),
    open: () => mount({_: 'authStateSignIn'})
  },
  {
    id: 'auth/phoneNumberFlood',
    title: 'Phone number: account re-created too often',
    surface,
    fixtureOnly: true,
    managers: refusedPhone('PHONE_NUMBER_FLOOD'),
    open: () => mount({_: 'authStateSignIn'})
  },
  {
    id: 'auth/emailSetup',
    title: 'Add a login email',
    surface,
    fixtureOnly: true,
    managers,
    open: () => mount({_: 'authStateEmailSetup', phone_number: PHONE, phone_code_hash: HASH})
  },
  {
    id: 'auth/emailSetupCode',
    title: 'Confirm the login email',
    surface,
    fixtureOnly: true,
    managers,
    open: () => mount({
      _: 'authStateEmailSetupCode',
      phone_number: PHONE,
      phone_code_hash: HASH,
      sentCode: {_: 'account.sentEmailCode', email_pattern: 'someone@example.com', length: 6}
    })
  },
  {
    id: 'auth/codeApp',
    title: 'Code sent in Telegram',
    surface,
    fixtureOnly: true,
    managers,
    open: code({_: 'auth.sentCodeTypeApp', length: 5}, {next_type: {_: 'auth.codeTypeSms'}, timeout: 20})
  },
  {
    id: 'auth/codeSms',
    title: 'Code sent by SMS',
    surface,
    fixtureOnly: true,
    managers,
    open: code({_: 'auth.sentCodeTypeSms', length: 5}, {next_type: {_: 'auth.codeTypeCall'}, timeout: 20})
  },
  {
    id: 'auth/codeFloodWait',
    title: 'Too many attempts',
    surface,
    fixtureOnly: true,
    managers: {
      ...managers,
      appAccountManager: {
        ...managers.appAccountManager,
        ...refuseSignIn('FLOOD_WAIT_90', 'PHONE_CODE_INVALID')
      }
    },
    open: code({_: 'auth.sentCodeTypeSms', length: 5})
  },
  {
    id: 'auth/codeWord',
    title: 'Secret word from an SMS',
    surface,
    fixtureOnly: true,
    managers,
    open: code({_: 'auth.sentCodeTypeSmsWord', beginning: 'Tele'}, {next_type: {_: 'auth.codeTypeSms'}, timeout: 10})
  },
  {
    id: 'auth/codePhrase',
    title: 'Secret phrase from an SMS',
    surface,
    fixtureOnly: true,
    managers,
    open: code({_: 'auth.sentCodeTypeSmsPhrase'})
  },
  {
    id: 'auth/codeMissedCall',
    title: 'Last digits of a missed call',
    surface,
    fixtureOnly: true,
    managers,
    open: code({_: 'auth.sentCodeTypeMissedCall', prefix: '+99966 77', length: 4})
  },
  {
    id: 'auth/codeFragment',
    title: 'Code on Fragment',
    surface,
    fixtureOnly: true,
    managers,
    open: code({_: 'auth.sentCodeTypeFragmentSms', url: 'https://fragment.com', length: 8})
  },
  {
    id: 'auth/codeEmail',
    title: 'Code sent to the login email',
    surface,
    fixtureOnly: true,
    managers,
    open: code({
      _: 'auth.sentCodeTypeEmailCode',
      pFlags: {},
      email_pattern: EMAIL_PATTERN,
      length: 6,
      reset_available_period: 86400
    })
  },
  {
    id: 'auth/codeEmailResetPending',
    title: 'Login email being reset',
    surface,
    fixtureOnly: true,
    managers,
    open: code({
      _: 'auth.sentCodeTypeEmailCode',
      pFlags: {},
      email_pattern: EMAIL_PATTERN,
      length: 6,
      reset_pending_date: Math.floor(Date.now() / 1000) + 3600
    })
  },
  {
    id: 'auth/password',
    title: 'Password',
    surface,
    fixtureOnly: true,
    managers: {
      ...managers,
      appAccountManager: {...managers.appAccountManager, initPasskeyLogin: phoneCardManagers.initPasskeyLogin},
      apiManager: {getNearestDc: phoneCardManagers.getNearestDc},
      passwordManager
    },
    open: () => mount({_: 'authStatePassword'})
  },
  {
    id: 'auth/passwordRecovery',
    title: 'Change cloud password',
    fixtureOnly: true,
    managers: {passwordManager},
    open: async() => {
      const {default: showPasswordRecovery} = await import('@components/popups/passwordRecovery');
      showPasswordRecovery(rootScope.managers, 'sandbox-code', () => {});
    }
  },
  {
    id: 'auth/phoneToPassword',
    title: 'Number, code, then password',
    surface,
    fixtureOnly: true,
    managers: {
      ...managers,
      appAccountManager: {
        ...managers.appAccountManager,
        sendCode: () => sentCode({_: 'auth.sentCodeTypeSms', length: 5}, {timeout: 20}),
        signIn: async() => {
          await pause(1500);
          throw {type: 'SESSION_PASSWORD_NEEDED'};
        },
        initPasskeyLogin: phoneCardManagers.initPasskeyLogin
      },
      apiManager: {
        getNearestDc: phoneCardManagers.getNearestDc
      },
      passwordManager
    },
    open: () => mount({_: 'authStateSignIn'})
  }
]);

if(import.meta.hot) import.meta.hot.accept();
