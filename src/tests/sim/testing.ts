import {getMethodType, writeResult} from './mtproto/tl.ts';
import type {Params, SimServer, SimSession} from './server.ts';
import {isGroupKey, isUserKey, peerNumber, type PeerKey} from './world.ts';

/** Every answer goes through the strict encoder too: a field the schema wants and the answer lacks fails the test */
export function call(session: SimSession, method: string, params: Params = {}) {
  const result = session.invoke(method, params);
  writeResult(result, getMethodType(method)!);
  return result;
}

/** A chat as this account names it in a request */
export function inputPeerOf({world}: SimServer, viewerId: number, key: PeerKey) {
  const id = peerNumber(key), access_hash = world.accessHash(viewerId, key);
  return isUserKey(key) ? {_: 'inputPeerUser', user_id: id, access_hash} :
    isGroupKey(key) ? {_: 'inputPeerChat', chat_id: id} : {_: 'inputPeerChannel', channel_id: id, access_hash};
}
