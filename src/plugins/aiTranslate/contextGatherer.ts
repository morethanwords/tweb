import type {AppManagers} from '@lib/managers';
import type {Message} from '@layer';
import type {ContextMessage} from '@/plugins/aiTranslate/translateService';

/**
 * The last `count` text messages of the chat/thread, oldest first, with the
 * sender's display name. Never throws — no context is better than no
 * translation.
 */
export async function gatherContext(
  managers: AppManagers,
  peerId: PeerId,
  threadId?: number,
  count: number = 10
): Promise<ContextMessage[]> {
  if(count <= 0) return [];

  try {
    const history = await managers.appMessagesManager.getHistory({
      peerId,
      threadId,
      limit: count,
      offsetId: 0
    });

    const mids = history?.history;
    if(!mids?.length) return [];

    // mids are newest-first
    const rawMessages = await Promise.all(mids.map(async(mid) => {
      const reloaded = await managers.appMessagesManager.reloadMessage(peerId, mid).catch((): null => null);
      return reloaded || managers.appMessagesManager.getMessageByPeer(peerId, mid);
    }));

    const messages = (rawMessages as Message[])
    .filter((m): m is Message.message => m && m._ !== 'messageService' && !!(m as Message.message).message)
    .reverse();

    return await Promise.all(messages.map(async(msg) => {
      let sender = 'Unknown';
      if(msg.fromId) {
        try {
          const peer: any = await managers.appPeersManager.getPeer(msg.fromId);
          sender = peer?.first_name || peer?.title || sender;
        } catch{}
      }

      return {sender, text: msg.message};
    }));
  } catch{
    return [];
  }
}
