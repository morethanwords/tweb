// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';

const mocks = vi.hoisted(() => ({draw: vi.fn(async() => false), popup: vi.fn()}));

vi.mock('@components/popups/unpinMessage', () => ({default: mocks.popup}));
vi.mock('@components/chat/replyContainer', () => ({wrapReplyDivAndCaption: mocks.draw}));

import {ChatType} from '@components/chat/chatType';
import createChatPinnedMessage from '@components/chat/pinnedMessage';
import apiManagerProxy from '@lib/apiManagerProxy';
import rootScope from '@lib/rootScope';
import pause from '@helpers/schedulers/pause';
import deferredPromise from '@helpers/cancellablePromise';
import SlicedArray, {SliceEnd} from '@helpers/slicedArray';

const PEER_ID = (77 as ChatId).toPeerId(true);
const OLD_GROUP_PEER_ID = (55 as ChatId).toPeerId(true);
const MID = 10;

let controller: ReturnType<typeof createChatPinnedMessage>;

async function open(messagePeerId: PeerId, canPin = true) {
  controller = createChatPinnedMessage({setFloating: vi.fn(), dropPinnedReserve: vi.fn()} as any, {
    peerId: PEER_ID,
    type: ChatType.Chat,
    isPinnedMessagesNeeded: () => false,
    getMessage: (mid: number) => ({_: 'message', peerId: messagePeerId, mid, pFlags: {}, message: ''}),
    bubbles: {hidesMessageLinks: () => false}
  } as any, {
    appPeersManager: {canPinMessage: async() => canPin}
  } as any);
  controller.setStaticMessage(MID);
  await vi.waitFor(() => expect(controller.isVisible()).toBe(true));
}

const unpin = () => controller.container.querySelector<HTMLElement>('.pinned-message-unpin')!.click();
const edit = (peerId: PeerId, mid: number, queue = 'history') => rootScope.dispatchEventSingle('message_edit', {
  storageKey: `${peerId}_${queue}` as any,
  peerId,
  mid,
  message: undefined as any
});
const settle = () => pause(250);

beforeEach(() => {
  vi.clearAllMocks();
  // * what the language pack asks when everything is read anew
  rootScope.managers = {appLangPackManager: {getLanguage: async(): Promise<undefined> => undefined, getDifference: async() => ({version: 0})}} as any;
  Object.assign(apiManagerProxy, {getHistoryMessagesStorage: (peerId: PeerId) => peerId + '_history'});
});
afterEach(() => controller.destroy());

test('the message on the plate is unpinned in its chat', async() => {
  await open(PEER_ID);
  unpin();
  await vi.waitFor(() => expect(mocks.popup).toHaveBeenCalled());
  expect(mocks.popup.mock.calls[0].slice(0, 3)).toEqual([PEER_ID, MID, true]);
});

test('a message of the group this one was made from is not unpinned under its id here, nor are all of them', async() => {
  await open(OLD_GROUP_PEER_ID);
  unpin();
  await settle();
  expect(mocks.popup).not.toHaveBeenCalled();
});

test('who may not pin still hides the plate at a message of the old group', async() => {
  await open(OLD_GROUP_PEER_ID, false);
  unpin();
  await vi.waitFor(() => expect(mocks.popup).toHaveBeenCalled());
  expect(mocks.popup.mock.calls[0].slice(0, 3)).toEqual([PEER_ID, 0, true]);
});

test('the plate follows an edit of its message', async() => {
  await open(PEER_ID);
  mocks.draw.mockClear();
  edit(PEER_ID, MID);
  await vi.waitFor(() => expect(mocks.draw).toHaveBeenCalled());
});

test('the plate is left alone by an edit of another message, and when it was hidden', async() => {
  await open(PEER_ID);
  mocks.draw.mockClear();
  edit(PEER_ID, MID + 1);
  edit(OLD_GROUP_PEER_ID, MID);
  edit(PEER_ID, MID, 'scheduled');
  rootScope.dispatchEventSingle('peer_pinned_hidden', {peerId: PEER_ID, maxId: MID});
  edit(PEER_ID, MID);
  await settle();
  expect(mocks.draw).not.toHaveBeenCalled();
  expect(controller.isVisible()).toBe(false);
});

test('a plate hidden while an edit is being drawn stays hidden', async() => {
  await open(PEER_ID);
  const drawing = deferredPromise<boolean>();
  mocks.draw.mockClear();
  mocks.draw.mockReturnValueOnce(drawing);
  edit(PEER_ID, MID);
  await vi.waitFor(() => expect(mocks.draw).toHaveBeenCalled());
  rootScope.dispatchEventSingle('peer_pinned_hidden', {peerId: PEER_ID, maxId: MID});
  drawing.resolve(false);
  await settle();
  expect(controller.isVisible()).toBe(false);
});

describe('the list of pinned messages', () => {
  let pins: number[];

  async function openList(lastMid = 100, initialPins = [MID], messagePeerId = PEER_ID) {
    pins = initialPins;
    const setMessageId = vi.fn();
    const bubble = document.createElement('div');
    bubble.dataset.mid = String(lastMid);
    controller = createChatPinnedMessage({setFloating: vi.fn(), dropPinnedReserve: vi.fn()} as any, {
      peerId: PEER_ID,
      type: ChatType.Chat,
      isPinnedMessagesNeeded: () => true,
      setMessageId,
      getMessage: (mid: number) => ({_: 'message', peerId: messagePeerId, mid, pFlags: {}, message: ''}),
      bubbles: {
        scrollable: {loadedAll: {bottom: true}, isScrolledToEnd: true, container: document.createElement('div')},
        getBubbleByPoint: () => bubble,
        hidesMessageLinks: () => false
      }
    } as any, {
      appMessagesManager: {
        getHistory: async({offsetId = 0, limit, backLimit}: {offsetId?: number, limit: number, backLimit: number}) => {
          const history = new SlicedArray<number>();
          history.insertSlice(pins);
          history.first.setEnd(SliceEnd.Both);
          const {slice, offsetIdOffset} = history.sliceMe(offsetId, -backLimit, limit + backLimit)!;
          return {history: [...slice], count: pins.length, offsetIdOffset, isEnd: slice.getEnds()};
        },
        getPinnedMessage: async() => ({maxId: pins[0], count: pins.length})
      }
    } as any);
    controller.setCorrectIndex(0);
    await vi.waitFor(() => expect([shownMid(), controller.isVisible()]).toEqual([MID, true]));
    return setMessageId;
  }

  const shownMid = () => +controller.container.dataset.mid!;

  test('the only cached pin has no number when it is the last post', async() => {
    await openList(MID);
    expect(controller.container.querySelector('.animated-counter')!.classList.contains('is-last')).toBe(true);
  });

  test('two clicks reach the older cached pin when the newest is the last post', async() => {
    const setMessageId = await openList(MID, [MID, MID - 1]);
    document.body.append(controller.container);
    const plate = controller.container.querySelector<HTMLElement>('.pinned-message-wrapper')!;
    plate.click();
    await vi.waitFor(() => expect(shownMid()).toBe(MID - 1));
    plate.click();
    expect(setMessageId.mock.calls.map(([options]) => options.lastMsgId)).toEqual([MID, MID - 1]);
    await vi.waitFor(() => expect(shownMid()).toBe(MID));
  });

  test('clicking a pin from before migration goes to the message in the old group', async() => {
    const setMessageId = await openList(100, [MID], OLD_GROUP_PEER_ID);
    document.body.append(controller.container);
    controller.container.querySelector<HTMLElement>('.pinned-message-wrapper')!.click();
    expect(setMessageId).toHaveBeenCalledWith({lastMsgId: MID, lastMsgPeerId: OLD_GROUP_PEER_ID});
  });

  test.each([
    ['of its channel', () => rootScope.dispatchEventSingle('history_reload', PEER_ID)],
    ['of everything', () => rootScope.dispatchEventSingle('state_cleared')]
  ])('shows what was pinned during a gap %s', async(_, reload) => {
    await openList();
    pins = [20, MID];
    reload();
    await vi.waitFor(() => expect(shownMid()).toBe(20));
    expect(controller.isVisible()).toBe(true);
  });

  test('goes when everything was unpinned meanwhile', async() => {
    await openList();
    pins = [];
    rootScope.dispatchEventSingle('history_reload', PEER_ID);
    await vi.waitFor(() => expect(controller.isVisible()).toBe(false));
  });

  test('stays as it is for another chat, and hidden when the user hid it', async() => {
    await openList();
    pins = [20, MID];
    rootScope.dispatchEventSingle('history_reload', OLD_GROUP_PEER_ID);
    await settle();
    expect(shownMid()).toBe(MID);
    rootScope.dispatchEventSingle('peer_pinned_hidden', {peerId: PEER_ID, maxId: MID});
    rootScope.dispatchEventSingle('history_reload', PEER_ID);
    await settle();
    expect(controller.isVisible()).toBe(false);
  });
});
