// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import type {InputFile} from '@layer';
import rootScope from '@lib/rootScope';
import {getAvatarUpload, trackAvatarUpload} from '@stores/avatarUpload';
import {saveChatAvatar} from '@components/communities/communityEditState';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

stubBrowserGlobals();

vi.mock('@components/toastError', () => ({default: vi.fn()}));

const PEER_ID = 1 as PeerId;

function makeUpload() {
  const upload = deferredPromise<InputFile>();
  const cancel = vi.fn(() => upload.reject({type: 'UPLOAD_CANCELED'}));
  upload.cancel = cancel;
  upload.catch(() => {});
  return {upload, cancel};
}

test('a photo saved while the video chosen before it is on its way takes its place', async() => {
  const video = makeUpload();
  const photo = makeUpload();
  trackAvatarUpload(PEER_ID, {file: makeUpload().upload, video: video.upload});

  trackAvatarUpload(PEER_ID, {file: photo.upload});
  expect(video.cancel).toHaveBeenCalledTimes(1);

  await pause(0);
  expect(getAvatarUpload(PEER_ID)?.promise).toBe(photo.upload);

  photo.upload.resolve({_: 'inputFile'} as InputFile);
  await vi.waitFor(() => expect(getAvatarUpload(PEER_ID)).toBeUndefined());
  expect(photo.cancel).not.toHaveBeenCalled();
});

test('a photo saved while only the cover of the video before it is on its way takes its place', async() => {
  const video = makeUpload(), cover = makeUpload();
  trackAvatarUpload(PEER_ID, {file: cover.upload, video: video.upload});
  video.upload.resolve({_: 'inputFile'} as InputFile);

  trackAvatarUpload(PEER_ID, {file: makeUpload().upload});
  expect(cover.cancel).toHaveBeenCalledOnce();
});

test('a photo set in a new chat is not replaced by the video it was created with', async() => {
  const editPhoto = vi.fn(async() => {});
  const managers = {appChatsManager: {editPhoto}} as any;
  const cover = makeUpload(), video = makeUpload(), photo = makeUpload();
  const created = saveChatAvatar(managers, 5 as ChatId, {file: () => cover.upload, video: () => video.upload});
  const edited = saveChatAvatar(managers, 5 as ChatId, {file: () => photo.upload});

  const file = {_: 'inputFile', name: 'photo'} as InputFile;
  photo.upload.resolve(file);
  cover.upload.resolve({_: 'inputFile'} as InputFile);
  video.upload.resolve({_: 'inputFile'} as InputFile);
  await Promise.all([created, edited]);
  expect(editPhoto).toHaveBeenCalledExactlyOnceWith(5, {file, video: undefined, videoStartTs: undefined});
});

test('the cancel button of a photo being uploaded is not shown in another account, and the upload goes on', () => {
  const {upload, cancel} = makeUpload();
  trackAvatarUpload(PEER_ID, {file: upload});
  expect(getAvatarUpload(PEER_ID)).toBeDefined();

  rootScope.dispatchEventSingle('account_switched', {from: 1, to: 2});
  expect(getAvatarUpload(PEER_ID)).toBeUndefined();
  expect(cancel).not.toHaveBeenCalled();
});
