import {describe, expect, it, test, vi} from 'vitest';
import '@helpers/peerIdPolyfill';

vi.mock('@lib/accounts/accountController', () => ({default: {}}));
vi.mock('@lib/rootScope', () => ({default: {myId: 77}}));
vi.mock('@lib/calls/groupCallsController', () => ({
  default: {reserveConferenceTransition: vi.fn()}
}));

import AppAccountManager from '@appManagers/appAccountManager';
import {captureCallAccount, getCallAccountOf, hasCallInTab, holdCall, holdEndedCall, takesCallEvent} from '@lib/calls/callAccount';
import bindManagersToAccount, {registerAccountBinder} from '@lib/accounts/bindManagersToAccount';
import {getCurrentAccount, setCurrentAccount} from '@lib/accounts/getCurrentAccount';
import {CallTransitionCoordinator} from '@lib/calls/callTransitionCoordinator';
import {CallLogMessage, getCallLogDirection, groupCallLogMessages} from '@lib/calls/helpers/callLog';
import CALL_STATE from '@lib/calls/callState';
import getHangUpReason from '@lib/calls/helpers/getHangUpReason';
import deferred from './helpers/deferred';

test('a call ended before the peer answers is missed for them, any other is hung up', () => {
  const reason = (isOutgoing: boolean, connectionState: CALL_STATE) => getHangUpReason({isOutgoing, connectionState});
  expect(reason(true, CALL_STATE.REQUESTING)).toBe('phoneCallDiscardReasonMissed');
  expect(reason(true, CALL_STATE.PENDING)).toBe('phoneCallDiscardReasonMissed');
  expect(reason(true, CALL_STATE.CONNECTED)).toBe('phoneCallDiscardReasonHangup');
  expect(reason(false, CALL_STATE.PENDING)).toBe('phoneCallDiscardReasonHangup');
});

describe('AppAccountManager.isCallRequestsDisabled', () => {
  function makeManager(result: Promise<unknown>) {
    const manager = new AppAccountManager();
    manager.getAuthorizations = vi.fn(() => result) as any;
    return manager;
  }

  const authorization = (current: boolean, disabled: boolean) => ({
    _: 'authorization',
    hash: current ? '1' : '2',
    pFlags: {
      ...(current ? {current: true} : {}),
      ...(disabled ? {call_requests_disabled: true} : {})
    }
  });

  it('reads the flag of the current session only', async() => {
    const disabledHere = makeManager(Promise.resolve({
      authorizations: [authorization(false, false), authorization(true, true)]
    }));
    const disabledElsewhere = makeManager(Promise.resolve({
      authorizations: [authorization(false, true), authorization(true, false)]
    }));

    await expect(disabledHere.isCallRequestsDisabled()).resolves.toBe(true);
    await expect(disabledElsewhere.isCallRequestsDisabled()).resolves.toBe(false);
  });

  it('counts a failed fetch as enabled', async() => {
    const manager = makeManager(Promise.reject(new Error('NETWORK_BAD_REQUEST')));

    await expect(manager.isCallRequestsDisabled()).resolves.toBe(false);
  });
});

describe('callAccount', () => {
  it('ties the tab\'s managers to the account the tab shows when the call starts', () => {
    const followsTab = {name: 'follows the tab'};
    const tiedTo: number[] = [];
    registerAccountBinder(followsTab, {
      bind: (accountNumber) => {
        tiedTo.push(accountNumber);
        return {name: 'tied', accountNumber};
      },
      session: () => followsTab
    });

    const account = captureCallAccount(followsTab as any);

    expect(account).toEqual({
      accountNumber: getCurrentAccount(),
      managers: {name: 'tied', accountNumber: getCurrentAccount()},
      myId: 77
    });
    expect(tiedTo).toEqual([getCurrentAccount()]);
  });

  it('keeps managers already tied to an account, and a test\'s, as they are', () => {
    const managers = {name: 'already tied'};

    expect(bindManagersToAccount(managers, 2)).toBe(managers);
    expect(captureCallAccount(managers as any).managers).toBe(managers);
  });

  it('carries the account of a call over to the one that takes over from it', () => {
    const call = {accountNumber: 2, managers: {}, myId: 5, other: 'not an account'};

    expect(getCallAccountOf(call as any)).toEqual({accountNumber: 2, managers: call.managers, myId: 5});
  });

  it('takes what is said about a call living here from its own account only', () => {
    const shown = getCurrentAccount();
    const other = shown === 1 ? 2 : 1;
    const call = holdCall(other);
    call.setId('700');

    expect(takesCallEvent('group_call_participant', [{groupCallId: '700'}], shown)).toBe(false);
    expect(takesCallEvent('group_call_participant', [{groupCallId: 700}], other)).toBe(true);
    expect(takesCallEvent('group_call_update', [{id: '700'}], other)).toBe(true);
    expect(takesCallEvent('group_call_chain_blocks', [{callId: '700'}], shown)).toBe(false);
    expect(takesCallEvent('group_call_messages', [{callId: '700'}], shown)).toBe(false);
    expect(takesCallEvent('group_call_encrypted_message', [{callId: 700}], other)).toBe(true);
    expect(takesCallEvent('group_call_update', [{id: '701'}], other)).toBeUndefined();
    expect(takesCallEvent('history_append', [{peerId: 1}], other)).toBeUndefined();

    const p2p = holdCall(other);
    expect(takesCallEvent('call_update', [{id: '800'}], shown)).toBeUndefined();
    p2p.setId('800');
    expect(takesCallEvent('call_signaling', [{callId: '800'}], shown)).toBe(false);
    expect(takesCallEvent('call_update', [{id: '800'}], other)).toBe(true);

    call.release();
    p2p.release();
    expect(takesCallEvent('group_call_participant', [{groupCallId: '700'}], shown)).toBeUndefined();
  });

  it('knows a reload would end a call - or an invitation still ringing - living in the tab', () => {
    expect(hasCallInTab()).toBe(false);
    const invitation = holdCall(getCurrentAccount());
    expect(hasCallInTab()).toBe(true);
    invitation.release();
    expect(hasCallInTab()).toBe(false);
  });

  it('hears the last word on an ended call from its account, with nothing left in the tab', () => {
    const shown = getCurrentAccount();
    const other = shown === 1 ? 2 : 1;
    const release = holdEndedCall(other, '900');

    expect(takesCallEvent('call_update', [{id: '900'}], other)).toBe(true);
    expect(takesCallEvent('call_update', [{id: '900'}], shown)).toBe(false);
    expect(hasCallInTab()).toBe(false);

    release();
    expect(takesCallEvent('call_update', [{id: '900'}], other)).toBeUndefined();
  });

  it('still names the call\'s account after the tab has switched away from it', () => {
    const shown = getCurrentAccount();
    const followsTab = {};
    registerAccountBinder(followsTab, {bind: (accountNumber) => ({accountNumber}), session: () => followsTab});

    try {
      const account = captureCallAccount(followsTab as any);
      setCurrentAccount(shown === 1 ? 2 : 1);

      expect(account.accountNumber).toBe(shown);
      expect(account.managers).toEqual({accountNumber: shown});
    } finally {
      setCurrentAccount(shown);
    }
  });
});

describe('call transition coordinator', () => {
  function makeCoordinator() {
    let reservations = 0;
    const reserve = vi.fn(() => {
      ++reservations;
      let released = false;
      return Promise.resolve(() => {
        if(released) return;
        released = true;
        --reservations;
      });
    });
    const coordinator = new CallTransitionCoordinator(reserve);
    return {coordinator, reserve, reservations: () => reservations};
  }

  it.each([
    'P2P callUser',
    'legacy group call',
    'RTMP live stream'
  ])('reserves before the %s transition awaits and holds through completion', async() => {
    const {coordinator, reserve, reservations} = makeCoordinator();
    const pending = deferred();
    let started = false;

    const transition = coordinator.run(async() => {
      started = true;
      await pending.promise;
    });

    expect(reserve).toHaveBeenCalledTimes(1);
    expect(reservations()).toBe(1);
    await vi.waitFor(() => expect(started).toBe(true));
    expect(reservations()).toBe(1);

    pending.resolve();
    await transition;
    expect(reservations()).toBe(0);
  });

  it('serializes every transition while reserving queued work immediately', async() => {
    const {coordinator, reservations} = makeCoordinator();
    const created = deferred();
    const joined = deferred();
    let createStarted = false;
    let joinStarted = false;

    const createTransition = coordinator.run(async() => {
      createStarted = true;
      await created.promise;
    });
    const joinTransition = coordinator.run(async() => {
      joinStarted = true;
      await joined.promise;
    });

    expect(reservations()).toBe(2);
    await vi.waitFor(() => expect(createStarted).toBe(true));
    expect(joinStarted).toBe(false);

    created.resolve();
    await createTransition;
    await vi.waitFor(() => expect(joinStarted).toBe(true));
    expect(reservations()).toBe(1);

    joined.resolve();
    await joinTransition;
    expect(reservations()).toBe(0);
  });

  it('releases after an aborted transition', async() => {
    const {coordinator, reservations} = makeCoordinator();
    const error = new Error('transition aborted');

    const transition = coordinator.run(async() => {
      throw error;
    });

    expect(reservations()).toBe(1);
    await expect(transition).rejects.toBe(error);
    expect(reservations()).toBe(0);
  });
});

describe('call log', () => {
  const DAY = 86400;
  // A fixed local noon, so "same calendar day" never straddles midnight in the
  // runner's timezone.
  const NOON = new Date(2026, 1, 3, 12, 0, 0).getTime() / 1000 | 0;

  function phoneCall(options: {
    mid: number,
    peerId: number,
    out?: boolean,
    date?: number,
    duration?: number,
    reason?: 'phoneCallDiscardReasonMissed' | 'phoneCallDiscardReasonBusy' | 'phoneCallDiscardReasonHangup',
    video?: boolean
  }): CallLogMessage {
    return {
      _: 'messageService',
      mid: options.mid,
      peerId: options.peerId as PeerId,
      date: options.date ?? NOON,
      pFlags: options.out ? {out: true} : {},
      action: {
        _: 'messageActionPhoneCall',
        call_id: '' + options.mid,
        duration: options.duration,
        reason: {_: options.reason ?? 'phoneCallDiscardReasonHangup'},
        pFlags: options.video ? {video: true} : {}
      }
    } as any;
  }

  function conferenceCall(options: {
    mid: number,
    peerId: number,
    out?: boolean,
    date?: number,
    missed?: boolean,
    active?: boolean
  }): CallLogMessage {
    return {
      _: 'messageService',
      mid: options.mid,
      peerId: options.peerId as PeerId,
      date: options.date ?? NOON,
      pFlags: options.out ? {out: true} : {},
      action: {
        _: 'messageActionConferenceCall',
        call_id: '' + options.mid,
        pFlags: {
          missed: options.missed || undefined,
          active: options.active || undefined
        }
      }
    } as any;
  }

  describe('getCallLogDirection', () => {
    it('calls every outgoing call outgoing, whatever became of it', () => {
      expect(getCallLogDirection(phoneCall({mid: 1, peerId: 1, out: true, duration: 42}))).toBe('out');
      expect(getCallLogDirection(phoneCall({
        mid: 2,
        peerId: 1,
        out: true,
        reason: 'phoneCallDiscardReasonMissed'
      }))).toBe('out');
    });

    it('counts an unanswered or busy incoming call as missed', () => {
      expect(getCallLogDirection(phoneCall({
        mid: 1,
        peerId: 1,
        reason: 'phoneCallDiscardReasonMissed'
      }))).toBe('missed');
      expect(getCallLogDirection(phoneCall({
        mid: 2,
        peerId: 1,
        reason: 'phoneCallDiscardReasonBusy'
      }))).toBe('missed');
    });

    it('counts an incoming call that connected as incoming, whatever the reason says', () => {
      expect(getCallLogDirection(phoneCall({
        mid: 1,
        peerId: 1,
        duration: 10,
        reason: 'phoneCallDiscardReasonMissed'
      }))).toBe('in');
    });

    it('reads a conference call off its missed flag', () => {
      expect(getCallLogDirection(conferenceCall({mid: 1, peerId: 1, missed: true}))).toBe('missed');
      expect(getCallLogDirection(conferenceCall({mid: 2, peerId: 1, active: true}))).toBe('in');
      expect(getCallLogDirection(conferenceCall({mid: 3, peerId: 1}))).toBe('in');
      expect(getCallLogDirection(conferenceCall({mid: 4, peerId: 1, out: true, missed: true}))).toBe('out');
    });
  });

  describe('groupCallLogMessages', () => {
    it('collapses same peer, same direction, same day into one row', () => {
      const groups = groupCallLogMessages([
        phoneCall({mid: 3, peerId: 1}),
        phoneCall({mid: 2, peerId: 1}),
        phoneCall({mid: 1, peerId: 1})
      ]);

      expect(groups).toHaveLength(1);
      expect(groups[0].mids).toEqual([3, 2, 1]);
      expect(groups[0].direction).toBe('in');
      expect(groups[0].date).toBe(NOON);
    });

    it('splits on a different peer, direction or day', () => {
      const groups = groupCallLogMessages([
        phoneCall({mid: 5, peerId: 1}),
        phoneCall({mid: 4, peerId: 2}),
        phoneCall({mid: 3, peerId: 2, out: true}),
        phoneCall({mid: 2, peerId: 2, out: true, date: NOON - DAY}),
        phoneCall({mid: 1, peerId: 2, out: true, date: NOON - DAY})
      ]);

      expect(groups.map((group) => group.mids)).toEqual([[5], [4], [3], [2, 1]]);
    });

    it('keeps non-adjacent runs with the same peer apart', () => {
      const groups = groupCallLogMessages([
        phoneCall({mid: 3, peerId: 1}),
        phoneCall({mid: 2, peerId: 2}),
        phoneCall({mid: 1, peerId: 1})
      ]);

      expect(groups.map((group) => group.mids)).toEqual([[3], [2], [1]]);
    });

    it('takes the media kind and the invite id from the newest call of the row', () => {
      const groups = groupCallLogMessages([
        conferenceCall({mid: 9, peerId: 1}),
        phoneCall({mid: 8, peerId: 1, video: true})
      ]);

      expect(groups).toHaveLength(1);
      expect(groups[0].conferenceMsgId).toBe(9);
      expect(groups[0].video).toBe(false);

      const videoGroups = groupCallLogMessages([phoneCall({mid: 8, peerId: 1, video: true})]);
      expect(videoGroups[0].video).toBe(true);
      expect(videoGroups[0].conferenceMsgId).toBeUndefined();
    });

    it('gives every row an id that survives paging in older calls', () => {
      const firstPage = [phoneCall({mid: 3, peerId: 1}), phoneCall({mid: 2, peerId: 2})];
      const withSecondPage = [
        ...firstPage,
        phoneCall({mid: 1, peerId: 2}),
        phoneCall({mid: 0, peerId: 3})
      ];

      const before = groupCallLogMessages(firstPage).map((group) => group.id);
      const after = groupCallLogMessages(withSecondPage).map((group) => group.id);

      expect(after.slice(0, before.length)).toEqual(before);
      expect(after).toHaveLength(3);
    });
  });
});
