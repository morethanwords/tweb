import type {MTAppConfig} from '@/appConfig';
import {appSettings} from '@stores/appSettings';
import {useAppConfig} from '@stores/appState';
import {ChatType} from '@components/chat/chatType';

/**
 * The account's own Agent bot. The server does not list it in `agent_bot_ids` for this account yet, so the client
 * names it, as the iOS build does (`chatForcesBubbleFreeMode`): its chat is an agent's and always bubble-free.
 */
const BUILT_IN_AGENT_BOT_IDS: ReadonlySet<number> = new Set([8597026276]);

/**
 * Whether this client talks the agent API (providers, keys, models): not yet, it is not on its layer. Until then an
 * agent's chat keeps its look and its composer's layout, but offers no model to pick and no key to connect, and its
 * title says what a bot's does — as the iOS build does while its agent API is parked (`agentApiIsAvailable`). A key
 * typed into a connection that goes nowhere would only be taken for one that works. The connection popup is shown by
 * the popup sandbox alone
 */
export const AGENT_API_AVAILABLE = false;

/**
 * Whether `peerId` is a bot that runs on the user's own AI provider key: one of the app config's `agent_bot_ids`, or
 * the bot this build names. Its chat gets the agent composer (model and effort) and the bubble-free look.
 *
 * Reads the app config: call it once per chat, never per message.
 */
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

/**
 * The chats the bubble-free look applies to: a conversation's own history, its threads and its scheduled messages —
 * not search results, previews or the admin log, which keep the look they are built for.
 */
const BUBBLELESS_CHAT_TYPES: ReadonlySet<ChatType> = new Set([
  ChatType.Chat,
  ChatType.Discussion,
  ChatType.Saved,
  ChatType.Scheduled
]);

/**
 * Whether a chat shows its messages without bubbles: every chat when Bubble Mode is off in the settings, and an
 * agent's chat whatever the setting says. Code inside a chat reads it from the chat (`Chat.isBubbleless`), which
 * keeps the answer it had when the chat was opened, so a message never asks it on its own. A chat held to peek at
 * (`isPreview`) keeps its bubbles: it is drawn on its wallpaper, not on the page.
 */
export function isBubblelessChat(options: {peerId: PeerId, type: ChatType, isAgent: boolean, isPreview?: boolean}): boolean {
  // * News draws its posts without bubbles always, as the iOS client's feed does
  if(options.type === ChatType.News) {
    return true;
  }

  if(options.isPreview || !BUBBLELESS_CHAT_TYPES.has(options.type)) {
    return false;
  }

  return options.isAgent || appSettings.bubbleMode === false;
}
