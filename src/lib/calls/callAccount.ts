import {getAccountSwitchingTo, getCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {ActiveAccountNumber} from '@lib/accounts/types';
import bindManagersToAccount from '@lib/accounts/bindManagersToAccount';
import type {AppManagers, ReadingManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

/** A call keeps the managers and identity of the account it was placed or answered on, whichever account the tab shows; that account's call events still reach the tab */
export type CallAccount = {
  accountNumber: ActiveAccountNumber,
  managers: AppManagers,
  myId: PeerId
};

export function captureCallAccount(managers: ReadingManagers): CallAccount {
  const accountNumber = getCurrentAccount();
  return {
    accountNumber,
    managers: bindManagersToAccount(managers, accountNumber),
    myId: rootScope.myId
  };
}

export function getCallAccountOf({accountNumber, managers, myId}: CallAccount): CallAccount {
  return {accountNumber, managers, myId};
}

// * `ended`: a call over in this tab, whose account still has a last word to say about it
type HeldCall = {accountNumber: ActiveAccountNumber, id?: string, ended?: boolean};
const heldCalls: Set<HeldCall> = new Set();

export type CallHold = ReturnType<typeof holdCall>;

/** What is said about a call comes from its own account only: another account may follow the same call and sees it otherwise (ourselves not as ourselves) */
export function holdCall(accountNumber: ActiveAccountNumber) {
  const held: HeldCall = {accountNumber};
  heldCalls.add(held);
  return {
    setId: (id: string | number) => {
      held.id = id === undefined ? undefined : '' + id;
    },
    release: () => {
      heldCalls.delete(held);
    }
  };
}

/** The server's word on an ended 1-on-1 call (phoneCallDiscarded, may ask for a rating) can come after, from the call's account still; nothing lives in the tab, so a reload would end nothing */
export function holdEndedCall(accountNumber: ActiveAccountNumber, id: string | number) {
  const held: HeldCall = {accountNumber, id: '' + id, ended: true};
  heldCalls.add(held);
  return () => {
    heldCalls.delete(held);
  };
}

function getCallOwner(callId: string | number) {
  const id = '' + callId;
  for(const held of heldCalls) {
    if(held.id === id) {
      return held.accountNumber;
    }
  }
}

function getCallEventCallId(name: string, args: any[]): string | number | undefined {
  const [payload] = args;
  switch(name) {
    case 'call_update':
    case 'group_call_update':
      return payload?.id;
    case 'call_signaling':
    case 'group_call_chain_blocks':
    case 'group_call_messages':
    case 'group_call_encrypted_message':
      return payload?.callId;
    case 'group_call_participant':
    case 'group_call_pending_invites':
      return payload?.groupCallId;
  }
}

/** `undefined` when the event is not about a call living here */
export function takesCallEvent(name: string, args: any[], accountNumber: ActiveAccountNumber): boolean | undefined {
  const callId = getCallEventCallId(name, args);
  const owner = callId !== undefined ? getCallOwner(callId) : undefined;
  return owner ? owner === accountNumber : undefined;
}

/** A reload would end what lives here. */
export function hasCallInTab() {
  for(const held of heldCalls) {
    if(!held.ended) {
      return true;
    }
  }

  return false;
}

/** Switches the tab to the call's account before its screen opens something of it; false when the tab does not show that account, and nothing is opened on another */
export async function showCallAccount(accountNumber: ActiveAccountNumber) {
  // * what the call's screen opens is shown: the sign-in of an account added over the app gives way to it
  hotReloadGuard.closeAddAccount?.();
  // * a switch under way would close what opens now: it goes behind it
  if(accountNumber === getCurrentAccount() && !getAccountSwitchingTo()) {
    return true;
  }

  return hotReloadGuard.switchAccount(accountNumber);
}
