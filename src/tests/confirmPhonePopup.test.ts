// @vitest-environment ./src/tests/domEnv.ts
import {beforeEach, expect, test, vi} from 'vitest';
import apiError from '@/tests/helpers/apiError';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import type {PopupPeerOptions} from '@components/popups/peer';

const mocks = vi.hoisted(() => ({showPeerPopup: vi.fn(), confirmPhone: vi.fn()}));

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/popups/peer', () => ({default: mocks.showPeerPopup}));

beforeEach(() => {
  stubBrowserGlobals();
  vi.clearAllMocks();
});

async function open() {
  const {default: showConfirmPhonePopup} = await import('@components/popups/confirmPhone');
  showConfirmPhonePopup({managers: {appAccountManager: {confirmPhone: mocks.confirmPhone}} as any, phone: '12025550123', phoneCodeHash: 'h'});
  const options = mocks.showPeerPopup.mock.calls[0][1] as PopupPeerOptions;
  options.inputField!.value = '12345';
  return {inputField: options.inputField!, send: () => (options.buttons![0].callback as any)()};
}

test('the right code cancels the deletion and says so', async() => {
  const {send} = await open();
  mocks.confirmPhone.mockResolvedValue(true);

  expect(await send()).not.toBe(false);
  expect(mocks.confirmPhone).toHaveBeenCalledWith('h', '12345');
  expect(mocks.showPeerPopup).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({descriptionLangKey: 'ConfirmPhone.Success'}));
});

test('a wrong code leaves the popup open with an error', async() => {
  const {send, inputField} = await open();
  mocks.confirmPhone.mockRejectedValue(apiError('PHONE_CODE_INVALID'));

  expect(await send()).toBe(false);
  expect(inputField.input.classList.contains('error')).toBe(true);
  expect(mocks.showPeerPopup).toHaveBeenCalledTimes(1);
});
