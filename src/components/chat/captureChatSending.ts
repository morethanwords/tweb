import type Chat from '@components/chat/chat';
import type {ChatRights} from '@appManagers/appChatsManager';
import followTopicCreation from '@components/chat/followTopicCreation';
import PaidMessagesInterceptor, {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import {getChatTarget, isSameChatTarget} from '@components/chat/chatTarget';
import {ChatType} from '@components/chat/chatType';
import {toastNew} from '@components/toast';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import rootScope from '@lib/rootScope';

/**
 * What a window opened from `chat` sends with. The chat can be closed under the window or go to another peer in place
 * (a notification clicked), and what was made in the window still goes to the chat it was opened from.
 */
export default function captureChatSending(chat: Chat) {
  const {type} = chat;
  const target = getChatTarget(chat);
  const openedParams = chat.getMessageSendingParams();
  // * not the chat's own: their answers are dropped once it is closed
  const managers = bindManagersToSession(rootScope.managers);

  followTopicCreation(target);

  /** The chat's composer, none once the chat is gone */
  const getInput = () => chat.type === type && isSameChatTarget(chat, target) ? chat.input as Chat['input'] | undefined : undefined;

  return {
    getInput,
    canSend: (action: ChatRights) => managers.appMessagesManager.canSendToPeer(target.peerId, target.threadId, action),
    /**
     * What `messageCount` messages go with, their time picked in a scheduled chat, paid for if they have to be; none if either was refused,
     * or the window closed meanwhile (`isDiscarded`)
     */
    prepareParams: async(isDiscarded: () => boolean, messageCount = 1) => {
      const input = getInput();
      if(!input && type === ChatType.Scheduled) {
        // * nothing asks for the time any more, and without it the message would be posted at once
        toastNew({langPackKey: 'Error.AnError'});
        return;
      }

      // * read anew while the chat is there: the message replied to can be deleted under the window
      const params = input ? await input.takeSendingParams() : {...openedParams, threadId: target.threadId};
      if(!params || isDiscarded()) return;
      // * what only a bot sees costs nothing, and a scheduled message goes without the question, as text does
      if(params.ephemeral || type === ChatType.Scheduled) return params;

      const interceptor = getInput()?.paidMessageInterceptor;
      const confirmedPaymentResult = interceptor ?
        await interceptor.prepareStarsForPayment(messageCount) :
        await PaidMessagesInterceptor.prepareStarsForPayment({messageCount, peerId: target.peerId});
      if(confirmedPaymentResult === PAYMENT_REJECTED) return;
      if(isDiscarded()) {
        interceptor?.takeBackPayment(confirmedPaymentResult, messageCount);
        return;
      }

      return {...params, confirmedPaymentResult};
    }
  };
}
