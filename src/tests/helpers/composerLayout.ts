import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import apiManagerProxy from '@lib/apiManagerProxy';
import {getMiddleware} from '@helpers/middleware';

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
