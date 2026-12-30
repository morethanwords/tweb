// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {makeMessageContextMenuButtons} from '@/tests/helpers/messageContextMenu';
import {stubBrowserGlobals} from '@/tests/helpers/browserGlobals';
import {installLocalStrings} from '@/tests/helpers/localLangPack';
import mediaSizes from '@helpers/mediaSizes';
import {ChatType, translatesMessage} from '@components/chat/chatType';
import ChatInput from '@components/chat/input';
import PaidMessagesInterceptor, {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import ChatContextMenu from '@components/chat/contextMenu';
import canReplyToMessage from '@appManagers/utils/messages/canReplyToMessage';
import {registerHotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import type {Document, Message, MessageMedia} from '@layer';

const {openTranslatePopup, confirm} = vi.hoisted(() => ({openTranslatePopup: vi.fn(), confirm: vi.fn()}));
vi.mock('@components/popups/translate', () => ({openTranslatePopup}));
vi.mock('@components/confirmationPopup', () => ({default: confirm}));

const CHANNEL_ID = (5 as ChatId).toPeerId(true);

beforeAll(() => stubBrowserGlobals());
beforeEach(() => vi.clearAllMocks());

function makeMessage(type: ChatType, media?: Partial<MessageMedia>, overrides: Partial<Message.message> = {}) {
  return {
    _: 'message',
    mid: 10,
    peerId: CHANNEL_ID,
    date: 0,
    message: 'text',
    pFlags: {is_scheduled: type === ChatType.Scheduled || undefined},
    media,
    ...overrides
  } as any as Message.message;
}

function makeButtons(type: ChatType, message: Message.message, menu: Record<string, unknown> = {}) {
  return makeMessageContextMenuButtons(message, {
    chat: {type, peerTranslation: {enabled: () => false, canTranslate: () => true}, bubbles: {canForward: () => true}},
    mainMessage: message,
    peerId: CHANNEL_ID,
    messagePeerId: CHANNEL_ID,
    messageLanguage: 'en',
    canCopyText: () => true,
    managers: {
      apiManager: {getAppConfig: async() => ({})},
      appMessagesManager: {canUpdateFactCheck: async() => true},
      appPeersManager: {isChannel: async() => true, isBroadcast: async() => true},
      appProfileManager: {canViewStatistics: async() => true}
    },
    ...menu
  });
}

describe('the menu of a scheduled message: its id is its queue\'s own, under it the chat has another message', () => {
  const poll = {_: 'messageMediaPoll', poll: {_: 'poll', pFlags: {}, chosenIndexes: [0]}} as any;
  const checklist = {_: 'messageMediaToDo', todo: {_: 'todoList', pFlags: {others_can_append: true}, list: []}} as any;

  test.each([
    ['Quote', undefined, {isTextSelected: true, isTextFromMultipleMessagesSelected: false}],
    ['ChecklistAddTasks', checklist, {}],
    ['AddFactCheck', undefined, {}],
    ['MessageContext.CopyMessageLink1', undefined, {}],
    ['Chat.Poll.Unvote', poll, {}],
    ['ReportChat', undefined, {}]
  ])('%s is only for a message of the chat', async(text, media, menu) => {
    const offered = async(type: ChatType) => !!await makeButtons(type, makeMessage(type, media), menu).get(text)!.verify();
    expect(await offered(ChatType.Chat)).toBe(true);
    expect(await offered(ChatType.Scheduled)).toBe(false);
  });

  test('the statistics are only a message of the chat\'s', async() => {
    const offered = (type: ChatType) => {
      const menu = new ChatContextMenu({type} as any, {
        appPeersManager: {isBroadcast: async() => true},
        appProfileManager: {canViewStatistics: async() => true}
      } as any) as any;
      return Object.assign(menu, {message: makeMessage(type), messagePeerId: CHANNEL_ID}).canViewMessageStatistics();
    };
    expect(await offered(ChatType.Chat)).toBe(true);
    expect(await offered(ChatType.Scheduled)).toBe(false);
  });

  test('is translated by its text, an ordinary one by its id', async() => {
    const click = async(type: ChatType) => {
      const message = makeMessage(type);
      await (makeButtons(type, message).get('TranslateMessage') as any).onClick();
      return {message, options: openTranslatePopup.mock.lastCall![0]};
    };

    const scheduled = await click(ChatType.Scheduled);
    expect(scheduled.options).toMatchObject({message: undefined, textWithEntities: {text: 'text', entities: []}});
    const ordinary = await click(ChatType.Chat);
    expect(ordinary.options).toMatchObject({message: ordinary.message, textWithEntities: undefined});
  });

  test('a rich one, translated by its id alone, is not translated', async() => {
    const rich = {rich_message: {_: 'richMessage', pFlags: {}, blocks: []}} as any;
    const offered = async(type: ChatType) => !!await makeButtons(type, makeMessage(type, undefined, rich)).get('TranslateMessage')!.verify();
    expect(await offered(ChatType.Chat)).toBe(true);
    expect(await offered(ChatType.Scheduled)).toBe(false);
  });
});

function pollMenu(managers: object) {
  const menu = new ChatContextMenu({type: ChatType.Chat, input: {messageInput: document.createElement('div')}, selection: {isSelecting: false}} as any, managers as any) as any;
  menu.setButtons();
  return {menu, stop: menu.buttons.find((button: {icon: string}) => button.icon === 'stop')};
}

test('stopping a poll can be cancelled and keeps the selected message until confirmed', async() => {
  const stopPoll = vi.fn();
  const {menu, stop} = pollMenu({appPollsManager: {stopPoll}});
  const selected = menu.message = makeMessage(ChatType.Chat, {_: 'messageMediaPoll', poll: {_: 'poll', pFlags: {}}} as any);
  confirm.mockRejectedValueOnce(undefined);
  await stop.onClick();
  expect(stopPoll).not.toHaveBeenCalled();
  confirm.mockResolvedValueOnce(undefined);
  const stopping = stop.onClick();
  menu.message = undefined;
  await stopping;
  expect(stopPoll).toHaveBeenCalledExactlyOnceWith(selected);
});

test('the reused stop action follows the poll kind at every width', async() => {
  installLocalStrings();
  const managers = {appMessagesManager: {canEditMessage: async() => true}};
  const {menu, stop} = pollMenu(managers);
  const wasMobile = mediaSizes.isMobile;
  try {
    for(const [mobile, quiz, label, title] of [
      [true, true, 'Stop Quiz', 'Chat.Quiz.Stop.Confirm.Header'],
      [true, false, 'Stop Poll', 'Chat.Poll.Stop.Confirm.Header'],
      [false, true, 'Stop Quiz', 'Chat.Quiz.Stop.Confirm.Header'],
      [false, false, 'Stop Poll', 'Chat.Poll.Stop.Confirm.Header']
    ] as const) {
      mediaSizes.isMobile = mobile;
      menu.message = makeMessage(ChatType.Chat, {_: 'messageMediaPoll', poll: {_: 'poll', pFlags: {quiz}}} as any);
      expect(await stop.verify()).toBe(true);
      expect(stop.textElement?.textContent).toBe(label);
      confirm.mockRejectedValueOnce(undefined);
      await stop.onClick!(new MouseEvent('click'));
      expect(confirm).toHaveBeenLastCalledWith(expect.objectContaining({titleLangKey: title}));
      expect(confirm.mock.lastCall![0].noHeader).toBeFalsy();
    }
  } finally {
    mediaSizes.isMobile = wasMobile;
  }
});

test('content protection prevents adding a GIF but still lets me remove one I already saved', async() => {
  const gif = {_: 'document', type: 'gif', id: '123'} as Document.document;
  const message = makeMessage(ChatType.Chat, {_: 'messageMediaDocument', document: gif});
  const buttons = (noForwards: boolean, saved: boolean) => makeMessageContextMenuButtons(message, {
    noForwards,
    managers: {acknowledged: {appGifsManager: {getGifs: async() => ({cached: true, result: saved ? [gif] : []})}}}
  });
  expect(await buttons(false, false).get('SaveToGIFs')!.verify()).toBe(true);
  expect(await buttons(true, false).get('SaveToGIFs')!.verify()).toBe(false);
  expect(await buttons(true, true).get('Message.Context.RemoveGif')!.verify()).toBe(true);
});

const OTHER_ID = (8 as ChatId).toPeerId(true);

test.each(['Reply', 'Quote'])('%s: a protected message of another chat, found by a search over all, never leaves it', async(text) => {
  const offered = (noForwards: boolean, isOtherChatsSearch: boolean, peerId = OTHER_ID) => makeButtons(ChatType.Search, makeMessage(ChatType.Chat, undefined, {peerId}), {
    chat: {type: ChatType.Search, peerId: CHANNEL_ID, peerTranslation: {enabled: () => false}, isOtherChatsSearch, bubbles: {canForward: () => isOtherChatsSearch || !noForwards}},
    noForwards,
    isTextSelected: true
  }).get(text)!.verify();
  expect(await offered(true, false)).toBe(true);
  expect(await offered(true, true)).toBe(false);
  expect(await offered(true, true, CHANNEL_ID)).toBe(true);
  expect(await offered(false, true)).toBe(true);
});

test('a scheduled message is replied to by no gesture', () => {
  expect(canReplyToMessage(makeMessage(ChatType.Chat))).toBe(true);
  expect(canReplyToMessage(makeMessage(ChatType.Scheduled))).toBe(false);
});

test('another\'s message is translated with its chat only where its id is the chat\'s', () => {
  expect(translatesMessage(ChatType.Chat, makeMessage(ChatType.Chat))).toBe(true);
  expect(translatesMessage(ChatType.Scheduled, makeMessage(ChatType.Scheduled))).toBe(false);
  expect(translatesMessage(ChatType.Welcome, makeMessage(ChatType.Chat, undefined, {pFlags: {welcome_template: true}}))).toBe(false);
  // * an ephemeral message is translated by its text
  const ephemeral = makeMessage(ChatType.Chat, undefined, {pFlags: {ephemeral: true}, ephemeral_id: 3} as any);
  expect(translatesMessage(ChatType.Chat, ephemeral)).toBe(true);
  // * one standing in for a message of the chat has that message's id and another text
  const anchored = makeMessage(ChatType.Chat, undefined, {pFlags: {ephemeral_anchored: true}, ephemeral_id: 3} as any);
  expect(translatesMessage(ChatType.Chat, anchored)).toBe(false);
});

test('a reply to a message of the basic group a supergroup came from names that group', () => {
  const group = (7 as ChatId).toPeerId(true);
  const input = Object.assign(Object.create(ChatInput.prototype), {chat: {peerId: CHANNEL_ID}}) as ChatInput;
  const message = makeMessage(ChatType.Chat);
  expect(input.getChatInputReplyToFromMessage(message)).toEqual({replyToMsgId: 10});
  expect(input.getChatInputReplyToFromMessage({...message, peerId: group})).toEqual({replyToMsgId: 10, replyToPeerId: group});
});

describe('a tapped bot command', () => {
  const sendText = vi.fn();
  const isSendHeldByOpening = vi.fn(() => false);
  const showSlowModeTooltipIfNeeded = vi.fn(async() => false);
  const makeInput = (state = 'none') => ({
    getEphemeralSendingSnapshot: (): undefined => undefined,
    isSendHeldByOpening,
    showSlowModeTooltipIfNeeded,
    getEphemeralCommandResolution: () => ({state}),
    prepareStarsForText: async(): Promise<undefined> => undefined
  });
  let tap: (chat: Record<string, unknown>) => unknown;

  beforeAll(async() => {
    const appImManager = {chat: undefined as any};
    vi.doMock('@lib/appImManager', () => ({default: appImManager}));
    registerHotReloadGuard({appImManager} as any);
    const listeners: any[] = [];
    vi.doMock('@helpers/addAnchorListener', async(original) => ({
      ...await original<object>(),
      default: (options: any) => listeners.push(options)
    }));
    const {InternalLinkProcessor} = await import('@lib/internalLinkProcessor');
    new InternalLinkProcessor().construct({} as any);
    const {callback} = listeners.find(({name}) => name === 'execBotCommand');
    tap = (chat) => {
      appImManager.chat = {peerId: CHANNEL_ID, managers: {appMessagesManager: {sendText}}, ...chat};
      return callback({element: document.createElement('a'), uriParams: {command: 'start'}});
    };
  }, 120_000);

  test('is sent at once in the chat', async() => {
    await tap({type: ChatType.Chat});
    expect(sendText).toHaveBeenCalledWith(expect.objectContaining({peerId: CHANNEL_ID, text: '/start'}));
  });

  test('is sent as the channel chosen in the field', async() => {
    const sendAsPeerId = (7 as ChatId).toPeerId(true);
    await tap({type: ChatType.Chat, input: {...makeInput(), sendAsPeerId}});
    expect(sendText).toHaveBeenLastCalledWith(expect.objectContaining({text: '/start', sendAsPeerId}));
  });

  test('is not sent while slow mode makes the user wait, as the field does not send either', async() => {
    showSlowModeTooltipIfNeeded.mockResolvedValueOnce(true);
    await tap({type: ChatType.Chat, input: makeInput()});
    expect(sendText).not.toHaveBeenCalled();
  });

  test('that only its bot gets is sent whatever slow mode says', async() => {
    await tap({type: ChatType.Chat, input: makeInput('resolved')});
    expect(showSlowModeTooltipIfNeeded).not.toHaveBeenCalled();
    expect(sendText).toHaveBeenCalledWith(expect.objectContaining({text: '/start'}));
  });

  describe('in a chat that charges for messages', () => {
    const payment = {starsAmount: 50, canUndo: false};
    const tapPaid = async(answer: unknown, state = 'none') => {
      const prepareStarsForPayment = vi.fn(async() => answer);
      const input = Object.assign(Object.create(ChatInput.prototype), {
        chat: {peerId: CHANNEL_ID},
        getEphemeralSendingSnapshot: (): undefined => undefined,
        getEphemeralCommandResolution: () => ({state}),
        isSendHeldByOpening,
        showSlowModeTooltipIfNeeded,
        paidMessageInterceptor: {prepareStarsForPayment}
      });
      await tap({type: ChatType.Chat, starsAmount: 50, input});
      return prepareStarsForPayment;
    };

    test('is sent with the price agreed to', async() => {
      await tapPaid(payment);
      expect(sendText).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({text: '/start', confirmedPaymentResult: payment}));
    });

    test('is not sent when the price is declined', async() => {
      await tapPaid(PAYMENT_REJECTED);
      expect(sendText).not.toHaveBeenCalled();
    });

    test('is asked about for the chat it was tapped in, though the tab has gone to another one', async() => {
      const prepare = vi.spyOn(PaidMessagesInterceptor, 'prepareStarsForPayment').mockResolvedValue(payment);
      const chat = {peerId: (6 as ChatId).toPeerId(true), starsAmount: 50};
      const prepareStarsForPayment = vi.fn();
      const input: ChatInput = Object.assign(Object.create(ChatInput.prototype), {chat, paidMessageInterceptor: {prepareStarsForPayment}});

      expect(await input.prepareStarsForText('/start', false, CHANNEL_ID)).toBe(payment);
      expect(prepare).toHaveBeenCalledExactlyOnceWith({messageCount: 1, peerId: CHANNEL_ID});
      expect(prepareStarsForPayment).not.toHaveBeenCalled();
      prepare.mockRestore();
    });

    test('is not asked about when its bot alone sees it', async() => {
      expect(await tapPaid(payment, 'resolved')).not.toHaveBeenCalled();
      expect(sendText).toHaveBeenCalledOnce();
    });
  });

  test('in the chat being left goes nowhere: the next one is on its way', () => {
    isSendHeldByOpening.mockReturnValueOnce(true);
    tap({type: ChatType.Chat, input: {getEphemeralSendingSnapshot: () => undefined, isSendHeldByOpening}});
    expect(sendText).not.toHaveBeenCalled();
  });

  test('among the scheduled messages waits for a time to be chosen', () => {
    const input: any = {
      getEphemeralSendingSnapshot: () => undefined,
      isSendHeldByOpening,
      getEphemeralCommandResolution: () => ({state: 'none'}),
      getReadyToSend: vi.fn(),
      resetSendingFlags: vi.fn(() => input.scheduleDate = undefined)
    };
    tap({type: ChatType.Scheduled, input});
    expect(sendText).not.toHaveBeenCalled();

    input.scheduleDate = 500;
    input.sendSilent = true;
    input.getReadyToSend.mock.lastCall[0]();
    expect(sendText).toHaveBeenCalledWith(expect.objectContaining({text: '/start', scheduleDate: 500, silent: true}));
    // * the next send must not go at the time chosen for this one
    expect(input.scheduleDate).toBeUndefined();
  });

  test('that its bot answers privately cannot be scheduled: no time is asked for', () => {
    const getReadyToSend = vi.fn();
    tap({type: ChatType.Scheduled, input: {
      getEphemeralSendingSnapshot: () => undefined,
      isSendHeldByOpening,
      getEphemeralCommandResolution: () => ({state: 'resolved', receiverId: 3}),
      getReadyToSend
    }});
    expect(getReadyToSend).not.toHaveBeenCalled();
    expect(sendText).not.toHaveBeenCalled();
  });

  test('among the welcome messages does nothing', () => {
    tap({type: ChatType.Welcome});
    expect(sendText).not.toHaveBeenCalled();
  });
});
