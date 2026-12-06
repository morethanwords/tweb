/*
 * A browser never settles an operation of a connection that its close() overtakes (Firefox none of them, Chrome none
 * but getStats and replaceTrack); a call's connection rejects them instead, as it does one asked of it once closed.
 */
import {describe, expect, it, vi} from 'vitest';
import settleOnClose, {replaceTrackUntilClosed} from '@lib/calls/helpers/settleOnClose';

const pending = () => new Promise<never>(() => {});

function makeConnection() {
  return settleOnClose({
    close: vi.fn(),
    createOffer: vi.fn(pending),
    createAnswer: vi.fn(async() => ({type: 'answer', sdp: 'v=0'})),
    setLocalDescription: vi.fn(pending),
    setRemoteDescription: vi.fn(pending),
    addIceCandidate: vi.fn(pending)
  } as unknown as RTCPeerConnection);
}

describe('a call\'s connection', () => {
  it('rejects the operations its close overtakes, as on a closed connection', async() => {
    const connection = makeConnection();
    const operations = [
      connection.createOffer(),
      connection.setLocalDescription({type: 'offer', sdp: 'v=0'}),
      connection.setRemoteDescription({type: 'answer', sdp: 'v=0'}),
      connection.addIceCandidate({candidate: ''})
    ];

    connection.close();

    for(const operation of operations) {
      await expect(operation).rejects.toMatchObject({name: 'InvalidStateError'});
    }
  });

  it('leaves what settles before the close as it is', async() => {
    const connection = makeConnection();
    await expect(connection.createAnswer()).resolves.toEqual({type: 'answer', sdp: 'v=0'});
    connection.close();
  });

  it('ends a sender\'s replacement with it', async() => {
    const connection = makeConnection();
    const sender = {replaceTrack: vi.fn(pending)} as unknown as RTCRtpSender;
    const replacement = replaceTrackUntilClosed(connection, sender, null);

    connection.close();

    await expect(replacement).rejects.toMatchObject({name: 'InvalidStateError'});
  });
});
