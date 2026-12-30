// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatSelectionUi';

const showDeleteMessagesPopup = vi.hoisted(() => vi.fn());

vi.mock('@components/popups/deleteMessages', () => ({default: showDeleteMessagesPopup}));
vi.mock('@components/singleTransition', () => ({
  default: ({element, className, forwards}: {
    element: HTMLElement,
    className: string,
    forwards: boolean
  }) => element.classList.toggle(className, forwards)
}));
vi.mock('@helpers/dom/clickEvent', () => ({
  isTouchPress: () => false,
  attachClickEvent: (element: HTMLElement, callback: (e: MouseEvent) => void) => element.addEventListener('click', callback)
}));
vi.mock('@components/popups', () => ({
  default: class PopupElement {
    public static createPopup = vi.fn();
  }
}));
vi.mock('@components/chat/controlPlate', () => ({
  default: ({left, center, right}: {left?: HTMLElement, center?: HTMLElement, right?: HTMLElement}) => {
    const plate = document.createElement('div');
    plate.append(...[left, center, right].filter((el): el is HTMLElement => Boolean(el)));
    return plate;
  }
}));

import ListenerSetter from '@helpers/listenerSetter';
import '@helpers/peerIdPolyfill';
import ChatSelection from '@components/chat/selection';
import {ChatType} from '@components/chat/chatType';
import apiManagerProxy from '@lib/apiManagerProxy';
import {
  expandAlbumSelectionRange,
  isSameGroupedSelectionUnit,
  setAlbumItemsSelection
} from '@components/chat/selectionRange';
import {makeMessageBubble} from '@/tests/helpers/messageBubble';

const rect = (top: number) => ({
  x: 0,
  y: top,
  top,
  right: 100,
  bottom: top + 40,
  left: 0,
  width: 100,
  height: 40,
  toJSON: () => ({})
});

const flushPromises = async() => {
  for(let i = 0; i < 5; ++i) await Promise.resolve();
};

const createInteractionHarness = (type?: ChatType) => {
  const peerId = (1 as UserId).toPeerId(false);
  const root = document.createElement('div');
  root.classList.add('bubbles-inner');

  const album = document.createElement('div');
  album.classList.add('bubble', 'is-album', 'is-grouped');
  album.dataset.mid = '101';
  album.dataset.peerId = String(peerId);
  album.getBoundingClientRect = () => rect(100);

  const createItem = (mid: number, top: number) => {
    const item = document.createElement('div');
    item.classList.add('grouped-item');
    item.dataset.mid = '' + mid;
    item.dataset.peerId = String(peerId);
    item.getBoundingClientRect = () => rect(top);
    return item;
  };

  const firstItem = createItem(101, 100);
  const secondItem = createItem(102, 140);
  const thirdItem = createItem(103, 180);
  album.append(firstItem, secondItem, thirdItem);

  const text = document.createElement('div');
  text.classList.add('bubble');
  text.dataset.mid = '104';
  text.dataset.peerId = String(peerId);
  text.getBoundingClientRect = () => rect(240);

  const documentBubble = document.createElement('div');
  documentBubble.classList.add('bubble', 'document-container');
  documentBubble.dataset.mid = '105';
  documentBubble.dataset.peerId = String(peerId);
  documentBubble.getBoundingClientRect = () => rect(300);
  const documentNode = document.createElement('div');
  documentNode.classList.add('document');
  documentBubble.append(documentNode);

  const serviceBubble = document.createElement('div');
  serviceBubble.classList.add('bubble', 'service');
  serviceBubble.dataset.mid = '106';
  serviceBubble.dataset.peerId = String(peerId);
  serviceBubble.getBoundingClientRect = () => rect(360);

  const dateBubble = document.createElement('div');
  dateBubble.classList.add('bubble', 'service', 'is-date');
  dateBubble.getBoundingClientRect = () => rect(420);

  root.append(album, text, documentBubble, serviceBubble, dateBubble);
  document.body.append(root);

  const bubbles = {
    getBubbleGroupedItems: (bubble: HTMLElement) => {
      return Array.from(bubble.querySelectorAll('.grouped-item')) as HTMLElement[];
    },
    getRenderedHistory: (): string[] => [],
    skippedMids: new Set(),
    getBubble: vi.fn()
  };
  const input = {
    center: vi.fn().mockResolvedValue(undefined),
    chatInput: document.createElement('div'),
    inputContainer: document.createElement('div')
  };
  // 100 to 103 are an album
  const getMessageByPeer = (_: PeerId, mid: number) => ({mid, grouped_id: mid < 104 ? '1' : undefined});
  const chat = {input, bubbles, type, getMessageByPeer};
  const managers = {
    appMessagesManager: {
      cantForwardDeleteMids: vi.fn().mockResolvedValue({
        cantForward: false,
        cantDelete: false
      })
    }
  };
  const selection = new ChatSelection(chat as any, bubbles as any, input as any, managers as any);
  selection.attachListeners(root, new ListenerSetter());

  const drag = async(...elements: HTMLElement[]) => {
    elements[0].dispatchEvent(new MouseEvent('mousedown', {bubbles: true, button: 0}));
    elements.forEach((element) => element.dispatchEvent(new MouseEvent('mousemove', {bubbles: true})));
    document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
    await flushPromises();
  };

  return {
    album,
    dateBubble,
    documentBubble,
    firstItem,
    secondItem,
    serviceBubble,
    text,
    thirdItem,
    selection,
    input,
    root,
    drag
  };
};

afterEach(() => {
  document.body.replaceChildren();
  document.body.className = '';
});

describe('chat album drag selection', () => {
  const createAlbum = () => {
    const album = document.createElement('div');
    album.classList.add('bubble', 'is-album', 'is-grouped');

    const firstItem = document.createElement('div');
    const secondItem = document.createElement('div');
    const thirdItem = document.createElement('div');
    firstItem.classList.add('grouped-item');
    secondItem.classList.add('grouped-item');
    thirdItem.classList.add('grouped-item');
    firstItem.dataset.mid = '100';
    secondItem.dataset.mid = '101';
    thirdItem.dataset.mid = '102';
    album.append(firstItem, secondItem, thirdItem);

    return {album, firstItem, secondItem, thirdItem};
  };

  it.each([
    ['text to album', false],
    ['album to text', true]
  ])('expands the full album when dragging from %s', (_name, albumFirst) => {
    const text = document.createElement('div');
    text.classList.add('bubble');
    const {album, firstItem, secondItem, thirdItem} = createAlbum();
    const getGroupedItems = () => [firstItem, secondItem, thirdItem];

    const elements = expandAlbumSelectionRange({
      first: albumFirst ? firstItem : text,
      last: albumFirst ? text : firstItem,
      elements: [album],
      getGroupedItems
    });

    expect(elements).toEqual([firstItem, secondItem, thirdItem]);
  });

  it('keeps a range within the same album granular', () => {
    const {firstItem, secondItem, thirdItem} = createAlbum();

    expect(expandAlbumSelectionRange({
      first: firstItem,
      last: thirdItem,
      elements: [secondItem],
      getGroupedItems: () => [firstItem, secondItem, thirdItem]
    })).toEqual([secondItem]);
  });

  it('expands the album when the drag starts on its outer bubble', () => {
    const {album, firstItem, secondItem, thirdItem} = createAlbum();

    expect(expandAlbumSelectionRange({
      first: album,
      last: secondItem,
      elements: [firstItem],
      getGroupedItems: () => [firstItem, secondItem, thirdItem]
    })).toEqual([firstItem, secondItem, thirdItem]);
  });

  it('expands grouped files as an album', () => {
    const text = document.createElement('div');
    text.classList.add('bubble');
    const {album: files, firstItem, secondItem, thirdItem} = createAlbum();
    files.classList.replace('is-album', 'is-multiple-documents');

    expect(expandAlbumSelectionRange({
      first: text,
      last: secondItem,
      elements: [text, firstItem, secondItem],
      getGroupedItems: () => [firstItem, secondItem, thirdItem]
    })).toEqual([text, firstItem, secondItem, thirdItem]);
  });

  it('treats an album and its items as one drag unit', () => {
    const {album, firstItem, thirdItem} = createAlbum();

    expect(isSameGroupedSelectionUnit(album, thirdItem)).toBe(true);
    expect(isSameGroupedSelectionUnit(thirdItem, album)).toBe(true);
    expect(isSameGroupedSelectionUnit(firstItem, thirdItem)).toBe(false);
  });

  it('treats grouped documents as one drag unit too', () => {
    const {album: documents, firstItem} = createAlbum();
    documents.classList.remove('is-album');
    documents.classList.add('is-multiple-documents');

    expect(isSameGroupedSelectionUnit(documents, firstItem)).toBe(true);
  });

  it('does not merge separate bubbles into one drag unit', () => {
    const text = document.createElement('div');
    text.classList.add('bubble');
    const {album, firstItem} = createAlbum();

    expect(isSameGroupedSelectionUnit(text, firstItem)).toBe(false);
    expect(isSameGroupedSelectionUnit(album, text)).toBe(false);
    expect(isSameGroupedSelectionUnit(text, text)).toBe(false);
  });

  it('forces deselection through every album item', () => {
    const {album, firstItem, secondItem, thirdItem} = createAlbum();
    const selectedItems = new Set<HTMLElement>([firstItem, secondItem, thirdItem]);

    expect(setAlbumItemsSelection({
      album,
      selected: false,
      getGroupedItems: () => [firstItem, secondItem, thirdItem],
      setElementSelection: (element, selected) => {
        if(selected) {
          selectedItems.add(element);
        } else {
          selectedItems.delete(element);
        }
      }
    })).toBe(true);
    expect(selectedItems.size).toBe(0);
  });
});

describe('chat album pointer drag selection', () => {
  /** The same message with files in place of photos; returns what a pointer hits over `items` */
  const makeFiles = (album: HTMLElement, ...items: HTMLElement[]) => {
    album.classList.replace('is-album', 'is-multiple-documents');
    return items.map((item) => {
      const field = item.appendChild(document.createElement('div'));
      field.className = 'document-selection';
      return field;
    });
  };

  it.each([
    [false, false, [104, 105]],
    [true, false, [102, 104, 105]],
    [true, true, [102]]
  ] as const)('shortens a range over files (prior selection: %s, deselecting: %s)', async(preselected, deselecting, expected) => {
    const {album, secondItem, thirdItem, text, documentBubble, selection, drag} = createInteractionHarness();
    album.classList.replace('is-album', 'is-multiple-documents');
    if(preselected) selection.toggleByElement(secondItem);
    if(deselecting) {
      selection.toggleByElement(documentBubble);
      selection.toggleByElement(text);
    }

    await drag(documentBubble, text, thirdItem, secondItem, text);
    expect(selection.getSelectedMids()).toEqual(expected);
  });

  it('takes all the files of a message the drag started in or came to, as on Desktop and iOS', async() => {
    for(const [from, to] of [[1, 0], [0, 1]]) {
      const {album, secondItem, text, selection, drag} = createInteractionHarness();
      const [field] = makeFiles(album, secondItem);
      const ends = [secondItem, text];
      await drag(...[ends[from], ends[to]].map((element) => element === secondItem ? field : element));
      expect(selection.getSelectedMids()).toEqual([101, 102, 103, 104]);
      document.body.replaceChildren();
    }
  });

  it('retracts a whole photo album without losing an earlier selection inside it', async() => {
    const {secondItem, thirdItem, text, documentBubble, selection, drag} = createInteractionHarness();
    selection.toggleByElement(secondItem);
    await drag(documentBubble, text, thirdItem, text);
    expect(selection.getSelectedMids()).toEqual([102, 104, 105]);
  });

  it.each([0, 1])('starts a new range on the pressed file only after moving %i rows', (offset) => {
    const {album, secondItem, thirdItem, selection} = createInteractionHarness();
    const fields = makeFiles(album, secondItem, thirdItem);

    fields[0].dispatchEvent(new MouseEvent('mousedown', {bubbles: true}));
    fields[offset].dispatchEvent(new MouseEvent('mousemove', {bubbles: true}));
    document.dispatchEvent(new MouseEvent('mouseup'));
    expect(selection.getSelectedMids()).toEqual(offset ? [102, 103] : []);
  });

  it('selects album to text and deselects text to album', async() => {
    const {album, text, selection, drag} = createInteractionHarness();

    await drag(album, text);
    expect(selection.getSelectedMids()).toEqual([101, 102, 103, 104]);

    await drag(text, album);
    expect(selection.getSelectedMids()).toEqual([]);
  });

  it.each(['down', 'up'])('selects %s from beside a group of files no more than the drag passed', async(direction) => {
    const {album: files, text: below, selection, drag} = createInteractionHarness();
    files.classList.replace('is-album', 'is-multiple-documents');
    const makeAbove = (mid: number, top: number) => {
      const bubble = below.cloneNode(true) as HTMLElement;
      bubble.dataset.mid = '' + mid;
      bubble.getBoundingClientRect = () => rect(top);
      return bubble;
    };
    const above = makeAbove(100, 60);
    files.before(makeAbove(98, -20), makeAbove(99, 20), above);

    await drag(files, direction === 'down' ? below : above);
    expect(selection.getSelectedMids()).toEqual(direction === 'down' ? [101, 102, 103, 104] : [100, 101, 102, 103]);
    selection.cancelSelection();

    await drag(direction === 'down' ? above : below, files);
    expect(selection.getSelectedMids()).toEqual(direction === 'down' ? [100, 101, 102, 103] : [101, 102, 103, 104]);
  });

  it('selects text to album and deselects album to text', async() => {
    const {album, text, selection, drag} = createInteractionHarness();

    await drag(text, album);
    expect(selection.getSelectedMids()).toEqual([101, 102, 103, 104]);

    await drag(album, text);
    expect(selection.getSelectedMids()).toEqual([]);
  });

  it('does not select anything while the pointer stays inside one album', async() => {
    const {album, secondItem, thirdItem, selection, drag} = createInteractionHarness();

    await drag(album, secondItem, thirdItem);
    expect(selection.getSelectedMids()).toEqual([]);
  });

  it('selects the album only once the pointer leaves it', async() => {
    const {album, secondItem, text, selection, drag} = createInteractionHarness();

    await drag(album, secondItem, text);
    expect(selection.getSelectedMids()).toEqual([101, 102, 103, 104]);
  });

  it('keeps an item range granular when the pointer crosses the album itself', async() => {
    const {album, secondItem, thirdItem, text, selection, drag} = createInteractionHarness();

    selection.toggleByElement(text);
    await flushPromises();

    await drag(secondItem, album, thirdItem);
    expect(selection.getSelectedMids()).toEqual([102, 103, 104]);
  });

  it('uses the span-based selection checkbox for document bubbles without duplicating it', async() => {
    const {documentBubble, selection} = createInteractionHarness();

    selection.toggleByElement(documentBubble);
    await flushPromises();

    const input = documentBubble.querySelector('.bubble-select-checkbox > .checkbox-field-input') as HTMLInputElement;
    expect(input).not.toBeNull();
    expect(input.checked).toBe(true);
    expect(documentBubble.querySelectorAll('.bubble-select-checkbox')).toHaveLength(1);

    selection.toggleByElement(documentBubble);
    await flushPromises();

    expect(input.checked).toBe(false);
    expect(documentBubble.querySelectorAll('.bubble-select-checkbox')).toHaveLength(1);
  });
});

describe('an album with withheld parts, which have no element', () => {
  beforeEach(() => {
    vi.mocked(apiManagerProxy.getMidsByGroupedId).mockReturnValue([100, 101, 102, 103]);
  });

  afterEach(() => {
    vi.mocked(apiManagerProxy.getMidsByGroupedId).mockReset().mockReturnValue([]);
  });

  it('is selected and deselected with them as a whole, and without them by its items', async() => {
    const {album, firstItem, secondItem, thirdItem, selection} = createInteractionHarness();
    selection.toggleByElement(album);
    expect(selection.getSelectedMids()).toEqual([100, 101, 102, 103]);

    selection.toggleByElement(secondItem);
    expect(selection.getSelectedMids()).toEqual([101, 103]);
    selection.toggleByElement(secondItem);
    expect(selection.getSelectedMids()).toEqual([100, 101, 102, 103]);

    selection.toggleByElement(album);
    expect(selection.getSelectedMids()).toEqual([]);

    [firstItem, thirdItem].forEach((item) => selection.toggleByElement(item));
    expect(selection.getSelectedMids()).toEqual([101, 103]);
    await flushPromises();
  });

  it('is selected with all of them when its bubble shows the reason alone', async() => {
    const {album, selection} = createInteractionHarness();
    album.classList.remove('is-album', 'is-grouped');
    album.replaceChildren();

    selection.toggleByElement(album);
    expect(selection.getSelectedMids()).toEqual([100, 101, 102, 103]);
    selection.toggleByElement(album);
    expect(selection.getSelectedMids()).toEqual([]);
    await flushPromises();
  });
});

describe('a selection begun right after another', () => {
  it('keeps its plate when the end of the previous one comes later', async() => {
    const {text, root, input, selection} = createInteractionHarness();
    selection.toggleByElement(text);
    await flushPromises();

    let endPrevious!: () => void;
    input.center.mockReturnValueOnce(new Promise<void>((resolve) => endPrevious = resolve));
    selection.enterReportSelection({option: new Uint8Array([1])});
    await flushPromises();
    endPrevious();
    await flushPromises();

    expect(root.classList.contains('is-selecting')).toBe(true);
    expect(input.chatInput.classList.contains('is-selecting')).toBe(true);
  });
});

describe('text selection during a drag', () => {
  it('keeps text selectable when the press moves from the bubble onto its own text', async() => {
    const {text, selection} = createInteractionHarness();
    const words = document.createElement('span');
    text.append(words);

    text.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, button: 0}));
    words.dispatchEvent(new MouseEvent('mousemove', {bubbles: true}));
    expect(document.body.classList.contains('no-select')).toBe(false);

    document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
    await flushPromises();
    expect(selection.getSelectedMids()).toEqual([]);
    expect(document.body.classList.contains('no-select')).toBe(false);
  });

  it('holds text selection off only while messages are dragged over', async() => {
    const {album, text} = createInteractionHarness();

    text.dispatchEvent(new MouseEvent('mousedown', {bubbles: true, button: 0}));
    album.dispatchEvent(new MouseEvent('mousemove', {bubbles: true}));
    expect(document.body.classList.contains('no-select')).toBe(true);

    document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
    await flushPromises();
    expect(document.body.classList.contains('no-select')).toBe(false);
  });
});

describe('a click on a selection checkbox itself', () => {
  // * what the chat does with a click while selecting (ChatBubbles.onBubblesClick): a keyboard or a
  // * screen reader clicks the checkbox, the browser ticks it before anyone hears of the click
  const click = (selection: ChatSelection, element: HTMLElement) => {
    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const element = (target.closest<HTMLElement>('.grouped-item') || target.closest<HTMLElement>('.bubble'))!;
      selection.cancelElementClick(e, element);
      selection.toggleByElement(element);
    };

    document.body.addEventListener('click', onClick);
    element.querySelector<HTMLInputElement>(':scope > .checkbox-field > .checkbox-field-input')!.click();
    document.body.removeEventListener('click', onClick);
    return flushPromises();
  };

  const checked = (element: HTMLElement) => {
    return element.querySelector<HTMLInputElement>(':scope > .checkbox-field > .checkbox-field-input')!.checked;
  };

  it('ticks and unticks the box together with the selection', async() => {
    const {text, documentBubble, selection} = createInteractionHarness();
    selection.toggleByElement(documentBubble);
    selection.toggleElementCheckbox(text, true);
    await flushPromises();

    await click(selection, text);
    expect(selection.getSelectedMids()).toEqual([104, 105]);
    expect(checked(text)).toBe(true);

    await click(selection, text);
    expect(selection.getSelectedMids()).toEqual([105]);
    expect(checked(text)).toBe(false);
  });

  it('selects and deselects a whole album from its own box', async() => {
    const {album, firstItem, secondItem, thirdItem, text, selection} = createInteractionHarness();
    selection.toggleByElement(text);
    selection.toggleElementCheckbox(album, true);
    await flushPromises();

    await click(selection, album);
    expect(selection.getSelectedMids()).toEqual([101, 102, 103, 104]);
    expect([album, firstItem, secondItem, thirdItem].map(checked)).toEqual([true, true, true, true]);
    expect(album.classList.contains('is-selected')).toBe(true);

    await click(selection, album);
    expect(selection.getSelectedMids()).toEqual([104]);
    expect([album, firstItem, secondItem, thirdItem].map(checked)).toEqual([false, false, false, false]);
    expect(album.classList.contains('is-selected')).toBe(false);
  });

  it('selects one item of an album from its box', async() => {
    const {album, firstItem, secondItem, text, selection} = createInteractionHarness();
    selection.toggleByElement(text);
    selection.toggleElementCheckbox(album, true);
    await flushPromises();

    await click(selection, secondItem);
    expect(selection.getSelectedMids()).toEqual([102, 104]);
    expect([album, firstItem, secondItem].map(checked)).toEqual([false, false, true]);
  });
});

describe('chat service message selection', () => {
  it('selects and deselects a service message', async() => {
    const {serviceBubble, selection} = createInteractionHarness();

    selection.toggleByElement(serviceBubble);
    await flushPromises();

    expect(selection.getSelectedMids()).toEqual([106]);
    expect(serviceBubble.querySelector('.bubble-select-checkbox')).not.toBeNull();

    selection.toggleByElement(serviceBubble);
    await flushPromises();

    expect(selection.getSelectedMids()).toEqual([]);
  });

  it('drags a range that ends on a service message', async() => {
    const {text, serviceBubble, selection, drag} = createInteractionHarness();

    await drag(text, serviceBubble);
    expect(selection.getSelectedMids()).toEqual([104, 105, 106]);
  });

  it('never selects a date separator', async() => {
    const {dateBubble, selection} = createInteractionHarness();

    expect(selection.canSelectBubble(dateBubble)).toBe(false);

    selection.toggleByElement(dateBubble);
    await flushPromises();

    expect(selection.getSelectedMids()).toEqual([]);
    expect(dateBubble.querySelector('.bubble-select-checkbox')).toBeNull();
  });

  it('keeps service messages out of a report selection', async() => {
    const {serviceBubble, text, selection} = createInteractionHarness();

    selection.enterReportSelection({option: new Uint8Array([1])});
    await flushPromises();

    expect(selection.canSelectBubble(text)).toBe(true);
    expect(selection.canSelectBubble(serviceBubble)).toBe(false);

    selection.toggleByElement(serviceBubble);
    await flushPromises();

    expect(selection.getSelectedMids()).toEqual([]);
    expect(serviceBubble.querySelector('.bubble-select-checkbox')).toBeNull();
  });

  it('selects nothing in the admin log', async() => {
    const {serviceBubble, text, selection} = createInteractionHarness(ChatType.Logs);

    expect(selection.canSelectBubble(serviceBubble)).toBe(false);
    expect(selection.canSelectBubble(text)).toBe(false);

    selection.toggleByElement(serviceBubble);
    await flushPromises();

    expect(selection.getSelectedMids()).toEqual([]);
  });
});

describe('deleting selected messages across chats', () => {
  const OPEN_CHANNEL_ID = (10 as ChatId).toPeerId(true);
  const GROUP_ID = (20 as ChatId).toPeerId(true);
  const OTHER_GROUP_ID = (30 as ChatId).toPeerId(true);

  function createDeleteHarness(isOtherChatsSearch: boolean) {
    showDeleteMessagesPopup.mockClear();
    const root = document.createElement('div');
    document.body.append(root);

    const bubbleOf = (peerId: PeerId, mid: number) => root.appendChild(makeMessageBubble(peerId, mid));

    const input = {
      center: vi.fn().mockResolvedValue(undefined),
      chatInput: document.createElement('div'),
      inputContainer: document.createElement('div')
    };
    const bubbles = {getBubbleGroupedItems: (): HTMLElement[] => [], getRenderedHistory: (): string[] => [], skippedMids: new Set()};
    const chat = {
      input,
      bubbles,
      peerId: OPEN_CHANNEL_ID,
      type: isOtherChatsSearch ? ChatType.Search : ChatType.Chat,
      isOtherChatsSearch,
      getMessageByPeer: (_: PeerId, mid: number) => ({mid})
    };
    const managers = {
      appMessagesManager: {cantForwardDeleteMids: vi.fn().mockResolvedValue({cantForward: false, cantDelete: false})}
    };
    const selection = new ChatSelection(chat as any, bubbles as any, input as any, managers as any);
    selection.attachListeners(root, new ListenerSetter());

    const select = async(...bubbles: HTMLElement[]) => {
      for(const bubble of bubbles) await selection.toggleByElement(bubble);
      await flushPromises();
    };
    const pressDelete = () => {
      selection.selectionDeleteBtn!.click();
      return showDeleteMessagesPopup.mock.lastCall?.slice(0, 2);
    };

    return {bubbleOf, select, selection, pressDelete};
  }

  test('in a chat, the selected messages are deleted in it', async() => {
    const {bubbleOf, select, pressDelete} = createDeleteHarness(false);
    await select(bubbleOf(OPEN_CHANNEL_ID, 57));
    expect(pressDelete()).toEqual([OPEN_CHANNEL_ID, [57]]);
  });

  test('a chat closed under the window asking to delete: the window still ends the selection and goes on', async() => {
    const {bubbleOf, select, selection, pressDelete} = createDeleteHarness(false);
    await select(bubbleOf(OPEN_CHANNEL_ID, 57));
    pressDelete();
    const onConfirm = showDeleteMessagesPopup.mock.lastCall![3];
    selection.attachListeners(undefined, undefined);
    expect(onConfirm).not.toThrow();
    expect(selection.isSelecting).toBe(false);
  });

  test('in a search over other chats, a found message is deleted in its own chat', async() => {
    const {bubbleOf, select, pressDelete} = createDeleteHarness(true);
    await select(bubbleOf(GROUP_ID, 57), bubbleOf(GROUP_ID, 58));
    expect(pressDelete()).toEqual([GROUP_ID, [57, 58]]);
  });

  test('in a search over other chats, messages of several chats are not deleted together', async() => {
    const {bubbleOf, select, selection, pressDelete} = createDeleteHarness(true);
    await select(bubbleOf(GROUP_ID, 57), bubbleOf(OTHER_GROUP_ID, 58));
    expect(selection.selectionDeleteBtn!.hasAttribute('disabled')).toBe(true);
    expect(pressDelete()).toBeUndefined();
  });
});
