import type {PeerType} from '@appManagers/appPeersManager';
import isNonSupportBot from '@appManagers/utils/bots/isNonSupportBot';
import canSendToUser from '@appManagers/utils/users/canSendToUser';
import {FormatterArguments, LangPackKey} from '@lib/langPack';
import rootScope from '@lib/rootScope';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import showPeerPopup, {PopupPeerButtonCallbackCheckboxes, PopupPeerOptions} from '@components/popups/peer';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {AppManagers} from '@lib/managers';
import showLeaveAsCreatorPopup from '@components/popups/leaveAsCreator';
import {toggleBotBlocked} from '@components/blockUserMenu';

/**
 * Leaves a group or a channel, and with `flush` clears what is left of it here as well: a basic
 * group stays in the list with its history once we have left it, a channel goes with the leave
 */
export function leaveChat(peerId: PeerId, flush: boolean | undefined, managers: AppManagers) {
  const promise = managers.appChatsManager.leave(peerId.toChatId());
  if(!flush) return promise;

  const flushHistory = () => managers.appMessagesManager.flushHistory({peerId});
  return promise.then(flushHistory, async(err) => {
    // * a basic group one has already left refuses to be left again, and still has to go (as tdesktop's deleteConversation)
    if(await managers.appChatsManager.isChannel(peerId.toChatId())) throw err;
    return flushHistory();
  });
}

export default async function showDeleteDialogPopup(
  peerId: PeerId,
  peerType?: PeerType,
  onSelect?: (promise: Promise<any>) => void,
  threadId?: number,
  monoforumParentPeerId?: number
) {
  const managers = bindManagersToSession(rootScope.managers);
  const isSavedDialog = await managers.appPeersManager.isSavedDialog(peerId, threadId);

  const peerTitleElement = await wrapPeerTitle({
    peerId: isSavedDialog ? threadId : peerId,
    threadId: isSavedDialog ? undefined : threadId,
    meAsNotes: isSavedDialog
  });

  if(peerType === undefined) {
    peerType = await managers.appPeersManager.getDialogType(monoforumParentPeerId || peerId, monoforumParentPeerId ? peerId : threadId);
  }

  const leave = (flush?: boolean) => {
    // * leaves whether or not anyone wants the request: `onSelect?.(leaveChat())` skipped it without one
    const promise = leaveChat(peerId, flush, managers);
    onSelect?.(promise);
    return promise;
  };

  const callbackLeave = (e: MouseEvent, checked?: PopupPeerButtonCallbackCheckboxes, flush?: boolean) => {
    leave(flush ?? (checkboxes ? !!checked?.size : undefined));
  };

  const callbackDelete = (e: MouseEvent, checked?: PopupPeerButtonCallbackCheckboxes) => {
    let promise: Promise<any>;

    if(monoforumParentPeerId) {
      promise = managers.appMessagesManager.flushHistory({peerId: monoforumParentPeerId, justClear: false, revoke: true, monoforumThreadId: peerId});
    } else if(isSavedDialog) {
      promise = managers.appMessagesManager.flushHistory({peerId, justClear: false, revoke: true, threadOrSavedId: threadId});
    } else if(threadId) {
      promise = managers.appMessagesManager.flushHistory({peerId, justClear: false, revoke: true, threadOrSavedId: threadId});
    } else if(peerId.isUser()) {
      promise = managers.appMessagesManager.flushHistory({peerId, justClear: false, revoke: checkboxes ? !!checked?.has('DeleteMessagesOptionAlso') : undefined});
      if(checked?.has('lng_profile_block_bot')) toggleBotBlocked(peerId, true, managers);
    } else {
      if(checked?.size) {
        promise = managers.appChatsManager.delete(peerId.toChatId());
      } else {
        // * only the owner has this choice of deleting the chat or just leaving it
        showLeaveAsCreatorPopup({peerId, managers, leave: () => leave(peerType === 'group' || undefined)});
        return;
      }
    }

    onSelect?.(promise);
  };

  let title: LangPackKey | undefined,
    titleArgs: FormatterArguments | undefined,
    description: LangPackKey | undefined,
    descriptionArgs: FormatterArguments | undefined,
    buttons: PopupPeerOptions['buttons'],
    checkboxes: PopupPeerOptions['checkboxes'];
  switch(peerType) {
    case 'channel': {
      if(await managers.appChatsManager.hasRights(peerId.toChatId(), 'delete_chat')) {
        title = 'ChannelDeleteMenu';
        description = 'AreYouSureDeleteAndExitChannel';
        buttons = [{
          langKey: 'ChannelDeleteMenu',
          isDanger: true,
          callback: callbackDelete
        }];

        checkboxes = [{
          text: 'DeleteChannelForAll'
        }];
      } else {
        title = 'LeaveChannelMenu';
        description = 'ChannelLeaveAlertWithName';
        descriptionArgs = [peerTitleElement];
        buttons = [{
          langKey: 'LeaveChannel',
          isDanger: true,
          callback: callbackLeave
        }];
      }

      break;
    }

    case 'monoforum': {
      title = 'LeaveMonoforum';
      description = 'MonoforumLeaveAlertWithName';
      descriptionArgs = [peerTitleElement];
      buttons = [{
        langKey: 'LeaveMonoforum',
        isDanger: true,
        callback: callbackLeave
      }];
      break;
    }

    case 'monoforum_thread': {
      title = 'DeleteChatUser';
      description = 'AreYouSureDeleteThisChatWithUser';
      descriptionArgs = [peerTitleElement];

      buttons = [{
        langKey: 'DeleteChatUser',
        isDanger: true,
        callback: callbackDelete
      }];
      break;
    }
    case 'chat': {
      title = 'DeleteChatUser';
      description = 'DeleteChat.HistoryWithUser';
      descriptionArgs = [peerTitleElement];

      buttons = [{
        langKey: 'DeleteChatUser',
        isDanger: true,
        callback: callbackDelete
      }];

      const user = await managers.appUsersManager.getUser(peerId.toUserId());
      if(user.pFlags.deleted) break;
      if(isNonSupportBot(user)) {
        if(canSendToUser(user)) checkboxes = [{text: 'lng_profile_block_bot'}];
        break;
      }

      checkboxes = [{
        text: 'DeleteMessagesOptionAlso',
        textArgs: [
          await wrapPeerTitle({peerId})
        ]
      }];

      break;
    }

    case 'saved': {
      title = 'DeleteChatUser';
      description = 'DeleteChat.AllSavedMessages';
      buttons = [{
        langKey: 'DeleteChatUser',
        isDanger: true,
        callback: callbackDelete
      }];

      break;
    }

    case 'savedDialog': {
      title = 'DeleteChatUser';
      description = 'DeleteSavedDialogDescription';
      descriptionArgs = [peerTitleElement];
      buttons = [{
        langKey: 'DeleteChatUser',
        isDanger: true,
        callback: callbackDelete
      }];

      break;
    }

    case 'megagroup':
    case 'group':
    case 'botforum_thread': {
      if(threadId) {
        title = 'DeleteTopics';
        titleArgs = [1];
        description = 'DeleteSelectedTopic';
        descriptionArgs = [peerTitleElement];
        buttons = [{
          langKey: 'Delete',
          isDanger: true,
          callback: callbackDelete
        }];
      } else if(await managers.appChatsManager.hasRights(peerId.toChatId(), 'delete_chat')) {
        title = 'DeleteMegaMenu';
        description = 'AreYouSureDeleteAndExit';
        buttons = [{
          langKey: 'DeleteMegaMenu',
          isDanger: true,
          callback: callbackDelete
        }];

        checkboxes = [{
          text: 'DeleteChat.DeleteGroupForAll'
        }];
      } else {
        const isBasicGroup = peerType === 'group';
        title = 'LeaveMegaMenu';
        description = isBasicGroup ? 'AreYouSureDeleteAndExitName' : 'MegaLeaveAlertWithName';
        descriptionArgs = [peerTitleElement];
        buttons = [{
          langKey: isBasicGroup ? 'DeleteChatUser' : 'LeaveMegaMenu',
          isDanger: true,
          callback: (e, checkboxes) => callbackLeave(e, checkboxes, isBasicGroup)
        }];
      }

      break;
    }
  }

  showPeerPopup('popup-delete-chat', {
    peerId,
    threadId,
    titleLangKey: title,
    titleLangArgs: titleArgs,
    descriptionLangKey: description,
    descriptionLangArgs: descriptionArgs,
    buttons,
    checkboxes
  });
}
