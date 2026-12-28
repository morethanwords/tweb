import type Chat from '@components/chat/chat';
import type ChatTopbar from '@components/chat/topbar';
import {AppManagers} from '@lib/managers';
import IS_LIVE_STREAM_SUPPORTED from '@environment/liveStreamSupport';
import IS_GROUP_CALL_SUPPORTED from '@environment/groupCallSupport';
import createChatRequestsPlate, {ChatRequestsPlate} from '@components/chat/requests';
import createChatActionsPlate, {ChatActionsPlate} from '@components/chat/actions';
import createChatRemoveFeePlate, {ChatRemoveFeePlate} from '@components/chat/removeFee';
import createChatLivePlate, {ChatLivePlate} from '@components/chat/topbarLive/container';
import createChatGroupCallPlate, {ChatGroupCallPlate} from '@components/chat/topbarGroupCall/container';
import createChatTranslationPlate, {ChatTranslationPlate} from '@components/chat/translation';
import createChatSponsoredPlate, {ChatSponsoredPlate} from '@components/chat/topbarSponsored';
import {TopbarPlateController} from '@components/chat/topbarPlate';
import createChatAutomationPlate, {ChatAutomationPlate} from '@components/chat/chatAutomation';
import createChatSenderFilterPlate from '@components/chat/senderFilterPlate';

export type TopbarPlates = {
  requests: ChatRequestsPlate,
  actions: ChatActionsPlate,
  automation: ChatAutomationPlate,
  removeFee: ChatRemoveFeePlate,
  live: ChatLivePlate | undefined,
  groupCall: ChatGroupCallPlate | undefined,
  translation: ChatTranslationPlate,
  sponsored: ChatSponsoredPlate,
  senderFilter: TopbarPlateController,
  all: TopbarPlateController[],
  mount: (host: HTMLElement) => void,
  destroy: () => void
};

export function createTopbarPlates(
  topbar: ChatTopbar,
  chat: Chat,
  managers: AppManagers
): TopbarPlates {
  const requests = createChatRequestsPlate(topbar, chat, managers);
  const automation = createChatAutomationPlate(topbar, chat, managers);
  const actions = createChatActionsPlate(topbar, chat, managers, automation);
  const live = IS_LIVE_STREAM_SUPPORTED ? createChatLivePlate(topbar, chat, managers) : undefined;
  const groupCall = IS_GROUP_CALL_SUPPORTED ? createChatGroupCallPlate(topbar, chat, managers) : undefined;
  const translation = createChatTranslationPlate(topbar, chat, managers);
  const removeFee = createChatRemoveFeePlate(topbar, chat, managers);
  const sponsored = createChatSponsoredPlate(topbar, chat, managers);
  const senderFilter = createChatSenderFilterPlate(topbar, chat);

  const candidates: (TopbarPlateController | undefined)[] = [
    requests,
    actions,
    automation,
    live,
    groupCall,
    translation,
    removeFee,
    sponsored,
    senderFilter
  ];
  const all = candidates.filter((plate): plate is TopbarPlateController => !!plate);

  return {
    requests,
    actions,
    automation,
    removeFee,
    live,
    groupCall,
    translation,
    sponsored,
    senderFilter,
    all,
    mount: (host) => host.append(...all.map((plate) => plate.container)),
    destroy: () => all.forEach((plate) => plate.destroy())
  };
}
