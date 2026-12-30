// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {AppPhotosManager} from '@appManagers/appPhotosManager';
import noop from '@helpers/noop';
import {stubComponentGlobals} from '@/tests/helpers/browserGlobals';
import makePhoto from '@/tests/mocks/photo';

vi.mock('@components/avatarNew', () => ({
  avatarNew: () => ({node: document.createElement('img'), render: noop}),
  wrapPhotoToAvatar: noop
}));

stubComponentGlobals();

test.each([
  {count: 11, position: 1, expected: '1 of 11'},
  {count: 80, position: 1, expected: '1 of 80'},
  {count: 80, position: 2, rtl: true, expected: '2 of 80'},
  {count: 11, position: 1, own: true, expected: '1 of 12'},
  {count: 11, position: 12, own: true, expected: 'Public Photo'}
])('the avatar viewer opens with "$expected" without another page', async({count, position, rtl, own, expected}) => {
  const {default: PeerProfileAvatars} = await import('@components/peerProfileAvatars');
  const {default: Base} = await import('@components/mediaViewer/base');
  const {default: Viewer} = await import('@components/mediaViewer/avatar');
  const {default: LazyLoadQueueBase} = await import('@components/lazyLoadQueueBase');
  const {default: I18n} = await import('@lib/langPack');
  const {default: rootScope} = await import('@lib/rootScope');
  const {installLocalStrings} = await import('@/tests/helpers/localLangPack');
  const {CLICK_EVENT_NAME} = await import('@helpers/dom/clickEvent');

  installLocalStrings();
  I18n.forceRTL(rtl);
  const photos = Array.from({length: Math.min(count, 50)}, (_, i) => makePhoto(i + 1));
  const result = count === photos.length ? {_: 'photos.photos', photos} : {_: 'photos.photosSlice', count, photos};
  const invokeApiCacheable = vi.fn(async() => ({...result, users: []}));
  const appPhotosManager = new AppPhotosManager();
  Object.assign(appPhotosManager, {
    apiManager: {invokeApiCacheable},
    appUsersManager: {getUserInput: noop, saveApiUsers: noop},
    referencesStorage: {saveContext: noop}
  });
  appPhotosManager.savePhoto(photos[0]);
  const peerId = (22 as UserId).toPeerId();
  const {managers, myId} = rootScope;
  const fallback = own && appPhotosManager.savePhoto(makePhoto(99));
  if(own) rootScope.myId = peerId;
  rootScope.managers = {
    appPhotosManager,
    thumbsStorage: {getCacheContext: async() => ({})},
    appUsersManager: {getUser: noop},
    appProfileManager: {getProfile: async() => ({fallback_photo: fallback})},
    appPeersManager: {getPeerPhoto: async() => ({_: 'userProfilePhoto', photo_id: photos[0].id})}
  } as any;
  const host = document.createElement('div');
  const carousel = new PeerProfileAvatars({container: host, scrollPosition: 0} as any, rootScope.managers, host);
  vi.spyOn(carousel as any, 'applyAppearance').mockResolvedValue(undefined);
  vi.spyOn(Base.prototype as any, 'setAuthorInfo').mockResolvedValue(undefined);
  vi.spyOn(Base.prototype as any, 'setMoverToTarget').mockResolvedValue({onAnimationEnd: Promise.resolve()});
  vi.spyOn(LazyLoadQueueBase.prototype, 'unshift').mockImplementation(noop);
  const open = vi.spyOn(Viewer.prototype, 'openMedia');

  try {
    await carousel.setPeer(peerId);
    await carousel['listLoader'].load(true);
    carousel.container.getBoundingClientRect = () => new DOMRect(0, 0, 300, 300);
    const clickCenter = () => carousel.container.dispatchEvent(new MouseEvent(CLICK_EVENT_NAME, {clientX: 150}));
    clickCenter();
    if(position > 1) carousel.goWithoutTransition(position - 1);
    clickCenter();
    expect(open).toHaveBeenCalledOnce();
    await open.mock.results[0].value;
    expect(document.querySelector('.media-viewer-date-extra')?.textContent).toBe(expected);
    expect(invokeApiCacheable).toHaveBeenCalledOnce();
  } finally {
    await (window as any).appMediaViewer?.close();
    carousel.cleanup();
    rootScope.managers = managers;
    rootScope.myId = myId;
    I18n.forceRTL(undefined);
    vi.restoreAllMocks();
  }
}, 120000);
