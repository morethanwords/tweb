/* A ringing conference-call invitation: no media, no key exchange and no server-side call object, only the invite service message that authorizes the join */

import EventListenerBase from '@helpers/eventListenerBase';
import type {ActiveAccountNumber} from '@lib/accounts/types';
import {CallAccount, CallHold, holdCall} from '@lib/calls/callAccount';
import CALL_STATE from '@lib/calls/callState';
import type {AppManagers} from '@lib/managers';
import {logger} from '@lib/logger';

export type ConferenceInviteInstanceOptions = Partial<CallAccount> & {
  interlocutorUserId: UserId,
  msgId: number,
  conferenceId: string,
  participants: PeerId[],
  onAccept: (instance: ConferenceInviteInstance) => Promise<void>,
  onDecline: (instance: ConferenceInviteInstance) => Promise<void>
};

export default class ConferenceInviteInstance extends EventListenerBase<{
  state: (state: CALL_STATE) => void
}> {
  public readonly isOutgoing = false;
  public readonly wasTryingToJoin = false;
  public readonly connectedAt: number = undefined;
  public readonly duration = 0;

  public readonly interlocutorUserId: UserId;
  public readonly msgId: number;
  public readonly conferenceId: string;
  public readonly participants: PeerId[];
  public readonly accountNumber: ActiveAccountNumber;
  public readonly managers: AppManagers;
  public readonly myId: PeerId;

  private log: ReturnType<typeof logger>;
  private state: CALL_STATE;
  private heldCall: CallHold;
  private onAccept: ConferenceInviteInstanceOptions['onAccept'];
  private onDecline: ConferenceInviteInstanceOptions['onDecline'];

  constructor(options: ConferenceInviteInstanceOptions) {
    super(false);

    this.interlocutorUserId = options.interlocutorUserId;
    this.msgId = options.msgId;
    this.conferenceId = options.conferenceId;
    this.participants = options.participants;
    this.onAccept = options.onAccept;
    this.onDecline = options.onDecline;
    this.accountNumber = options.accountNumber;
    this.managers = options.managers;
    this.myId = options.myId;
    // * no call yet, so no id: it is held for what a reload would end
    this.heldCall = this.accountNumber && holdCall(this.accountNumber);

    this.log = logger('CONFERENCE-INVITE-' + this.msgId);
    this.state = CALL_STATE.PENDING;
  }

  public get connectionState() {
    return this.state;
  }

  public get isClosing() {
    return this.state === CALL_STATE.CLOSED;
  }

  private setState(state: CALL_STATE) {
    if(this.state === state) {
      return;
    }

    this.state = state;
    if(state === CALL_STATE.CLOSED) {
      this.heldCall?.release();
    }

    this.dispatchEvent('state', state);
  }

  public async acceptCall() {
    if(this.state !== CALL_STATE.PENDING) {
      return;
    }

    this.setState(CALL_STATE.EXCHANGING_KEYS);

    try {
      await this.onAccept(this);
    } catch(err) {
      this.log.error('conference invite accept failed', err);
      throw err;
    } finally {
      this.close();
    }
  }

  /** Declines every incoming invite of this conference, not just this message */
  public async hangUp() {
    if(this.state === CALL_STATE.CLOSED) {
      return;
    }

    const wasPending = this.state === CALL_STATE.PENDING;
    this.close();

    if(wasPending) {
      await this.onDecline(this);
    }
  }

  /** Retracts the invite without declining it: the message was revoked, the call moved on without us, or another call took over */
  public close() {
    this.setState(CALL_STATE.CLOSED);
  }
}
