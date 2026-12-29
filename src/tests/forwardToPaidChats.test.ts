// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({
  balance: 1000,
  confirmationPopup: vi.fn(),
  showStarsPopup: vi.fn(),
  tooltip: vi.fn()
}));

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/confirmationPopup', () => ({default: mocks.confirmationPopup}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async({peerId}: {peerId: PeerId}) => {
  const element = document.createElement('span');
  element.textContent = `Chat ${peerId}`;
  return element;
}}));
vi.mock('@components/tooltip', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/tooltip')>(),
  default: mocks.tooltip
}));
vi.mock('@stores/stars', async(importOriginal) => ({
  ...await importOriginal<typeof import('@stores/stars')>(),
  default: () => () => mocks.balance,
  refreshStars: async() => {}
}));

import ChatInput from '@components/chat/input';
import emoticonsDropdown from '@components/emoticonsDropdown';
import {i18n} from '@lib/langPack';
import type {AppManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';

const SOURCE = (10 as UserId).toPeerId(false);
const FREE = (1 as UserId).toPeerId(false);
const ANN = (2 as UserId).toPeerId(false);
const BOB = (3 as UserId).toPeerId(false);
const GROUP = (100 as ChatId).toPeerId(true);
const PRICES: Record<PeerId, number> = {[ANN]: 10, [BOB]: 25, [GROUP]: 7};
const MIDS = [1, 2];

const forwardMessages = vi.fn(async(_options: any) => {});
const sendText = vi.fn();
let slowChat: PeerId | undefined;

beforeEach(() => {
  applyLocalLangPack();
  vi.clearAllMocks();
  mocks.balance = 1000;
  mocks.confirmationPopup.mockResolvedValue(undefined);
  slowChat = undefined;
  registerHotReloadGuard({showStarsPopup: mocks.showStarsPopup} as any);
  rootScope.managers = {
    apiManager: {getConfig: async() => ({message_length_max: 4096})},
    appPeersManager: {getStarsAmount: async(peerId: PeerId) => PRICES[peerId]},
    appChatsManager: {getChat: async(chatId: ChatId) => ({_: 'channel', pFlags: {slowmode_enabled: chatId.toPeerId(true) === slowChat}})},
    appMessagesManager: {forwardMessages, sendText}
  } as any;
});

const forward = (targets: {peerId: PeerId, threadId?: number}[]) => ChatInput.sendMessageWithForward({
  sendingParams: targets,
  text: {text: 'Look'},
  forwarding: {[SOURCE]: MIDS},
  slowModeParams: {peerId: targets[0].peerId, managers: rootScope.managers as unknown as AppManagers, element: document.createElement('button')}
});

const question = () => {
  const {descriptionLangKey, descriptionLangArgs} = mocks.confirmationPopup.mock.lastCall![0];
  return i18n(descriptionLangKey, descriptionLangArgs).textContent;
};

/** What the sends made let the server take */
const allowedStars = () => {
  const sum = (send: typeof sendText, count: number) => send.mock.calls.reduce((total, [{confirmedPaymentResult}]) => (
    total + (confirmedPaymentResult?.starsAmount ?? 0) * count
  ), 0);
  return sum(sendText, 1) + sum(forwardMessages, MIDS.length);
};

test.each([
  ['users', [FREE, ANN, BOB], 'You selected 2 users who charge Stars for messages. Would you like to pay 105 Stars to send 6 messages?', 105],
  ['chats', [ANN, GROUP], 'You selected 2 chats where you pay Stars for messages. Would you like to pay 51 Stars to send 6 messages?', 51]
])('one question names the whole sum for several paid %s, and exactly that is paid', async(_, peerIds, text, stars) => {
  mocks.balance = stars;
  expect(await forward(peerIds.map((peerId) => ({peerId})))).toBeTruthy();

  expect(mocks.confirmationPopup).toHaveBeenCalledOnce();
  expect(question()).toBe(text);
  expect(forwardMessages.mock.calls.map(([{peerId}]) => peerId)).toEqual(peerIds);
  expect(sendText.mock.calls.map(([{peerId}]) => peerId)).toEqual(peerIds);
  expect(allowedStars()).toBe(stars);
});

test('two topics of one paid group are both paid for', async() => {
  await forward([{peerId: GROUP, threadId: 5}, {peerId: GROUP, threadId: 6}]);

  expect(mocks.confirmationPopup).toHaveBeenCalledOnce();
  expect(question()).toBe(`Chat ${GROUP} charges 7 Stars per incoming message. Would you like to pay 42 Stars to send 6 messages?`);
  expect(allowedStars()).toBe(42);
});

test.each([
  ['the price is turned down', () => mocks.confirmationPopup.mockRejectedValue(undefined)],
  ['the stars missing for all of them are not bought', () => {
    mocks.balance = 104;
    mocks.showStarsPopup.mockImplementationOnce(({onCancel}) => onCancel());
  }]
])('nobody gets anything when %s', async(_, refuse) => {
  refuse();
  expect(await forward([FREE, ANN, BOB].map((peerId) => ({peerId})))).toBe(false);
  expect(forwardMessages).not.toHaveBeenCalled();
  expect(sendText).not.toHaveBeenCalled();
});

test('stars missing for all of them are offered after the question, and everyone gets it once they are bought', async() => {
  mocks.balance = 104;
  mocks.showStarsPopup.mockImplementationOnce(({onTopup}) => {
    expect(mocks.confirmationPopup).toHaveBeenCalledOnce();
    onTopup(50);
  });
  expect(await forward([FREE, ANN, BOB].map((peerId) => ({peerId})))).toBeTruthy();

  expect(mocks.showStarsPopup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({itemPrice: 105}));
  expect(mocks.confirmationPopup).toHaveBeenCalledOnce();
  expect(forwardMessages).toHaveBeenCalledTimes(3);
  expect(allowedStars()).toBe(105);
});

test('a group in slow mode among the chosen is named before anything is asked or sent', async() => {
  slowChat = GROUP;
  emoticonsDropdown.setIgnoreMouseOut = vi.fn();
  expect(await forward([FREE, ANN, BOB, GROUP].map((peerId) => ({peerId})))).toBe(false);

  expect(mocks.tooltip.mock.lastCall![0].textElement.textContent).toBe(`Chat ${GROUP}`);
  expect(mocks.confirmationPopup).not.toHaveBeenCalled();
  expect(forwardMessages).not.toHaveBeenCalled();
  expect(sendText).not.toHaveBeenCalled();
});
