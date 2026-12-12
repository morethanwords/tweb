import type {Message, MessageMedia} from '@layer';
import type {ChatType, WidgetContext, WidgetData, WidgetRequest, WidgetRequestAnswer} from 'widget-sandbox/host/widget-host';
import type {AppManagers} from '@lib/managers';
import {toastNew} from '@components/toast';
import {copyTextToClipboard} from '@helpers/clipboard';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';

export function getWidgetData(state: Partial<Pick<MessageMedia.messageMediaWidget, 'chat_data' | 'public_data'>>): Required<WidgetData> {
  return {chatData: state.chat_data ?? null, publicData: state.public_data ?? null};
}

function getWidgetChatType(peerId: PeerId): ChatType {
  if(peerId.isUser()) return 'private';
  const chat = apiManagerProxy.getChat(peerId.toChatId());
  if(chat?._ === 'channel') return chat.pFlags.broadcast ? 'channel' : 'supergroup';
  return 'group';
}

export function getWidgetContext(message: Message.message, media: MessageMedia.messageMediaWidget, historyEntry = true): WidgetContext {
  const {is_copy} = media.pFlags;
  // Scheduled messages and admin-log entries have no message ID the server accepts for widget queries in this chat.
  const can_query = historyEntry && media.pFlags.can_query, background_query = historyEntry && media.pFlags.background_query;
  const self = can_query ? apiManagerProxy.getUser(rootScope.myId.toUserId()) : undefined;
  return {
    isCopy: !!is_copy,
    canQuery: !!can_query,
    backgroundQuery: !!background_query,
    chatType: getWidgetChatType(message.peerId),
    viewer: self && {
      id: +self.id,
      firstName: self.first_name,
      lastName: self.last_name,
      username: getPeerActiveUsernames(self)[0],
      isPremium: !!self.pFlags.premium
    }
  };
}

export function createWidgetRequestHandler(managers: AppManagers, peerId: PeerId, mid: number) {
  return async({data}: WidgetRequest): Promise<WidgetRequestAnswer> => {
    try {
      const answer = await managers.appWidgetsManager.getBotWidgetQueryAnswer(peerId, mid, data);
      return {result: answer.result ?? null};
    } catch(err) {
      const type = (err as ApiError)?.type;
      // The widget SDK reserves TIMEOUT for WIDGET_RESPONSE_TIMEOUT. The client's own request deadline maps to FAILED.
      throw type === 'WIDGET_RESPONSE_TIMEOUT' ? 'TIMEOUT' : type?.startsWith('FLOOD_WAIT') ? 'RATE_LIMITED' : 'FAILED';
    }
  };
}

export function copyWidgetText(text: string) {
  copyTextToClipboard(text);
  const copied = document.createElement('span');
  setInnerHTML(copied, text);
  toastNew({langPackKey: 'Widget.Copied', langPackArguments: [copied]});
}
