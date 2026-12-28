import type SidebarSlider from '@components/slider';
import type {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import type {ChannelParticipant, Chat} from '@layer';
import type {Middleware} from '@helpers/middleware';
import type {AppManagers} from '@lib/managers';
import createContextMenu from '@helpers/dom/createContextMenu';
import findUpClassName from '@helpers/dom/findUpClassName';
import canEditAdmin from '@appManagers/utils/chats/canEditAdmin';
import hasRights from '@appManagers/utils/chats/hasRights';
import {isMemberParticipant} from '@appManagers/utils/chats/isBannedParticipant';
import {isParticipantAdmin} from '@appManagers/utils/chats/isParticipantAdmin';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import rootScope from '@lib/rootScope';
import mediaSizes from '@helpers/mediaSizes';

/** The menu of a person in the group's top lists: they may have left it since, so their rights are asked for as it opens. */
export default function createStatisticsTopPeersMenu({listenTo, chatId, slider, managers, middleware}: {
  listenTo: HTMLElement,
  chatId: ChatId,
  slider: SidebarSlider,
  managers: AppManagers,
  middleware: Middleware
}) {
  const getPromotable = async(peerId: PeerId) => {
    if(peerId === rootScope.myId) {
      return;
    }

    const chat = await managers.appChatsManager.getChat(chatId) as Chat.channel;
    if(!hasRights(chat, 'add_admins')) {
      return;
    }

    const participant = await managers.appProfileManager.getParticipant(chatId, peerId)
    .catch((): undefined => undefined);
    if(!participant || !isMemberParticipant(participant as ChannelParticipant) || (isParticipantAdmin(participant) && !canEditAdmin(chat, participant, rootScope.myId))) {
      return;
    }

    return participant;
  };

  const viewMessages = async(filterPeerId: PeerId) => {
    const {appImManager} = hotReloadGuard;
    const peerId = chatId.toPeerId(true);
    // * set again, the chat beside the column would take the focus from the search, which closes its results
    if(mediaSizes.isMobile || !appImManager.isSamePeer(appImManager.chat, {peerId})) {
      await appImManager.setInnerPeer({peerId});
      // * a history kept in memory goes up after `setInnerPeer` is over, and the opening ends the search there was
      await appImManager.chat.setPeerPromise;
    }

    if(appImManager.chat.peerId === peerId) {
      appImManager.chat.initSearch({filterPeerId});
    }
  };

  let target: HTMLElement;
  const buttons: ButtonMenuItemOptionsVerifiable[] = [];
  return createContextMenu({
    listenTo,
    middleware,
    buttons,
    findElement: (e) => target = findUpClassName(e.target, 'chatlist-chat'),
    onOpen: async() => {
      const peerId = target.dataset.peerId!.toPeerId();
      const participant = await getPromotable(peerId);
      const isAdmin = isParticipantAdmin(participant);

      const items: ButtonMenuItemOptionsVerifiable[] = [{
        icon: 'user',
        text: 'VoiceChat.OpenProfile',
        onClick: () => void hotReloadGuard.showPeerProfilePopup({peerId})
      }, {
        icon: 'message',
        text: 'StatisticSearchUserHistory',
        onClick: () => void viewMessages(peerId)
      }];

      if(participant) {
        items.push({
          icon: isAdmin ? 'admin' : 'promote',
          text: isAdmin ? 'EditAdminRights' : 'SetAsAdmin',
          onClick: () => hotReloadGuard.tabs.openUserPermissionsTab(slider, chatId, participant, true)
        });
      }

      buttons.splice(0, Infinity, ...items);
    }
  });
}
