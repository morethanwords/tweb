import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import apiManagerProxy from '@lib/apiManagerProxy';
import {getMiddleware} from '@helpers/middleware';

/** A chat as `finishPeerChange` asks about it, `chat` over one with no limits: it can send, needs no Premium, keeps what is sent */
export function layoutChat<T extends object>(chat: T) {
  return {
    type: ChatType.Chat,
    canSend: async() => true,
    isPremiumRequiredToContact: async() => false,
    getAutoDeletePeriod: async() => ({cached: true, result: 0}),
    canManageAutoDelete: async() => false,
    ...chat
  };
}

/**
 * A composer `finishPeerChange` lays out for its chat, `fields` over what that needs and the test does not look at; the
 * app config is answered empty until the test ends
 */
export function makeLayoutComposer(fields: Record<string, unknown>) {
  const getAppConfig = (apiManagerProxy as any).getAppConfig;
  (apiManagerProxy as any).getAppConfig = async() => ({});
  onTestFinished(() => (apiManagerProxy as any).getAppConfig = getAppConfig);
  return Object.assign(Object.create(ChatInput.prototype), {
    chatInput: document.createElement('div'),
    profileLayouts: getMiddleware(),
    getNeededFakeContainer: async(): Promise<HTMLElement> => undefined,
    filterAttachMenuButtons: () => {},
    ...fields
  });
}
