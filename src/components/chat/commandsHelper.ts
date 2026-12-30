import type ChatInput from '@components/chat/input';
import AutocompleteHelperController from '@components/chat/autocompleteHelperController';
import AutocompletePeerHelper from '@components/chat/autocompletePeerHelper';
import {AppManagers} from '@lib/managers';
import processPeerFullForCommands from '@components/chat/processPeerFullForCommands';
import hideCommandAutocomplete from '@components/chat/hideCommandAutocomplete';
import apiManagerProxy from '@lib/apiManagerProxy';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

export default class CommandsHelper extends AutocompletePeerHelper {
  constructor(
    appendTo: HTMLElement,
    controller: AutocompleteHelperController,
    chatInput: ChatInput,
    private managers: AppManagers
  ) {
    super(appendTo,
      controller,
      'commands-helper',
      (target, byTab) => {
        const targetElement = target as HTMLElement;
        const peerIdStr = targetElement.dataset.peerId;
        const nameEl = target.querySelector(`.${AutocompletePeerHelper.BASE_CLASS_LIST_ELEMENT}-name`);
        if(!peerIdStr || !nameEl) {
          return;
        }

        const botPeerId = peerIdStr.toPeerId();
        let text = nameEl.textContent ?? '';
        if(chatInput.chat.peerId.isAnyChat()) {
          const username = getPeerActiveUsernames(apiManagerProxy.getPeer(botPeerId))[0];
          if(username) {
            text += '@' + username;
          }
        }

        const ephemeralReceiverId = chatInput.chat.peerId.isAnyChat() &&
          targetElement.dataset.ephemeral === '1' ?
          botPeerId.toUserId() :
          undefined;
        hideCommandAutocomplete(controller);
        if(byTab) return chatInput.insertAtCaret(text + ' ');
        return chatInput.sendBotCommand(text, ephemeralReceiverId);
      },
      'Chat.BotCommands'
    );
  }

  public async checkQuery(query: string, peerId: PeerId) {
    const managers = bindManagersToSession(this.managers);
    const [isBot, isGroup] = await Promise.all([
      managers.appUsersManager.isBot(peerId),
      managers.appPeersManager.isAnyGroup(peerId)
    ]);
    if(!isBot && !isGroup) {
      return false;
    }

    const middleware = this.controller.getMiddleware();
    managers.appProfileManager.getProfileByPeerId(peerId).then((full) => {
      if(!middleware()) {
        return;
      }

      const filtered = processPeerFullForCommands(peerId, full, query);
      this.render(filtered, middleware);
    });

    return true;
  }
}
