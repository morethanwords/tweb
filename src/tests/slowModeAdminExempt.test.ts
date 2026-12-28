// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import type {AppManagers} from '@lib/managers';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {oneHourInSeconds as HOUR} from '@lib/constants';

const mocks = vi.hoisted(() => ({tooltip: vi.fn()}));
vi.mock('@components/tooltip', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/tooltip')>(),
  default: mocks.tooltip
}));

function setup(chat: Record<string, unknown>, chatFull: object = {slowmode_next_send_date: 1e12}, hasOutgoingMessage = true, params: {scheduled?: boolean, sendingFew?: boolean, textOverflow?: boolean} = {}) {
  const managers = {
    appChatsManager: {getChat: vi.fn(async() => chat), isRestrictionLiftedByBoosts: vi.fn(async() => false)},
    appMessagesManager: {hasOutgoingMessage: vi.fn(async() => hasOutgoingMessage)},
    appProfileManager: {getChatFull: vi.fn(async() => chatFull)}
  };
  const element = document.createElement('div');
  document.body.append(element);
  return ChatInput.showSlowModeTooltipIfNeeded({
    peerId: (-5) as PeerId,
    managers: managers as unknown as AppManagers,
    element,
    emoticonsDropdown: {setIgnoreMouseOut: vi.fn()} as any,
    ...params
  });
}

test('slow mode does not hold back the creator or an admin', async() => {
  expect(await setup({pFlags: {slowmode_enabled: true, creator: true}})).toBe(false);
  expect(await setup({pFlags: {slowmode_enabled: true}, admin_rights: {_: 'chatAdminRights', pFlags: {}}})).toBe(false);
});

test('slow mode still holds back a member', async() => {
  expect(await setup({pFlags: {slowmode_enabled: true}})).toBe(true);
});

describe('slow mode by the server\'s clock', () => {
  const SLOWMODE_SECONDS = 30;
  const holdsBack = (nextSendDate: number) => setup(
    {pFlags: {slowmode_enabled: true}},
    {_: 'channelFull', slowmode_seconds: SLOWMODE_SECONDS, slowmode_next_send_date: nextSendDate},
    false
  );

  afterEach(restoreDeviceClock);

  test('holds a message back until the server\'s clock reaches the next send date, with the device\'s an hour ahead', async() => {
    skewDeviceClock(HOUR);
    expect(await holdsBack(SERVER_NOW + SLOWMODE_SECONDS)).toBe(true);
  });

  test('lets it go once the server\'s clock is past it, with the device\'s an hour behind', async() => {
    skewDeviceClock(-HOUR);
    expect(await holdsBack(SERVER_NOW - SLOWMODE_SECONDS)).toBe(false);
  });
});

describe('a scheduled message in slow mode', () => {
  const schedule = (params = {}) => setup({pFlags: {slowmode_enabled: true}}, undefined, true, {scheduled: true, ...params});

  test('does not wait for the countdown, nor for a message on its way', async() => {
    expect(await schedule()).toBe(false);
  });

  test('is still one message at a time', async() => {
    expect(await schedule({sendingFew: true})).toBe(true);
    expect(await schedule({textOverflow: true})).toBe(true);
  });

  test('is what the scheduled messages\' own field sends', () => {
    const scheduledOf = (type: ChatType, scheduleDate?: number) => ChatInput.prototype.getDefaultParamsForSlowModeTooltip.call({
      chat: {type, peerId: -5},
      scheduleDate
    } as unknown as ChatInput).scheduled;
    expect(scheduledOf(ChatType.Scheduled)).toBe(true);
    expect(scheduledOf(ChatType.Chat, SERVER_NOW)).toBe(true);
    expect(scheduledOf(ChatType.Chat)).toBe(false);
  });
});
