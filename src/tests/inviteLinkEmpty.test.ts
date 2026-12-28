// @vitest-environment ./src/tests/domEnv.ts
import ListenerSetter from '@helpers/listenerSetter';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';

const mocks = vi.hoisted(() => ({copy: vi.fn(), share: vi.fn(), toastNew: vi.fn()}));
vi.mock('@helpers/clipboard', () => ({copyTextToClipboard: mocks.copy}));
vi.mock('@components/popups/shareUrl', () => ({default: mocks.share}));
vi.mock('@components/toast', () => ({toastNew: mocks.toastNew}));
vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@components/ripple', () => ({default: vi.fn()}));

let InviteLink: typeof import('@components/sidebarLeft/tabs/inviteLink')['InviteLink'];
// * its graph wants the browser APIs jsdom lacks on import
beforeAll(async() => {
  stubBrowserGlobals();
  ({InviteLink} = await import('@components/sidebarLeft/tabs/inviteLink'));
}, 60_000);

const make = (url?: string) => new InviteLink({listenerSetter: new ListenerSetter(), url, button: false, noRightButton: true});

afterEach(() => vi.clearAllMocks());

test('with no link yet there is nothing to copy or share, and nothing is said to be copied', () => {
  const link = make();
  link.copyLink();
  link.shareLink();
  expect(mocks.copy).not.toHaveBeenCalled();
  expect(mocks.toastNew).not.toHaveBeenCalled();
  expect(mocks.share).not.toHaveBeenCalled();
});

test('a link there is gets copied', () => {
  make('https://t.me/+link').copyLink();
  expect(mocks.copy).toHaveBeenCalledExactlyOnceWith('https://t.me/+link');
  expect(mocks.toastNew).toHaveBeenCalledExactlyOnceWith({langPackKey: 'LinkCopied'});
});
