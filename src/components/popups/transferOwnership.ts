import type {InputCheckPasswordSRP} from '@layer';
import type {AppManagers} from '@lib/managers';
import {getAddMembersErrorLangKey} from '@components/addChatUsers';
import confirmationPopup from '@components/confirmationPopup';
import showPasswordCheckError, {isPasswordCheckError} from '@components/popups/passwordCheckError';
import settledPasswordPopup from '@components/popups/settledPasswordPopup';
import {toastNew} from '@components/toast';
import toastError from '@components/toastError';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import {getManagersSession, isSessionLeaving} from '@lib/accounts/getCurrentAccount';
import {i18n, LangPackKey} from '@lib/langPack';

type TransferOptions = {
  chatId: ChatId,
  userId: UserId,
  managers: AppManagers,
  /** The owner hands the chat over to leave it: the confirmation says so */
  leaving?: boolean
};

function getTransferErrorLangKey(err: ApiError, isBroadcast: boolean): LangPackKey {
  const type: string = err.type;
  switch(type) {
    case 'PARTICIPANT_MISSING':
    case 'USER_NOT_PARTICIPANT': return 'OwnershipTransfer.Error.NotMember';
    case 'CHAT_CREATOR_REQUIRED': return 'OwnershipTransfer.Error.NotOwner';
    case 'ADMINS_TOO_MUCH': return isBroadcast ? 'OwnershipTransfer.Error.AdminsChannel' : 'OwnershipTransfer.Error.AdminsGroup';
    case 'USER_CHANNELS_TOO_MUCH': return 'OwnershipTransfer.Error.UserChats';
    case 'CHANNELS_ADMIN_PUBLIC_TOO_MUCH': return 'OwnershipTransfer.Error.UserPublicChats';
    case 'CHANNELS_ADMIN_LOCATED_TOO_MUCH': return 'OwnershipTransfer.Error.UserLocatedChats';
  }

  return type?.startsWith('FLOOD_WAIT_') ? 'PasscodeLock.TooManyAttempts' : getAddMembersErrorLangKey(err, isBroadcast);
}

export const getTransferTitleLangKey = (isBroadcast: boolean): LangPackKey => {
  return isBroadcast ? 'OwnershipTransfer.Channel' : 'OwnershipTransfer.Group';
};

/** Resolves with whether the chat has a new owner now; what went wrong is already said */
export default async function showTransferOwnershipPopup({chatId, userId, managers, leaving}: TransferOptions): Promise<boolean> {
  const peerId = chatId.toPeerId(true);
  const getUserTitle = () => wrapPeerTitle({peerId: userId.toPeerId(false), onlyFirstName: true});
  const transfer = (password?: InputCheckPasswordSRP) => managers.appChatsManager.editCreator(chatId, userId, password);
  let isBroadcast = false;

  const isLeaving = () => isSessionLeaving(getManagersSession(managers));

  const showError = async(err: ApiError) => {
    if(isLeaving()) {
      return;
    }

    if(isPasswordCheckError(err)) {
      const about = i18n(isBroadcast ? 'OwnershipTransfer.Check.Channel' : 'OwnershipTransfer.Check.Group', [await getUserTitle()]);
      showPasswordCheckError(err, about, managers);
      return;
    }

    const langPackKey = getTransferErrorLangKey(err, isBroadcast);
    if(langPackKey === 'Error.AnError') toastError(err, 'transfer ownership error', managers);
    else toastNew({langPackKey});
  };

  try {
    isBroadcast = await managers.appChatsManager.isBroadcast(chatId);
    await transfer();
  } catch(err) {
    if((err as ApiError)?.type !== 'PASSWORD_HASH_INVALID') {
      await showError(err as ApiError);
      return false;
    }
  }

  const [chatTitle, userTitle] = await Promise.all([wrapPeerTitle({peerId}), getUserTitle()]);
  let confirmLangKey: LangPackKey = 'OwnershipTransfer.ChangeOwner';
  if(leaving) {
    confirmLangKey = isBroadcast ? 'LeaveAsOwner.AppointAndLeaveChannel' : 'LeaveAsOwner.AppointAndLeaveGroup';
  }

  try {
    await confirmationPopup({
      managers,
      peerId,
      titleLangKey: getTransferTitleLangKey(isBroadcast),
      descriptionLangKey: 'OwnershipTransfer.Text',
      descriptionLangArgs: [chatTitle, userTitle],
      button: {langKey: confirmLangKey, isDanger: true}
    });
  } catch{
    return false;
  }

  try {
    await settledPasswordPopup({
      titleLangKey: 'TwoStepVerification',
      descriptionLangKey: 'OwnershipTransfer.EnterPassword',
      button: {langKey: confirmLangKey},
      callback: transfer
    });
  } catch(err) {
    if(err) await showError(err as ApiError);
    return false;
  }

  const newOwnerTitle = await getUserTitle();
  if(!isLeaving()) {
    toastNew({
      langPackKey: isBroadcast ? 'OwnershipTransfer.DoneChannel' : 'OwnershipTransfer.DoneGroup',
      langPackArguments: [newOwnerTitle]
    });
  }

  return true;
}
