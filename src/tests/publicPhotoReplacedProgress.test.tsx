// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {render} from 'solid-js/web';
import {afterEach, expect, test, vi} from 'vitest';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';

const fake = vi.hoisted(() => ({tab: undefined as any, pick: vi.fn()}));

vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [fake.tab]}));
vi.mock('@components/avatarEdit', () => ({pickAvatarAndUpload: fake.pick}));
vi.mock('@components/privacySection', () => ({default: class {}}));
vi.mock('@components/section', () => ({default: (props: any) => <div>{props.children}</div>}));
vi.mock('@components/rowTsx', () => {
  const Row = (props: any) => <div ref={props.ref} class={props.class} onClick={() => props.clickable()}>{props.children}</div>;
  Row.Icon = (): null => null;
  Row.Title = Row.Media = (props: any) => <div ref={props.ref}>{props.children}</div>;
  return {default: Row};
});
vi.mock('@components/avatarNew', () => ({}));
vi.mock('@components/confirmationPopup', () => ({default: vi.fn()}));
vi.mock('@components/toastError', () => ({default: vi.fn()}));
vi.mock('@lib/langPack', () => ({i18n: (key: string) => document.createTextNode(key)}));
vi.mock('@lib/rootScope', () => ({default: {myId: 1, addEventListener: () => {}, removeEventListener: () => {}}}));
vi.mock('@lib/accounts/getCurrentAccount', () => ({getAccountSession: () => 0, isSessionLeaving: () => false}));
vi.mock('@helpers/solid/wrapSolidComponent', () => ({wrapSolidComponent: (component: () => any) => {
  const root = document.createElement('div');
  render(component, root);
  return root;
}}));

import ProfilePhotoTab from '@components/sidebarLeft/tabs/privacy/profilePhoto';

afterEach(() => {
  document.body.replaceChildren();
});

test('the ring of a public photo stays while the one chosen after it is uploaded', async() => {
  const scrollable = document.createElement('div');
  document.body.append(scrollable);
  fake.tab = {
    container: document.createElement('div'),
    scrollable,
    managers: {appProfileManager: {getProfile: async() => ({})}},
    middlewareHelper: {get: () => () => true},
    listenerSetter: {add: () => () => {}}
  };
  const dispose = render(() => <ProfilePhotoTab />, document.createElement('div'));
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
  await pause(500);
  expect(row.querySelectorAll('.preloader-container')).toHaveLength(1);

  second.upload.resolve({});
  second.options.onUploaded();
  await pause(500);
  expect(row.querySelector('.preloader-container')).toBeNull();
  expect(row.classList.contains('is-uploading')).toBe(false);
  dispose();
});
