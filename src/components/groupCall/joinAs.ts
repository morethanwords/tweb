import showPickUserPopup from '@components/popups/pickUser';
import PeerTitle from '@components/peerTitle';
import wrapPeerTitle from '@components/wrappers/peerTitle';
import confirmationPopup from '@components/confirmationPopup';
import {toastNew} from '@components/toast';
import {i18n, LangPackKey} from '@lib/langPack';
import type {GroupCallJoinAsOptions} from '@appManagers/appGroupCallsManager';
import type {AppManagers} from '@lib/managers';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import groupCallsController from '@lib/calls/groupCallsController';
import {CallAccount, showCallAccount} from '@lib/calls/callAccount';

export type GroupCallJoinAsContext = 'join' | 'create' | 'switch';

const TITLES: {[context in GroupCallJoinAsContext]: [group: LangPackKey, channel: LangPackKey]} = {
  join: ['VoipGroupJoinAs', 'VoipChannelJoinAs'],
  create: ['VoiceChat.StartAs', 'VoiceChat.StartAs.Channel'],
  switch: ['VoipGroupDisplayAs', 'VoipGroupDisplayAs']
};

/** Not when the account is all we can be, nor when the running call is joined again as whoever was chosen for it before. */
export function shouldAskGroupCallJoinAs(options: GroupCallJoinAsOptions, myId: PeerId, hasCall: boolean) {
  const {peerIds} = options;
  if(!peerIds.length) {
    return false;
  }

  const onlyByMe = peerIds.length === 1 && peerIds[0] === myId;
  const byAlreadyUsed = options.savedPeerId !== undefined && hasCall;
  return !onlyByMe && !byAlreadyUsed;
}

export function canSwitchGroupCallJoinAs(options: GroupCallJoinAsOptions, myId: PeerId) {
  const {peerIds} = options;
  return peerIds.length > 1 || (peerIds.length === 1 && peerIds[0] !== myId);
}

export function pickGroupCallJoinAs(options: {
  joinAs: GroupCallJoinAsOptions,
  selected: PeerId,
  context: GroupCallJoinAsContext,
  isBroadcast: boolean,
  myId: PeerId
}): Promise<PeerId | undefined> {
  const {joinAs, selected, myId} = options;
  const peerIds = [selected, ...joinAs.peerIds.filter((peerId) => peerId !== selected)];
  return new Promise((resolve) => {
    let chosen: PeerId;
    showPickUserPopup({
      titleLangKey: TITLES[options.context][options.isBroadcast ? 1 : 0],
      peerType: ['custom'],
      getMoreCustom: async() => ({result: peerIds, isEnd: true}),
      noSearch: true,
      meAsSaved: false,
      sectionCaption: 'VoipGroupStartAsInfo',
      getSubtitleForElement: (peerId) => peerId === myId ? i18n('VoipGroupPersonalAccount') : undefined,
      onSelect: (picked) => {
        chosen = picked[0]?.peerId;
      },
      onClose: () => resolve(chosen)
    });
  });
}

export function saveGroupCallJoinAs(
  managers: AppManagers,
  peerId: PeerId,
  joinAsPeerId: PeerId,
  options: GroupCallJoinAsOptions
) {
  if(joinAsPeerId === options.savedPeerId) {
    return;
  }

  managers.appGroupCallsManager.saveDefaultGroupCallJoinAs(peerId, joinAsPeerId).catch((err) => {
    console.error('save default group call join-as failed', err);
  });
}

export async function showGroupCallJoinConfirmation(options: {
  peerId: PeerId,
  isBroadcast: boolean,
  accountNumber?: ActiveAccountNumber,
  callTitle?: string
}): Promise<boolean> {
  const {peerId, accountNumber, callTitle} = options;
  const title = await wrapPeerTitle({peerId, accountNumber, fromName: callTitle || undefined});
  try {
    await confirmationPopup({
      descriptionLangKey: options.isBroadcast ? 'VoiceChat.JoinConfirm.Channel' : 'VoiceChat.JoinConfirm',
      descriptionLangArgs: [title],
      button: {langKey: 'VoiceChat.Topbar.Join'}
    });
  } catch{
    return false;
  }

  return true;
}

export async function confirmGroupCallJoin(account: CallAccount, peerId: PeerId, callTitle?: string): Promise<boolean> {
  const {accountNumber, managers} = account;
  const isBroadcast = await managers.appChatsManager.isBroadcast(peerId.toChatId());
  if(!await showCallAccount(accountNumber)) {
    return false;
  }

  return showGroupCallJoinConfirmation({peerId, isBroadcast, accountNumber, callTitle});
}

/** `undefined` when the question was dismissed, the account when the list cannot be had. */
export async function chooseGroupCallJoinAs(options: {
  account: CallAccount,
  peerId: PeerId,
  hasCall: boolean,
  confirm?: boolean,
  callTitle?: string
}): Promise<PeerId | undefined> {
  const {account, peerId, hasCall} = options;
  const {accountNumber, managers, myId} = account;
  const confirmed = async(joinAsPeerId: PeerId) => {
    return !options.confirm || await confirmGroupCallJoin(account, peerId, options.callTitle) ? joinAsPeerId : undefined;
  };

  let joinAs: GroupCallJoinAsOptions;
  try {
    joinAs = await managers.appGroupCallsManager.getGroupCallJoinAs(peerId);
  } catch(err) {
    console.error('group call join-as list failed', err);
    return confirmed(myId);
  }

  if(!shouldAskGroupCallJoinAs(joinAs, myId, hasCall)) {
    return confirmed(joinAs.peerIds.length ? joinAs.defaultPeerId : myId);
  }

  const isBroadcast = await managers.appChatsManager.isBroadcast(peerId.toChatId());
  if(!await showCallAccount(accountNumber)) {
    return;
  }

  const chosen = await pickGroupCallJoinAs({
    joinAs,
    selected: joinAs.defaultPeerId,
    context: hasCall ? 'join' : 'create',
    isBroadcast,
    myId
  });

  if(chosen !== undefined) {
    saveGroupCallJoinAs(managers, peerId, chosen, joinAs);
  }

  return chosen;
}

export async function switchGroupCallJoinAs(options: {
  instance: GroupCallInstance,
  joinAs: GroupCallJoinAsOptions,
  isBroadcast: boolean
}): Promise<void> {
  const {instance, joinAs, isBroadcast} = options;
  const {accountNumber, managers} = instance;
  const isAlive = () => groupCallsController.isCurrentGroupCall(instance);
  const current = instance.selfPeerId;

  if(!await showCallAccount(accountNumber) || !isAlive()) {
    return;
  }

  const chosen = await pickGroupCallJoinAs({
    joinAs,
    selected: current,
    context: 'switch',
    isBroadcast,
    myId: instance.myId
  });
  if(chosen === undefined || chosen === current || !isAlive()) {
    return;
  }

  saveGroupCallJoinAs(managers, instance.chatId.toPeerId(true), chosen, joinAs);
  try {
    await groupCallsController.changeGroupCallJoinAs(instance, chosen);
  } catch(err) {
    console.error('switch group call join-as failed', err);
    if(isAlive()) {
      toastNew({langPackKey: 'Error.AnError'});
    }

    return;
  }

  if(isAlive()) {
    toastNew({
      langPackKey: isBroadcast ? 'VoipChannelUserChanged' : 'VoipGroupUserChanged',
      langPackArguments: [new PeerTitle({peerId: chosen, accountNumber}).element]
    });
  }
}
