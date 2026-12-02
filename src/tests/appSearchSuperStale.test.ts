vi.mock('@components/searchGroup', async(importOriginal) => ({
  ...await importOriginal<typeof import('@components/searchGroup')>(),
  createSearchGroup: () => ({setActive() {}, needShowMoreButton() {}, container: document.createElement('div')})
}));

import '@helpers/peerIdPolyfill';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';
import getBubbleFullMid from '@components/chat/getBubbleFullMid';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import pause from '@helpers/schedulers/pause';
import rootScope from '@lib/rootScope';

// the methods are private and need a whole search page around them: they run on a stand-in of it
let proto: any;

beforeAll(async() => {
  // the app graph fetches a few files as it loads
  vi.stubGlobal('fetch', () => new Promise(() => {}));
  stubBrowserGlobals();
  proto = (await import('@components/appSearchSuper')).default.prototype;
}, 60_000);

describe('AppSearchSuper stale loads', () => {
  test('an answer of a query that is over does not write the counter of the next one', async() => {
    const helper = getMiddleware();
    const setCounter = vi.fn();
    const self: any = {
      managers: {
        appMessagesManager: {
          getHistory: vi.fn(async() => {
            helper.clean();
            return {history: [], messages: [], count: 42, isEnd: {top: true}, nextRate: 0};
          })
        }
      },
      searchContext: {query: 'q', peerId: undefined},
      historyStorage: {},
      loadPromises: {},
      counters: {},
      nextRates: {},
      loaded: {},
      usedFromHistory: {},
      setCounter,
      refiller: {schedule: vi.fn()},
      loadChats: vi.fn(() => Promise.resolve())
    };

    await proto.loadType.call(self, {
      mediaTab: {type: 'media', inputFilter: 'inputMessagesFilterPhotos'},
      justLoad: false,
      loadCount: 30,
      middleware: helper.get(),
      side: 'bottom'
    });

    expect(setCounter).not.toHaveBeenCalled();
  });
});

// * A deleted message leaves the left column's search of all chats: its row stayed among what was found, and opened
// * nothing. Only its rows go - what was fetched and where the next page goes on from stay as they were (a deleted
// * message has no message behind it, and is not drawn from that list again)
describe('AppSearchSuper deleted messages', () => {
  const ALICE = 10 as PeerId;
  const CHANNEL = -20 as PeerId;

  // * a search of a tab of files, shown, and of the Chats tab's messages, whose rows are dialog elements
  function createSearch() {
    const found = [{peerId: ALICE, mid: 5}, {peerId: CHANNEL, mid: 5}, {peerId: CHANNEL, mid: 6}];
    const filesContent = document.createElement('div');
    const files = document.createElement('div');
    filesContent.append(files);
    files.append(...found.map(({peerId, mid}) => makeMessageBubble(peerId, mid)));

    const chats = document.createElement('div');
    const dialogRow = makeMessageBubble(CHANNEL, 5);
    chats.append(dialogRow);
    const dialogElement = {remove: vi.fn(() => dialogRow.remove())};
    (dialogRow as any).dialogElement = dialogElement;

    const self: any = {
      tabs: {inputMessagesFilterDocument: files, inputMessagesFilterEmpty: chats},
      mediaTab: {contentTab: filesContent},
      historyStorage: {inputMessagesFilterDocument: found.slice()},
      usedFromHistory: {inputMessagesFilterDocument: 3},
      selection: {isSelecting: false, deleteSelectedMids: vi.fn()},
      lazyLoadQueue: {delete: vi.fn()},
      // * a list that shrank to its end: scrolled up by the browser, so a scroll's own check takes it for one going up
      scrollable: {scrollSize: 500, clientSize: 500, scrollPosition: 0, onScrollOffset: 300, lastScrollDirection: -1, onScrolledBottom: vi.fn()}
    };

    const shown = (list: HTMLElement) => [...list.children as HTMLCollectionOf<HTMLElement>].map(getBubbleFullMid);
    return {self, files, chats, dialogElement, shown};
  }

  test('a deleted message\'s rows leave every tab, the list fetched and the next page\'s place stay', async() => {
    const {self, files, chats, dialogElement, shown} = createSearch();

    proto.removeDeletedMessagesRows.call(self, CHANNEL, [5]);

    // * Alice's message of the same id is another message
    expect(shown(files)).toEqual([`${ALICE}_5`, `${CHANNEL}_6`]);
    expect(shown(chats)).toEqual([]);
    expect(dialogElement.remove).toHaveBeenCalled();
    // * a tile whose picture was still to load is not loaded for nothing
    expect(self.lazyLoadQueue.delete.mock.calls.map(([{div}]: [{div: HTMLElement}]) => getBubbleFullMid(div))).toEqual([`${CHANNEL}_5`, `${CHANNEL}_5`]);
    expect(self.historyStorage.inputMessagesFilterDocument).toHaveLength(3);
    expect(self.usedFromHistory.inputMessagesFilterDocument).toBe(3);
    // * the tab shown, its end in view now, asks for its next page
    await vi.waitFor(() => expect(self.scrollable.onScrolledBottom).toHaveBeenCalledOnce());
  });

  test('a deleted message leaves the selection', () => {
    const {self, files, shown} = createSearch();
    self.selection.isSelecting = true;

    proto.removeDeletedMessagesRows.call(self, CHANNEL, [5, 6]);

    expect(shown(files)).toEqual([`${ALICE}_5`]);
    expect(self.selection.deleteSelectedMids).toHaveBeenCalledExactlyOnceWith(CHANNEL, [5, 6]);
  });

  test('rows of a tab not shown leave it, and the one shown asks for no page for them', async() => {
    const {self, chats, shown} = createSearch();
    self.mediaTab = {contentTab: document.createElement('div')};

    proto.removeDeletedMessagesRows.call(self, CHANNEL, [5]);

    expect(shown(chats)).toEqual([]);
    await pause(50);
    expect(self.scrollable.onScrolledBottom).not.toHaveBeenCalled();
  });

  test('a message none of whose rows is shown changes nothing', async() => {
    const {self, files, shown} = createSearch();
    self.selection.isSelecting = true;

    proto.removeDeletedMessagesRows.call(self, ALICE, [6]);

    expect(shown(files)).toEqual([`${ALICE}_5`, `${CHANNEL}_5`, `${CHANNEL}_6`]);
    expect(self.selection.deleteSelectedMids).not.toHaveBeenCalled();
    await pause(50);
    expect(self.scrollable.onScrolledBottom).not.toHaveBeenCalled();
  });
});

test('a deleted row of a tab whose end is out of view asks for no page', async() => {
  const files = document.createElement('div');
  const row = makeMessageBubble(-20 as PeerId, 5);
  files.append(row);
  const self: any = {
    tabs: {inputMessagesFilterDocument: files},
    mediaTab: {contentTab: files},
    lazyLoadQueue: {delete: vi.fn()},
    scrollable: {scrollSize: 3000, clientSize: 500, scrollPosition: 0, onScrollOffset: 300, onScrolledBottom: vi.fn()}
  };

  proto.removeDeletedMessagesRows.call(self, -20 as PeerId, [5]);
  await pause(50);

  expect(files.childElementCount).toBe(0);
  expect(self.scrollable.onScrolledBottom).not.toHaveBeenCalled();
});
