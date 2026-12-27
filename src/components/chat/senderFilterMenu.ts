import type Chat from '@components/chat/chat';
import type {AppManagers} from '@lib/managers';
import type {BotMessagesNotify, MessageSenderFilter} from '@config/state';
import type {LangPackKey} from '@lib/langPack';
import ButtonMenu, {ButtonMenuItemOptionsVerifiable} from '@components/buttonMenu';
import createSubmenuTrigger from '@components/createSubmenuTrigger';
import getPeerThreadKey from '@appManagers/utils/messages/getPeerThreadKey';

type Choice<T> = {value: T | undefined, text: LangPackKey};

const SENDER_CHOICES: Choice<MessageSenderFilter>[] = [
  {value: undefined, text: 'SenderFilter.Everyone'},
  {value: 'people', text: 'SenderFilter.People'},
  {value: 'bots', text: 'SenderFilter.Bots'}
];

const NOTIFY_CHOICES: Choice<BotMessagesNotify>[] = [
  {value: undefined, text: 'SenderFilter.BotNotifications.AsChat'},
  {value: 'on', text: 'SenderFilter.BotNotifications.On'},
  {value: 'off', text: 'SenderFilter.BotNotifications.Off'}
];

function createChoiceSubmenu<T>(choices: Choice<T>[], current: T | undefined, onChoose: (value: T | undefined) => void) {
  return ButtonMenu({
    buttons: choices.map(({value, text}) => {
      const isChosen = value === current;
      return {
        icon: isChosen ? 'check' : undefined,
        emptyIcon: !isChosen,
        text,
        chosen: () => isChosen,
        onClick: () => onChoose(value)
      };
    })
  });
}

/** Whose messages a group shows, and whether bots' ones notify: for the chat's menu */
export default function createSenderFilterMenuButtons(chat: Chat, managers: AppManagers): ButtonMenuItemOptionsVerifiable[] {
  const {senderFilter} = chat;
  const getBotNotify = () => chat.appState.botMessagesNotify[getPeerThreadKey(chat.peerId, chat.threadId)];
  const verify = () => senderFilter.isAvailable() && !!(senderFilter.getSaved() || getBotNotify() || senderFilter.hasBots());

  return [createSubmenuTrigger({
    options: {icon: 'filter', text: 'SenderFilter.Show', verify},
    createSubmenu: () => createChoiceSubmenu(SENDER_CHOICES, senderFilter.getValue(), (value) => senderFilter.set(value)),
    direction: 'left-start'
  }), createSubmenuTrigger({
    options: {icon: 'bots', text: 'SenderFilter.BotNotifications', verify},
    createSubmenu: () => createChoiceSubmenu(NOTIFY_CHOICES, getBotNotify(), (value) => {
      managers.appNotificationsManager.setBotMessagesNotify({peerId: chat.peerId, threadId: chat.threadId}, value);
    }),
    direction: 'left-start'
  })];
}
