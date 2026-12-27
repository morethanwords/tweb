// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import rootScope from '@lib/rootScope';
import pause from '@helpers/schedulers/pause';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  chooseAvatar: undefined as any,
  toastError: vi.fn()
}));

vi.mock('@components/avatarEdit', () => ({
  default: class {
    public container = document.createElement('div');
    constructor(onChange: any) {
      mocks.chooseAvatar = onChange;
    }

    public clear() {}
  }
}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [mocks.tab]
}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({collect: () => {}})
}));
vi.mock('@lib/solidjs/hotReloadGuard', () => ({
  useHotReloadGuard: () => ({})
}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let EditProfileTab: typeof import('@components/sidebarLeft/tabs/editProfile')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  EditProfileTab = (await import('@components/sidebarLeft/tabs/editProfile')).default;
}, 120e3);

async function openTab(managers: object, user: object = {}) {
  rootScope.myId = 1 as PeerId;
  mocks.tab = {
    payload: {
      bioMaxLength: 70,
      user: {_: 'user', id: 1, pFlags: {}, first_name: 'A', username: 'old', ...user},
      userFull: {_: 'userFull', pFlags: {}, about: 'The bio as it was'},
      connectedBot: undefined
    },
    managers: {appUsersManager: {}, appBusinessManager: {}, ...managers},
    container: document.createElement('div'),
    content: document.createElement('div'),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    slider: {},
    close: vi.fn()
  };
  document.body.append(mocks.tab.content);
  const dispose = render(() => <EditProfileTab />, mocks.tab.content);
  onTestFinished(() => {
    dispose();
    mocks.tab.middlewareHelper.destroy();
    document.body.replaceChildren();
  });

  await vi.waitFor(() => expect(mocks.tab.content.querySelector('.btn-corner')).toBeTruthy());
  const inputs = [...(mocks.tab.content as HTMLElement).querySelectorAll<HTMLElement>('.input-field-input')];
  inputs[0].textContent = 'New';
  inputs[0].dispatchEvent(new Event('input'));
  return inputs;
}

describe('saving the profile', () => {
  beforeEach(() => {
    mocks.toastError.mockClear();
  });

  test.each([
    ['while the name is still being saved', new Promise<void>(() => {})],
    ['after the name was saved', Promise.resolve()]
  ])('says the refusal of a new username %s', async(_, updateProfile) => {
    const refusal = {type: 'USERNAME_OCCUPIED'};
    const updateUsername = vi.fn().mockRejectedValue(refusal);
    const inputs = await openTab({
      appProfileManager: {updateProfile: vi.fn().mockReturnValue(updateProfile)},
      appUsersManager: {
        updateUsername,
        checkUsername: vi.fn().mockResolvedValue(true)
      }
    });
    const username = inputs[inputs.length - 1];
    (username as HTMLInputElement).value = 'newname';
    username.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(mocks.tab.managers.appUsersManager.checkUsername).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));

    simulateClickEvent(mocks.tab.content.querySelector('.btn-corner'));
    await vi.waitFor(() => expect(updateUsername).toHaveBeenCalled());
    expect(mocks.tab.managers.appProfileManager.updateProfile).toHaveBeenCalled();

    await vi.waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(refusal, expect.any(String)));
  });

  test('sends only what was changed: the rest may have been changed in another tab since', async() => {
    const updateProfile = vi.fn().mockResolvedValue(undefined);
    await openTab({appProfileManager: {updateProfile}}, {last_name: 'B'});
    simulateClickEvent(mocks.tab.content.querySelector('.btn-corner'));
    await vi.waitFor(() => expect(mocks.tab.close).toHaveBeenCalled());
    expect(updateProfile.mock.calls).toEqual([['New', undefined, undefined]]);
  });

  test.each([
    ['is refused by the server', undefined, {type: 'PHOTO_CROP_SIZE_SMALL'}, 1],
    ['did not upload', {type: 'NETWORK_BAD_RESPONSE'}, undefined, 1],
    ['is cancelled by the person', {type: 'DOWNLOAD_CANCELED'}, undefined, 0]
  ])('a new photo that %s after the name was saved', async(_, uploadError, refusal, toasts) => {
    const error = uploadError ?? refusal;
    const file = vi.fn(() => uploadError ? Promise.reject(uploadError) : Promise.resolve({_: 'inputFile'}));
    const uploadProfilePhoto = vi.fn().mockRejectedValue(refusal);
    await openTab({appProfileManager: {updateProfile: vi.fn().mockResolvedValue(undefined), uploadProfilePhoto}});

    mocks.chooseAvatar({file});
    simulateClickEvent(mocks.tab.content.querySelector('.btn-corner'));
    await vi.waitFor(() => expect(file).toHaveBeenCalled());
    await pause(10);

    expect(mocks.toastError.mock.calls.map(([err]) => err)).toEqual(Array(toasts).fill(error));
  });
});
