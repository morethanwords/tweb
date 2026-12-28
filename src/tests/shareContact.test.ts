import '@helpers/peerIdPolyfill';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import rootScope from '@lib/rootScope';
import shareContact from '@components/shareContact';

const picker = vi.hoisted(() => vi.fn());
vi.mock('@components/popups/pickUser', () => ({showSharingPickerPopup: picker}));
vi.mock('@components/confirmationPopup', () => ({default: async() => {}}));
vi.mock('@components/peerTitle', () => ({default: class {}}));
vi.mock('@components/chat/paidMessagesInterceptor', () => ({
  PAYMENT_REJECTED: 'rejected',
  default: {prepareStarsForPayment: async() => {}}
}));
vi.mock('@lib/accounts/bindManagersToAccount', () => ({bindManagersToSession: (managers: unknown) => managers}));

test('a contact shared to a person in the direct messages of a channel opens that conversation', async() => {
  const setInnerPeer = vi.fn();
  const sendContact = vi.fn();
  registerHotReloadGuard({appImManager: {setInnerPeer}} as any);
  rootScope.managers = {appMessagesManager: {sendContact}} as any;
  const chosen = {peerId: (5 as ChatId).toPeerId(true), monoforumThreadId: (9 as UserId).toPeerId(false)};

  shareContact((7 as UserId).toPeerId(false));
  await picker.mock.lastCall![0].onSelect([chosen]);

  expect(sendContact).toHaveBeenCalledWith(expect.objectContaining(chosen));
  expect(setInnerPeer).toHaveBeenCalledWith(expect.objectContaining(chosen));
});
