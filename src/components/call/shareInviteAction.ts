import type {Chat, ChatFull, InputGroupCall} from '@layer';
import type {GroupCallId} from '@appManagers/appGroupCallsManager';
import getPeerActiveUsernames from '@appManagers/utils/peers/getPeerActiveUsernames';
import {T_ME} from '@helpers/copyContact';

/**
 * What "Share Invite Link" in a video chat's settings does, by the call's chat — tdesktop's
 * calls_group_settings.cpp (~612-680):
 *
 * - a public channel or supergroup whose current call is the one shown: the call's own links (`call`);
 * - a public supergroup with another call, or none: its `t.me/<username>` link, copied;
 * - a basic group or a private supergroup: its invite link, copied — the one it has, or, for
 *   someone who may make one (`invite_links`: the creator or an admin who invites), one made on the
 *   click (`createInvite`);
 * - anything else (a private channel, a public channel with another call, a group with no link
 *   and no right to make one): no row.
 */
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
