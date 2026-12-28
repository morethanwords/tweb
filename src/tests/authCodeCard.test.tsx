// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

import pause from '@helpers/schedulers/pause';
import tsNow from '@helpers/tsNow';
import type {SentCode} from '@/pages/sentCode';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';
import {makeSentCode, SENT_CODE_PHONE} from '@/tests/helpers/sentCode';

const mocks = vi.hoisted(() => ({
  signIn: vi.fn(),
  resendCode: vi.fn(),
  resetLoginEmail: vi.fn(),
  cancelCode: vi.fn(),
  pushToState: vi.fn(),
  navigate: vi.fn(),
  toIm: vi.fn(),
  toast: vi.fn(),
  toastNew: vi.fn(),
  monkeys: 0,
  // * the links the card writes into its lines, by when they were made: the language pack is not loaded here
  anchors: [] as (() => void)[],
  onFill: undefined as ((code: string) => void) | undefined
}));

// * the card's imports reach the proxy, which would start the crypto worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

vi.mock('@components/monkeys/tracking', () => ({
  default: class {
    public container = document.createElement('div');
    constructor() {
      ++mocks.monkeys;
    }
    public load() {
      return Promise.resolve();
    }
    public remove() {}
  },
  preloadTrackingMonkey: () => Promise.resolve()
}));

vi.mock('@components/monkeys/password', () => import('@/tests/mocks/passwordMonkey'));

vi.mock('@components/codeInputField', () => ({
  default: class {
    public container = document.createElement('div');
    public input = document.createElement('input');
    public value = '';
    public error = false;
    public disabled = false;
    constructor(options: {onFill: (code: string) => void}) {
      mocks.onFill = options.onFill;
    }
    public cleanup() {}
  }
}));

vi.mock('@helpers/dom/anchorCallback', () => ({
  default: (callback: () => void) => {
    mocks.anchors.push(callback);
    return document.createElement('a');
  }
}));

vi.mock('@components/toast', () => ({toast: mocks.toast, toastNew: mocks.toastNew}));

vi.mock('@/pages/authFlow', () => ({
  useAuthFlow: () => ({
    managers: {
      appAccountManager: {
        signIn: mocks.signIn,
        resendCode: mocks.resendCode,
        resetLoginEmail: mocks.resetLoginEmail,
        cancelCode: mocks.cancelCode
      },
      appStateManager: {pushToState: mocks.pushToState},
      apiManager: {getServerTimeOffset: async() => 0}
    },
    navigate: mocks.navigate,
    toIm: mocks.toIm,
    isLeaving: () => false
  })
}));

let AuthCodeCard: typeof import('@/pages/cards/AuthCodeCard').default;

beforeAll(async() => {
  stubBrowserGlobals();
  AuthCodeCard = (await import('@/pages/cards/AuthCodeCard')).default;
}, 60_000);

const sentCode = (type: SentCode['type'], hash = 'hash-1') => makeSentCode(type, {
  phone_code_hash: hash,
  next_type: {_: 'auth.codeTypeSms'},
  timeout: 0
});

const SMS = {_: 'auth.sentCodeTypeSms', length: 5} as SentCode['type'];
const EMAIL = {_: 'auth.sentCodeTypeEmailCode', email_pattern: 'a***@b.c', length: 6, reset_available_period: 60} as SentCode['type'];

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  mocks.monkeys = 0;
  mocks.anchors.length = 0;
  mocks.onFill = undefined;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

const flush = async() => {
  for(let i = 0; i < 3; ++i) {
    await pause(0);
  }
};

async function mount(code: SentCode) {
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => <AuthCodeCard spec={{name: 'authCode', payload: code}} />, container);
  await flush();
}

async function leave() {
  dispose!();
  dispose = undefined;
  await flush();
  mocks.pushToState.mockClear();
}

async function resendAndLeave() {
  const answer = deferred<SentCode>();
  mocks.resendCode.mockReturnValue(answer.promise);

  await mount(sentCode(SMS));
  mocks.anchors[mocks.anchors.length - 1]();
  expect(mocks.resendCode).toHaveBeenCalled();

  await leave();
  return answer;
}

describe('code card: an answer after it has gone', () => {
  it('neither saves nor applies a code sent again once the number was edited', async() => {
    const answer = await resendAndLeave();
    const monkeys = mocks.monkeys;
    answer.resolve(sentCode(SMS, 'hash-2'));
    await flush();

    expect(mocks.pushToState).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.monkeys).toBe(monkeys);
  });

  it('is not taken to another card by a code sent again once the number was edited', async() => {
    const answer = await resendAndLeave();
    answer.resolve(sentCode({_: 'auth.sentCodeTypeSetUpEmailRequired', pFlags: {}} as SentCode['type'], 'hash-2'));
    await flush();

    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('does not save the email reset answered once the number was edited', async() => {
    const answer = deferred<SentCode>();
    mocks.resetLoginEmail.mockReturnValue(answer.promise);
    const confirmation = vi.spyOn(await import('@components/popups/simpleConfirmation'), 'default')
    .mockResolvedValue(undefined);

    await mount(sentCode(EMAIL));
    mocks.anchors[0]();
    await flush();
    expect(mocks.resetLoginEmail).toHaveBeenCalled();

    await leave();
    answer.resolve(sentCode({...EMAIL, reset_pending_date: tsNow(true) + 3600} as SentCode['type'], 'hash-2'));
    await flush();

    expect(mocks.pushToState).not.toHaveBeenCalled();
    expect(mocks.toastNew).not.toHaveBeenCalled();
    confirmation.mockRestore();
  });

  it('does not go on to the password once the number was edited during the check', async() => {
    const answer = deferred<never>();
    mocks.signIn.mockReturnValue(answer.promise);

    await mount(sentCode(SMS));
    mocks.onFill!('12345');
    expect(mocks.signIn).toHaveBeenCalled();

    await leave();
    answer.reject({type: 'SESSION_PASSWORD_NEEDED', code: 401});
    await flush();

    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('still goes on to the password while the card stands', async() => {
    mocks.signIn.mockRejectedValue({type: 'SESSION_PASSWORD_NEEDED', code: 401});

    await mount(sentCode(SMS));
    mocks.onFill!('12345');
    await flush();

    expect(mocks.navigate).toHaveBeenCalledWith({name: 'password'});
  });
});

describe('code card: a code the server did not take', () => {
  const enter = async(code: SentCode, type: string | undefined) => {
    mocks.signIn.mockRejectedValue({type, code: 400});
    await mount(code);
    mocks.onFill!('123456');
    await flush();
  };
  const alertText = () => document.querySelector('[role="alert"]')?.textContent;

  // the language pack is not loaded here: a text is its key
  it.each(['EMAIL_CODE_INVALID', 'CODE_INVALID'])('from an email is said to be wrong (%s)', async(type) => {
    await enter(sentCode(EMAIL), type);

    expect(alertText()).toBe('PHONE_CODE_INVALID');
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it.each([
    ['PHONE_CODE_EXPIRED', SMS],
    ['EMAIL_VERIFY_EXPIRED', EMAIL]
  ])('as too old leads back to the number, which is kept (%s)', async(error, type) => {
    await enter(sentCode(type), error);

    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'PHONE_CODE_EXPIRED'});
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({name: 'signIn', payload: {phone_number: SENT_CODE_PHONE}});
  });

  it.each([
    ['PHONE_NUMBER_BANNED', 'Login.PhoneNumberBanned'],
    ['PHONE_NUMBER_FLOOD', 'Login.PhoneNumberFlood'],
    ['PHONE_PASSWORD_FLOOD', 'PasscodeLock.TooManyAttempts'],
    ['FLOOD_WAIT_300', 'Login.Code.TooManyAttempts'],
    ['INTERNAL_SERVER_ERROR', 'Error.AnError'],
    [undefined, 'Error.AnError']
  ])('for another reason has it said in words (%s)', async(type, key) => {
    await enter(sentCode(SMS), type);

    expect(alertText()).toContain(key);
  });
});

describe('code card: the way back to the number', () => {
  it('keeps the number to be corrected', async() => {
    await mount(sentCode(SMS));
    simulateClickEvent(document.querySelector<HTMLElement>('[role="button"][aria-label]')!);

    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({name: 'signIn', payload: {phone_number: SENT_CODE_PHONE}});
  });
});

describe('code card: a code that could not be sent again', () => {
  const resend = async(type: string, code: number) => {
    mocks.resendCode.mockRejectedValue({type, code});
    await mount(sentCode(SMS));
    mocks.anchors[mocks.anchors.length - 1]();
    await flush();
  };

  // the 406 too: nothing shows the server's own explanation before the sign-in
  it.each([
    ['FLOOD_WAIT_300', 420, 'Login.Code.TooManyAttempts'],
    ['SEND_CODE_UNAVAILABLE', 406, 'Error.AnError']
  ])('is told of with the reason (%s)', async(type, code, key) => {
    await resend(type, code);

    expect(mocks.toast).toHaveBeenCalledTimes(1);
    expect(mocks.toast.mock.calls[0][0].textContent).toContain(key);
  });

  it('leads back to the number, which is kept, when the login itself has expired', async() => {
    await resend('PHONE_CODE_EXPIRED', 400);

    expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'PHONE_CODE_EXPIRED'});
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({name: 'signIn', payload: {phone_number: SENT_CODE_PHONE}});
  });
});

describe('code card: the email reset once its date has passed', () => {
  const pending = () => sentCode({...EMAIL, reset_pending_date: tsNow(true) - 60} as SentCode['type']);

  it('asks the server again a moment later, not as fast as it answers', async() => {
    mocks.resetLoginEmail.mockImplementation(() => pause(0).then(pending));

    await mount(pending());
    await pause(100);

    expect(mocks.resetLoginEmail.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('leads back to the number when the login itself has expired while the reset was waited for', async() => {
    mocks.resetLoginEmail.mockRejectedValue({type: 'PHONE_CODE_EXPIRED', code: 400});

    await mount(pending());
    await pause(2_500);

    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({name: 'signIn', payload: {phone_number: SENT_CODE_PHONE}});
  }, 10_000);

  it('still asks for the reset once the date has passed', async() => {
    mocks.resetLoginEmail.mockResolvedValue(sentCode(SMS, 'hash-2'));

    await mount(pending());
    await pause(2_500);

    expect(mocks.resetLoginEmail).toHaveBeenCalledTimes(1);
  }, 10_000);
});
