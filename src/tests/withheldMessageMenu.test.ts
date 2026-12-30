// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatContextMenu from '@components/chat/contextMenu';
import Chat from '@components/chat/chat';
import type {Message} from '@layer';

vi.mock('@helpers/detectLanguageForTranslation', () => ({default: async(text: string) => text && 'fr'}));

function makeMenu(withheld: boolean) {
  const message = {
    _: 'message',
    mid: 10,
    peerId: (2).toPeerId(true),
    fromId: (3).toPeerId(false),
    date: 0,
    message: 'le secret',
    pFlags: {},
    restriction_reason: withheld ? [{_: 'restrictionReason', platform: 'all', reason: 'terms', text: 'Not available'}] : undefined
  } as any as Message.message;

  const chat = Object.assign(Object.create(Chat.prototype), {selection: {isSelecting: false}, appConfig: {}});
  return Object.assign(new ChatContextMenu(chat, {} as any), {message}) as any;
}

test.each([[false, 'fr'], [true, undefined]])('a message that is withheld (%s) is offered to translate from: %s', async(withheld, language) => {
  expect(await makeMenu(withheld).getMessageLanguage()).toBe(language);
});

test.each([[false, true], [true, false]])('words selected in a message that is withheld (%s) can be quoted: %s', async(withheld, canQuote) => {
  const menu = makeMenu(withheld);
  Object.assign(menu, {
    isTextSelected: true,
    isHistoryMessage: () => true,
    hasComposer: () => true,
    isShownTranslated: () => false,
    canReplyFrom: async() => true
  });
  menu.setButtons();
  expect(await menu.buttons.find((button: any) => button.text === 'Quote').verify()).toBe(canQuote);
});

describe('what is copied', () => {
  /** An album of messages with the ids from 10, `withheld` ones named by their place in it */
  function makeAlbum(texts: string[], withheld: number[]) {
    return texts.map((text, idx) => ({
      ...makeMenu(withheld.includes(idx)).message,
      mid: 10 + idx,
      grouped_id: '1',
      message: text
    } as Message.message));
  }

  async function copy(messages: Message.message[], isSelecting: boolean) {
    const menu = makeMenu(false);
    menu.chat.selection = {isSelecting, getSelectedMessages: async() => messages};
    menu.chat.bubbles = {getMountedBubble: async(): Promise<undefined> => undefined};
    Object.assign(menu, {message: messages[0], groupedMessages: messages[0].grouped_id ? messages : undefined, isSelected: true, noForwards: false});
    menu.selectedMessagesText = await menu.getSelectedMessagesText();
    menu.setButtons();
    const text = isSelecting ? 'Message.Context.Selection.Copy' : 'Copy';
    const isOffered = !!await menu.buttons.find((button: any) => button.text === text).verify();
    expect(isOffered).toBe(!!menu.selectedMessagesText);
    return menu.selectedMessagesText?.text;
  }

  test.each([false, true])('of a withheld message is its reason (selected: %s)', async(isSelecting) => {
    expect(await copy([makeMenu(false).message], isSelecting)).toBe('le secret');
    expect(await copy([makeMenu(true).message], isSelecting)).toBe('Not available');
  });

  test.each([false, true])('of an album is what it shows (selected: %s)', async(isSelecting) => {
    expect(await copy(makeAlbum(['', 'secret', 'shown'], [1]), isSelecting)).toBe('shown');
    expect(await copy(makeAlbum(['', 'secret', ''], [1]), isSelecting)).toBeUndefined();
    expect(await copy(makeAlbum(['secret', 'shown nowhere', ''], [0]), isSelecting)).toBe('Not available');
  });
});
