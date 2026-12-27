import type CallInstance from '@lib/calls/callInstance';
import CALL_STATE from '@lib/calls/callState';

/** What the user ending a call tells the server: one of ours nobody has answered yet is a missed one for the peer (tdesktop `Call::hangup`) */
export default function getHangUpReason({isOutgoing, connectionState}: Pick<CallInstance, 'isOutgoing' | 'connectionState'>) {
  return isOutgoing && (connectionState === CALL_STATE.PENDING || connectionState === CALL_STATE.REQUESTING) ?
    'phoneCallDiscardReasonMissed' as const :
    'phoneCallDiscardReasonHangup' as const;
}
