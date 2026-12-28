import type AppSelectPeers from '@components/appSelectPeers';
import createParticipantContextMenu
from '@helpers/dom/createParticipantContextMenu';
import {handleChannelsTooMuch} from '@components/popups/channelsTooMuch';
import showPickUserPopup from '@components/popups/pickUser';
import hasRights from '@appManagers/utils/chats/hasRights';
import canOpenAdminEditor from '@appManagers/utils/chats/canOpenAdminEditor';
import {isParticipantAdmin} from '@appManagers/utils/chats/isParticipantAdmin';
import type {Chat} from '@layer';
import {toastNew} from '@components/toast';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import type {Middleware} from '@helpers/middleware';
import {createSelectorForParticipants} from './participantsSelector';
import type {
  AdministratorParticipant,
  AdministratorsSelectorOptions,
  AdministratorsSource,
  AdministratorsTab
} from './administratorsSource';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

export default async function createChatAdministratorsSource(options: {
  tab: AdministratorsTab,
  chatId: ChatId,
  middleware: Middleware
}): Promise<AdministratorsSource> {
  const {tab, chatId, middleware} = options;
  const peerId = chatId.toPeerId(true);
  const [chat, isBroadcast, chatFull, appConfig] = await Promise.all([
    tab.managers.appChatsManager.getChat(chatId) as Promise<
      Chat.chat | Chat.channel
    >,
    tab.managers.appChatsManager.isBroadcast(chatId),
    tab.managers.appProfileManager.getChatFull(chatId),
    tab.managers.apiManager.getAppConfig()
  ]);

  const channelFull = chatFull._ === 'channelFull' ? chatFull : undefined;
  const isAntiSpamOn = !!channelFull?.pFlags.antispam;
  // either of the two may come without the count
  const participantsCount = channelFull?.participants_count ?? chat.participants_count ?? 0;
  // the group has to be big enough to turn it on, not to turn it off
  const canSeeAntiSpam = !isBroadcast && (
    isAntiSpamOn || (
      appConfig.telegram_antispam_group_size_min !== undefined &&
      participantsCount >= appConfig.telegram_antispam_group_size_min
    )
  );

  return {
    canAddAdmins: hasRights(chat, 'add_admins'),
    antiSpam: canSeeAntiSpam ? {
      checked: isAntiSpamOn,
      // * a basic group turns into a supergroup first, by its owner alone
      disabled: !hasRights(chat, chat._ === 'chat' ? 'change_type' : 'delete_messages'),
      toggle: (checked) => handleChannelsTooMuch(() => {
        return tab.managers.appChatsManager.toggleAntiSpam(chatId, checked);
      })
    } : undefined,
    createSelector: (selectorOptions: AdministratorsSelectorOptions) => {
      return createSelectorForParticipants({
        ...selectorOptions,
        peerId,
        channelParticipantsFilter: (q) => {
          return {_: 'channelParticipantsAdmins', q};
        },
        channelParticipantsUpdateFilter: isParticipantAdmin
      });
    },
    openAddAdmin: (openPermissions) => {
      const {managers} = tab;
      // * promoting adds to a channel or a supergroup (channels.editAdmin) whom a global search finds
      // after the members, a bot among them: it cannot join a channel by itself.
      // A basic group promotes only its members (messages.editChatAdmin)
      const searchGlobally = chat._ === 'channel';
      let closed = false;
      const popup = showPickUserPopup({
        titleLangKey: 'Administrators',
        peerType: searchGlobally ? ['channelParticipants', 'custom'] : ['channelParticipants'],
        getMoreCustom: searchGlobally ? async(q) => {
          if(!q) {
            return {result: [], isEnd: true};
          }

          const {my_results, results} = await managers.appUsersManager.searchContacts(q);
          return {
            result: my_results.concat(results).filter((peerId) => peerId.isUser()),
            isEnd: true
          };
        } : undefined,
        meAsSaved: false,
        peerId,
        onSelect: async(chosen) => {
          const userId = chosen[0].peerId;
          let participant = popup.selector?.participants.get(userId);
          if(!participant) {
            let missing: boolean;
            try {
              ({participant, missing} = await managers.appProfileManager.getParticipantOrMissing(chatId, userId));
            } catch(err) {
              const error = err as ApiError | undefined;
              if(closed || !middleware() || error?.type === 'MIDDLEWARE') {
                return;
              }

              toastNew({langPackKey: 'Error.AnError'});
              return;
            }

            if(closed || !middleware()) {
              return;
            }

            if(!canOpenAdminEditor(chat, missing)) {
              toastNew({langPackKey: 'AddAdminErrorNotAMember'});
              return;
            }

            if(missing) {
              // * the popup's graph is loaded as it is shown, not with this source of data
              const [{default: confirmationPopup}, name] = await Promise.all([
                import('@components/confirmationPopup'),
                wrapPeerTitle({peerId: userId})
              ]);
              if(closed || !middleware()) {
                return;
              }

              try {
                await confirmationPopup({
                  managers,
                  peerId: userId,
                  titleLangKey: 'SetAsAdmin',
                  descriptionLangKey: isBroadcast ? 'AddAdminNotSubscriberConfirm' : 'AddAdminNotMemberConfirm',
                  descriptionLangArgs: [name],
                  button: {langKey: 'Add'}
                });
              } catch{
                return;
              }

              if(closed || !middleware()) {
                return;
              }
            }
          }

          openPermissions(participant);
        },
        onClose: () => {
          closed = true;
        },
        placeholder: 'SearchPlaceholder'
      });
    },
    openPermissions: ({participant}) => {
      if(participant) {
        hotReloadGuard.tabs.openUserPermissionsTab(tab.slider, chatId, participant, true);
      }
    },
    attachSelectorBehavior: (selector) => {
      createParticipantContextMenu({
        chatId,
        listenTo: selector.scrollable.container,
        participants: selector.participants,
        slider: tab.slider,
        middleware
      });
    }
  };
}
