import type {GroupCall} from '@layer';
import type GroupCallInstance from '@lib/calls/groupCallInstance';

/**
 * A conference's link handed over in the Call Link box, the way tdesktop does (`ShowConferenceCallLinkBox`,
 * calls_group_panel.cpp:1087): the box carries copy, share and the link's own menu. Imported on demand,
 * since the box reaches back into the call stack; `isAlive` says whether it is still wanted once loaded.
 */
export default async function showConferenceLinkBox(
  conference: GroupCallInstance,
  link: string,
  isAlive: () => boolean
): Promise<void> {
  const {default: showCallLinkPopup} = await import('@components/call/callLinkPopup');
  if(!isAlive()) return;

  showCallLinkPopup({
    link,
    callId: conference.id,
    canManage: !!(conference.groupCall as GroupCall.groupCall)?.pFlags?.creator
  });
}
