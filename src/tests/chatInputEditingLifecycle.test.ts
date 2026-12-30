// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import {useMountedChatInputEditors} from '@/tests/helpers/chatInputEditor';
import {makeMessagesManager, peerId} from '@/tests/helpers/messageSending';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import {registerChatInputEditor} from '@components/chat/inputEditor/registry';
import type {ChatInputEditor} from '@components/chat/inputEditor/types';
import rootScope from '@lib/rootScope';
import deferredPromise from '@helpers/cancellablePromise';
import {PAYMENT_REJECTED} from '@components/chat/paidMessagesInterceptor';
import type {DraftMessage, Message, MessageEntity, RichMessage} from '@layer';
import type {AppManagers} from '@lib/managers';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));

const mocks = vi.hoisted(() => ({reply: vi.fn(), toast: vi.fn(), placeCaret: vi.fn(), frames: [] as Array<() => void>}));
vi.mock('@helpers/schedulers', async(importOriginal) => ({
  ...await importOriginal<typeof import('@helpers/schedulers')>(),
  fastRaf: (callback: () => void) => mocks.frames.push(callback)
}));
vi.mock('@components/wrappers/messageForReply', () => ({default: mocks.reply}));
vi.mock('@helpers/dom/placeCaretAtEnd', () => ({default: mocks.placeCaret}));
vi.mock('@lib/richTextProcessor/wrapDraftText', () => ({default: () => document.createDocumentFragment()}));
vi.mock('@components/toast', () => ({toast: mocks.toast, toastNew: mocks.toast}));

const completeRichMessage: RichMessage = {
  _: 'richMessage', pFlags: {}, photos: [], documents: [],
  blocks: [{_: 'pageBlockParagraph', text: {_: 'textPlain', text: 'Rich'}}]
};

beforeEach(() => {
  mocks.reply.mockReset().mockResolvedValue(document.createDocumentFragment());
  mocks.toast.mockReset();
  mocks.frames.length = 0;
});

function setup(partial = false) {
  const message = {
    message: 'Message', peerId: 42, mid: 1,
    rich_message: partial ? {...completeRichMessage, pFlags: {part: true}} : undefined
  } as unknown as Message.message;
  let current = true;
  const host = {
    messageEditingGeneration: 0,
    inputValueGeneration: 0,
    chat: {peerId: 42, threadId: 1, getMessage: vi.fn((_mid: number) => message)},
    managers: {appMessagesManager: {getRichMessage: vi.fn(async() => completeRichMessage)}},
    getMiddleware: () => () => current,
    messageInput: {isContentEditable: true, innerHTML: ''},
    getPlaceholderParams: vi.fn(async(_editing: boolean) => ({key: 'Message' as const})),
    setMessageInputEditable: vi.fn((editable: boolean) => {}),
    updateMessageInputPlaceholder: vi.fn(() => ({oldKey: 'Message', oldArgs: []})),
    updateKeyboardPlaceholder: vi.fn(),
    isFieldReplaced: false,
    center: vi.fn(async() => {}),
    isFieldDraft: () => true,
    saveDraft: vi.fn(),
    forgetWebPage: vi.fn(),
    editMsgId: undefined as number | undefined,
    editMessage: undefined as Message.message | undefined,
    restoreInputLock: undefined as (() => void) | undefined,
    setTopInfo: vi.fn(),
    setReplyTo: vi.fn(),
    btnSuggestPost: document.createElement('button'),
    canShowSuggestPostButton: () => false,
    inputState: {set: vi.fn()},
    setCurrentHover: vi.fn(),
    saveDraftDebounced: vi.fn(),
    asksToDiscardEdit: vi.fn((_onDiscard: () => void) => false),
    clearInput: vi.fn()
  };
  const input = host as unknown as ChatInput;
  host.setMessageInputEditable.mockImplementation(editable => host.messageInput.isContentEditable = editable);
  host.setTopInfo.mockImplementation(() => ChatInput.prototype.clearHelper.call(input, 'edit', true));
  return {
    host,
    message,
    edit: (mid = 1) => ChatInput.prototype.initMessageEditing.call(input, mid),
    cancel: () => ChatInput.prototype.clearHelper.call(input),
    destroy: () => current = false
  };
}

for(const stage of ['rich', 'reply', 'placeholder'] as const) for(const interruption of ['peer', 'thread', 'cancel', 'destroy', 'typed', 'new-value'] as const) {
  test(`ignores ${stage} completion after ${interruption}`, async() => {
    const pending = deferredPromise<any>();
    const {host, edit, cancel, destroy} = setup(stage === 'rich');
    const operation = stage === 'rich' ? host.managers.appMessagesManager.getRichMessage :
      stage === 'reply' ? mocks.reply : host.getPlaceholderParams;
    operation.mockReturnValueOnce(pending);
    if(stage === 'placeholder') host.messageInput.isContentEditable = false;
    const task = edit();
    await vi.waitFor(() => expect(operation).toHaveBeenCalled());
    if(interruption === 'peer') host.chat.peerId = 43;
    if(interruption === 'thread') host.chat.threadId = 2;
    if(interruption === 'cancel') cancel();
    if(interruption === 'destroy') destroy();
    if(interruption === 'typed') host.messageInput.innerHTML = 'Typed while loading';
    if(interruption === 'new-value') ++host.inputValueGeneration;
    pending.resolve(stage === 'rich' ? completeRichMessage : stage === 'reply' ? document.createDocumentFragment() : {key: 'Message'});
    await task;
    expect(host.setTopInfo).not.toHaveBeenCalled();
    expect(host.setMessageInputEditable).not.toHaveBeenCalled();
    expect(host.editMsgId).toBeUndefined();
    expect(mocks.toast).not.toHaveBeenCalled();
  });
}

test('has the button in place of the field looked at again when an edit begins and when it is put away', async() => {
  const {host, edit, cancel} = setup();
  host.isFieldReplaced = true;
  mocks.placeCaret.mockClear();
  await edit();
  expect(host.center).toHaveBeenCalledOnce();
  await Promise.resolve();
  expect(mocks.placeCaret).toHaveBeenCalledExactlyOnceWith(host.messageInput);
  cancel();
  expect(host.center).toHaveBeenCalledTimes(2);
  cancel();
  expect(host.center).toHaveBeenCalledTimes(2);
});

test('only opens the newest requested message', async() => {
  const pending = deferredPromise<RichMessage>();
  const {host, message, edit} = setup(true);
  host.managers.appMessagesManager.getRichMessage.mockReturnValueOnce(pending);
  const first = edit();
  const secondMessage: Message.message = {...message, mid: 2, rich_message: undefined};
  host.chat.getMessage.mockReturnValueOnce(secondMessage);
  await edit(2);
  pending.resolve(completeRichMessage);
  await first;
  expect(host.setTopInfo).toHaveBeenCalledTimes(1);
  expect(host.setTopInfo.mock.calls[0][0].message).toBe(secondMessage);
  expect(host.editMsgId).toBe(2);
});

describe('editing text loaded from a message', () => {
  const mount = useMountedChatInputEditors();

  function editing(text: string, entities: MessageEntity[], limit = 4096) {
    const {editor, input} = mount();
    const {manager, invokeApi} = makeMessagesManager();
    const host = new ChatInput({peerId} as never, {} as never, {
      appMessagesManager: manager,
      apiManager: {getConfig: async() => ({message_length_max: limit})}
    } as unknown as AppManagers, 'chat-input-main');
    Object.assign(host, {
      helperType: 'edit',
      editMsgId: 7,
      editMessage: {
        _: 'message', pFlags: {out: true}, peerId, peer_id: {_: 'peerUser', user_id: 42},
        mid: 7, id: 7, date: 1, message: text, entities
      },
      richMessageInput: {editor, field: {input}},
      effect: () => undefined,
      getMiddleware: () => () => true,
      checkWelcomeMessagesLimit: async() => true,
      onMessageSent: vi.fn(),
      clearHelper: vi.fn(),
      updateSendBtn: vi.fn()
    });
    return {host, editor, invokeApi};
  }

  test('an edit preserves a call in bold beside a link without a scheme', async() => {
    const {host, editor, invokeApi} = editing('old', []);
    const call = 'handlers[event](payload)';
    editor.setTextWithEntities(`**${call}** [docs](example.org/faq)`);
    await host['saveEditedMessage']();
    expect(invokeApi).toHaveBeenCalledWith('messages.editMessage', expect.objectContaining({
      message: `${call} docs`,
      entities: [
        {_: 'messageEntityBold', offset: 0, length: call.length},
        {_: 'messageEntityTextUrl', offset: call.length + 1, length: 4, url: 'example.org/faq'}
      ]
    }));
  });

  test('parses a Markdown link newly typed in an edit and counts its label against the limit', async() => {
    const {host, editor, invokeApi} = editing('old', [], 4);
    editor.setTextWithEntities('[link](https://example.org)');
    await host['saveEditedMessage']();
    expect(invokeApi).toHaveBeenCalledWith('messages.editMessage', expect.objectContaining({
      message: 'link',
      entities: [{_: 'messageEntityTextUrl', offset: 0, length: 4, url: 'https://example.org'}]
    }));
  });

  test('the first line of Python stays indented when another line changes', async() => {
    const text = '    if ready:\n        send()\n    done()';
    const pre: MessageEntity = {_: 'messageEntityPre', offset: 0, length: text.length, language: 'python'};
    const {host, editor, invokeApi} = editing(text, [pre]);
    const message = text.replace('send', 'save');
    editor.setTextWithEntities(message, [pre]);
    await host['saveEditedMessage']();
    expect(invokeApi).toHaveBeenCalledWith('messages.editMessage', expect.objectContaining({message, entities: [pre]}));
  });

  test('counts indentation inside a code block towards the edit limit', async() => {
    const {host, editor, invokeApi} = editing('old', [], 5);
    editor.setTextWithEntities('    go', [{_: 'messageEntityPre', offset: 0, length: 6, language: 'python'}]);
    await host['saveEditedMessage']();
    expect(mocks.toast).toHaveBeenCalledWith({langPackKey: 'EditLimitReached', langPackArguments: [1]});
    expect(invokeApi).not.toHaveBeenCalled();
  });
});

test('uses the full rich message for preview and editing after fetch', async() => {
  const {host, message, edit} = setup(true);
  await edit();
  expect(mocks.reply.mock.calls[0][0].message.rich_message).toBe(completeRichMessage);
  expect(host.setTopInfo).toHaveBeenCalledTimes(1);
  expect(host.setTopInfo.mock.calls[0][0].richMessage).toBe(completeRichMessage);
  expect(message.rich_message).toBe(completeRichMessage);
  expect(host.editMsgId).toBe(1);
});

test.each([false, true])('reports only a current fetch error (stale=%s)', async(stale) => {
  const pending = deferredPromise<RichMessage>();
  const {host, edit, cancel} = setup(true);
  host.managers.appMessagesManager.getRichMessage.mockReturnValueOnce(pending);
  const task = edit();
  if(stale) cancel();
  pending.reject(new Error('FETCH_FAILED'));
  await task;
  expect(mocks.toast).toHaveBeenCalledTimes(stale ? 0 : 1);
  expect(host.setTopInfo).not.toHaveBeenCalled();
});

test('keeps the next edit writable when replacing an edit that temporarily unlocked the input', async() => {
  const {host, edit} = setup();
  host.restoreInputLock = () => host.messageInput.isContentEditable = false;
  await edit();
  expect(host.getPlaceholderParams).toHaveBeenCalledWith(true);
  expect(host.messageInput.isContentEditable).toBe(true);
  expect(host.restoreInputLock).toBeDefined();
  host.restoreInputLock!();
  expect(host.messageInput.isContentEditable).toBe(false);
});


for(const interruption of ['peer', 'new-value', 'typed'] as const) test(`does not apply a stale draft frame after ${interruption}`, () => {
  let current = true;
  const host = {
    inputValueGeneration: 0,
    getMiddleware: () => () => current,
    messageInput: document.createElement('div'),
    clearInput: vi.fn(),
    setEffect: vi.fn(),
    getCurrentInputAsDraft: (): undefined => undefined,
    onMessageInput: vi.fn()
  };
  const input = host as unknown as ChatInput;
  const draft = {_: 'draftMessage', pFlags: {}, message: 'Old', date: 0, effect: '1'} as DraftMessage.draftMessage;
  expect(ChatInput.prototype.setInputValue.call(input, 'Old', true, false, draft)).toBe(true);
  const oldFrame = mocks.frames[mocks.frames.length - 1];
  if(interruption === 'peer') current = false;
  else if(interruption === 'typed') host.messageInput.textContent = 'Typed';
  else ChatInput.prototype.setInputValue.call(input, 'New', true, false, {...draft, effect: '2'});
  oldFrame();
  expect(host.setEffect).not.toHaveBeenCalled();
  expect(host.onMessageInput).not.toHaveBeenCalled();
  if(interruption === 'new-value') {
    mocks.frames[mocks.frames.length - 1]();
    expect(host.setEffect).toHaveBeenCalledWith('2');
    expect(host.onMessageInput).toHaveBeenCalledTimes(1);
  }
});


for(const interruption of ['peer', 'typed', 'new-value'] as const) test(`does not replace input with a fetched draft after ${interruption}`, async() => {
  let current = true;
  const pending = deferredPromise<DraftMessage.draftMessage>();
  const host = {
    inputValueGeneration: 0,
    getMiddleware: () => () => current,
    chat: {type: ChatType.Chat, peerId: 42, threadId: 1},
    messageInput: document.createElement('div'),
    managers: {appDraftsManager: {getDraft: () => pending}},
    isFieldOfAnotherChat: () => false,
    isMonoforumParent: () => false,
    getCurrentInputAsDraft: (): DraftMessage.draftMessage | undefined => undefined,
    setInputValue: vi.fn(() => true)
  };
  const task = ChatInput.prototype.setDraft.call(host as unknown as ChatInput, undefined, false);
  if(interruption === 'peer') current = false;
  if(interruption === 'typed') host.messageInput.textContent = 'Typed while loading';
  if(interruption === 'new-value') ++host.inputValueGeneration;
  pending.resolve({_: 'draftMessage', pFlags: {}, message: 'Old draft', date: 0});
  await task;
  expect(host.setInputValue).not.toHaveBeenCalled();
});


function setupSending() {
  const previousManagers = rootScope.managers;
  const sendText = vi.fn();
  const forwardMessages = vi.fn(async(_options: {mids: number[]}): Promise<undefined> => undefined);
  const getConfig = vi.fn(async() => ({message_length_max: 4096}));
  const pay = vi.fn(async(): Promise<undefined> => undefined);
  const managers = {
    appMessagesManager: {
      sendText, forwardMessages,
      getMessageByPeer: vi.fn(async() => ({pFlags: {}})),
      getRichMessagePostingState: async() => ({allowed: true}),
      validateRichMessage: async() => ({valid: true})
    },
    apiManager: {getConfig}
  };
  rootScope.managers = managers as unknown as typeof rootScope.managers;
  const slowMode = vi.spyOn(ChatInput, 'showSlowModeTooltipIfNeeded').mockResolvedValue(false);
  const options: Parameters<typeof ChatInput.sendMessageWithForward>[0] = {
    sendingParams: {peerId: 42 as PeerId},
    chatType: ChatType.Chat,
    slowModeParams: {peerId: 42 as PeerId, managers: managers as unknown as AppManagers, element: document.createElement('div')},
    paidMessageInterceptor: {prepareStarsForPayment: pay} as unknown as Parameters<typeof ChatInput.sendMessageWithForward>[0]['paidMessageInterceptor']
  };
  return {
    options, sendText, forwardMessages, getConfig, pay, slowMode,
    restore() {slowMode.mockRestore(); rootScope.managers = previousManagers;}
  };
}

test.each([false, true])('does not read a changed rich document after waiting for code detection (changed=%s)', async(changed) => {
  const pending = deferredPromise<void>();
  const input = document.createElement('div');
  let revision = 1;
  let value = 'Original';
  const editor = {
    isEmpty: () => false,
    hasPendingRichMediaUploads: () => false,
    captureSelection: () => ({revision}),
    resolveAutoCodeLanguages: () => pending,
    getRichValue: () => ({value, entities: [] as MessageEntity[], caretPos: -1}),
    getLegacyValueIfLossless: (): undefined => undefined,
    getRichMessage: () => ({
      input: {_: 'inputRichMessage', pFlags: {}, blocks: [{_: 'pageBlockParagraph', text: {_: 'textPlain', text: value}}]},
      output: {...completeRichMessage, blocks: [{_: 'pageBlockParagraph', text: {_: 'textPlain', text: value}}]}
    })
  };
  const unregister = registerChatInputEditor(input, editor as unknown as ChatInputEditor);
  const sending = setupSending();
  try {
    const task = ChatInput.sendMessageWithForward({
      ...sending.options,
      inputField: {input} as unknown as Parameters<typeof ChatInput.sendMessageWithForward>[0]['inputField']
    });
    if(changed) {++revision; value = 'New chat draft';}
    pending.resolve();
    await task;
    expect(sending.sendText).toHaveBeenCalledTimes(changed ? 0 : 1);
    if(!changed) expect(sending.sendText.mock.calls[0][0].richMessage.input.blocks[0].text.text).toBe('Original');
  } finally {
    sending.restore();
    unregister();
  }
});


test('a field under a story still answers it once the helpers are cleared', () => {
  const {host, cancel} = setup();
  Object.assign(host, {replyToStoryId: 5});
  cancel();
  expect(host.setReplyTo.mock.calls).toEqual([[{replyToStoryId: 5}]]);
});

for(const interruption of ['none', 'peer', 'typed', 'rewritten', 'new-edit', 'next-story'] as const) test(`only cleans the submitted composer after send (interruption=${interruption})`, async() => {
  const pending = deferredPromise<void>();
  const send = vi.spyOn(ChatInput, 'sendMessageWithForward').mockImplementationOnce(async({onSending}) => {
    await pending;
    onSending!(1);
    return {value: 'Submitted', messageCount: 1};
  });
  let current = true;
  let revision = 1;
  const input = document.createElement('div');
  input.textContent = 'Submitted';
  const host = Object.assign(Object.create(ChatInput.prototype), {
    editMsgId: undefined as number | undefined,
    inputValueGeneration: 0,
    ownSends: [],
    getMiddleware: () => () => current,
    messageInput: input,
    richMessageInput: {
      editor: {captureSelection: () => ({revision}), isEmpty: () => false, getLegacyValueIfLossless: () => ({})},
      field: {input}
    },
    effect: (): undefined => undefined,
    chat: {type: ChatType.Chat, peerId: 42, getMessageSendingParams: () => ({peerId: 42})},
    managers: {appMessagesManager: {readAllHistory: vi.fn()}, appEmojiManager: {pushRecentEmoji: vi.fn()}},
    verifyEphemeralCommand: () => true,
    checkWelcomeMessagesLimit: () => Promise.resolve(true),
    getDefaultParamsForSlowModeTooltip: () => ({}),
    clearInput: vi.fn(),
    clearHelper: vi.fn(),
    setMessageInputExpanded: vi.fn(),
    updateSendBtn: vi.fn()
  }) as any;
  try {
    const task = host.sendMessage();
    await vi.waitFor(() => expect(send).toHaveBeenCalled());
    if(interruption === 'peer') current = false;
    if(interruption === 'typed') ++revision, input.textContent = 'Submitted and more';
    if(interruption === 'rewritten') ++revision, input.textContent = 'Something else';
    if(interruption === 'new-edit') host.editMsgId = 2;
    if(interruption === 'next-story') host.chat.type = ChatType.Stories, host.replyToStoryId = 2;
    pending.resolve();
    await task;
    const left = interruption === 'none' || interruption === 'typed' || interruption === 'rewritten';
    expect(host.clearInput).toHaveBeenCalledTimes(left ? 1 : 0);
    expect(host.managers.appMessagesManager.readAllHistory).toHaveBeenCalledTimes(left ? 1 : 0);
  } finally {
    send.mockRestore();
  }
});


test.each([
  {name: 'plain', text: 'Scheduled', expected: 1},
  {name: 'long plain', text: 'x'.repeat(5000), expected: 2},
  {name: 'rich', text: 'Rich', expected: 1},
  {name: 'forwarding', text: '', expected: 2},
  {name: 'empty', text: '', expected: 0}
])('counts queued $name messages without immediate slow-mode/payment checks', async({name, text, expected}) => {
  const sending = setupSending();
  try {
    const result = await ChatInput.sendMessageWithForward({
      ...sending.options,
      chatType: ChatType.Scheduled,
      text: {text},
      forwarding: name === 'forwarding' ? {[51 as PeerId]: [11, 12]} : undefined,
      sendTextParams: name === 'rich' ? {richMessage: {
        input: {_: 'inputRichMessage', pFlags: {}, blocks: completeRichMessage.blocks},
        output: completeRichMessage
      }} : undefined
    });
    expect(result && result.messageCount).toBe(expected);
    expect(sending.sendText).toHaveBeenCalledTimes(text ? 1 : 0);
    expect(sending.forwardMessages).toHaveBeenCalledTimes(name === 'forwarding' ? 1 : 0);
    expect(sending.slowMode).not.toHaveBeenCalled();
    expect(sending.pay).not.toHaveBeenCalled();
  } finally {sending.restore();}
});

test.each([
  ['is not held back by slow mode', 1e10, 1],
  ['sent now is', undefined, 0]
])('a text scheduled from the chat %s', async(_, scheduleDate, sent) => {
  const sending = setupSending();
  sending.slowMode.mockImplementation(async({scheduled}) => !scheduled);
  try {
    await ChatInput.sendMessageWithForward({
      ...sending.options,
      sendingParams: {...sending.options.sendingParams, scheduleDate},
      text: {text: 'Later'}
    });
    expect(sending.sendText).toHaveBeenCalledTimes(sent);
  } finally {sending.restore();}
});

test('keeps the submitted forwarding selection stable while preparation waits', async() => {
  const sending = setupSending();
  const pending = deferredPromise<{message_length_max: number}>();
  sending.getConfig.mockReturnValueOnce(pending);
  const forwarding = {[51 as PeerId]: [11, 12]};
  try {
    const task = ChatInput.sendMessageWithForward({...sending.options, forwarding});
    forwarding[51].push(13);
    pending.resolve({message_length_max: 4096});
    await task;
    expect(sending.pay).toHaveBeenCalledWith(2);
    expect(sending.forwardMessages.mock.calls[0][0].mids).toEqual([11, 12]);
  } finally {sending.restore();}
});

test.each([
  {name: 'sent', text: 'x'.repeat(5000), forwarding: true, expected: [[2]]},
  {name: 'only forwarded', text: '', forwarding: true, expected: [[0]]},
  {name: 'stopped by slow mode', text: 'a', slowMode: true, expected: []},
  {name: 'not paid for', text: 'a', rejected: true, expected: []},
  {name: 'empty', text: '', expected: []}
])('lets the field go once the checks are through, right before anything goes ($name)', async({text, forwarding, slowMode, rejected, expected}) => {
  const sending = setupSending();
  if(slowMode) sending.slowMode.mockResolvedValueOnce(true);
  if(rejected) sending.pay.mockResolvedValueOnce(PAYMENT_REJECTED as never);
  const onSending = vi.fn();
  try {
    await ChatInput.sendMessageWithForward({
      ...sending.options,
      text: {text},
      forwarding: forwarding ? {[51 as PeerId]: [11]} : undefined,
      onSending
    });
    expect(onSending.mock.calls).toEqual(expected);
    const sent = [...sending.sendText.mock.invocationCallOrder, ...sending.forwardMessages.mock.invocationCallOrder];
    expect(sent).toHaveLength(expected.length && (text ? 1 : 0) + (forwarding ? 1 : 0));
    sent.forEach((order) => expect(onSending.mock.invocationCallOrder[0]).toBeLessThan(order));
  } finally {sending.restore();}
});

test('looks the forwarded messages up before the field goes, so that everything goes at once', async() => {
  const sending = setupSending();
  const order: string[] = [];
  const lookups = [deferredPromise<object>(), deferredPromise<object>()];
  const managers = rootScope.managers as any;
  managers.appMessagesManager.getMessageByPeer = vi.fn(() => lookups[managers.appMessagesManager.getMessageByPeer.mock.calls.length - 1]);
  sending.sendText.mockImplementation(() => order.push('text'));
  sending.forwardMessages.mockImplementation(async() => (order.push('forward'), undefined));
  try {
    const task = ChatInput.sendMessageWithForward({
      ...sending.options,
      text: {text: 'with forwards'},
      forwarding: {[51 as PeerId]: [11], [52 as PeerId]: [12]},
      onSending: () => {order.push('field let go');}
    });
    await vi.waitFor(() => expect(managers.appMessagesManager.getMessageByPeer).toHaveBeenCalledTimes(2));
    expect(order).toEqual([]);
    lookups.forEach((lookup) => lookup.resolve({pFlags: {}}));
    await task;
    expect(order).toEqual(['field let go', 'text', 'forward', 'forward']);
  } finally {sending.restore();}
});

test('a send from outside the field returns the focus to it unless it opened a popup', async() => {
  const {default: overlayCounter} = await import('@helpers/overlayCounter');
  const {setAppSettingsSilent} = await import('@stores/appSettings');
  setAppSettingsSilent('sendShortcut', 'enter');
  const messageInput = document.createElement('div');
  messageInput.tabIndex = 0;
  document.body.append(messageInput);
  const passEnter = (opensPopup: boolean) => {
    const host = {messageInput, sendMessage: vi.fn(() => {
      if(opensPopup) overlayCounter.isOverlayActive = true;
    })};
    (document.activeElement as HTMLElement)?.blur?.();
    ChatInput.prototype.passEventToInput.call(host, new KeyboardEvent('keydown', {key: 'Enter'}));
    expect(host.sendMessage).toHaveBeenCalledOnce();
    document.dispatchEvent(new KeyboardEvent('keyup', {key: 'Enter'}));
  };
  try {
    passEnter(false);
    expect(document.activeElement).toBe(messageInput);

    passEnter(true);
    expect(document.activeElement).not.toBe(messageInput);
  } finally {
    if(overlayCounter.isOverlayActive) overlayCounter.isOverlayActive = false;
    messageInput.remove();
  }
});

test.each([
  ['reply', undefined, true],
  ['forward', undefined, true],
  ['edit', undefined, undefined],
  ['reply', 'edit', undefined],
  [undefined, 'edit', undefined]
] as const)('a removed link preview under a new helper (%s after %s)', (type, helperType, kept) => {
  const input = Object.assign(Object.create(ChatInput.prototype), {
    noWebPage: true,
    lastUrl: 'https://telegram.org',
    helperType,
    clearInput: vi.fn(),
    setReplyTo: vi.fn(),
    btnSuggestPost: document.createElement('button'),
    canShowSuggestPostButton: () => false,
    inputState: {set: vi.fn()},
    updateKeyboardPlaceholder: vi.fn(),
    setCurrentHover: vi.fn(),
    saveDraftDebounced: vi.fn(),
    chat: {}
  });
  ChatInput.prototype.clearHelper.call(input, type, true);
  expect(input.noWebPage).toBe(kept);
  expect(input.lastUrl).toBe(kept ? 'https://telegram.org' : '');
});

describe('another message chosen while one is edited', () => {
  function editing(typed: string) {
    const read = vi.fn((_peerId: PeerId, _mid: number) => new Promise<unknown>(() => {}));
    const showDiscard = vi.fn((_onDiscard: () => void) => {});
    const input = Object.assign(Object.create(ChatInput.prototype), {
      chat: {peerId: 42, getMessage: () => ({_: 'message', mid: 2, peerId: 42, message: 'Other', pFlags: {}})},
      helperType: 'edit',
      editMsgId: 1,
      editMessage: {_: 'message', message: 'Text', pFlags: {}},
      getCurrentInputAsDraft: () => ({_: 'draftMessage', date: 1, message: typed, pFlags: {}}),
      managers: {appMessagesManager: {getMessageByPeer: read}},
      getReplyTo: (): undefined => undefined,
      getMiddleware: () => () => false,
      messageInput: document.createElement('div'),
      stopAiSendStyle: vi.fn(),
      confirmDiscardEditing: showDiscard
    });
    return {input, read, showDiscard};
  }

  test('to be edited: a changed edit is dropped only once that is confirmed', () => {
    const {input, showDiscard} = editing('Text, corrected');
    void input.initMessageEditing(2);
    expect(input.stopAiSendStyle).not.toHaveBeenCalled();
    expect(showDiscard).toHaveBeenCalledTimes(1);

    showDiscard.mock.calls[0][0]();
    expect(input.stopAiSendStyle).toHaveBeenCalledTimes(1);
    expect(showDiscard).toHaveBeenCalledTimes(1);
  });

  test('to be edited: nothing is asked over an edit with no changes', () => {
    const {input, showDiscard} = editing('Text');
    void input.initMessageEditing(2);
    expect(input.stopAiSendStyle).toHaveBeenCalledTimes(1);
    expect(showDiscard).not.toHaveBeenCalled();
  });

  test('to be answered: nothing is asked, and the edit stays', async() => {
    const {input, read, showDiscard} = editing('Text, corrected');
    read.mockResolvedValue({_: 'message', mid: 2, pFlags: {}});
    input.setTopInfo = vi.fn();
    await input.initMessageReply({replyToMsgId: 2});
    expect(showDiscard).not.toHaveBeenCalled();
    expect(input.setTopInfo).not.toHaveBeenCalled();
    expect(input.editMsgId).toBe(1);
  });
});

describe('what counts as a changed edit', () => {
  const changed = (message: object, draft: object, field?: object) => (ChatInput.prototype as any).hasEditChanges.call({
    helperType: 'edit',
    editMessage: {message: 'Text', pFlags: {}, ...message},
    getCurrentInputAsDraft: () => ({_: 'draftMessage', date: 1, message: 'Text', pFlags: {}, ...draft}),
    ...field
  });
  const url = 'https://telegram.org';

  test('not a message that replies to another, left as it is', () => {
    expect(changed({reply_to: {_: 'messageReplyHeader', pFlags: {}, reply_to_msg_id: 7}}, {})).toBe(false);
  });

  test('not the preview the field gives by itself to a link sent without one', () => {
    expect(changed({}, {media: {_: 'inputMediaWebPage', pFlags: {optional: true}, url}})).toBe(false);
  });

  test('not a caption above its media, nor the place chosen earlier for another link\'s preview', () => {
    expect(changed({pFlags: {invert_media: true}, media: {_: 'messageMediaPhoto', pFlags: {}}}, {})).toBe(false);
    expect(changed({media: {_: 'messageMediaPhoto', pFlags: {}}}, {pFlags: {invert_media: true}})).toBe(false);
  });

  test('not a preview still being looked up, but its place changed once it is there', () => {
    const message = {pFlags: {invert_media: true}, media: {_: 'messageMediaWebPage', pFlags: {}, webpage: {_: 'webPage', pFlags: {}, url}}};
    expect(changed(message, {}, {getWebPagePromise: Promise.resolve()})).toBe(false);
    const media = {_: 'inputMediaWebPage', pFlags: {optional: true}, url};
    expect(changed(message, {pFlags: {invert_media: true}, media}, {willSendWebPage: {_: 'webPage'}})).toBe(false);
    expect(changed(message, {media}, {willSendWebPage: {_: 'webPage'}})).toBe(true);
  });

  test('a link put under the same text, but not one left as it is', () => {
    const entities = () => [{_: 'messageEntityTextUrl', offset: 0, length: 4, url}];
    expect(changed({}, {entities: entities(), media: {_: 'inputMediaWebPage', pFlags: {optional: true}, url}})).toBe(true);
    expect(changed({entities: entities()}, {entities: entities()})).toBe(false);
  });

  test('another text, or a preview taken away', () => {
    expect(changed({}, {message: 'Text!'})).toBe(true);
    expect(changed({media: {_: 'messageMediaWebPage', pFlags: {}, webpage: {_: 'webPage', pFlags: {}, url}}}, {})).toBe(true);
  });
});

test('a reply replaces an edit that shows a link preview', () => {
  const stop = new Error('replaced');
  const setTopInfo = (helperType: string | undefined) => ChatInput.prototype.setTopInfo.call(Object.assign(Object.create(ChatInput.prototype), {
    helperType,
    willSendWebPage: {_: 'webPage'},
    clearHelper: () => {throw stop;}
  }), {type: 'reply', callerFunc: () => {}, title: ''});
  expect(() => setTopInfo('edit')).toThrow(stop);
  expect(setTopInfo(undefined)).toBeUndefined();
});
