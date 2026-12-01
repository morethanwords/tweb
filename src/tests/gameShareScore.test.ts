import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import rootScope from '@lib/rootScope';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';

// A game's "share score" forwards the game message with the sender's score; "share game" forwards it plain.

const mocks = vi.hoisted(() => ({
  listeners: {} as Record<string, () => void>,
  showForwardPopup: vi.fn()
}));

vi.mock('@components/telegramWebView', () => ({
  default: class {
    public iframe = document.createElement('iframe');
    public addEventListener(type: string, callback: () => void) {
      mocks.listeners[type] = callback;
    }
    public destroy() {}
    public onMount() {}
  }
}));
vi.mock('@components/avatarNew', () => ({
  avatarNew: () => ({node: document.createElement('div'), readyThumbPromise: new Promise(() => {})})
}));

let openGameInAppBrowser: typeof import('@components/browser')['openGameInAppBrowser'];
beforeAll(async() => {
  stubBrowserGlobals();
  vi.stubGlobal('fetch', vi.fn(async() => new Response('', {status: 404})));
  ({openGameInAppBrowser} = await import('@components/browser'));
  registerHotReloadGuard({showForwardPopup: mocks.showForwardPopup} as any);
  rootScope.managers = {appMessagesManager: {getMidsByMessage: async() => [10]}} as any;
}, 120e3);

async function openGame() {
  openGameInAppBrowser({
    game: {id: 1, title: 'Game'} as any,
    message: {peerId: 5, mid: 10, fromId: 7} as any,
    url: 'https://game.example/'
  });
}

const forwardPopupArgs = () => mocks.showForwardPopup.mock.calls[0];

test('share score sends the forwarded game with the score, share game without it', async() => {
  await openGame();

  mocks.listeners.share_score();
  await vi.waitFor(() => expect(mocks.showForwardPopup).toHaveBeenCalledTimes(1));
  expect(forwardPopupArgs()[0]).toEqual({5: [10]});
  expect(forwardPopupArgs()[6]).toBe(true);

  mocks.showForwardPopup.mockClear();
  mocks.listeners.share_game();
  await vi.waitFor(() => expect(mocks.showForwardPopup).toHaveBeenCalledTimes(1));
  expect(forwardPopupArgs()[6]).toBeFalsy();
});
