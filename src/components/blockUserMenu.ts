import blockUserWithConfirmation, {unblockUser} from '@components/blockUser';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import toastError from '@components/toastError';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import type {AppManagers} from '@lib/managers';
import {useIsFrozen} from '@stores/appState';

export async function toggleBotBlocked(peerId: PeerId, blocked: boolean, managers: AppManagers) {
  const session = getManagersSession(managers);
  if(isSessionLeaving(session)) return;
  try {
    if(useIsFrozen() && (blocked || !await managers.appMessagesManager.canSendToPeer(peerId))) {
      const {default: showFrozenPopup} = await import('@components/popups/frozen');
      if(!isSessionLeaving(session)) showFrozenPopup();
    } else if(blocked) {
      await managers.appUsersManager.toggleBlock(peerId, true);
    } else {
      await managers.appMessagesManager.startBot(peerId.toUserId());
    }
  } catch(err) {
    toastError(err as ApiError, 'toggle bot error', managers);
  }
}

export default function blockUserMenu(
  getPeerId: () => PeerId | undefined,
  verify: (blocked: boolean, bot: boolean) => Promise<boolean>,
  getManagers: () => AppManagers | undefined
): ButtonMenuItemOptionsVerifiable[] {
  return ([
    {text: 'BlockUser', blocked: false, bot: false},
    {text: 'lng_profile_block_bot', blocked: false, bot: true},
    {text: 'Unblock', blocked: true, bot: false},
    {text: 'BotRestart', blocked: true, bot: true}
  ] as const).map(({text, blocked, bot}) => ({
    icon: blocked ? 'lockoff' : 'lock',
    text,
    verify: () => verify(blocked, bot),
    onClick: () => {
      const peerId = getPeerId();
      if(!peerId) return;
      if(bot) {
        const managers = getManagers();
        if(managers) return toggleBotBlocked(peerId, !blocked, managers);
        return;
      }
      return blocked ? unblockUser(peerId) : blockUserWithConfirmation({peerId});
    }
  }));
}
