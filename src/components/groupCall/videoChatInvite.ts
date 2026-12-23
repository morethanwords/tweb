import type ListenerSetter from '@helpers/listenerSetter';
import type {AppManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';

export type VideoChatInviteRights = {
  isBroadcast: boolean,
  canSend: boolean,
  isPublic: boolean
};

export function getVideoChatInviteAction(
  rights: VideoChatInviteRights | undefined,
  joinedAsSelf: boolean
): 'addMembers' | 'shareLink' | undefined {
  if(!rights) return;
  if(!rights.isBroadcast && rights.canSend && joinedAsSelf) return 'addMembers';
  if(rights.isPublic) return 'shareLink';
}

export function watchVideoChatInviteRights(options: {
  managers: AppManagers,
  chatId: ChatId,
  listenerSetter: ListenerSetter,
  onChange: (rights: VideoChatInviteRights) => void
}) {
  const {managers, chatId} = options;
  let generation = 0;
  const update = () => {
    const current = ++generation;
    const {appChatsManager} = managers;
    Promise.all([
      appChatsManager.isBroadcast(chatId),
      appChatsManager.hasRights(chatId, 'send_plain'),
      appChatsManager.isPublic(chatId)
    ]).then(([isBroadcast, canSend, isPublic]) => {
      if(current === generation) options.onChange({isBroadcast, canSend, isPublic});
    }).catch((err) => {
      console.error('group call invite rights failed', err);
    });
  };

  update();
  options.listenerSetter.add(rootScope)('chat_update', (updatedChatId) => {
    if(updatedChatId === chatId) update();
  });
  const peerId = chatId.toPeerId(true);
  options.listenerSetter.add(rootScope)('peer_full_update', (updatedPeerId) => {
    if(updatedPeerId === peerId) update();
  });
}
