// * An emoji status set for a time ends on a date of the server's (the server takes it off then, and so does the
// * client): an hour from now by the server's clock, whatever this device's says.

import '@helpers/peerIdPolyfill';
import type * as StickersContextMenu from '@helpers/dom/createStickersContextMenu';
import {SERVER_NOW, restoreDeviceClock, skewDeviceClock} from '@/tests/helpers/serverClock';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {oneHourInSeconds as HOUR} from '@lib/constants';
import rootScope from '@lib/rootScope';
import {openContextMenu} from '@/tests/helpers/contextMenuCapture';

vi.mock('@lib/apiManagerProxy', () => import('@/tests/mocks/stubModule'));
vi.mock('@helpers/dom/createContextMenu', () => import('@/tests/helpers/contextMenuCapture'));
vi.mock('@components/toast', () => ({toastNew: vi.fn()}));
// * what the menu's other items open, not needed here
vi.mock('@components/popups/stickers', () => ({default: vi.fn()}));
vi.mock('@components/popups/newMedia', () => ({default: vi.fn()}));
vi.mock('@components/chat/input', () => ({default: class {}}));
vi.mock('@components/emoticonsDropdown/tabs/emoji', () => ({getEmojiFromElement: vi.fn()}));

let createStickersContextMenu: typeof StickersContextMenu.default;
beforeAll(async() => {
  stubBrowserGlobals();
  ({default: createStickersContextMenu} = await import('@helpers/dom/createStickersContextMenu'));
}, 60_000);

afterEach(restoreDeviceClock);

test('an emoji status set for an hour ends an hour from now by the server\'s clock, with the device\'s an hour ahead', async() => {
  skewDeviceClock(HOUR);
  const updateEmojiStatus = vi.fn(() => Promise.resolve());
  rootScope.managers = {
    appDocsManager: {getDoc: async(id: string) => ({_: 'document', id})},
    appUsersManager: {updateEmojiStatus}
  } as any;

  createStickersContextMenu({listenTo: document.createElement('div'), isEmojis: true, canHaveEmojiTimer: true});
  const emoji = document.createElement('span');
  emoji.classList.add('custom-emoji');
  emoji.dataset.docId = '5';
  const buttons = await openContextMenu(emoji);
  buttons.find((button) => button.text === 'SetEmojiStatusUntil1Hour').onClick();

  expect(updateEmojiStatus).toHaveBeenCalledWith({_: 'emojiStatus', document_id: '5', until: SERVER_NOW + HOUR});
});
