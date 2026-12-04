import showGroupCallInviteLinkBox, {type GroupCallInviteLinks} from '@components/call/inviteLinkBox';
import {toastNew} from '@components/toast';
import type {GroupCall} from '@layer';
import type GroupCallInstance from '@lib/calls/groupCallInstance';
import {showCallAccount} from '@lib/calls/callAccount';
import {getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import showConferenceLinkBox from '@components/call/showConferenceLinkBox';

/**
 * Export the call's own invite link and hand it to the sharing picker — the
 * `Share Link` affordance tdesktop offers both in the call menu and as the
 * first row of the invite box (calls_group_invite_controller.cpp:661).
 *
 * The links follow tdesktop's ShareInviteLinkAction (calls_group_settings.cpp
 * ~916-966): the listener link always, and beside it the speaker link
 * (`can_self_unmute`) for someone who can manage the call — the creator or an
 * admin with `manage_call` in the call's chat, decided here so every entry point
 * applies the same rule — unless the call is an RTMP stream. A speaker link that
 * fails to come leaves the listener link alone in the box; a listener link that
 * fails is an error, never the host chat's invite link instead. A conference
 * has no chat and no speaker link: its listener link goes to the Call Link box.
 *
 * `isAlive` guards every await: it must return false once the surface that
 * started the share is gone (popup closed, call left, another call took over).
 * The link goes to the chats of the call's account, which the tab switches back
 * to first when it shows another one — closing that surface on its own.
 */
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
      // A conference link goes to the Call Link box, not straight to the sharing picker, which
      // offers no way to just take the link.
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
