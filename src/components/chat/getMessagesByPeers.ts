import type {AppManagers} from '@lib/managers';
import type {Message} from '@layer';

type ByPeer<T> = {[peerId: PeerId]: T[]};

/** The messages chosen, by their chats: those deleted since are left out, a chat left with none too */
export default async function getMessagesByPeers(managers: Pick<AppManagers, 'appMessagesManager'>, midsByPeer: ByPeer<number>) {
  const entries = await Promise.all(Object.keys(midsByPeer).map(async(key) => {
    const peerId = key.toPeerId();
    const messages = await Promise.all(midsByPeer[peerId].map((mid) => managers.appMessagesManager.getMessageByPeer(peerId, mid)));
    return [peerId, messages.filter(Boolean) as Message.message[]] as const;
  }));
  return Object.fromEntries(entries.filter(([, messages]) => messages.length)) as ByPeer<Message.message>;
}
