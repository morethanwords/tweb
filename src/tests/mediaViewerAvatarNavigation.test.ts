// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import noop from '@helpers/noop';
import rootScope from '@lib/rootScope';
import type {Photo} from '@layer';

const base = vi.hoisted(() => ({thumbnail: undefined as Promise<void> | undefined}));

vi.mock('@components/mediaViewer/base', () => ({
  default: class AppMediaViewerBase {
    public setMoverPromise: Promise<void>;
    public target: {element?: HTMLElement, photoId?: string};
    public buttons = {delete: document.createElement('button')};
    public content = {};
    protected setBtnMenuToggle() {}
    protected setListeners() {}
    public close() {}

    constructor(public listLoader: object) {}

    protected isAskedTooLate() {
      return false;
    }

    protected async _openMedia({target}: {target?: HTMLElement}) {
      if(this.setMoverPromise) return this.setMoverPromise;
      this.target = {element: target};
      await base.thumbnail;
      return this.setMoverPromise = new Promise<void>(() => {});
    }
  }
}));
vi.mock('@helpers/avatarListLoader', () => ({default: class {}}));
vi.mock('@lib/appDownloadManager', () => ({default: {}}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/mediaViewer/avatarVideo', () => ({default: vi.fn()}));
vi.mock('@components/mediaViewer/profilePhotoActions', () => ({
  getPeerProfilePhotoActions: ({photoId}: {photoId: string}) => ({photoId}),
  isPeerCurrentPhoto: (_peerId: PeerId, photoId: string) => photoId === 'b',
  reportProfilePhoto: vi.fn(),
  setMainProfilePhoto: vi.fn()
}));

import AppMediaViewerAvatar from '@components/mediaViewer/avatar';

function setup() {
  const photos: Record<string, ReturnType<typeof deferredPromise<Photo.photo>>> = {a: deferredPromise(), b: deferredPromise()};
  const getPhoto = vi.fn((id: string) => photos[id]);
  const viewer = Object.assign(Object.create(AppMediaViewerAvatar.prototype), {
    peerId: (1 as UserId).toPeerId(),
    buttons: {delete: document.createElement('button')},
    canDeletePromise: Promise.resolve(true),
    updateMoreMenu: noop,
    managers: {appPhotosManager: {getPhoto}}
  });
  const resolvePhoto = async(id: string) => {
    photos[id].resolve({_: 'photo', id, date: 1} as Photo.photo);
    await pause(0);
  };
  const thumbnail = deferredPromise<void>();
  base.thumbnail = thumbnail;

  return {viewer, getPhoto, resolvePhoto, showThumbnail: () => thumbnail.resolve()};
}

test.each([
  ['a step moves to the photo it got', undefined],
  ['a step asked while another one gets its photo is refused before the list is paged', 'photo'],
  ['a step asked while another one waits for its thumbnail is refused before the list is paged', 'thumbnail']
] as const)('%s', async(_, secondStepWhile) => {
  const {viewer, getPhoto, resolvePhoto, showThumbnail} = setup();

  viewer.openMedia({photoId: 'a', fromRight: 1});
  if(secondStepWhile === 'thumbnail') await resolvePhoto('a');
  if(secondStepWhile) {
    expect(viewer.setMoverPromise).toBeTruthy();
    viewer.openMedia({photoId: 'b', fromRight: 1});
  }

  if(secondStepWhile !== 'thumbnail') await resolvePhoto('a');
  if(secondStepWhile) await resolvePhoto('b');
  showThumbnail();
  await pause(0);

  expect(getPhoto.mock.calls.map(([id]) => id)).toEqual(['a']);
  expect(viewer.target.photoId).toBe('a');
  expect(viewer.photoActions).toEqual({photoId: 'a'});
});

test.each([
  ['the public photo is taken off the profile, not out of the photos', 'public', 'public', {cleared: 1, deleted: []}],
  ['the public photo set since the viewer opened stays', 'public', 'newer', {cleared: 0, deleted: [[['public']]]}],
  ['any other photo of one\'s own is deleted', 'other', 'public', {cleared: 0, deleted: [[['other']]]}]
])('%s', async(_, photoId, publicPhotoId, expected) => {
  rootScope.myId = (1 as UserId).toPeerId();
  const appProfileManager = {
    // * the kept profile is minutes behind what another device did
    getProfile: async(_id: UserId, override?: boolean) => ({fallback_photo: {id: override ? publicPhotoId : 'public'}}),
    clearFallbackProfilePhoto: vi.fn(async() => {}),
    deletePhotos: vi.fn(async(_ids: string[]) => {})
  };
  const viewer = Object.assign(new AppMediaViewerAvatar(rootScope.myId, 'public') as any, {managers: {appProfileManager}, target: {photoId}});

  await viewer.onDeleteClick();

  expect({
    cleared: appProfileManager.clearFallbackProfilePhoto.mock.calls.length,
    deleted: appProfileManager.deletePhotos.mock.calls
  }).toEqual(expected);
});

test.each([
  ['an earlier photo of one\'s bot is not offered to be deleted: that would take off the current one', 'a', true],
  ['the current photo of one\'s bot is', 'b', false]
] as const)('%s', async(_, photoId, hidden) => {
  rootScope.myId = (2 as UserId).toPeerId();
  const {viewer, resolvePhoto, showThumbnail} = setup();
  viewer.openMedia({photoId});
  await resolvePhoto(photoId);
  showThumbnail();
  await pause(0);

  expect(viewer.buttons.delete.classList.contains('hide')).toBe(hidden);
  expect(viewer.canDeletePhoto).toBe(!hidden);
});
