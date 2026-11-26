import type ListenerSetter from '@helpers/listenerSetter';
import type {AppManagers} from '@lib/managers';
import rootScope from '@lib/rootScope';

/** What decides a video chat's "Invite Members" row. */
export type VideoChatInviteRights = {
  isBroadcast: boolean,
  /** may write there (`send_plain`, which reads the full chat's boosts too) */
  canSend: boolean,
  /** a channel or supergroup with a public username: its call has a public link */
  isPublic: boolean
};

/**
 * What the "Invite Members" row does, if it shows at all — tdesktop's Members::setupAddMember
 * (calls_group_members.cpp:1836) with its click (calls_group_panel.cpp:1070):
 * - whoever may write in a group and is in the call as themselves picks members to call in;
 * - otherwise a public channel or supergroup still lets anyone hand out the call's link;
 * - a private one offers nothing.
 */
export function getVideoChatInviteAction(
  rights: VideoChatInviteRights | undefined,
  joinedAsSelf: boolean
): 'addMembers' | 'shareLink' | undefined {
  if(!rights) return;
  if(!rights.isBroadcast && rights.canSend && joinedAsSelf) return 'addMembers';
  if(rights.isPublic) return 'shareLink';
}

/**
 * Ask for the rights now and again whenever the chat or its full chat changes (rights given or
 * taken away, a boost exemption, the username) while the panel is open; the latest answer wins.
 * Nothing waits for it: the row appears once the answer is in.
 */
export function watchVideoChatInviteRights(options: {
  /** bound to the call's account */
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
