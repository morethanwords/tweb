// @vitest-environment ./src/tests/domEnv.ts
import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {simulateClickEvent} from '@helpers/dom/clickEvent';

const mocks = vi.hoisted(() => ({
  tab: undefined as any,
  collected: undefined as Promise<void> | undefined,
  toastError: vi.fn()
}));

vi.mock('@components/editPeer', () => ({
  default: class {
    public nextBtn = document.createElement('button');
    public avatarElem = {node: document.createElement('div')};
    public showInvalidField = () => false;
  }
}));
vi.mock('@components/avatarEdit', () => ({pickAvatarAndUpload: vi.fn()}));
vi.mock('@components/confirmationPopup', () => ({default: async() => {}}));
vi.mock('@components/popups/birthday', () => ({default: vi.fn(), suggestUserBirthday: vi.fn()}));
vi.mock('@components/popups/deleteContacts', () => ({default: vi.fn()}));
vi.mock('@components/peerTitle', () => ({
  default: class {
    public element = document.createElement('span');
  }
}));
vi.mock('@components/wrappers/peerTitle', () => ({default: async() => document.createElement('span')}));
vi.mock('@components/inputFieldEmoji', () => ({
  InputFieldEmoji: class {
    public container = document.createElement('div');
    public richValue: undefined;
    public setRichOriginalValue() {}
    public cleanup() {}
    public isChanged() {
      return false;
    }
  }
}));
vi.mock('@components/toastError', () => ({default: mocks.toastError}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({useSuperTab: () => [mocks.tab]}));
vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({collect: (promise: Promise<void>) => mocks.collected = promise})
}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));

let EditContact: typeof import('@components/sidebarRight/tabs/editContact')['default'];
beforeAll(async() => {
  stubBrowserGlobals();
  const {setAppStateSilent} = await import('@stores/appState');
  setAppStateSilent('appConfig', {} as any);
  EditContact = (await import('@components/sidebarRight/tabs/editContact')).default;
}, 120e3);

async function open(options: {
  isContact: boolean,
  userFull?: object,
  appUsersManager?: object,
  appProfileManager?: object
}) {
  const element = () => document.createElement('div');
  const content = element(), scrollable = element();
  mocks.tab = {
    payload: (5 as UserId).toPeerId(false),
    managers: {
      appUsersManager: {
        isContact: async() => options.isContact,
        getUser: async() => ({_: 'user', id: 5, pFlags: {}, first_name: 'Ann'}),
        ...options.appUsersManager
      },
      appProfileManager: {
        getProfile: async() => ({_: 'userFull', pFlags: {}, ...options.userFull}),
        ...options.appProfileManager
      },
      appNotificationsManager: {isPeerLocalMuted: async() => false},
      // the number is hidden from everybody, which alone does not decide whether to offer it
      appPrivacyManager: {getPrivacy: async() => [{_: 'privacyValueDisallowAll'}]}
    },
    container: element(),
    content,
    title: element(),
    scrollable,
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    close: vi.fn()
  };
  document.body.append(content, scrollable);
  const dispose = render(() => <EditContact />, element());
  onTestFinished(() => {
    dispose();
    mocks.tab.listenerSetter.removeAll();
    mocks.tab.middlewareHelper.destroy();
    document.body.replaceChildren();
  });
  await mocks.collected;
  return {content, scrollable};
}

describe('sharing one\'s phone number with a contact being added', () => {
  const add = async(needException: boolean) => {
    const addContact = vi.fn(async() => {});
    const {content, scrollable} = await open({
      isContact: false,
      userFull: {settings: {_: 'peerSettings', pFlags: needException ? {need_contacts_exception: true} : {}}},
      appUsersManager: {addContact}
    });
    const checkboxes = scrollable.querySelectorAll('input[type="checkbox"]').length;

    simulateClickEvent(content.querySelector('button')!);
    await vi.waitFor(() => expect(addContact).toHaveBeenCalledOnce());
    return {checkboxes, share: (addContact.mock.lastCall as any[])[4]};
  };

  test('is offered, and on, when the server says the contact needs the exception', async() => {
    expect(await add(true)).toEqual({checkboxes: 1, share: true});
  });

  test('is neither offered nor done when it does not, whatever the privacy rules are', async() => {
    expect(await add(false)).toEqual({checkboxes: 0, share: undefined});
  });
});

test('a refusal to take off the photo set for a contact is told', async() => {
  const refusal = {type: 'FLOOD_WAIT_30'};
  const {scrollable} = await open({
    isContact: true,
    userFull: {personal_photo: {_: 'photo'}},
    appProfileManager: {uploadContactProfilePhoto: () => Promise.reject(refusal)}
  });

  // the first one; the other deletes the contact
  simulateClickEvent(scrollable.querySelector<HTMLElement>('.btn-primary.danger')!);
  await vi.waitFor(() => expect(mocks.toastError).toHaveBeenCalledWith(refusal, expect.any(String), mocks.tab.managers));
});
