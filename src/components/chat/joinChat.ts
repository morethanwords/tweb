import {handleChannelsTooMuch} from '@components/popups/channelsTooMuch';
import handleCommunityChatJoinError
from '@components/communities/handleCommunityChatJoinError';
import apiManagerProxy from '@lib/apiManagerProxy';
import {type AppImManager} from '@lib/appImManager';
import type {AppManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';


/**
 * Joins a chat, or asks to: `joined` once in, `verifying` while a guard bot's check (a web view) decides, `handled` where
 * the refusal was told already (a community's)
 */
export default async function joinChat(options: {
  peerId: PeerId,
  managers: AppManagers,
  appImManager?: AppImManager,
  communityId?: ChatId,
  /** a channel joined for News alone, out of the chat list (`appChatsManager.addChannelToNews`) */
  forNews?: boolean
}) {
  const {peerId, managers} = options;
  const chatId = peerId.toChatId();

  try {
    const isChannel = await managers.appChatsManager.isChannel(chatId);
    const result = await handleChannelsTooMuch(() => {
      if(!isChannel) {
        return managers.appChatsManager.addChatUser(chatId, rootScope.myId);
      }

      return options.forNews ?
        managers.appChatsManager.addChannelToNews(chatId) :
        managers.appChatsManager.joinChannel(chatId);
    });
    if(result?._ === 'chatInviteJoinWebView') {
      void (options.appImManager ?? hotReloadGuard.appImManager).openJoinChatWebView(result);
      return 'verifying' as const;
    }

    return 'joined' as const;
  } catch(error) {
    const chat = apiManagerProxy.getChat(chatId);
    const isBroadcast = (
      chat?._ === 'channel' ||
      chat?._ === 'channelForbidden'
    ) && !!chat.pFlags.broadcast;
    if(handleCommunityChatJoinError({
      error: error as ApiError,
      isBroadcast,
      communityId: options.communityId ?? (
        chat?._ === 'channel' && chat.linked_community_id ?
          chat.linked_community_id.toChatId() :
          undefined
      ),
      managers
    })) {
      return 'handled' as const;
    }

    throw error;
  }
}
