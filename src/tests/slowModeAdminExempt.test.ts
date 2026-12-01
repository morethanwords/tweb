import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import type {AppManagers} from '@lib/managers';

const mocks = vi.hoisted(() => ({tooltip: vi.fn()}));
vi.mock('@components/tooltip', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/tooltip')>(),
  default: mocks.tooltip
}));

function setup(chat: Record<string, unknown>) {
  const managers = {
    appChatsManager: {getChat: vi.fn(async() => chat), isRestrictionLiftedByBoosts: vi.fn(async() => false)},
    appMessagesManager: {hasOutgoingMessage: vi.fn(async() => true)},
    appProfileManager: {getChatFull: vi.fn(async() => ({slowmode_next_send_date: 1e12}))}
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
