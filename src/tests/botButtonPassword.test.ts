// @vitest-environment ./src/tests/domEnv.ts
const mocks = vi.hoisted(() => ({
  passwordPopup: vi.fn(),
  showPeerPopup: vi.fn(),
  toastError: vi.fn()
}));

vi.mock('@components/popups/password', () => ({passwordPopup: mocks.passwordPopup}));
vi.mock('@components/popups/passwordCheckError', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/popups/passwordCheckError')>(),
  default: mocks.showPeerPopup
}));
vi.mock('@components/popups/peer', () => ({default: vi.fn()}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@lib/langPack', () => ({i18n: (key: string) => key}));
vi.mock('@lib/solidjs/hotReloadGuardProvider', () => ({hotReloadGuard: {}}));

import pressWithPassword from '@components/popups/botButtonPassword';
import {AppInlineBotsManager} from '@appManagers/appInlineBotsManager';

const ANSWER = {_: 'messages.botCallbackAnswer'};
const PASSWORD = {_: 'inputCheckPasswordSRP'} as any;
const managers = {} as any;

afterEach(() => {
  vi.clearAllMocks();
});

const refusing = (type: string) => vi.fn((password: any) => password === PASSWORD ? Promise.resolve(ANSWER) : Promise.reject({type}));

test('the bot gets the press with the password once only the password is missing', async() => {
  const press = refusing('PASSWORD_HASH_INVALID');
  mocks.passwordPopup.mockImplementationOnce(({callback}: any) => callback(PASSWORD));

  expect(await pressWithPassword(press, managers)).toBe(ANSWER);
  expect(press.mock.calls).toEqual([[{_: 'inputCheckPasswordEmpty'}], [PASSWORD]]);
});

test.each(['PASSWORD_MISSING', 'PASSWORD_TOO_FRESH_5', 'SESSION_TOO_FRESH_5'])('%s is explained, with no password asked for', async(type) => {
  expect(await pressWithPassword(refusing(type), managers)).toBeUndefined();
  expect(mocks.showPeerPopup).toHaveBeenCalledWith({type}, 'BotButtonPassword.Check', managers);
  expect(mocks.passwordPopup).not.toHaveBeenCalled();
});

test('closing the password field is not an error', async() => {
  mocks.passwordPopup.mockRejectedValueOnce(undefined);
  expect(await pressWithPassword(refusing('PASSWORD_HASH_INVALID'), managers)).toBeUndefined();
  expect(mocks.toastError).not.toHaveBeenCalled();
});

test('closing the popup while the bot thinks loses nothing it answers', async() => {
  mocks.passwordPopup.mockImplementationOnce(({callback}: any) => {
    callback(PASSWORD);
    return Promise.reject(undefined);
  });
  expect(await pressWithPassword(refusing('PASSWORD_HASH_INVALID'), managers)).toBe(ANSWER);
});

test('a bot that does not answer is no error, as with any other button', async() => {
  mocks.passwordPopup.mockRejectedValueOnce({type: 'BOT_RESPONSE_TIMEOUT'});
  expect(await pressWithPassword(refusing('PASSWORD_HASH_INVALID'), managers)).toBeUndefined();
  expect(mocks.toastError).not.toHaveBeenCalled();
});

test('under an ephemeral message the first press goes, and only one with the password in it has nowhere to go', async() => {
  const getEphemeralCallbackAnswer = vi.fn(async() => ANSWER);
  const manager = Object.assign(Object.create(AppInlineBotsManager.prototype), {
    appMessagesManager: {getMessageByPeer: () => ({}), isEphemeralMessageId: () => true, getEphemeralCallbackAnswer}
  });
  expect(await manager.callbackButtonClick(5, 7, undefined, undefined, {_: 'inputCheckPasswordEmpty'})).toBe(ANSWER);
  expect(await manager.callbackButtonClick(5, 7, undefined, undefined, PASSWORD)).toBeUndefined();
  expect(getEphemeralCallbackAnswer).toHaveBeenCalledOnce();
});
