import {render} from 'solid-js/web';
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {simulateClickEvent} from '@helpers/dom/clickEvent';

const mocks = vi.hoisted(() => ({
  collected: undefined as Promise<void> | undefined,
  toastNew: vi.fn(),
  tab: undefined as any
}));

vi.mock('@components/solidJsTabs/promiseCollector', () => ({
  usePromiseCollector: () => ({collect: (promise: Promise<void>) => mocks.collected = promise})
}));
vi.mock('@components/solidJsTabs/superTabProvider', () => ({
  useSuperTab: () => [mocks.tab]
}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@lib/apiManagerProxy', () => ({default: {getState: vi.fn(), getAppConfig: vi.fn(), getCacheContext: vi.fn()}}));
vi.mock('@lib/rootScope', () => ({default: {managers: {}, addEventListener: vi.fn(), removeEventListener: vi.fn()}}));
vi.mock('@lib/langPack', async() => ({
  default: {format: (key: string) => key},
  i18n: (await import('@/tests/helpers/domMocks')).textSpan,
  join: (elements: any[]) => elements
}));

let EditChatInviteLink: typeof import('@components/sidebarRight/tabs/editChatInviteLink')['default'];
// * the tab's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  EditChatInviteLink = (await import('@components/sidebarRight/tabs/editChatInviteLink')).default;
}, 60_000);

let dispose: VoidFunction;
let exportChatInvite: ReturnType<typeof vi.fn>;
let editExportedChatInvite: ReturnType<typeof vi.fn>;

const unmount = () => {
  dispose?.();
  dispose = undefined;
  mocks.tab?.middlewareHelper.destroy();
  document.body.replaceChildren();
};

// * the screen of a new link of a group, or of the link given (`invite`) of a group or a channel
const mount = async({invite, isBroadcast = false}: {invite?: any, isBroadcast?: boolean} = {}) => {
  unmount();
  exportChatInvite = vi.fn();
  editExportedChatInvite = vi.fn().mockResolvedValue({_: 'messages.exportedChatInvite', invite});
  mocks.tab = {
    payload: {chatId: 100 as ChatId, invite},
    managers: {
      appChatsManager: {isBroadcast: async() => isBroadcast},
      apiManager: {getAppConfig: async() => ({})},
      appChatInvitesManager: {exportChatInvite, editExportedChatInvite}
    },
    content: document.createElement('div'),
    middlewareHelper: getMiddleware(),
    listenerSetter: new ListenerSetter(),
    eventListener: {addEventListener: vi.fn(), dispatchEvent: vi.fn()},
    close: vi.fn()
  };
  document.body.append(mocks.tab.content);
  dispose = render(() => <EditChatInviteLink />, mocks.tab.content);
  await mocks.collected;
};

afterEach(() => {
  unmount();
  vi.clearAllMocks();
});

const confirmButton = () => mocks.tab.content.querySelector('.btn-corner') as HTMLButtonElement;

// * a link the server refused left the save button spinning for good, with no word of what happened
test('a link the server refuses brings the button back and says so', async() => {
  await mount();
  exportChatInvite.mockRejectedValue({type: 'USAGE_LIMIT_INVALID'});
  simulateClickEvent(confirmButton());
  expect(confirmButton().disabled).toBe(true);

  await vi.waitFor(() => expect(mocks.toastNew).toHaveBeenCalledWith({langPackKey: 'Error.AnError'}));
  expect(confirmButton().disabled).toBe(false);
  expect(confirmButton().querySelector('.preloader')).toBeNull();
  expect(mocks.tab.close).not.toHaveBeenCalled();
  expect(mocks.tab.eventListener.dispatchEvent).not.toHaveBeenCalled();
});

test('a link the server takes closes the screen with it', async() => {
  await mount();
  const invite = {_: 'chatInviteExported', link: 'https://t.me/+x'};
  exportChatInvite.mockResolvedValue(invite);
  simulateClickEvent(confirmButton());

  await vi.waitFor(() => expect(mocks.tab.close).toHaveBeenCalled());
  expect(mocks.tab.eventListener.dispatchEvent).toHaveBeenCalledWith('finish', invite);
  expect(mocks.toastNew).not.toHaveBeenCalled();
});

// * an account switch drops the answer of the session it left: nothing to say about it over the next account
test('a save its session left is not shown as an error', async() => {
  await mount();
  exportChatInvite.mockRejectedValue({type: 'MIDDLEWARE'});
  simulateClickEvent(confirmButton());

  await vi.waitFor(() => expect(confirmButton().disabled).toBe(false));
  expect(mocks.toastNew).not.toHaveBeenCalled();
  expect(mocks.tab.close).not.toHaveBeenCalled();
});

// * the switch for admin approval is drawn for a channel's links only, but a group's link can have approval from another
// * app: an edit of anything else about it must not open the group to everyone holding it
describe('an edit of a link that asks an admin to approve each join', () => {
  const invite = {
    _: 'chatInviteExported',
    pFlags: {request_needed: true},
    link: 'https://t.me/+approved',
    title: 'vetted',
    admin_id: 1,
    date: 0
  };

  test.each([
    ['a group\'s', false],
    ['a channel\'s', true]
  ])('keeps the approval of %s link', async(_, isBroadcast) => {
    await mount({invite, isBroadcast});
    simulateClickEvent(confirmButton());

    await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
    expect(editExportedChatInvite.mock.calls[0][0]).toMatchObject({link: invite.link, requestNeeded: true, usageLimit: 0});
  });

  test('leaves a group\'s link without approval as it was', async() => {
    await mount({invite: {...invite, pFlags: {}}});
    simulateClickEvent(confirmButton());

    await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
    expect(editExportedChatInvite.mock.calls[0][0].requestNeeded).toBeFalsy();
  });
});

// * the screen showed what was left of the limit (10 - 7) and saved that as the whole limit
test('saving an invite link that was not touched keeps its whole usage limit', async() => {
  // * the number field measures its text
  vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue({font: '', measureText: () => ({width: 10})} as any);
  const invite = {_: 'chatInviteExported', link: 'https://t.me/+x', usage_limit: 10, usage: 7};
  await mount({invite});

  simulateClickEvent(confirmButton());

  await vi.waitFor(() => expect(editExportedChatInvite).toHaveBeenCalled());
  expect(editExportedChatInvite.mock.calls[0][0]).toMatchObject({link: invite.link, usageLimit: invite.usage_limit});
});
