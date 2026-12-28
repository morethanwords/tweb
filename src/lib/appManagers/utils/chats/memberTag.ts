import {Chat, ChannelParticipant, ChatParticipant, ChatParticipants} from '@layer';
import sliceStart from '@helpers/string/sliceStart';
import emojiRegExp from '@vendor/emoji/regex';
import {isParticipantAdmin, isParticipantCreator} from '@appManagers/utils/chats/isParticipantAdmin';
import hasRights from '@appManagers/utils/chats/hasRights';
import canEditAdmin from '@appManagers/utils/chats/canEditAdmin';

// * the clients hard-code it: there is no app config key for it
export const MEMBER_TAG_MAX_LENGTH = 16;

export type MemberTagRole = 'member' | 'admin' | 'owner';

const EMOJI_REG_EXP = new RegExp(emojiRegExp, 'g');

export function getMemberTagRole(participant: ChatParticipant | ChannelParticipant | undefined): MemberTagRole {
  return isParticipantCreator(participant) ? 'owner' : (isParticipantAdmin(participant) ? 'admin' : 'member');
}

export function removeMemberTagEmoji(text: string) {
  return text.replace(EMOJI_REG_EXP, '');
}

export function cleanMemberTag(text: string) {
  return sliceStart(removeMemberTagEmoji(text).replace(/\s+/g, ' ').trim(), MEMBER_TAG_MAX_LENGTH);
}

export function canHaveMemberTags(chat: Chat) {
  return chat?._ === 'chat' || (chat?._ === 'channel' && !!chat.pFlags.megagroup && !chat.pFlags.monoforum);
}

export function canEditMemberTag(
  chat: Chat,
  peerId: PeerId,
  myId: PeerId,
  participant?: ChatParticipant | ChannelParticipant
) {
  if(!canHaveMemberTags(chat)) {
    return false;
  }

  const group = chat as Chat.chat | Chat.channel;
  if(peerId === myId) {
    return hasRights(group, 'edit_rank');
  }

  return hasRights(group, 'manage_ranks') &&
    (!isParticipantAdmin(participant) ||
      canEditAdmin(chat, participant, myId) ||
      // * a basic group's admin added by me is mine to tag, though not to edit (Android)
      (participant._ === 'chatParticipantAdmin' && participant.inviter_id === myId.toUserId()));
}

/**
 * Puts a basic group's member tag into its participants, by the version they carry (desktop's
 * applyUpdateVersion): an older state is dropped, and so is one past a change never received —
 * 'gap' asks for the whole list again. Without a version (my own change) it just applies
 */
export function applyChatParticipantRank(
  chatParticipants: ChatParticipants.chatParticipants,
  userId: UserId,
  rank: string,
  version?: number
): 'applied' | 'old' | 'gap' | 'missing' {
  if(version !== undefined) {
    if(version < chatParticipants.version) {
      return 'old';
    } else if(version > chatParticipants.version + 1) {
      return 'gap';
    }
  }

  const participant = chatParticipants.participants.find((participant) => participant.user_id === userId);
  if(!participant) {
    return 'missing';
  }

  if(version !== undefined) {
    chatParticipants.version = version;
  }

  if(rank) {
    participant.rank = rank;
  } else {
    delete participant.rank;
  }

  return 'applied';
}
