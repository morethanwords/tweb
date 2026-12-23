import type {Chat, ChatFull, InputGroupCall} from '@layer';
import type {GroupCallId} from '@appManagers/appGroupCallsManager';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {T_ME} from '@helpers/copyContact';

export type GroupCallShareInviteAction =
  {kind: 'call'} |
  {kind: 'copy', link: string} |
  {kind: 'createInvite'};

export function decideGroupCallShareInvite(options: {
  chat: Chat,
  chatFull: ChatFull,
  callId: GroupCallId,
  canCreateInvite: boolean
}): GroupCallShareInviteAction | undefined {
  const {chat, chatFull, callId, canCreateInvite} = options;
  if(!chat || !chatFull) return;

  const currentCall = (chatFull as ChatFull.channelFull).call as InputGroupCall.inputGroupCall;
  const isCurrentCall = !!currentCall && String(currentCall.id) === String(callId);
  const isChannel = chat._ === 'channel';
  const isMegagroup = isChannel && !!chat.pFlags.megagroup;
  const username = isChannel ? getPeerActiveUsernames(chat)[0] : undefined;

  if(username && isCurrentCall) {
    return {kind: 'call'};
  }

  if(isMegagroup && username) {
    return {kind: 'copy', link: T_ME + username};
  }

  if(!isMegagroup && chat._ !== 'chat') {
    return;
  }

  const invite = (chatFull as ChatFull.chatFull).exported_invite;
  if(invite?._ === 'chatInviteExported') {
    return {kind: 'copy', link: invite.link};
  }

  return canCreateInvite ? {kind: 'createInvite'} : undefined;
}
