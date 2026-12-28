/*
 * The moderation actions behind the delete-messages popup, kept apart from the popup itself so they
 * stay unit-testable without pulling the whole popup UI graph into jsdom.
 */

import {Chat, ChatFull} from '@layer';
import {AppManagers} from '@lib/managers';
import type {ChatRights} from '@appManagers/appChatsManager';
import rootScope from '@lib/rootScope';
import confirmationPopup from '@components/confirmationPopup';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import canEditAdmin from '@appManagers/utils/chats/canEditAdmin';
import {ChatPermissions} from '@components/sidebarRight/tabs/groupPermissions/sharedPermissions';
import {
  DeleteAction,
  DeleteCheckboxFieldsField,
  ModerateMessage,
  ModerateOptions,
  ModerateReactionEntry,
  getCommunityId,
  getCommunityModerateOptions,
  getNoModerateOptions
} from '@components/popups/deleteMegagroupMessagesShared';

export type DeleteMegagroupContext = {
  fields: DeleteCheckboxFieldsField[],
  messages: ModerateMessage[],
  reaction?: ModerateReactionEntry,
  restricting?: boolean,
  chatPermissions?: ChatPermissions,
  reportReaction?: boolean,
  managers: AppManagers,
  onConfirm?: () => void,
  banFromCommunity?: (communityId: ChatId, participantId: PeerId) => Promise<boolean>
};

export async function confirmDeleteMegagroupMessages(ctx: DeleteMegagroupContext) {
  const byPeers = ctx.fields.reduce((acc, field) => {
    if(field.peerId === undefined || field.action === 'deleteOptions' || !field.checkboxField?.checked) {
      return acc;
    }

    let set = acc.get(field.peerId);
    if(!set) {
      acc.set(field.peerId, set = new Set());
    }

    set.add(field.action);
    return acc;
  }, new Map<PeerId, Set<DeleteAction>>());

  const mids = (ctx.messages.length ?
    ctx.messages.map(({mid}) => mid) :
    (ctx.reaction ? [ctx.reaction.message.mid] : [])).filter((mid): mid is number => mid !== undefined);
  const peerId = ctx.reaction?.message.peerId ?? ctx.messages[0]?.peerId;
  if(peerId === undefined) {
    return false;
  }

  const deleteOriginReactions = !!ctx.reaction &&
    byPeers.get(ctx.reaction.participantPeerId)?.has('deleteReactions');
  const {restricting, managers} = ctx;
  const onError = (err: ApiError) => toastError(err, 'moderation error', managers);
  for(const [fromId, actions] of byPeers) {
    if(actions.has('communityBan')) {
      const communityId = await getCommunityId(managers, peerId);
      if(!communityId || !ctx.banFromCommunity || !await ctx.banFromCommunity(communityId, fromId)) {
        return false;
      }
    }

    const promises: Promise<any>[] = [];
    if(actions.has('ban') && restricting) {
      if(ctx.chatPermissions) {
        const rights = ctx.chatPermissions.takeOut();
        promises.push(managers.appChatsManager.editBanned(peerId.toChatId(), fromId, rights));
      }
    } else if(actions.has('ban')) {
      promises.push(managers.appChatsManager.kickFromChannel(peerId.toChatId(), fromId));
    }

    if(actions.has('report')) {
      if(ctx.reaction && ctx.reportReaction && fromId === ctx.reaction.participantPeerId) {
        if(ctx.reaction.message.mid !== undefined) {
          promises.push(managers.appReactionsManager.reportParticipantReaction({
            peerId,
            mid: ctx.reaction.message.mid,
            participantPeerId: fromId
          }));
        }
      } else {
        const fromMids = ctx.messages.length ?
          ctx.messages.filter((message) => message.fromId === fromId).map(({mid}) => mid).filter((mid): mid is number => mid !== undefined) :
          mids;
        promises.push(managers.appMessagesManager.reportSpamMessages(peerId, fromId, fromMids));
      }
    }

    if(actions.has('delete')) {
      promises.push(managers.appMessagesManager.doFlushHistory({peerId, justClear: false, revoke: true, participantPeerId: fromId}));
    }

    if(actions.has('deleteReactions')) {
      promises.push(managers.appReactionsManager.deleteParticipantReactions({
        peerId,
        participantPeerId: fromId,
        ...(ctx.reaction?.participantPeerId === fromId ? {
          originMid: ctx.reaction.message.mid,
          knownReaction: ctx.reaction.knownReaction
        } : {})
      }));
    }

    Promise.all(promises).catch(onError);
  }

  if(ctx.reaction && !deleteOriginReactions && ctx.reaction.message.mid !== undefined) {
    managers.appReactionsManager.deleteParticipantReaction({
      peerId,
      mid: ctx.reaction.message.mid,
      participantPeerId: ctx.reaction.participantPeerId,
      knownReaction: ctx.reaction.knownReaction
    }).catch(onError);
  }

  if(ctx.messages.length) {
    managers.appMessagesManager.deleteMessages(peerId, mids, true).catch(onError);
  }

  ctx.onConfirm?.();
  return true;
}

/** The group itself (its anonymous admins) and the channel it discusses are not to be moderated */
export async function isGroupOwnAuthor(managers: AppManagers, peerId: PeerId, authorPeerId: PeerId) {
  if(authorPeerId === peerId) {
    return true;
  }

  if(!authorPeerId.isAnyChat()) {
    return false;
  }

  // asked of the group: the channel may be private to a moderator who is not in it
  const groupFull = await managers.appProfileManager
  .getChatFull(peerId.toChatId())
  .catch((err: ApiError) => {
    // * the account was switched: the question is not to go on under the new one
    if(err?.type === 'MIDDLEWARE') throw err;
  });
  return (groupFull as ChatFull.channelFull)?.linked_chat_id === authorPeerId.toChatId();
}

export async function getModerateOptionsFor(ctx: Pick<DeleteMegagroupContext, 'reaction' | 'managers'>, peerId: PeerId): Promise<ModerateOptions> {
  const chatId = peerId.toChatId();
  const hasRight = (right: ChatRights) => ctx.managers.appChatsManager.hasRights(chatId, right);
  if(!ctx.reaction) {
    const [canDeleteMessages, canBanUsers] = await Promise.all([hasRight('delete_messages'), hasRight('ban_users')]);
    return {
      reportSpam: true,
      reportReaction: false,
      deleteAllMessages: canDeleteMessages,
      deleteAllReactions: canDeleteMessages,
      banOrRestrict: canBanUsers,
      ...await getCommunityModerateOptions(ctx.managers, peerId)
    };
  }

  const participantPeerId = ctx.reaction.participantPeerId;
  if(participantPeerId === rootScope.myId || await isGroupOwnAuthor(ctx.managers, peerId, participantPeerId)) {
    return getNoModerateOptions();
  }

  const [chat, canDeleteMessages, canBanUsers, isPublic] = await Promise.all([
    ctx.managers.appChatsManager.getChat(chatId) as Promise<Chat>,
    hasRight('delete_messages'),
    hasRight('ban_users'),
    ctx.managers.appChatsManager.isPublic(chatId)
  ]);
  const isChannel = chat?._ === 'channel';
  const isMegagroup = isChannel && !!chat.pFlags.megagroup;
  let banOrRestrict = false;

  if(isChannel && canBanUsers) {
    if(chat.pFlags.creator) {
      banOrRestrict = true;
    } else {
      const participant = await ctx.managers.appProfileManager.getParticipant(chatId, participantPeerId).catch((): undefined => undefined);
      banOrRestrict = !!participant && canEditAdmin(chat, participant, rootScope.myId);
    }
  }

  return {
    reportSpam: isChannel,
    reportReaction: isMegagroup && isPublic,
    deleteAllMessages: isChannel && canDeleteMessages,
    deleteAllReactions: canDeleteMessages,
    banOrRestrict,
    ...(isChannel ? await getCommunityModerateOptions(ctx.managers, peerId) : {})
  };
}

export async function banParticipantFromCommunity(
  managers: AppManagers,
  communityId: ChatId,
  participantId: PeerId
) {
  try {
    const joinedChats = await managers.appCommunitiesManager
    .getParticipantJoinedChats({communityId, participantId});
    if(joinedChats.creator_chat_ids.length) {
      const title = await getPeerTitle({
        peerId: participantId,
        plainText: true,
        onlyFirstName: true
      });
      try {
        await confirmationPopup({
          titleLangKey: 'Community.BanWarningTitle',
          descriptionLangKey: 'Community.BanWarning',
          descriptionLangArgs: [
            title,
            joinedChats.creator_chat_ids.length
          ],
          button: {
            langKey: 'Community.Ban',
            isDanger: true
          }
        });
      } catch{
        return false;
      }
    }

    await managers.appCommunitiesManager.toggleParticipantBanned({
      communityId,
      participantId
    });
    toastNew({
      langPackKey: 'Community.Banned',
      langPackArguments: [
        await getPeerTitle({
          peerId: participantId,
          plainText: true,
          onlyFirstName: true
        })
      ]
    });
    return true;
  } catch(error) {
    console.error('ban participant from community error', error);
    toastNew({langPackKey: 'Error.AnError'});
    return false;
  }
}
