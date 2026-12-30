// @vitest-environment ./src/tests/domEnv.ts
/*
 * "Choosing a sticker" is told to the chat on screen in the tab where the stickers are open. The listener takes the
 * chat of its own tab, so another tab hearing of it would tell it to somebody nobody is writing to.
 */
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import dispatchedEvents from '@/tests/helpers/dispatchedEvents';
import {ChatType} from '@components/chat/chatType';
import rootScope from '@lib/rootScope';
import type {Mock} from 'vitest';

vi.mock('@lib/apiManagerProxy', () => ({default: {addEventListener: () => {}, getState: () => Promise.resolve({})}}));
vi.mock('@helpers/preloadAnimatedEmojiSticker', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/tabs/emoji', () => ({default: class {}}));
vi.mock('@components/mediaPeek', () => ({default: () => {}}));
vi.mock('@helpers/dom/createStickersContextMenu', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/search', () => ({default: () => {}}));
vi.mock('@components/wrappers/stickerSetThumb', () => ({default: () => {}}));
vi.mock('@components/emoticonsDropdown/tabs/SuperStickerRenderer', () => ({default: class {}}));
vi.mock('@components/gifsMasonry', () => ({default: class {}}));

let StickersTab: typeof import('@components/emoticonsDropdown/tabs/stickers').default;
let StickersHelper: typeof import('@components/chat/stickersHelper').default;
let AutocompleteHelperController: typeof import('@components/chat/autocompleteHelperController').default;

const heard: boolean[] = [];
const onChoosing = (choosing: boolean) => heard.push(choosing);
let dispatchEvent: Mock;

beforeAll(async() => {
  stubBrowserGlobals();
  // * the panel first, as in the app: its tabs lead back to it
  await import('@components/emoticonsDropdown');
  ({default: StickersTab} = await import('@components/emoticonsDropdown/tabs/stickers'));
  ({default: StickersHelper} = await import('@components/chat/stickersHelper'));
  ({default: AutocompleteHelperController} = await import('@components/chat/autocompleteHelperController'));
}, 120e3);

beforeEach(() => {
  heard.length = 0;
  dispatchEvent = vi.spyOn(rootScope, 'dispatchEvent').mockImplementation(() => {}) as unknown as Mock;
  rootScope.addEventListener('choosing_sticker', onChoosing);
});

afterEach(() => {
  rootScope.removeEventListener('choosing_sticker', onChoosing);
  dispatchEvent.mockRestore();
});

const expectChatActivity = (expected: readonly boolean[]) => {
  expect(dispatchedEvents(dispatchEvent, 'choosing_sticker'), 'told to every tab').toEqual([]);
  expect(heard, 'told to this tab').toEqual(expected);
};

const chat = {type: ChatType.Chat};
const story = {type: ChatType.Stories, isStandalone: true};

test.each([
  [chat, story, [true, false]],
  [story, chat, []]
] as const)('the stickers panel for %o changes fields while closing', (from, to, expected) => {
  const tab = new StickersTab({} as any);
  const dropdown = {isActive: () => true, tab, chatInput: {chat: from}};
  tab.emoticonsDropdown = dropdown as any;

  tab.setTyping();
  dropdown.chatInput.chat = to;
  tab.onClosed();

  expectChatActivity(expected);
  tab.destroy();
});

test.each([
  [chat, [true, false]],
  [story, []]
] as const)('showing and hiding sticker suggestions for %o', (chat, expected) => {
  const appendTo = document.createElement('div');
  document.body.append(appendTo);
  const helper = new StickersHelper(appendTo, new AutocompleteHelperController(), chat as any, {} as any);
  helper.init!();
  helper.init = undefined;

  helper.toggle(false);
  helper.toggle(true, false, true);

  expectChatActivity(expected);
  appendTo.remove();
});
