import createContextMenu from '@helpers/dom/createContextMenu';
import findUpClassName from '@helpers/dom/findUpClassName';
import {ChannelParticipant, Chat, ChatParticipant} from '@layer';
import SidebarSlider from '@components/slider';
import rootScope from '@lib/rootScope';
import canEditAdmin from '@appManagers/utils/chats/canEditAdmin';
import hasRights from '@appManagers/utils/chats/hasRights';
import {Middleware} from '@helpers/middleware';
import {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import {handleMissingInvitees, showAddMembersError} from '@components/addChatUsers';
import confirmMemberRemoval from '@components/confirmMemberRemoval';
import toastError from '@components/toastError';
import {isParticipantAdmin, isParticipantCreator} from '@lib/appManagers/utils/chats/isParticipantAdmin';
import {isMemberParticipant} from '@appManagers/utils/chats/isBannedParticipant';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {canEditMemberTag} from '@appManagers/utils/chats/memberTag';
import openEditMemberTag from '@components/memberTag/openEditMemberTag';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

type Participant = ChannelParticipant | ChatParticipant;

type BannedParticipantAdapter = {
  hasRights: () => MaybePromise<boolean>,
  unban: (
    participantPeerId: PeerId,
    participant: Participant
  ) => MaybePromise<void>
};

export default function createParticipantContextMenu(options: {
  listenTo: HTMLElement,
  appendTo?: HTMLElement,
  onOpen?: () => any,
  onClose?: () => any,
  slider: SidebarSlider,
  chatId: ChatId,
  participants: Map<PeerId, Participant>,
  middleware?: Middleware,
  bannedParticipantAdapter?: BannedParticipantAdapter
}) {
  const {
    listenTo,
    appendTo,
    onOpen,
    onClose,
    slider,
    chatId,
    participants,
    middleware,
    bannedParticipantAdapter
  } = options;
  let target: HTMLElement,
    participant: Participant,
    participantPeerId: PeerId,
    chat: Chat.chat | Chat.channel,
    isBroadcast: boolean,
    isBanned: boolean,
    canChangePermissions: boolean,
    canManageAdmins: boolean;

  const openPermissions = (isAdmin?: boolean) => {
    hotReloadGuard.tabs.openUserPermissionsTab(slider, chatId, participant, isAdmin);
  };

  function getButtons(): ButtonMenuItemOptionsVerifiable[] {
    return [{
      icon: 'message',
      text: 'SendMessage',
      onClick: () => {
        hotReloadGuard.appImManager.setInnerPeer({peerId: participantPeerId});
      }
    }, {
      icon: (participant as ChannelParticipant.channelParticipant)?.rank ? 'edit' : 'tag_add',
      text: participantPeerId === rootScope.myId ?
        ((participant as ChannelParticipant.channelParticipant)?.rank ? 'MemberTag.EditMine' : 'MemberTag.AddMine') :
        ((participant as ChannelParticipant.channelParticipant)?.rank ? 'MemberTag.EditMember' : 'MemberTag.AddMember'),
      onClick: () => openEditMemberTag(chatId, participantPeerId, participant),
      // * a restricted member is still one; whoever has left the group has no tag to set
      verify: () => !bannedParticipantAdapter &&
        !(participant?._ === 'channelParticipantBanned' && participant.pFlags.left) &&
        canEditMemberTag(chat, participantPeerId, rootScope.myId, participant)
    }, {
      icon: 'adduser',
      text: isBroadcast ? 'AddToChannel' : 'AddToGroup',
      onClick: () => {
        if(isBanned) {
          const managers = bindManagersToSession(rootScope.managers);
          managers.appChatsManager.addToChat(chatId, participantPeerId)
          .then((missingInvitees) => {
            handleMissingInvitees(chatId, missingInvitees, managers);
          }, (err: ApiError) => {
            if(err?.type !== 'MIDDLEWARE') showAddMembersError(err, isBroadcast);
          });
        }
      },
      verify: () => !bannedParticipantAdapter &&
        isBanned &&
        participantPeerId.isUser() &&
        hasRights(chat, 'invite_users')
    }, {
      icon: 'promote',
      text: 'SetAsAdmin',
      onClick: () => openPermissions(true),
      verify: () => !bannedParticipantAdapter &&
        canManageAdmins &&
        !isParticipantAdmin(participant) &&
        participantPeerId.isUser() &&
        // * someone removed comes back with it, which takes the right to unban too
        (canChangePermissions || isMemberParticipant(participant as ChannelParticipant))
    }, {
      icon: 'admin',
      text: 'EditAdminRights',
      onClick: () => openPermissions(true),
      verify: () => !bannedParticipantAdapter &&
        isParticipantAdmin(participant) &&
        canEditAdmin(
          chat,
          participant as ChannelParticipant,
          rootScope.myId
        )
    }, {
      icon: 'restrict',
      text: 'KickFromSupergroup',
      onClick: () => openPermissions(false),
      verify: () => !bannedParticipantAdapter &&
        canChangePermissions &&
        // * a channel's subscriber has nothing to restrict; a basic group turns into a supergroup first, by its owner alone
        (chat._ === 'chat' ? !!chat.pFlags.creator : !isBroadcast && !chat.pFlags.gigagroup) && (
        participant._ === 'channelParticipant' ||
        participant._ === 'chatParticipant' ||
        (participant._ === 'channelParticipantBanned' && !participant.pFlags.left)
      )
    }, {
      icon: 'delete',
      text: 'Delete',
      onClick: () => {
        if(isBanned) {
          if(bannedParticipantAdapter) {
            return bannedParticipantAdapter.unban(
              participantPeerId,
              participant
            );
          }

          const managers = bindManagersToSession(rootScope.managers);
          managers.appChatsManager.editBanned(
            chatId,
            participant,
            {
              _: 'chatBannedRights',
              pFlags: {},
              until_date: 0
            }
          ).catch((err: ApiError) => toastError(err, 'unban error', managers));
        }
      },
      verify: () => {
        if(!isBanned || !canChangePermissions || participantPeerId === rootScope.myId) {
          return false;
        }

        return true;
      }
    }, {
      icon: 'delete',
      text: 'KickFromGroup',
      onClick: async() => {
        const managers = bindManagersToSession(rootScope.managers);
        // * the menu may be opened on someone else while the question is up
        const peerId = participantPeerId;
        try {
          await confirmMemberRemoval(chatId, peerId, isBroadcast, isParticipantAdmin(participant));
        } catch{
          return;
        }

        managers.appChatsManager.kickFromChat(chatId, peerId).catch((err: ApiError) => {
          toastError(err, 'kick error', managers);
        });
      },
      verify: () => !bannedParticipantAdapter &&
        // * a basic group's member may take out whom they have added
        (canChangePermissions || (participant._ === 'chatParticipant' && participant.inviter_id === rootScope.myId.toUserId())) &&
        participantPeerId !== rootScope.myId &&
        !isParticipantCreator(participant) &&
        (!isParticipantAdmin(participant) || canEditAdmin(chat, participant, rootScope.myId)) &&
        (participant._ === 'channelParticipant' || !isBanned)
    }];
  }

  const buttons: ButtonMenuItemOptionsVerifiable[] = [];
  return createContextMenu({
    listenTo: listenTo,
    appendTo,
    middleware,
    findElement: (e) => target = findUpClassName(e.target, 'chatlist-chat'),
    onOpen: async() => {
      const managers = bindManagersToSession(rootScope.managers);
      const peerId = target.dataset.peerId;
      if(!peerId) {
        return Promise.reject('NO_PEER_ID');
      }
      participantPeerId = peerId.toPeerId();
      const nextParticipant = participants.get(participantPeerId);
      if(!nextParticipant) {
        return Promise.reject('NO_PARTICIPANT');
      }
      participant = nextParticipant;
      if(bannedParticipantAdapter) {
        isBroadcast = false;
        canChangePermissions = await bannedParticipantAdapter.hasRights();
        canManageAdmins = false;
      } else {
        [chat, isBroadcast, canChangePermissions, canManageAdmins] = await Promise.all([
          managers.appChatsManager.getChat(chatId) as Promise<typeof chat>,
          managers.appChatsManager.isBroadcast(chatId),
          managers.appChatsManager.hasRights(chatId, 'change_permissions'),
          managers.appChatsManager.hasRights(chatId, 'add_admins')
        ]);
      }

      target.classList.add('menu-open');
      isBanned = !!(canChangePermissions && participant._ === 'channelParticipantBanned' && participant.pFlags.left);
      buttons.splice(0, Infinity, ...getButtons());
      return onOpen?.();
    },
    onClose: () => {
      target.classList.remove('menu-open');
      return onClose?.();
    },
    buttons
  });
}
