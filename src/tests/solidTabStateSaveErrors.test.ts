// @vitest-environment ./src/tests/domEnv.ts
import '@helpers/peerIdPolyfill';
import {getMiddleware} from '@helpers/middleware';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({toastNew: vi.fn()}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/confirmationPopup', () => ({default: () => Promise.resolve()}));

let createSolidTabState: typeof import('@components/sidebarRight/tabs/groupPermissions/sharedPermissions')['createSolidTabState'];
let handleChannelsTooMuch: typeof import('@components/popups/channelsTooMuch')['handleChannelsTooMuch'];
// * the module's graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  ({createSolidTabState} = await import('@components/sidebarRight/tabs/groupPermissions/sharedPermissions'));
  ({handleChannelsTooMuch} = await import('@components/popups/channelsTooMuch'));
}, 60_000);

let tab: any;
beforeEach(() => {
  mocks.toastNew.mockClear();
  tab = {middlewareHelper: getMiddleware(), close: vi.fn()};
});
afterEach(() => tab.middlewareHelper.destroy());

const open = (save: () => Promise<any>, getErrorLangKey?: () => 'InviteToGroupError') => {
  return createSolidTabState({tab, save: () => handleChannelsTooMuch(save), getErrorLangKey});
};

test('a refused save is said, and the tab stays', async() => {
  const error = {type: 'CHAT_ADMIN_REQUIRED'};
  await expect(open(() => Promise.reject(error)).save()).rejects.toBe(error);
  expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'Error.AnError'});
  expect(tab.close).not.toHaveBeenCalled();
});

test('a refused save is said in the tab\'s own words', async() => {
  const error = {type: 'USER_PRIVACY_RESTRICTED'};
  await expect(open(() => Promise.reject(error), () => 'InviteToGroupError').save()).rejects.toBe(error);
  expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'InviteToGroupError'});
});

test('a confirmation cancelled inside the save says nothing', async() => {
  await expect(open(() => Promise.reject(undefined)).save()).rejects.toBeUndefined();
  expect(mocks.toastNew).not.toHaveBeenCalled();
  expect(tab.close).not.toHaveBeenCalled();
});

test('Save in the question on leaving saves, and the slider that asked closes the tab', async() => {
  const save = vi.fn(() => Promise.resolve());
  const state = createSolidTabState<{slowmode: number}>({tab, save});
  state.setInitial({slowmode: 0});
  state.set({slowmode: 30});
  await vi.waitFor(() => expect(state.saveIcon().classList.contains('appear-zoom--active')).toBe(true));
  await tab.isConfirmationNeededOnClose();
  expect(save).toHaveBeenCalledOnce();
  expect(tab.close).not.toHaveBeenCalled();
});
