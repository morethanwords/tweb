// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatContextMenu from '@components/chat/contextMenu';
import ChatSelection from '@components/chat/selection';
import {ChatType} from '@components/chat/chatType';
import deferredPromise from '@helpers/cancellablePromise';
import * as clipboard from '@helpers/clipboard';
import ListenerSetter from '@helpers/listenerSetter';
import appDownloadManager from '@lib/appDownloadManager';

vi.mock('@components/wrappers/getPeerTitle', () => ({default: async() => 'Anne'}));
vi.mock('@components/appNavigationController', () => ({default: {pushItem: vi.fn(), removeByType: vi.fn()}}));

afterEach(() => vi.restoreAllMocks());

test.each([
  ['Copy', false],
  ['Download', false],
  ['Copy', true],
  ['Download', true]
] as const)('%s from the menu ends ordinary selection but keeps a report in progress (report: %s)', async(action, report) => {
  const peerId = (42).toPeerId();
  const messages = [11, 12].map((mid) => ({
    _: 'message', peerId, fromId: peerId, mid, date: mid, pFlags: {}, message: 'line ' + mid,
    media: {_: 'messageMediaDocument', document: {_: 'document', id: String(mid), type: 'document'}}
  }));
  const managers = {
    appMessagesManager: {
      getMessageFromStorage: async(_: string, mid: number) => messages.find((message) => message.mid === mid)
    }
  } as any;
  const bubbles = {container: document.createElement('div'), getRenderedHistory: () => [], getMountedBubble: async(): Promise<undefined> => undefined};
  const input = {chatInput: document.createElement('div'), inputContainer: document.createElement('div'), center: async() => {}};
  const chat = {type: ChatType.Chat, peerId, input, bubbles, appConfig: {}} as any;
  const selection = chat.selection = new ChatSelection(chat, chat.bubbles, chat.input, managers);
  selection.attachListeners(bubbles.container, new ListenerSetter());
  for(const {mid} of messages) selection.toggleMid(peerId, mid);
  if(report) selection.enterReportSelection({option: new Uint8Array([1])});
  else selection.toggleSelection();

  const menu = new ChatContextMenu(chat, managers);
  Object.assign(menu, {message: messages[0], isSelected: true, selectedMessages: await selection.getSelectedMessages()});
  menu['selectedMessagesText'] = await menu['getSelectedMessagesText']();
  menu['setButtons']();
  const button = menu['buttons'].find(({text}) => text === 'Message.Context.Selection.' + action)!;
  expect(await button.verify()).toBe(true);
  expect(selection.isSelecting).toBe(true);

  const copy = vi.spyOn(clipboard, 'copyTextToClipboard').mockResolvedValue(undefined);
  const download = vi.spyOn(appDownloadManager, 'downloadToDisc').mockImplementation(() => deferredPromise<Blob>());
  button.onClick!(new MouseEvent('click'));
  if(action === 'Copy') {
    expect(copy.mock.calls[0][0]).toMatch(/line 11[\s\S]*line 12/);
  } else {
    expect(download.mock.calls.map(([{media}]) => media)).toEqual(messages.map(({media}) => media.document));
  }
  expect(selection.isSelecting).toBe(report);
  expect(selection.getSelectedMids()).toEqual(report ? [11, 12] : []);
});
