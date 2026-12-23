export default function isUser(peerId: PeerId) {
  return +peerId >= 0;
}

/**
 * Whether `value` is a peer id written out: a whole number, below zero for a chat. Imports nothing - the scripts the
 * page runs before any module read it too
 */
export function isPeerIdText(value: string) {
  return /^-?\d+$/.test(value);
}
