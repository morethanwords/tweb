import {AppMessagesManager} from '@appManagers/appMessagesManager';

test('a received cover is kept as a photo that can be downloaded, its reference renewed by the message', () => {
  const manager = Object.create(AppMessagesManager.prototype);
  const cover = {_: 'photo', id: '10'};
  const saved = {...cover, saved: true};
  manager.appDocsManager = {saveDoc: (document: any) => document};
  manager.appPhotosManager = {savePhoto: vi.fn(() => saved)};
  const received: any = {_: 'message', media: {_: 'messageMediaDocument', pFlags: {}, document: {_: 'document', id: '1', type: 'video'}, video_cover: cover}};
  const context = {type: 'message', peerId: 1, messageId: 2};

  manager.saveMessageMedia(received, 'media', context);

  expect(manager.appPhotosManager.savePhoto).toHaveBeenCalledWith(cover, context);
  expect(received.media.video_cover).toBe(saved);
});

test('a deleted message lets go of its cover\'s reference with its video\'s', () => {
  const deleteContext = vi.fn();
  const context = {type: 'message', peerId: 1, messageId: 2};
  const manager = Object.assign(Object.create(AppMessagesManager.prototype), {
    referencesStorage: {deleteContext},
    invalidateRichMessage: () => {},
    getMessageReferenceContext: () => context
  });
  const message = {_: 'message', peerId: 1, mid: 2, pFlags: {}, media: {
    _: 'messageMediaDocument', pFlags: {},
    document: {_: 'document', id: '1', type: 'video', file_reference: [1]},
    video_cover: {_: 'photo', id: '10', file_reference: [2]}
  }};

  manager.handleReleasingMessage(message, {type: 'history'}, true);

  expect(deleteContext.mock.calls).toEqual([[[1], context], [[2], context]]);
});
