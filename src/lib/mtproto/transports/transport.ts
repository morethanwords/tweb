import type EventListenerBase from '@helpers/eventListenerBase';
import type MTPNetworker from '@lib/mtproto/networker';

// What the browser hands a transport is already inflated (permessage-deflate, Content-Encoding): the wire size does not bound it, and all of it is deobfuscated, decrypted and parsed before it is known to be genuine. tdlib takes 4 MB at most (a file part is 1 MB); a plain key exchange answer, before a networker takes the transport, is under 1 KB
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
