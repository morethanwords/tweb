/*
 * The sign-in cards.
 *
 * Not popups: the auth flow owns the whole screen, so these mount it the way the app does
 * (`mountAuthFlow`, the same entry `src/index.ts` uses) and hand back its dispose. The sandbox panel
 * stays on top of it, so a click walks straight from one code type to the next — which is the point,
 * since the server picks the type and no account can ask it for a secret word on demand.
 *
 * Every one is `fixtureOnly`: the payloads are hand-built `auth.sentCode`s, and the cards write the
 * auth state as they mount — against the real managers that would knock a signed-in session back to
 * the login screen.
 */

import type {AuthSentCodeType} from '@layer';
import type {AuthState} from '@types';
import rootScope from '@lib/rootScope';
import pause from '@helpers/schedulers/pause';

import {defineStories} from '../registry';
import type {ManagerHandlers} from '../mockManagers';

const PHONE = '+99966 1234567';
const HASH = 'sandbox-phone-code-hash';
const EMAIL_PATTERN = 'jo**@gm***.com';

/** A request the server turns down the way it would with `type` */
const refuse = (type: string) => () => {
  throw {type};
};

/** What the cards ask the server for, refused: a typed code with `codeError`, anything else with `otherError` */
const refuseSignIn = (codeError: string, otherError: string) => ({
  signIn: refuse(codeError),
  sendCode: refuse(otherError),
  resendCode: refuse(otherError),
  resetLoginEmail: refuse(otherError),
  signUp: refuse(otherError),
  // * the way back to the number does not wait for it
  cancelCode: (): undefined => undefined
});

/**
 * Enough for the email flow to actually walk end to end offline: an address is accepted, its code
 * verifies, and the login continues into the phone code the server would send next. Everything the
 * cards send afterwards is refused the way a wrong code is, so the error states are reachable too.
 */
const managers: ManagerHandlers = {
  appStateManager: {
    // the cards persist their step; in the sandbox there is nothing to come back to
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
  // imported here rather than at the top: the auth flow pulls in the whole card graph
  const {mountAuthFlow} = await import('@/pages/mountAuthFlow');

  // * the first account's sign-in, which goes nowhere from here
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

/** What the number card asks for as it mounts: the passkey button under the form, and the country to start with */
const phoneCardManagers = {
  initPasskeyLogin: () => ({_: 'auth.passkeyLoginOptions', options: {_: 'dataJSON', data: '{}'}}),
  getNearestDc: () => ({_: 'nearestDc', country: 'US', this_dc: 2, nearest_dc: 2})
};

const surface = '#auth-pages';

/** An account with a password, its hint, and a recovery email the server answers a moment later */
const passwordManager = {
  getState: () => ({_: 'account.password', pFlags: {has_password: true}, hint: 'hint'}),
  requestRecovery: async() => {
    await pause(1000);
    return {_: 'auth.passwordRecovery', email_pattern: EMAIL_PATTERN};
  }
};

defineStories('SIGN IN', [
  {
    // the error shows once a number is typed and sent
    id: 'auth/phoneFloodWait',
    title: 'Phone number: too many attempts',
    surface,
    fixtureOnly: true,
    managers: {
      ...managers,
      appAccountManager: {
        ...managers.appAccountManager,
        sendCode: refuse('FLOOD_WAIT_22098'),
        initPasskeyLogin: phoneCardManagers.initPasskeyLogin
      },
      apiManager: {
        getNearestDc: phoneCardManagers.getNearestDc
      }
    },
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
    // `beginning` is what the field validates against before spending a server attempt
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
    // the password card on its own, and the way back from it to the number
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
    // the whole way from a number to the password, the code answered a moment later, as the server does: how the
    // cards hand over to each other (their stickers among it)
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

// The sandbox reloads on an edit anyway (watchForEdits). Accepting here keeps an edit of a popup this story imports
// from climbing through the story to the app's root once the sandbox has been opened on the dev server.
if(import.meta.hot) import.meta.hot.accept();
