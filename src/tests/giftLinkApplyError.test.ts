import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({
  toastNew: vi.fn(),
  applyGiftCode: vi.fn()
}));

vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: unknown) => managers, getSessionOf: (): undefined => undefined}));
vi.mock('@lib/rootScope', () => ({
  default: {managers: {appPaymentsManager: {applyGiftCode: mocks.applyGiftCode}}, addEventListener: vi.fn(), removeEventListener: vi.fn()}
}));

import {setAccountSwitchingTo} from '@lib/accounts/getCurrentAccount';

let applyGiftCode: typeof import('@components/popups/giftLink')['applyGiftCode'];
beforeAll(async() => {
  stubBrowserGlobals();
  applyGiftCode = (await import('@components/popups/giftLink')).applyGiftCode;
}, 60_000);

describe('applyGiftCode', () => {
  beforeEach(() => {
    mocks.toastNew.mockClear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => setAccountSwitchingTo(undefined as any));

  it('tells the person when the code is refused', async() => {
    mocks.applyGiftCode.mockRejectedValue({type: 'GIFTCODE_USED'});
    const button = document.createElement('button');
    const hide = vi.fn();

    await applyGiftCode('slug', button, hide);

    expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'});
    expect((button as HTMLButtonElement).disabled).toBe(false);
  });

  it('says nothing once the tab is on its way to another account', async() => {
    let refuse: (err: unknown) => void;
    mocks.applyGiftCode.mockReturnValue(new Promise((_, reject) => refuse = reject));
    const button = document.createElement('button');

    const applying = applyGiftCode('slug', button, vi.fn());
    setAccountSwitchingTo(2);
    refuse({type: 'GIFTCODE_USED'});
    await applying;

    expect(mocks.toastNew).not.toHaveBeenCalled();
    expect(button.disabled).toBe(false);
  });
});
