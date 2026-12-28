import type {Chat, ChatAdminRights} from '@layer';

/** The right given to the user as an admin: `hasRights` also says yes to what the group lets every member do */
export default function hasOwnAdminRight(chat: Chat, right: keyof ChatAdminRights['pFlags']) {
  const {pFlags, admin_rights: adminRights} = chat as Chat.channel;
  return !!(pFlags.creator || adminRights?.pFlags[right]);
}
