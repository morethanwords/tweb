import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import type {AppManagers} from '@lib/managers';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {oneHourInSeconds as HOUR} from '@lib/constants';

const mocks = vi.hoisted(() => ({tooltip: vi.fn()}));
vi.mock('@components/tooltip', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/tooltip')>(),
  default: mocks.tooltip
}));

/**
 * Whether the composer holds a message back in the group `chat`: by default one whose next send date is far off and
 * with a message of one's own on its way
 */
function setup(chat: Record<string, unknown>, chatFull: object = {slowmode_next_send_date: 1e12}, hasOutgoingMessage = true) {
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
    emoticonsDropdown: {setIgnoreMouseOut: vi.fn()} as any
  });
}

test('slow mode does not hold back the creator or an admin', async() => {
  expect(await setup({pFlags: {slowmode_enabled: true, creator: true}})).toBe(false);
  expect(await setup({pFlags: {slowmode_enabled: true}, admin_rights: {_: 'chatAdminRights', pFlags: {}}})).toBe(false);
});

test('slow mode still holds back a member', async() => {
  expect(await setup({pFlags: {slowmode_enabled: true}})).toBe(true);
});

// * the next send date is the server's: a message is held back until the server's clock reaches it, whatever this
// * device's clock says
describe('slow mode by the server\'s clock', () => {
  const SLOWMODE_SECONDS = 30;
  /** a member's message, none of their own on its way, the next one allowed at `nextSendDate` */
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
