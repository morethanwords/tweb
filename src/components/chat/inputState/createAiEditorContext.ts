import type ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import deepEqual from '@helpers/object/deepEqual';
import type {AiEditorContext} from '@components/richMessageInput/aiContext';

/** Chat policy stays here; the field only receives actions for one captured context. */
export default function createAiEditorContext(instance: ChatInput): AiEditorContext {
  return {
    capture: () => {
      instance.stopDictationForHandOff();
      const middleware = instance.getMiddleware();
      const {peerId, threadId, type: chatType} = instance.chat;
      const editMsgId = instance.editMsgId;
      const wasEphemeral = instance.isEphemeralComposerMode();
      const isCurrent = () => middleware() && instance.chat.peerId === peerId &&
        instance.chat.threadId === threadId && instance.chat.type === chatType &&
        instance.editMsgId === editMsgId && instance.isEphemeralComposerMode() === wasEphemeral;
      const canSend = !wasEphemeral && !instance.chat.starsAmount && !editMsgId;
      // * what the composer sends goes through its own checks, a payment's among them
      const canSaveSendStyle = !wasEphemeral && !editMsgId;
      const sendingParams = canSend ? instance.chat.getMessageSendingParams() : undefined;
      const replyTo = instance.getReplyTo();
      const {suggestedPost} = instance;
      return {
        peerId,
        isCurrent,
        isScheduled: chatType === ChatType.Scheduled,
        canSendWhenOnline: instance.canSendWhenOnline,
        clear: () => {
          instance.setInputValue('');
          // * the reply and the suggested post went with the message; a forward, which a reply can cover, did not, nor did
          // * a reply set since (a bot can ask for one)
          if(!instance.forwarding && instance.suggestedPost === suggestedPost && deepEqual(instance.getReplyTo(), replyTo)) {
            instance.clearHelper();
          }
        },
        sendStyle: canSaveSendStyle ? instance.getAiSendStyle() : undefined,
        saveSendStyle: canSaveSendStyle ? (style) => {
          if(!isCurrent()) return false;
          return instance.saveAiSendStyle(style);
        } : undefined,
        send: canSend ? async(text, options, richMessage) => {
          if(!isCurrent()) return false;
          const result = await instance.Class.sendMessageWithForward({
            text,
            sendTextParams: {richMessage, noWebPage: true},
            slowModeParams: instance.getDefaultParamsForSlowModeTooltip(),
            chatType,
            paidMessageInterceptor: instance.paidMessageInterceptor,
            sendingParams: {
              ...sendingParams,
              silent: options?.silent,
              scheduleDate: options?.scheduleDate,
              scheduleRepeatPeriod: options?.scheduleRepeatPeriod,
              effect: options?.effect
            }
          });
          return !!result && !!result.messageCount;
        } : undefined
      };
    }
  };
}
