// @vitest-environment ./src/tests/domEnv.ts
import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';
import pressKey from '@/tests/helpers/pressKey';

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  pushToState: vi.fn(),
  navigate: vi.fn(),
  toIm: vi.fn(),
  toast: vi.fn(),
  toastNew: vi.fn()
}));

// * the card's imports reach the proxy, which would start the crypto worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

// * jsdom has `ontouchstart` but no `isContentEditable`: the last name would not be focused, as from a field without focus
vi.mock('@environment/touchSupport', () => ({default: false}));

vi.mock('@components/avatarEdit', () => ({
  default: class {
    public container = document.createElement('div');
    public clear() {}
  }
}));

vi.mock('@components/toast', () => ({toast: mocks.toast, toastNew: mocks.toastNew}));

vi.mock('@/pages/authFlow', () => ({
  useAuthFlow: () => ({
    managers: {
      appAccountManager: {signUp: mocks.signUp},
      appStateManager: {pushToState: mocks.pushToState}
    },
    navigate: mocks.navigate,
    toIm: mocks.toIm,
    isLeaving: () => false
  })
}));

let SignUpCard: typeof import('@/pages/cards/SignUpCard').default;

beforeAll(async() => {
  stubBrowserGlobals();
  SignUpCard = (await import('@/pages/cards/SignUpCard')).default;
}, 60_000);

let dispose: (() => void) | undefined;

afterEach(() => {
  dispose?.();
  dispose = undefined;
  document.body.replaceChildren();
  vi.clearAllMocks();
});

const flush = async() => {
  for(let i = 0; i < 3; ++i) {
    await pause(0);
  }
};

async function mountAndSubmit() {
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => (
    <SignUpCard spec={{name: 'signUp', payload: {phone_number: '+10000000000', phone_code_hash: 'hash'}}} />
  ), container);
  await flush();

  const [firstName] = container.querySelectorAll<HTMLElement>('.input-field-input');
  firstName.textContent = 'Name';
  container.querySelector<HTMLButtonElement>('button.btn-primary')!.click();
  await flush();
  return container;
}

describe('sign-up card', () => {
  it('opens with the keyboard in the first name', async() => {
    const container = document.createElement('div');
    document.body.append(container);
    dispose = render(() => (
      <SignUpCard spec={{name: 'signUp', payload: {phone_number: '+10000000000', phone_code_hash: 'hash'}}} />
    ), container);
    const focus = vi.spyOn(container.querySelector<HTMLElement>('.input-field-input')!, 'focus');

    await vi.waitFor(() => expect(focus).toHaveBeenCalledOnce());
  });

  it.each(['PHONE_CODE_EXPIRED', 'PHONE_CODE_INVALID', 'PHONE_CODE_EMPTY'])(
    'asks for the number again once the code it signs up with is dead (%s)',
    async(type) => {
      mocks.signUp.mockRejectedValue({type, code: 400});

      await mountAndSubmit();

      expect(mocks.signUp).toHaveBeenCalled();
      expect(mocks.navigate).toHaveBeenCalledWith({name: 'signIn', payload: {phone_number: '+10000000000'}});
      expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'PHONE_CODE_EXPIRED'});
    }
  );

  it.each([
    ['PHONE_NUMBER_BANNED', 'Login.PhoneNumberBanned'],
    ['PHONE_NUMBER_INVALID', 'Login.PhoneLabelInvalid'],
    ['PHONE_NUMBER_OCCUPIED', 'Error.AnError']
  ])('leads back to the number, with the reason, when it is the number that cannot be signed up (%s)', async(type, key) => {
    mocks.signUp.mockRejectedValue({type, code: 400});

    await mountAndSubmit();

    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({name: 'signIn', payload: {phone_number: '+10000000000'}});
    expect(mocks.toast.mock.calls[0][0].textContent).toBe(key);
  });

  it('says nothing of a dead code once the card has gone (the sign-in over the app closed)', async() => {
    const answer = deferred<never>();
    mocks.signUp.mockReturnValue(answer.promise);

    await mountAndSubmit();
    dispose!();
    dispose = undefined;
    answer.reject({type: 'PHONE_CODE_EXPIRED', code: 400});
    await flush();

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('goes from the first name to the last on Enter, and signs up from there', async() => {
    mocks.signUp.mockRejectedValue({type: 'FIRSTNAME_INVALID', code: 400});
    const container = await mountAndSubmit();
    mocks.signUp.mockClear();

    const [firstName, lastName] = container.querySelectorAll<HTMLElement>('.input-field-input');
    const focus = vi.spyOn(lastName, 'focus');

    pressKey(firstName, 'Enter');
    await flush();
    expect(focus).toHaveBeenCalledOnce();
    expect(mocks.signUp).not.toHaveBeenCalled();

    // the same press, held
    pressKey(lastName, 'Enter', {repeat: true});
    await flush();
    expect(mocks.signUp).not.toHaveBeenCalled();

    // the key that confirms a word of an input method
    pressKey(lastName, 'Enter', {isComposing: true});
    await flush();
    expect(mocks.signUp).not.toHaveBeenCalled();

    mocks.signUp.mockReturnValue(deferred<never>().promise);
    pressKey(lastName, 'Enter');
    pressKey(lastName, 'Enter');
    await flush();
    expect(mocks.signUp).toHaveBeenCalledOnce();
  });

  it.each([
    ['PHONE_NUMBER_FLOOD', 'Login.PhoneNumberFlood'],
    ['FIRSTNAME_INVALID', 'InvalidFirstName'],
    ['LASTNAME_INVALID', 'InvalidLastName']
  ])('says a refusal in words, never as the code of the server (%s)', async(type, key) => {
    mocks.signUp.mockRejectedValue({type, code: 400});

    const container = await mountAndSubmit();

    // the language pack is not loaded here: a text is its key
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(key);
    expect(container.querySelector('button.btn-primary')!.textContent).toBe('StartMessaging');
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
