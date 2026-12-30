// @vitest-environment ./src/tests/domEnv.ts
import {expect, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  flushHistory: vi.fn(async() => {}),
  toggleBlock: vi.fn(async() => {}),
  reportSpam: vi.fn(async() => {}),
  isBot: vi.fn(async() => false),
  confirm: vi.fn()
}));

vi.mock('@lib/rootScope', () => ({
  default: {
    managers: {
      appMessagesManager: {flushHistory: mocks.flushHistory, reportSpam: mocks.reportSpam},
      appUsersManager: {toggleBlock: mocks.toggleBlock},
      appPeersManager: {isBot: mocks.isBot}
    }
  }
}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: <T>(managers: T) => managers}));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
vi.mock('@components/peerTitle', () => ({
  default: class {
    public element = document.createElement('span');
  }
}));
// * confirmed with the checkboxes as they come
vi.mock('@components/confirmationPopup', () => ({
  default: async(options: {checkboxes: {checked?: boolean}[]}) => {
    mocks.confirm(options);
    return options.checkboxes.map(({checked}) => !!checked);
  }
}));

import blockUserWithConfirmation from '@components/blockUser';

test('blocking with "Delete this chat" leaves the other person their copy', async() => {
  const peerId = (20 as UserId).toPeerId(false);
  await blockUserWithConfirmation({peerId, showDelete: true});
  expect(mocks.toggleBlock).toHaveBeenCalledWith(peerId, true);
  expect(mocks.flushHistory).toHaveBeenCalledTimes(1);
  const [options] = mocks.flushHistory.mock.lastCall as unknown as [{peerId: PeerId, revoke?: boolean}];
  expect(options.peerId).toBe(peerId);
  expect(options.revoke).toBeFalsy();
});

test.each([
  ['a person', false, 'BlockUser'],
  ['a bot', true, 'BotStop']
])('the confirmation names %s', async(_, isBot, langKey) => {
  mocks.isBot.mockResolvedValueOnce(isBot);
  await blockUserWithConfirmation({peerId: (20 as UserId).toPeerId(false)});
  expect(mocks.confirm).toHaveBeenLastCalledWith(expect.objectContaining({titleLangKey: langKey, button: {langKey, isDanger: true}}));
});
