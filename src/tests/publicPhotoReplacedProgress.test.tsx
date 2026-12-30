// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import PrivacyType from '@appManagers/utils/privacy/privacyType';
import EventListenerBase from '@helpers/eventListenerBase';
import ListenerSetter from '@helpers/listenerSetter';
import {getMiddleware} from '@helpers/middleware';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';

const fake = vi.hoisted(() => ({tab: undefined as any, pick: vi.fn()}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [fake.tab]}));
vi.mock('@components/avatarEdit', () => ({pickAvatarAndUpload: fake.pick}));
vi.mock('@lib/apiManagerProxy', () => ({default: {}}));
vi.mock('@components/toast', () => ({hideToast: vi.fn(), toastNew: vi.fn()}));
vi.mock('@components/avatarNew', () => ({}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/toastError', () => ({default: vi.fn()}));
vi.mock('@lib/langPack', async() => {
  const {textSpan: i18n} = await import('@/tests/helpers/domMocks');
  return {
    i18n,
    _i18n: (el: HTMLElement, key: string) => el.replaceChildren(i18n(key)),
    join: (items: HTMLElement[]) => items
  };
});
vi.mock('@lib/rootScope', () => ({default: {myId: 1, addEventListener: () => {}, removeEventListener: () => {}}}));

import ProfilePhotoTab from '@components/sidebarLeft/tabs/privacy/profilePhoto';

async function openTab(rule = 'privacyValueAllowAll') {
  const scrollable = document.createElement('div');
  document.body.append(scrollable);
  const tab = {
    container: document.createElement('div'),
    scrollable,
    managers: {
      appPrivacyManager: {getPrivacy: async() => [{_: rule}]},
      appProfileManager: {getProfile: async() => ({})}
    },
    eventListener: new EventListenerBase(),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    slider: {createTab: vi.fn()}
  };
  fake.tab = tab;
  const dispose = render(() => <ProfilePhotoTab />, document.createElement('div'));
  onTestFinished(() => {
    dispose();
    tab.listenerSetter.removeAll();
    tab.middlewareHelper.destroy();
    scrollable.remove();
  });
  await pause(0);
  const choose = (type: PrivacyType) => scrollable.querySelector<HTMLInputElement>(`input[value="${type}"]`)!.click();
  return {...tab, choose};
}

test('the public photo section follows who cannot see the main photo', async() => {
  registerHotReloadGuard({tabs: {AppAddMembersTab: class {}} as any});
  const {scrollable, slider, choose} = await openTab();
  const section = scrollable.querySelector('.privacy-public-photo-remove')!.closest('.sidebar-left-section-container')!;
  expect(scrollable.querySelector<HTMLInputElement>('input:checked')?.value).toBe(String(PrivacyType.Everybody));
  expect(section.classList.contains('hide')).toBe(true);
  for(const type of [PrivacyType.Contacts, PrivacyType.Nobody]) {
    choose(type);
    expect(section.classList.contains('hide')).toBe(false);
  }
  choose(PrivacyType.Everybody);
  expect(section.classList.contains('hide')).toBe(true);

  const never = [...scrollable.querySelectorAll<HTMLElement>('.row')].find((row) =>
    row.textContent.includes('PrivacySettingsController.NeverShare')
  )!;
  const open = vi.fn();
  slider.createTab.mockReturnValue({open});
  const exclude = async(peerIds: PeerId[]) => {
    never.click();
    await pause(0);
    open.mock.lastCall![0].takeOut(peerIds);
  };
  await exclude([(2).toPeerId(false)]);
  expect(section.classList.contains('hide')).toBe(false);
  await exclude([]);
  expect(section.classList.contains('hide')).toBe(true);
});

test('the ring of a public photo stays while the one chosen after it is uploaded', async() => {
  const {scrollable, choose} = await openTab('privacyValueAllowContacts');
  const row = scrollable.querySelector<HTMLElement>('.privacy-public-photo-remove')!;
  const setPhoto = () => {
    (row.previousElementSibling as HTMLElement).click();
    const upload = deferredPromise<any>();
    const options = fake.pick.mock.lastCall![0];
    options.onUploadStart(upload);
    return {upload, options};
  };

  const first = setPhoto();
  const second = setPhoto();
  first.upload.reject(new Error('canceled'));
  choose(PrivacyType.Everybody);
  choose(PrivacyType.Contacts);
  await pause(500);
  expect(row.closest('.hide')).toBeNull();
  expect(row.querySelectorAll('.preloader-container')).toHaveLength(1);

  second.upload.resolve({});
  second.options.onUploaded();
  await pause(500);
  expect(row.querySelector('.preloader-container')).toBeNull();
  expect(row.classList.contains('is-uploading')).toBe(false);
});
