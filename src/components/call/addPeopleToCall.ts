import {toastNew} from '@components/toast';
import showConferenceLinkBox from '@components/call/showConferenceLinkBox';
import type CallInstance from '@lib/calls/callInstance';
import CALL_STATE from '@lib/calls/callState';
import callsController from '@lib/calls/callsController';
import groupCallsController from '@lib/calls/groupCallsController';
import {showCallAccount} from '@lib/calls/callAccount';
import {getAccountSession, getCurrentAccount, isSessionLeaving} from '@lib/accounts/getCurrentAccount';

/**
 * A 1-on-1 call's Add People (tdesktop `Panel::chooseSourceAndInvite`, calls_panel.cpp:490): the
 * people to call in are picked first, then the call becomes a conference and only they are called
 * in — the other side of the 1-on-1 follows through the migration on its own. "Invite via Link"
 * makes the conference too, and then shows its link.
 */
export default async function addPeopleToCall(instance: CallInstance): Promise<void> {
  // * an established call only: before that there is no one to hand over
  if(instance.connectionState !== CALL_STATE.CONNECTED) {
    toastNew({langPackKey: 'ConferenceCall.Invite.NotConnected'});
    return;
  }

  // * the people to pick are the call's account's: the tab goes back to it first
  const {managers, accountNumber} = instance;
  if(!await showCallAccount(accountNumber) || instance.isClosing) {
    return;
  }

  const {default: pickConferenceInvitees} = await import('@components/groupCall/pickConferenceInvitees');
  let viaLink = false;
  const peerIds = await pickConferenceInvitees({
    managers,
    accountNumber,
    excludePeerIds: [instance.interlocutorUserId.toPeerId()],
    occupiedSlots: 2,
    onInviteViaLink: () => {
      viaLink = true;
    }
  });

  if((!peerIds?.length && !viaLink) || instance.isClosing) {
    return;
  }

  let upgrade: Awaited<ReturnType<typeof callsController.upgradeToConference>>;
  try {
    upgrade = await callsController.upgradeToConference(instance);
  } catch(err) {
    // * what went wrong has been told already, and the 1-on-1 goes on - or the other side has moved it
    // * into a conference of its own, which takes over
    console.warn('add people: the call did not become a conference', err);
    return;
  }

  // * the conference made here, while it is the call in progress: nothing goes to one that replaced it
  const {conference, link} = upgrade;
  const isAlive = () => groupCallsController.isCurrentGroupCall(conference);
  if(viaLink) {
    // * the box is a screen of the conference's account: the tab goes back to it first, and a box
    // * for an account the tab has left meanwhile is not shown on another
    await showCallAccount(conference.accountNumber);
    const isShown = () => isAlive() &&
      getCurrentAccount() === conference.accountNumber &&
      !isSessionLeaving(getAccountSession());
    if(!isShown()) {
      return;
    }

    await showConferenceLinkBox(conference, link, isShown);
    return;
  }

  const {inviteIntoGroupCall} = await import('@components/groupCall/inviteParticipants');
  if(!isAlive()) {
    return;
  }

  await inviteIntoGroupCall(conference, 'conference', peerIds, isAlive);
}
