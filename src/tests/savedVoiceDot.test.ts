// @vitest-environment ./src/tests/domEnv.ts
import type {Message} from '@layer';
import {useOfflineTestClient} from '@/tests/api/harness';
import {makeDialog} from '@/tests/helpers/dialogsStorage';
import {count, like, reactionsOf} from '@/tests/helpers/reactions';
import getUnreadReactions from '@appManagers/utils/messages/getUnreadReactions';

describe('the dot of a voice message nobody has played', () => {
  const getClient = useOfflineTestClient();

  // * what is in the account's own chat is read as it comes (tdlib: MessagesManager::is_message_auto_read)
  test.each([
    ['is not shown in Saved Messages', () => +getClient().managers.appPeersManager.peerId, false],
    ['is shown in the chat of another person', () => 777181, true]
  ])('%s', (_name, getUserId, isUnplayed) => {
    const message = {
      _: 'message',
      id: 11,
      peer_id: {_: 'peerUser', user_id: getUserId()},
      date: 1000,
      message: '',
      pFlags: {out: true, media_unread: true}
    } as Message.message;

    getClient().managers.appMessagesManager.saveMessage(message);
    expect(!!message.pFlags.media_unread).toBe(isUnplayed);
  });

  test.each(['reaction', 'playback'])('only the %s is read', async(action) => {
    const {managers, apiManager} = getClient();
    const {appMessagesManager: messages, apiUpdatesManager, rootScope} = managers;
    const id = action === 'reaction' ? 12 : 13;
    const peerId = 777180 + id;
    const peer = {_: 'peerUser', user_id: peerId.toUserId()} as const;
    const dialog = (managers.dialogsStorage as any).dialogs[peerId] = makeDialog(peerId, {peerId, top_message: id, unread_reactions_count: 1});
    const message: Message.message = {
      _: 'message', id, peer_id: peer, date: 1000, message: '',
      pFlags: {out: true, media_unread: true},
      media: {
        _: 'messageMediaDocument', pFlags: {voice: true},
        document: {
          _: 'document', id: '501', date: 1000, dc_id: 2, access_hash: '1', file_reference: new Uint8Array(), pFlags: {},
          size: 8000, mime_type: 'audio/ogg', attributes: [{_: 'documentAttributeAudio', pFlags: {voice: true}, duration: 5}]
        }
      },
      reactions: reactionsOf({
        results: [count(like)],
        recent_reactions: [{_: 'messagePeerReaction', peer_id: peer, date: 1001, reaction: like, pFlags: {unread: true}}]
      })
    };
    messages.saveMessage(message);
    const read = vi.fn();
    rootScope.addEventListener('messages_media_read', read);
    onTestFinished(() => rootScope.removeEventListener('messages_media_read', read));
    expect(message.pFlags.media_unread).toBe(true);
    expect(getUnreadReactions(message)).toHaveLength(1);

    if(action === 'reaction') {
      const invoke = vi.spyOn(apiManager, 'invokeApi')
      .mockResolvedValueOnce({_: 'messages.affectedMessages', pts: 1, pts_count: 0})
      .mockResolvedValueOnce({_: 'messages.affectedHistory', pts: 1, pts_count: 0, offset: 0});
      onTestFinished(() => invoke.mockRestore());
      await messages.readMessages(peerId, [id]);
      expect(dialog.unread_reactions_count).toBe(0);
      expect(getUnreadReactions(message)).toBeUndefined();
      expect(message.pFlags.media_unread).toBe(true);
      expect(read).not.toHaveBeenCalled();
    } else {
      apiUpdatesManager.processLocalUpdate({_: 'updateReadMessagesContents', messages: [id], pts: 1, pts_count: 0, date: 1002});
      expect(message.pFlags.media_unread).toBeUndefined();
      expect(read).toHaveBeenCalledWith({peerId, mids: [id]});
      expect(dialog.unread_reactions_count).toBe(1);
      expect(getUnreadReactions(message)).toHaveLength(1);
    }
  });
});
