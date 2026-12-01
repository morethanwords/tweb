/*
 * A peer connection whose ICE state is `completed` is connected: the call is not shown as connecting in any browser
 * (Firefox, controlling the agent against the SFU, ends there).
 */

import {describe, expect, it, vi} from 'vitest';
import '@helpers/peerIdPolyfill';
import GroupCallInstance from '@lib/calls/groupCallInstance';
import GROUP_CALL_STATE from '@lib/calls/groupCallState';

function stateOf(connectionState: RTCIceConnectionState) {
  const getter = Object.getOwnPropertyDescriptor(GroupCallInstance.prototype, 'state').get;
  const host = {
    connectionState,
    participant: {pFlags: {can_self_unmute: true}},
    isMuted: true
  };
  return getter.call(host) as GROUP_CALL_STATE;
}

describe('GroupCallInstance.state', () => {
  it('is connecting until ICE has connected', () => {
    expect(stateOf('checking')).toBe(GROUP_CALL_STATE.CONNECTING);
  });

  it.each(['connected', 'completed'] as const)('is connected at ICE %s', (iceState) => {
    expect(stateOf(iceState)).toBe(GROUP_CALL_STATE.MUTED);
  });
});

describe('GroupCallsController.watchMainConnectionIce', () => {
  it.each(['connected', 'completed'] as const)('runs the first-connect setup when ICE goes straight to %s', async(iceState) => {
    const {default: controller} = await import('@lib/calls/groupCallsController');
    const connection: any = new EventTarget();
    connection.iceConnectionState = 'checking';
    const instance: any = {joined: false, state: 0, dispatchEvent: vi.fn()};
    const onFirstConnected = vi.fn();
    vi.spyOn(controller, 'startConnectingSound').mockImplementation(() => {});
    vi.spyOn(controller, 'stopConnectingSound').mockImplementation(() => {});
    (controller as any).watchMainConnectionIce(instance, connection, {onFirstConnected});

    connection.iceConnectionState = iceState;
    connection.dispatchEvent(new Event('iceconnectionstatechange'));

    expect(instance.joined).toBe(true);
    expect(onFirstConnected).toHaveBeenCalledTimes(1);
  });
});
