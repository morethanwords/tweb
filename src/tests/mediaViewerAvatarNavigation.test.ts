import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import noop from '@helpers/noop';
import type {Photo} from '@layer';

const base = vi.hoisted(() => ({thumbnail: undefined as Promise<void>}));

// * the viewer's base as far as a move goes: one under way takes no other; a move shows the slide it is made for, and
// * holds the viewer with its own promise only once it has waited for the slide's thumbnail
vi.mock('@components/mediaViewer/base', () => ({
  default: class AppMediaViewerBase {
    public setMoverPromise: Promise<void>;
    public target: {element: HTMLElement, photoId?: string};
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
    // * the base's, as it is till its menu is made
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

// * Two steps through the profile photos in a row: the second was let through while the first got its photo or its
// * thumbnail, as no move was under way yet - the list was paged to it, and once it had its photo the base refused it
// * (one move at a time), but the viewer took it for the photo shown: Delete and Set as Main acted on a photo nobody saw
test.each([
  ['a step moves to the photo it got', undefined],
  ['a step asked while another one gets its photo is refused before the list is paged', 'photo'],
  ['a step asked while another one waits for its thumbnail is refused before the list is paged', 'thumbnail']
] as const)('%s', async(_, secondStepWhile) => {
  const {viewer, getPhoto, resolvePhoto, showThumbnail} = setup();

  viewer.openMedia({photoId: 'a', fromRight: 1});
  if(secondStepWhile === 'thumbnail') await resolvePhoto('a');
  if(secondStepWhile) {
    // * what the arrows wait for before they page the list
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
