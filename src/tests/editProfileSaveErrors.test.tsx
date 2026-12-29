// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {simulateClickEvent} from '@helpers/dom/clickEvent';
import rootScope from '@lib/rootScope';
import pause from '@helpers/schedulers/pause';
import {registerAccountBinder} from '@lib/accounts/bindManagersToAccount';
import Modes from '@config/modes';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  chooseAvatar: undefined as any,
  avatarContainer: undefined as any,
  clearAvatar: vi.fn(),
  toastError: vi.fn()
}));

vi.mock('@components/avatarEdit', () => ({
  default: class {
    public container = document.createElement('div');
    constructor(onChange: any) {
      mocks.chooseAvatar = onChange;
      mocks.avatarContainer = this.container;
    }

    public clear() {
      mocks.clearAvatar();
    }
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

const BIO_MAX_LENGTH = 70;

async function openTab(managers: object, user: object = {}, about = 'The bio as it was') {
  rootScope.myId = 1 as PeerId;
  mocks.tab = {
    payload: {
      bioMaxLength: BIO_MAX_LENGTH,
      user: {_: 'user', id: 1, pFlags: {}, first_name: 'A', username: 'old', ...user},
      userFull: {_: 'userFull', pFlags: {}, about},
      connectedBot: undefined
    },
    managers: {appUsersManager: {}, appBusinessManager: {}, ...managers},
    container: document.createElement('div'),
    content: document.createElement('div'),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    slider: {},
    scrollable: {scrollIntoViewNew: vi.fn()},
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

  test.each([true, false])('saves nothing next to a taken username, and shows it (accessibility mode: %s)', async(a11y) => {
    Modes.a11y = a11y;
    onTestFinished(() => {
      Modes.a11y = false;
    });
    const updateProfile = vi.fn().mockResolvedValue(undefined);
    const updateUsername = vi.fn().mockResolvedValue(undefined);
    const inputs = await openTab({
      appProfileManager: {updateProfile},
      appUsersManager: {updateUsername, checkUsername: vi.fn().mockResolvedValue(false)}
    });
    const username = inputs[inputs.length - 1] as HTMLInputElement;
    username.value = 'takenname';
    username.dispatchEvent(new Event('input'));
    await vi.waitFor(() => expect(username.classList.contains('error')).toBe(true));

    simulateClickEvent(mocks.tab.content.querySelector('.btn-corner'));
    const {scrollIntoViewNew} = mocks.tab.scrollable;
    expect(scrollIntoViewNew).toHaveBeenCalledOnce();
    expect(scrollIntoViewNew.mock.calls[0][0].element.contains(username)).toBe(true);
    expect(document.activeElement === username).toBe(a11y);
    expect(updateProfile).not.toHaveBeenCalled();
    expect(updateUsername).not.toHaveBeenCalled();
    expect(mocks.tab.close).not.toHaveBeenCalled();
  });

  test('is not held back by a bio that was longer than the limit already', async() => {
    const updateProfile = vi.fn().mockResolvedValue(undefined);
    const [, , bio] = await openTab({appProfileManager: {updateProfile}}, {}, 'b'.repeat(BIO_MAX_LENGTH + 10));
    // * the length is judged on input only
    bio.dispatchEvent(new Event('input'));
    expect(bio.classList.contains('error')).toBe(true);
    simulateClickEvent(mocks.tab.content.querySelector('.btn-corner'));
    await vi.waitFor(() => expect(mocks.tab.close).toHaveBeenCalled());
    expect(updateProfile).toHaveBeenCalledOnce();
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

  test('a new photo is set in its own account, whichever the tab shows once it has uploaded', async() => {
    const uploadProfilePhoto = vi.fn().mockResolvedValue(undefined);
    await openTab({appProfileManager: {
      updateProfile: vi.fn().mockResolvedValue(undefined),
      uploadProfilePhoto: async() => {}
    }});
    const {managers} = mocks.tab;
    registerAccountBinder(managers, {bind: () => ({appProfileManager: {uploadProfilePhoto}}), session: () => managers});

    const file = {_: 'inputFile'};
    mocks.chooseAvatar({file: () => Promise.resolve(file)});
    simulateClickEvent(mocks.tab.content.querySelector('.btn-corner'));
    await vi.waitFor(() => expect(uploadProfilePhoto).toHaveBeenCalledWith(expect.objectContaining({file})));
  });
});

describe('a new avatar that is still being rendered', () => {
  test('gives the place back to the one before it when it fails', async() => {
    await openTab({});
    const shown = () => !!mocks.avatarContainer.querySelector('.avatar-placeholder');

    mocks.chooseAvatar({file: vi.fn()});
    expect(shown()).toBe(false);
    mocks.chooseAvatar(undefined);
    expect(shown()).toBe(true);
  });

  test('takes its preview away with the screen', async() => {
    await openTab({});
    mocks.clearAvatar.mockClear();
    mocks.tab.middlewareHelper.destroy();
    expect(mocks.clearAvatar).toHaveBeenCalledTimes(1);
  });
});
