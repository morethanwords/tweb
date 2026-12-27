// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import PasscodeLockScreen from '@components/passcodeLock/passcodeLockScreen';

const mocks = vi.hoisted(() => ({
  checked: [] as {passcode: string, answer: (isRight: boolean) => void}[],
  unlockedWith: [] as string[],
  type: undefined as unknown as (value: string) => void
}));

vi.mock('@lib/passcode/actions', () => ({
  usePasscodeActions: () => ({
    isMyPasscode: (passcode: string) => new Promise<boolean>((answer) => mocks.checked.push({passcode, answer})),
    unlockWithPasscode: async(passcode: string) => void mocks.unlockedWith.push(passcode)
  })
}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useLockScreenHotReloadGuard: () => ({
    PasswordInputField: class {},
    InputFieldTsx: (props: any) => {
      const input = document.createElement('input');
      props.instanceRef({input});
      mocks.type = props.onRawInput;
      return input;
    },
    apiManagerProxy: {}
  })
}));
vi.mock('@lib/commonStateStorage', () => ({default: {get: async() => ({passcode: {}}), setSettings: async() => {}}}));
vi.mock('@lib/accounts/accountController', () => ({default: {getUnencryptedTotalAccounts: async() => 1}}));
vi.mock('@lib/langPack', () => ({default: {format: (key: string) => key}, i18n: (key: string) => key}));
vi.mock('@components/ripple', () => ({default: () => {}}));
vi.mock('@helpers/dom/focusTrap', () => ({default: () => ({activate: () => {}, deactivate: () => {}})}));
vi.mock('@components/passcodeLock/background', () => ({default: (): any => null}));
vi.mock('@components/passcodeLock/passwordMonkeyTsx', () => ({default: (): any => null}));
vi.mock('@components/passcodeLock/simplePopup', () => ({default: (): any => null}));

test('opens the storage with the passcode that was checked, not with what the field holds by then', async() => {
  const onUnlock = vi.fn();
  const root = document.createElement('div');
  document.body.append(root);
  const dispose = render(() => <PasscodeLockScreen onUnlock={onUnlock} />, root);

  mocks.type('1234');
  root.querySelector('form')!.dispatchEvent(new Event('submit', {cancelable: true}));
  await vi.waitFor(() => expect(mocks.checked.length).toBe(1));

  mocks.type('12345');
  mocks.checked[0].answer(true);
  await vi.waitFor(() => expect(onUnlock).toHaveBeenCalledOnce());

  expect(mocks.checked[0].passcode).toBe('1234');
  expect(mocks.unlockedWith).toEqual(['1234']);
  dispose();
});
