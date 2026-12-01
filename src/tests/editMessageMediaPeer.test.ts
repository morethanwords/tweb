import '@helpers/peerIdPolyfill';
import {AppMessagesManager} from '@appManagers/appMessagesManager';
import {makeFullMid} from '@appManagers/utils/messages/fullMid';
import {logger, LogTypes} from '@lib/logger';
import {makeChannelIds} from '@/tests/helpers/channelIds';
import {stubModifyMessage} from '@/tests/helpers/modifyMessageStub';
import makePhoto from '@/tests/mocks/photo';
import type {Message} from '@layer';

// A message whose media is being replaced waits for the server's edit to hand its new file the picture already
// uploaded. A channel's message ids are its own: post 7 of another channel has the mid of post 7 of this one, and an
// edit of that post is not the end of this edit - it must not take this edit's picture.

const OTHER_CHANNEL = (200 as ChatId).toPeerId(true);

const photo = makePhoto(9);

function setup() {
  const manager = new AppMessagesManager() as any;
  const {peerId: channel, idsManager, mid: midOf} = makeChannelIds(100 as ChatId);
  const mid = midOf(7);
  const editedPost = {_: 'message', id: 7, mid, peerId: channel, pFlags: {}, date: 0, message: ''} as Message.message;
  const updatePhoto = vi.fn();
  const storage = {key: 'history', has: () => true};

  Object.assign(manager, {
    log: logger('MESSAGES', LogTypes.None),
    appMessagesIdsManager: idsManager,
    appPeersManager: {isChannel: () => true, isForum: () => false, isBotforum: () => false},
    appGroupCallsManager: {onConferenceInviteMessageEdit: vi.fn()},
    rootScope: {dispatchEvent: vi.fn()},
    updatePhoto,
    getMessagePeer: (message: Message.message) => message.peerId,
    invalidateRichMessage: vi.fn(),
    getHistoryMessagesStorage: () => storage,
    forgetAnchoredEphemeralsAtMids: vi.fn(),
    getMessageFromStorage: (): Message.message => undefined,
    releaseEditedMessageRichMedia: () => false,
    saveMessages: vi.fn(),
    handleEditedMessage: vi.fn(),
    getDialogOnly: (): undefined => undefined,
    getThreadKey: (): undefined => undefined
  });
  stubModifyMessage(manager);
  // * this channel's post 7 is having its media replaced, its new picture uploaded under temporary id 5
  manager.pendingEditingMessages.set(makeFullMid(channel, mid), {originalMessage: editedPost, mediaTempId: 5});

  const editOf = (peerId: PeerId): any => ({
    _: 'updateEditChannelMessage',
    message: {...editedPost, peerId, media: {_: 'messageMediaPhoto', pFlags: {}, photo}}
  });
  return {manager, updatePhoto, editOf, channel};
}

describe('a message whose media is being replaced', () => {
  test('keeps its picture from another channel\'s post of the same number, edited meanwhile', () => {
    const {manager, updatePhoto, editOf} = setup();

    manager.onUpdateEditMessage(editOf(OTHER_CHANNEL));

    expect(updatePhoto).not.toHaveBeenCalled();
  });

  test('hands its picture to the server\'s edit of it', () => {
    const {manager, updatePhoto, editOf, channel} = setup();

    manager.onUpdateEditMessage(editOf(channel));

    expect(updatePhoto).toHaveBeenCalledWith(photo, '5');
  });
});
