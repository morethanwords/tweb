import type {ExportedChatInvite} from '@layer';

export default function findPermanentInvite(invites: ExportedChatInvite[]) {
  return (invites as ExportedChatInvite.chatInviteExported[]).find(({pFlags}) => pFlags.permanent && !pFlags.revoked);
}
