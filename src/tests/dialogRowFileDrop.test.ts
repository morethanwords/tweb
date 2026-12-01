import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {AppImManager} from '@lib/appImManager';

const listeners = vi.hoisted(() => new Map<string, (event: DragEvent) => Promise<void>>());
vi.mock('@helpers/appWindow', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/appWindow')>(),
  bindActiveWindowListener: (_target: unknown, type: string, callback: (event: DragEvent) => Promise<void>) => {
    listeners.set(type, callback);
    return () => {};
  }
}));

/**
 * Files dropped on a row of the chat list go to the chat a click on that row opens: a row of a channel's direct
 * messages is the channel's conversation with that subscriber (not the subscriber's private chat), a topic's row is
 * that topic (not the forum's General).
 */

const FILE = new File(['%PDF'], 'invoice.pdf', {type: 'application/pdf'});

beforeAll(() => {
  // * jsdom has none
  vi.stubGlobal('DragEvent', class DragEvent extends MouseEvent {});
});

afterAll(() => {
  vi.unstubAllGlobals();
});

function fileDragEvent(type: 'dragover' | 'drop', target: HTMLElement) {
  const event = new DragEvent(type, {bubbles: true, cancelable: true});
  const item = {kind: 'file', type: FILE.type, getAsFile: () => FILE, webkitGetAsEntry: (): null => null};
  Object.defineProperty(event, 'dataTransfer', {value: {types: ['Files'], items: [item], files: [FILE]}});
  Object.defineProperty(event, 'target', {value: target});
  return event;
}

async function dropOnRow(dataset: Record<string, string>) {
  const setPeer = vi.fn(async(_options: Parameters<AppImManager['setPeer']>[0]) => true);
  const onDocumentPaste = vi.fn();
  const host = {
    log: {bindPrefix: () => () => {}},
    chat: {},
    // * no chat is open: only the row takes the files
    canDrag: async() => false,
    setPeer,
    onDocumentPaste
  };
  listeners.clear();
  (AppImManager.prototype as unknown as {attachDragAndDropListeners(): void}).attachDragAndDropListeners.call(host);

  // * the row as the chat list draws it, the pointer over something inside it
  const row = document.createElement('a');
  row.classList.add('chatlist-chat');
  Object.assign(row.dataset, dataset);
  const inside = row.appendChild(document.createElement('span'));

  await listeners.get('dragover')(fileDragEvent('dragover', inside));
  const drop = fileDragEvent('drop', inside);
  await listeners.get('drop')(drop);
  await vi.waitFor(() => expect(onDocumentPaste).toHaveBeenCalledWith(drop, undefined, [FILE]));
  expect(setPeer).toHaveBeenCalledOnce();
  return setPeer.mock.lastCall[0];
}

test('on a chat\'s row, that chat', async() => {
  expect(await dropOnRow({peerId: '2002'})).toEqual({peerId: 2002});
});

test('on a subscriber\'s row of a channel\'s direct messages, the channel\'s conversation with them', async() => {
  expect(await dropOnRow({peerId: '2002', monoforumParentPeerId: '-71'})).toEqual({peerId: -71, monoforumThreadId: 2002});
});

test('on a topic\'s row, the topic', async() => {
  expect(await dropOnRow({peerId: '-91', threadId: '4294967301'})).toEqual({peerId: -91, threadId: 4294967301});
});
