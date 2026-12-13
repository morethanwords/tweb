import {loadChatBubbles, LOAD_CHAT_BUBBLES_TIMEOUT} from '@/tests/helpers/chatBubbles';
import {createSignal} from 'solid-js';
import '@helpers/peerIdPolyfill';

/**
 * The room under an agent's question is the screen less the paddings: a change of the room under the list (the
 * composer growing, a bot keyboard) is given to it before the padding is written, and the list at its end stays where
 * it is on the screen by what the room took (`Chat.recomputePaddings` → `ChatBubbles.followChatPadding`).
 */

vi.mock('@hooks/useAutoDownloadSettings', () => ({default: () => ({})}));
vi.mock('@hooks/usePeerTranslation', () => ({default: (): undefined => undefined}));

let Chat: typeof import('@components/chat/chat').default;

beforeAll(async() => {
  await loadChatBubbles();
  Chat = (await import('@components/chat/chat')).default;
}, LOAD_CHAT_BUBBLES_TIMEOUT);

function makeHarness(roomTakes: () => number) {
  const writtenBefore: string[] = [];
  const paddingBottom = document.createElement('div');
  const scrollable = {container: document.createElement('div'), isScrolledToEnd: true, scrollPosition: 1000, setScrollPositionSilently: vi.fn()};
  const harness: any = Object.assign(Object.create(Chat.prototype), {
    chatPaddingTop: createSignal(0),
    chatPaddingBottom: createSignal(0),
    chatInputSurplusPx: 0,
    chatInputKeyboardPx: 0,
    chatInputUnderPx: {keyboard: 0, emoticons: 0},
    pinnedFloatingHeightPx: 0,
    topbarBarsPx: 0,
    bottomRoomFinish: {},
    bubbles: {
      paddingBottom,
      scrollable,
      chatInner: document.createElement('div'),
      hasAgentAnswerRoom: () => true,
      followChatPadding: vi.fn((_animate: boolean) => {
        // * read before the padding is written
        writtenBefore.push(paddingBottom.style.height);
        return roomTakes();
      })
    }
  });
  document.body.append(harness.bubbles.chatInner);
  harness.recomputePaddings();
  harness.bubbles.followChatPadding.mockClear();
  writtenBefore.length = 0;
  paddingBottom.style.removeProperty('height');

  return {harness, scrollable, writtenBefore};
}

afterEach(() => {
  document.body.replaceChildren();
});

test('the composer growing gives the room what it takes, in the padding\'s time, before the padding is written', () => {
  const {harness, writtenBefore} = makeHarness(() => -40);
  harness.updateChatInputHeight(40);
  expect(harness.bubbles.followChatPadding).toHaveBeenCalledTimes(1);
  expect(harness.bubbles.followChatPadding).toHaveBeenCalledWith(true);
  expect(writtenBefore).toEqual(['']);
});

test('a padding that does not change asks nothing of the room', () => {
  const {harness} = makeHarness(() => 0);
  harness.recomputePaddings();
  expect(harness.bubbles.followChatPadding).not.toHaveBeenCalled();
});

test('a bot keyboard taken by the room leaves the list at its end where it is on the screen', () => {
  const {harness, scrollable} = makeHarness(() => -120);
  harness.setChatInputKeyboardHeight(120, 200);
  // * the keyboard moves the list itself: the room changes at once
  expect(harness.bubbles.followChatPadding).toHaveBeenCalledWith(false);
  expect(scrollable.setScrollPositionSilently).toHaveBeenCalledWith(1000);
});

test('a bot keyboard going gives the room back, and the list stays where it is', () => {
  const {harness, scrollable} = makeHarness(() => -120);
  harness.setChatInputKeyboardHeight(120);
  harness.bubbles.followChatPadding.mockImplementation(() => 120);
  scrollable.setScrollPositionSilently.mockClear();
  harness.setChatInputKeyboardHeight(0);
  expect(scrollable.setScrollPositionSilently).toHaveBeenCalledWith(1000);
});
