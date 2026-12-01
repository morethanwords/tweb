import {afterEach, beforeAll, describe, expect, it, vi} from 'vitest';
import {render} from 'solid-js/web';

import pause from '@helpers/schedulers/pause';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import deferred from '@/tests/helpers/deferred';

const mocks = vi.hoisted(() => ({
  signUp: vi.fn(),
  pushToState: vi.fn(),
  navigate: vi.fn(),
  toIm: vi.fn(),
  toastNew: vi.fn()
}));

// * the card's imports reach the proxy, which would start the crypto worker
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

vi.mock('@components/avatarEdit', () => ({
  default: class {
    public container = document.createElement('div');
  }
}));

vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));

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

let dispose: () => void;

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

/** Mounts the card, types a first name and presses its button */
async function mountAndSubmit() {
  const container = document.createElement('div');
  document.body.append(container);
  dispose = render(() => (
    <SignUpCard spec={{name: 'signUp', payload: {phone_number: '+10000000000', phone_code_hash: 'hash'}}} />
  ), container);
  await flush();

  const [firstName] = container.querySelectorAll<HTMLElement>('.input-field-input');
  firstName.textContent = 'Name';
  container.querySelector<HTMLButtonElement>('button.btn-primary').click();
  await flush();
  return container;
}

describe('sign-up card', () => {
  it.each(['PHONE_CODE_EXPIRED', 'PHONE_CODE_INVALID', 'PHONE_CODE_EMPTY'])(
    'asks for the number again once the code it signs up with is dead (%s)',
    async(type) => {
      mocks.signUp.mockRejectedValue({type, code: 400});

      await mountAndSubmit();

      expect(mocks.signUp).toHaveBeenCalled();
      expect(mocks.navigate).toHaveBeenCalledWith({name: 'signIn'});
      expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'PHONE_CODE_EXPIRED'});
    }
  );

  it('says nothing of a dead code once the card has gone (the sign-in over the app closed)', async() => {
    const answer = deferred<never>();
    mocks.signUp.mockReturnValue(answer.promise);

    await mountAndSubmit();
    dispose();
    dispose = undefined;
    answer.reject({type: 'PHONE_CODE_EXPIRED', code: 400});
    await flush();

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('stays for another try after a failure that leaves the code alive', async() => {
    mocks.signUp.mockRejectedValue({type: 'FIRSTNAME_INVALID', code: 400});

    await mountAndSubmit();

    expect(mocks.signUp).toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});
