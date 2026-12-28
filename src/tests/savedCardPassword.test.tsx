// @vitest-environment ./src/tests/domEnv.ts
import {popupElement} from '@/tests/mocks/popupElement';
import {beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

// * the server takes a pair of SRP parameters once: any check made with a spent one is refused with SRP_ID_INVALID, the
// * right password's too (tdesktop: PasscodeBox::handleSrpIdInvalid)
const mocks = vi.hoisted(() => ({
  input: undefined as any,
  toastNew: vi.fn(),
  spent: new Set<number>(),
  nextSrpId: 1
}));

vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@components/section', () => ({default: (): null => null}));
vi.mock('@components/inputField', () => ({InputState: {Neutral: 0, Error: 4}}));
vi.mock('@components/passwordInputField', () => ({
  default: class {
    public input = document.createElement('input');
    public container = this.input;
    public value = '';
    public setError = vi.fn();
    public setState = vi.fn();
    constructor() {
      mocks.input = this;
    }
  }
}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: unknown) => managers}));

const getState = async() => ({_: 'account.password', srp_id: ++mocks.nextSrpId, pFlags: {}});
vi.mock('@lib/rootScope', () => ({
  default: {managers: {passwordManager: {
    getState: () => getState(),
    getInputCheckPassword: async(password: string, state: any) => ({password, srp_id: state.srp_id}),
    getTmpPassword: async({password, srp_id}: any) => {
      if(password === 'many') throw {type: 'FLOOD_WAIT_300'};
      if(mocks.spent.has(srp_id)) throw {type: 'SRP_ID_INVALID'};
      mocks.spent.add(srp_id);
      if(password !== 'right') throw {type: 'PASSWORD_HASH_INVALID'};
      return {_: 'account.tmpPassword', valid_until: 1};
    }
  }}}
}));

let showPaymentCardConfirmationPopup: typeof import('@components/popups/paymentCardConfirmation').default;
beforeAll(async() => {
  stubBrowserGlobals();
  showPaymentCardConfirmationPopup = (await import('@components/popups/paymentCardConfirmation')).default;
}, 60_000);

describe('paying with a saved card', () => {
  beforeEach(() => {
    mocks.toastNew.mockClear();
    mocks.spent.clear();
    mocks.nextSrpId = 1;
  });

  const open = () => {
    const onFinish = vi.fn();
    showPaymentCardConfirmationPopup({card: 'Visa *4242', passwordState: {_: 'account.password', srp_id: 1, pFlags: {}} as any, onFinish});
    const pay = (password: string) => {
      mocks.input.value = password;
      return popupElement.footerButton.callback();
    };
    return {onFinish, pay};
  };

  it('takes the right password after a wrong one', async() => {
    const {onFinish, pay} = open();

    await expect(pay('wrong')).rejects.toMatchObject({type: 'PASSWORD_HASH_INVALID'});
    expect(mocks.input.setError).toHaveBeenLastCalledWith('PASSWORD_HASH_INVALID');
    await pay('right');

    expect(onFinish).toHaveBeenCalledOnce();
    expect(mocks.toastNew).not.toHaveBeenCalled();
  });

  it('tries again with the password Pay was pressed with, not the one typed since', async() => {
    const {onFinish, pay} = open();
    mocks.spent.add(1);

    const paying = pay('wrong');
    mocks.input.value = 'right';

    await expect(paying).rejects.toMatchObject({type: 'PASSWORD_HASH_INVALID'});
    expect(onFinish).not.toHaveBeenCalled();
  });

  it('names a wait after too many tries, and pays nothing', async() => {
    const {onFinish, pay} = open();

    await expect(pay('many')).rejects.toBeTruthy();

    expect(mocks.input.setError).toHaveBeenLastCalledWith('PasscodeLock.TooManyAttempts');
    expect(onFinish).not.toHaveBeenCalled();
  });
});
