// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import apiManagerProxy from '@lib/apiManagerProxy';
import PopupElement from '@components/popups/indexTsx';
import {handleMissingInvitees} from '@components/addChatUsers';
import {applyLocalLangPack} from '@/tests/helpers/localLangPack';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
vi.mock('@components/chat/giveaway', () => ({DelimiterWithText: () => document.createElement('hr')}));
vi.mock('@components/popups/addBotToChat', () => ({openBotAdminEditor: vi.fn()}));

afterEach(() => PopupElement.POPUPS.slice().forEach((popup) => popup.destroy()));

test('the link offer opens with only reachable invitees checked and lets the creator skip', async() => {
  applyLocalLangPack();
  const managers = {
    appChatsManager: {hasRights: async() => true},
    appProfileManager: {getChatInviteLink: async() => 'https://t.me/+example'},
    appUsersManager: {
      getUser: async() => undefined,
      getRequirementToContact: async(id: UserId) => id === 43 ? {_: 'requirementToContactPremium'} : undefined
    },
    appPeersManager: {getStarsAmount: async() => 0}
  } as any;
  Object.assign(apiManagerProxy, {isMonoforum: () => false});
  registerHotReloadGuard({appDialogsManager: {
    createChatList: () => document.createElement('ul'),
    addDialogNew: ({peerId, container}: {peerId: PeerId, container: HTMLElement}) => {
      const row = document.createElement('li');
      row.className = 'row';
      row.dataset.peerId = '' + peerId;
      container.append(row);
      return {dom: {containerEl: row, lastMessageSpan: document.createElement('span')}};
    }
  } as any});

  await handleMissingInvitees(123 as ChatId, [
    {_: 'missingInvitee', pFlags: {}, user_id: 42},
    {_: 'missingInvitee', pFlags: {premium_required_for_pm: true}, user_id: 43}
  ], managers);

  await vi.waitFor(() => expect(document.querySelector('.popup-forward.active .selector')).not.toBeNull());
  const popup = document.querySelector('.popup-forward.active')!;
  const button = popup.querySelector('.popup-footer-button')!;
  const rows = [...popup.querySelectorAll<HTMLElement>('.row[data-peer-id]')];
  expect(rows.map((row) => row.querySelector('input')!.checked)).toEqual([true, false]);
  expect(button.textContent).toBe('Send Invite Link');
  simulateClickEvent(rows[0]);
  await vi.waitFor(() => expect(button.textContent).toBe('Skip'));
});
