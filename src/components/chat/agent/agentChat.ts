import type {MTAppConfig} from '@/appConfig';
import {appSettings} from '@stores/appSettings';
import {useAppConfig} from '@stores/appState';
import {ChatType} from '@components/chat/chatType';

/** Like iOS, include the built-in agent even when the server omits it from `agent_bot_ids`. */
const BUILT_IN_AGENT_BOT_IDS: ReadonlySet<number> = new Set([8597026276]);

/** This layer has no provider or key API. Only the popup sandbox can open the key form. */
export const AGENT_API_AVAILABLE = false;

/** Read the config once per chat, not per message. */
export function isAgentBotPeer(peerId: PeerId, appConfig: MTAppConfig = useAppConfig()): boolean {
  if(!peerId?.isUser()) {
    return false;
  }

  const userId = +peerId.toUserId();
  if(BUILT_IN_AGENT_BOT_IDS.has(userId)) {
    return true;
  }

  const botIds = appConfig?.agent_bot_ids;
  return !!botIds?.some((id) => +id === userId);
}

const BUBBLELESS_CHAT_TYPES: ReadonlySet<ChatType> = new Set([
  ChatType.Chat,
  ChatType.Discussion,
  ChatType.Saved,
  ChatType.Scheduled
]);

/** Peek previews keep their wallpaper, so their messages still need bubbles. */
export function isBubblelessChat(options: {peerId: PeerId, type: ChatType, isAgent: boolean, isPreview?: boolean}): boolean {
  if(options.type === ChatType.News) {
    return true;
  }

  if(options.isPreview || !BUBBLELESS_CHAT_TYPES.has(options.type)) {
    return false;
  }

  return options.isAgent || appSettings.bubbleMode === false;
}
