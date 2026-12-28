// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import ChatInput from '@components/chat/input';
import {getMiddleware} from '@helpers/middleware';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
const mocks = vi.hoisted(() => ({openEditor: vi.fn(), showNewMediaPopup: vi.fn(), toastNew: vi.fn()}));
vi.mock('@components/toast', () => ({toast: vi.fn(), toastNew: mocks.toastNew}));
vi.mock('@components/popups/newMedia', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/popups/newMedia')>(),
  default: mocks.showNewMediaPopup
}));
vi.mock('@components/mediaEditor', () => ({
  openMediaEditorFromMedia: mocks.openEditor,
  openMediaEditorFromMediaNoAnimation: mocks.openEditor
}));
vi.mock('@components/chat/editMessageMedia', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/chat/editMessageMedia')>(),
  getOpenMediaPayload: () => ({fileName: 'a.jpg', mediaType: 'image', downloadOptions: {}})
}));

afterEach(() => {
  vi.clearAllMocks();
  document.body.replaceChildren();
});

test.each([
  ['is offered to be sent in place of the message\'s', false],
  ['is not once the message is deleted', true]
])('a photo changed in the editor %s', async(_, deleted) => {
  const middleware = getMiddleware();
  const input = Object.assign(Object.create(ChatInput.prototype), {
    chat: {peerId: 1},
    editMsgId: 10,
    editMessage: {_: 'message', mid: 10, pFlags: {}, media: {_: 'messageMediaPhoto'}},
    getMiddleware: () => middleware.get(),
    tryGetEditMediaElementFromChat: async() => document.createElement('img'),
    watchDownloadProgress: async() => ({
      result: {mediaBlob: new Blob(['photo'], {type: 'image/jpeg'}), mediaUrl: 'blob:photo'},
      waitBeforeCleanup: async() => {}
    })
  });
  await input.editMediaWithEditor();
  const [options] = mocks.openEditor.mock.calls[0];

  if(deleted) input.editMsgId = input.editMessage = undefined;
  // the editor puts it over the page, for the popup to take from there
  const animatedPreview = document.createElement('img');
  document.body.append(animatedPreview);
  const cancel = vi.fn();
  await options.onEditFinish({animatedPreview, cancel});

  expect(mocks.showNewMediaPopup).toHaveBeenCalledTimes(deleted ? 0 : 1);
  expect(animatedPreview.isConnected).toBe(!deleted);
  expect(cancel).toHaveBeenCalledTimes(deleted ? 1 : 0);
  expect(mocks.toastNew.mock.calls).toEqual(deleted ? [[{langPackKey: 'MessageNotFound'}]] : []);
});
