import type ChatInput from '@components/chat/input';
import AutocompleteHelperController from '@components/chat/autocompleteHelperController';
import AutocompletePeerHelper from '@components/chat/autocompletePeerHelper';
import {AppManagers} from '@lib/managers';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import rootScope from '@lib/rootScope';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';

export default class MentionsHelper extends AutocompletePeerHelper {
  constructor(
    appendTo: HTMLElement,
    controller: AutocompleteHelperController,
    chatInput: ChatInput,
    private managers: AppManagers
  ) {
    super(
      appendTo,
      controller,
      'mentions-helper',
      (target) => {
        const peerIdStr = (target as HTMLElement).dataset.peerId;
        if(!peerIdStr) return;
        const peerId = peerIdStr.toPeerId();
        chatInput.mentionUser(peerId, true);
      },
      'Mention'
    );
  }

  public checkQuery(
    query: string,
    peerId: PeerId,
    fromStart: boolean,
    topMsgId: number,
    global?: boolean,
    includeGuestBots?: boolean
  ) {
    const managers = bindManagersToSession(this.managers);
    const trimmed = query.trim(); // check that there is no whitespace
    if(query.length !== trimmed.length) return false;

    const middleware = this.controller.getMiddleware();
    managers.appProfileManager.getMentions(
      peerId && peerId.toChatId(),
      trimmed,
      fromStart,
      topMsgId,
      global,
      includeGuestBots
    ).then(async(peerIds) => {
      if(!middleware()) return;

      peerIds = peerIds.filter((peerId) => peerId !== rootScope.myId);

      const queryUsername = trimmed.slice(1).toLowerCase();
      const p = peerIds.map(async(peerId) => {
        const user = await managers.appUsersManager.getUser(peerId);
        const username = getPeerActiveUsernames(user)[0];
        if(!global && username?.toLowerCase() === queryUsername) return;

        return {
          peerId,
          description: username ? '@' + username : undefined
        };
      });

      const out = (await Promise.all(p)).filter((row) => !!row);
      if(!middleware()) return;
      this.render(out, middleware);
    });

    return true;
  }
}
