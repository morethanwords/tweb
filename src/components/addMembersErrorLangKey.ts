import type {LangPackKey} from '@lib/langPack';

export default function getAddMembersErrorLangKey(err: ApiError, isBroadcast: boolean): LangPackKey {
  const type: string | undefined = err?.type;
  switch(type) {
    case 'USER_PRIVACY_RESTRICTED': return isBroadcast ? 'InviteToChannelError' : 'InviteToGroupError';
    case 'USER_BOT': return 'CantAddBotAsAdmin';
    case 'BOTS_TOO_MUCH': return isBroadcast ? 'ChannelUserCantBot' : 'GroupUserCantBot';
    case 'YOU_BLOCKED_USER': return 'YouBlockedUser';
    case 'CHAT_ADMIN_BAN_REQUIRED':
    case 'USER_KICKED': return 'AddUserErrorBlacklisted';
    case 'USER_NOT_MUTUAL_CONTACT': return isBroadcast ? 'ChannelUserLeftError' : 'GroupUserLeftError';
    case 'USERS_TOO_MUCH': return isBroadcast ? 'ChannelUserAddLimit' : 'GroupUserAddLimit';
    case 'USER_CHANNELS_TOO_MUCH': return 'OwnershipTransfer.Error.UserChats';
    case 'USER_RESTRICTED': return 'UserRestricted';
    case 'ADMINS_TOO_MUCH': return isBroadcast ? 'OwnershipTransfer.Error.AdminsChannel' : 'OwnershipTransfer.Error.AdminsGroup';
    default: return 'Error.AnError';
  }
}
