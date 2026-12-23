import showGroupCallInviteLinkBox, {type GroupCallInviteLinks} from '@components/call/inviteLinkBox';
import {toastNew} from '@components/toast';
import type {GroupCall} from '@layer';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import {showCallAccount} from '@lib/calls/callAccount';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import showConferenceLinkBox from '@components/call/showConferenceLinkBox';

/** `isAlive` guards every await: it must return false once the surface that started the share is gone. The listener link always, the speaker link (`can_self_unmute`) for who can manage the call unless RTMP; a failed speaker link leaves the listener one alone, a failed listener link is an error, never the chat's invite link. A conference's link goes to the Call Link box */
export default async function shareGroupCallInviteLink(
  instance: GroupCallInstance,
  options: {isAlive?: () => boolean} = {}
): Promise<void> {
  const isAlive = options.isAlive ?? (() => true);
  const {managers} = instance;
  const isRtmp = !!(instance.groupCall as GroupCall.groupCall)?.pFlags?.rtmp_stream;

  const exportSpeaker = async(): Promise<string> => {
    if(instance.e2e || isRtmp || !instance.chatId) return;
    try {
      if(!(await managers.appChatsManager.hasRights(instance.chatId, 'manage_call'))) return;
      return await managers.appGroupCallsManager.exportGroupCallInvite(instance.id, true);
    } catch(err) {
      console.error('export group call speaker invite failed', err);
    }
  };

  let links: GroupCallInviteLinks;
  try {
    const [listener, speaker] = await Promise.all([
      managers.appGroupCallsManager.exportGroupCallInvite(instance.id),
      exportSpeaker()
    ]);
    links = {listener, speaker: speaker || undefined};
  } catch(err) {
    if(!isAlive()) return;
    console.error('export group call invite failed', err);
    toastNew({langPackKey: 'Error.AnError'});
    return;
  }

  if(!isAlive()) return;

  // * the switch closes the surface that started the share: from then on the call is what has to last
  let isStillWanted = isAlive;
  if(instance.accountNumber !== getCurrentAccount()) {
    if(!await showCallAccount(instance.accountNumber)) return;
    isStillWanted = () => !instance.isClosing;
    if(!isStillWanted()) return;
  }

  try {
    if(instance.e2e) {
      await showConferenceLinkBox(instance, links.listener, isStillWanted);
      return;
    }

    showGroupCallInviteLinkBox(links);
  } catch(err) {
    if(!isStillWanted()) return;
    console.error('open share invite popup failed', err);
    toastNew({langPackKey: 'Error.AnError'});
  }
}
