import type EventListenerBase from '@helpers/eventListenerBase';
import type MTPNetworker from '@lib/mtproto/networker';

// * What the browser hands a transport is inflated already (permessage-deflate on a socket, Content-Encoding over
// * HTTP): what went over the wire does not bound it, and all of it is deobfuscated, decrypted and parsed before it
// * can be known to be genuine. tdlib takes 4 MB at most (a file part is 1 MB); an answer of the plain key
// * exchange, which comes before a networker takes the transport, is under 1 KB
const MAX_PACKET_LENGTH = 1 << 24;
const MAX_PLAIN_PACKET_LENGTH = 1 << 14;

export function getMaxPacketLength(plain: boolean) {
  return plain ? MAX_PLAIN_PACKET_LENGTH : MAX_PACKET_LENGTH;
}

export default interface MTTransport {
  networker?: MTPNetworker;
  send: (data: Uint8Array) => void;
  connected: boolean;
  destroy: () => void;
  noScheduler?: boolean;
}

export type MTConnectionEvents = {
  open: () => void,
  message: (buffer: ArrayBuffer) => any,
  close: () => void
};

export interface MTConnection extends EventListenerBase<MTConnectionEvents> {
  send: MTTransport['send'];
  close: () => void;
}

export interface MTConnectionConstructable {
  new(dcId: number, url: string, logSuffix: string): MTConnection;
}
