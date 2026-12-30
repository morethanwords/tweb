import {Chat, ChatAdminRights, ChatBannedRights, ChatFull} from '@layer';
import {ChatRights} from '@appManagers/appChatsManager';
import combineParticipantBannedRights from '@appManagers/utils/chats/combineParticipantBannedRights';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';

// * what a member sends: the rights a group's restrictions take away, and the member's boosts can give back
export const isSendRight = (action: ChatRights) => action === 'embed_links' || action.startsWith('send_');

export const hasEnoughBoosts = (full?: ChatFull.channelFull) =>
  !!full?.boosts_unrestrict && (full.boosts_applied || 0) >= full.boosts_unrestrict;

const NO_BANS: ChatBannedRights = {_: 'chatBannedRights', pFlags: {}, until_date: 0};

// * in a public group nobody pins or changes its info without an admin's right to, whatever its restrictions say (desktop's amRestricted)
function isTakenByPublicity(chat: Chat.chat | Chat.channel, action: ChatRights) {
  return (action === 'pin_messages' || action === 'change_info') &&
    (!!(chat as Chat.channel).pFlags.has_geo || !!getPeerActiveUsernames(chat).length);
}

// * an admin not given one of these rights still has it where the whole group does (tdlib's apply_restrictions,
// * desktop's amRestricted)
function isGrantedToEveryone(chat: Chat.chat | Chat.channel, action: ChatRights) {
  const defaultBans = chat.default_banned_rights;
  if(!defaultBans || (chat as Chat.channel).pFlags.broadcast || isTakenByPublicity(chat, action)) {
    return false;
  }

  switch(action) {
    case 'pin_messages':
    case 'change_info':
    case 'invite_users':
    case 'manage_topics':
      return !defaultBans.pFlags[action];
    default:
      return false;
  }
}

/**
 * Check the user's ability to do an action in chat
 * @param id
 * @param action creator can still send messages to left channel. so this function shows server rights. see canSendToPeer for local rights in messages manager.
 * @param rights do not provide this parameter when checking rights for self
 * @param isThread
 * @param defaultBansLifted the member's own boosts set the group's restrictions of what is sent aside — never the
 * member's own ban, nor anything else that says no (appChatsManager.isRestrictionLiftedByBoosts)
 * @returns
 */
export default function hasRights(
  chat: Exclude<Chat, Chat.chatEmpty>,
  action: ChatRights,
  rights?: ChatAdminRights | ChatBannedRights,
  isThread?: boolean,
  defaultBansLifted?: boolean
) {
  if(!chat) return false;

  if((chat as Chat.chat).pFlags.deactivated && action !== 'view_messages') {
    return false;
  }

  const isCheckingRightsForSelf = rights === undefined;
  if((chat as Chat.chat).pFlags.creator && isCheckingRightsForSelf) {
    return true;
  }

  if(chat._ === 'chatForbidden' ||
      chat._ === 'channelForbidden' ||
      chat._ === 'communityForbidden' ||
      (chat.pFlags.left && !(chat as Chat.channel).pFlags.megagroup)) {
    return false;
  }

  if(!rights) {
    const defaultBans = defaultBansLifted && isSendRight(action) ? NO_BANS : chat.default_banned_rights;
    const ownBans = (chat as Chat.channel).banned_rights;
    // * a member's own restrictions and the group's add up: one restricted in something else is still held by what
    // * the group forbids everyone (desktop's amRestricted, Android's canUserDoAction). What boosts lift is the
    // * group's part only
    rights = chat.admin_rights || (ownBans && defaultBans !== NO_BANS ?
      combineParticipantBannedRights(chat as Chat.channel, ownBans) :
      ownBans || defaultBans);

    if(!rights) {
      return false;
    }
  }

  let myFlags: Partial<{[flag in keyof ChatBannedRights['pFlags'] | keyof ChatAdminRights['pFlags']]: true}> = {};
  if(rights) {
    myFlags = rights.pFlags as any;
  }

  const isAdmin = rights._ === 'chatAdminRights';
  if(isCheckingRightsForSelf && chat._ !== 'community') {
    if(isAdmin && isGrantedToEveryone(chat, action)) {
      return true;
    }

    if(!isAdmin && isTakenByPublicity(chat, action)) {
      return false;
    }
  }

  switch(action) {
    case 'embed_links':
    case 'send_games':
    case 'send_gifs':
    case 'send_inline':
    case 'send_media':
    case 'send_messages':
    case 'send_polls':
    case 'send_stickers':
    case 'send_photos':
    case 'send_videos':
    case 'send_roundvideos':
    case 'send_audios':
    case 'send_voices':
    case 'send_docs':
    case 'send_plain': {
      if(!isAdmin && myFlags[action]) {
        return false;
      }

      if(chat._ === 'channel') {
        // * a broadcast group's admins have no right to post among theirs: being an admin is enough (Android, desktop)
        if(chat.pFlags.gigagroup ? !isAdmin : (!chat.pFlags.megagroup && !myFlags.post_messages)) {
          return false;
        }
      }

      break;
    }

    case 'delete_messages':
    case 'manage_call': {
      return !!myFlags[action];
    }

    case 'pin_messages': {
      // * a channel has no right of its own for it: who may edit its posts pins them (tdlib's can_pin_messages, desktop, Android)
      if((chat as Chat.channel).pFlags.broadcast) {
        return isAdmin && !!myFlags.edit_messages;
      }

      return isAdmin ? !!myFlags[action] : !myFlags[action];
    }

    case 'invite_links': {
      return isAdmin && !!myFlags['invite_users'];
    }

    case 'toggle_forum':
    case 'change_type':
    case 'delete_chat': {
      return false;
    }

    case 'change_info':
    case 'invite_users': {
      // a Community is administered like a channel: these are granted rights,
      // not member ones its default banned rights could take away
      if(chat._ === 'community') {
        return isAdmin && !!myFlags[action];
      }

      return isAdmin || (chat as Chat.channel).pFlags.broadcast ? !!myFlags[action] : !myFlags[action];
    }

    case 'delete_stories':
    case 'edit_stories':
    case 'post_stories':
    case 'add_admins':
    case 'anonymous':
    case 'post_messages':
    case 'manage_direct_messages':
    case 'manage_linked_peers':
    case 'manage_welcome_messages':
    case 'edit_messages': {
      return isAdmin && !!myFlags[action];
    }

    case 'ban_users':
    case 'change_permissions': {
      return isAdmin && !!myFlags['ban_users'];
    }

    case 'view_participants': {
      if(chat._ === 'community') {
        return !!(chat.pFlags.creator || isAdmin);
      }
      return !!(chat._ === 'chat' || !chat.pFlags.broadcast || chat.pFlags.creator || isAdmin);
    }

    case 'create_giveaway': {
      return isAdmin && !!myFlags['post_messages'];
    }

    case 'manage_topics': {
      return isAdmin ? !!myFlags[action] : !myFlags[action];
    }

    case 'just_admin': {
      return isAdmin;
    }

    // * own tag: any admin can set theirs, a member unless the group (or a restriction) forbids it
    case 'edit_rank':
    case 'manage_ranks': {
      if(chat._ === 'community' || (chat as Chat.channel).pFlags.broadcast) {
        return false;
      }

      if(action === 'manage_ranks') {
        return isAdmin && !!myFlags[action];
      }

      // * one member's restrictions do not lift the group's own ban, the two add up (desktop)
      return isAdmin || (!myFlags[action] && !(chat as Chat.channel).default_banned_rights?.pFlags[action]);
    }
  }

  return true;
}
