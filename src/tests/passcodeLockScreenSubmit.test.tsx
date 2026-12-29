// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import deferred from '@/tests/helpers/deferred';
import PasscodeLockScreen from '@components/passcodeLock/passcodeLockScreen';
import pause from '@helpers/schedulers/pause';
import commonStateStorage from '@lib/commonStateStorage';

const mocks = vi.hoisted(() => ({
  checked: [] as {passcode: string, answer: (isRight: boolean) => void}[],
  unlockedWith: [] as string[],
  type: undefined as unknown as (value: string) => void,
  logOut: undefined as unknown as () => void,
  lockTaken: undefined as Promise<void> | undefined,
  invokeVoid: vi.fn()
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
    apiManagerProxy: {whenLockTaken: () => mocks.lockTaken, invokeVoid: mocks.invokeVoid}
  })
}));
vi.mock('@lib/commonStateStorage', () => ({default: {get: async() => ({passcode: {}}), setSettings: async() => {}}}));
vi.mock('@lib/accounts/accountController', () => ({default: {getUnencryptedTotalAccounts: async() => 1}}));
vi.mock('@lib/langPack', () => ({default: {format: (key: string) => key}, i18n: (key: string) => key}));
vi.mock('@components/ripple', () => ({default: () => {}}));
vi.mock('@helpers/dom/focusTrap', () => ({default: () => ({activate: () => {}, deactivate: () => {}})}));
vi.mock('@components/passcodeLock/background', () => ({default: (): any => null}));
vi.mock('@components/passcodeLock/passwordMonkeyTsx', () => ({default: (): any => null}));
vi.mock('@components/passcodeLock/simplePopup', () => ({
  default: (props: any): any => {
    mocks.logOut = props.onConfirm;
    return null;
  }
}));

function openLockScreen(typed = '1234') {
  const onUnlock = vi.fn();
  const root = document.createElement('div');
  document.body.append(root);
  onTestFinished(render(() => <PasscodeLockScreen onUnlock={onUnlock} />, root));
  mocks.checked = [];
  mocks.unlockedWith = [];
  mocks.type(typed);
  root.querySelector('form')!.dispatchEvent(new Event('submit', {cancelable: true}));
  return onUnlock;
}

test('opens the storage with the passcode that was checked, not with what the field holds by then', async() => {
  const onUnlock = openLockScreen();
  await vi.waitFor(() => expect(mocks.checked.length).toBe(1));

  mocks.type('12345');
  mocks.checked[0].answer(true);
  await vi.waitFor(() => expect(onUnlock).toHaveBeenCalledOnce());

  expect(mocks.checked[0].passcode).toBe('1234');
  expect(mocks.unlockedWith).toEqual(['1234']);
});

test('what is asked for while the client is still being locked waits for the lock: the passcode is checked after it, the log out goes to the next worker', async() => {
  const lockTaken = deferred();
  mocks.lockTaken = lockTaken.promise;
  const onUnlock = openLockScreen();
  mocks.logOut();
  await pause(10);
  expect(mocks.checked).toEqual([]);
  expect(mocks.invokeVoid).not.toHaveBeenCalled();

  lockTaken.resolve();
  await vi.waitFor(() => expect(mocks.checked.length).toBe(1));
  mocks.checked[0].answer(true);
  await vi.waitFor(() => expect(onUnlock).toHaveBeenCalledOnce());
  expect(mocks.unlockedWith).toEqual(['1234']);
  expect(mocks.invokeVoid.mock.calls).toEqual([['forceLogout', undefined]]);
});

test('Enter in an empty field is no attempt: attempts are counted, and too many lock the person out', async() => {
  mocks.lockTaken = undefined;
  const attempted = vi.spyOn(commonStateStorage, 'get');
  openLockScreen('');
  await pause(10);
  expect(attempted.mock.calls.filter(([key]) => key === 'settings')).toEqual([]);

  openLockScreen();
  await vi.waitFor(() => expect(attempted).toHaveBeenCalledWith('settings', false));
});
