import type {Message} from '@layer';

/** Who the player names for a voice or video message: oneself for what one sent, forwarded on too (as tdesktop and Android do) */
export default function getVoiceAuthor(message: Message.message): {peerId?: PeerId, name?: string} {
  if(message.pFlags.out && !message.pFlags.post) return {peerId: message.fromId};
  if(message.fwdFromId) return {peerId: message.fwdFromId};
  if(message.fwd_from?.from_name) return {name: message.fwd_from.from_name};
  return {peerId: message.fromId};
}
