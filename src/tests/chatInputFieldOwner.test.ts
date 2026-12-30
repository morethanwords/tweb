// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import cancelSelection from '@helpers/dom/cancelSelection';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import debounce from '@helpers/schedulers/debounce';
import {NULL_PEER_ID} from '@appManagers/constants';
import {type ChatTarget, getChatTargetKey as draftKey} from '@components/chat/chatTarget';
import {ChatType} from '@components/chat/chatType';
import ChatInput from '@components/chat/input';
import createChatInputEditor from '@components/chat/inputEditor';
import reloadChatInputEditor from '@components/chat/inputEditor/reload';
import InputField from '@components/inputField';
import type {DraftMessage} from '@layer';
import rootScope from '@lib/rootScope';
import getEmojiEntityFromEmoji from '@lib/richTextProcessor/getEmojiEntityFromEmoji';
import parseEntities from '@lib/richTextProcessor/parseEntities';
import {drawnByHand} from '@/tests/helpers/animationFrames';
import {draftMessage} from '@/tests/helpers/drafts';
import {makeDraftSyncManager} from '@/tests/helpers/draftSync';

vi.mock('@components/wrappers/messageForReply', () => ({default: async() => document.createDocumentFragment()}));
vi.mock('@components/wrappers/reply', () => ({default: () => ({container: document.createElement('div')})}));
vi.mock('@components/peerColors', () => ({setPeerColorToElement: vi.fn()}));

const SAVE_DELAY = 2500;
const flush = () => new Promise((resolve) => setImmediate(resolve));

function useComposersOverDrafts() {
  let drawFrame: ReturnType<typeof drawnByHand>;
  const unmount: Array<() => void> = [];
  beforeEach(() => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']});
    drawFrame = drawnByHand();
  });
  afterEach(() => {
    drawFrames();
    vi.restoreAllMocks();
    vi.useRealTimers();
    unmount.splice(0).forEach((callback) => callback());
  });

  const drawFrames = () => {
    while(drawFrame.asked()) drawFrame();
  };
  const settle = async() => {
    await flush();
    drawFrames();
  };

  function mount({drafts = {}, isMonoforum = false, canManageDirectMessages = isMonoforum, canWriteRich = true}: {
    drafts?: Record<string, DraftMessage.draftMessage>,
    isMonoforum?: boolean,
    canManageDirectMessages?: boolean,
    canWriteRich?: boolean
  } = {}) {
    const field = new InputField({withLinebreaks: true});
    document.body.append(field.container);
    const editor = createChatInputEditor(field.input);
    const destroyMiddlewareHelper = getMiddleware();
    unmount.push(() => {
      destroyMiddlewareHelper.destroy();
      host.richMessageInput.editor.destroy();
      field.container.remove();
    });

    const {manager} = makeDraftSyncManager({drafts});
    let held: Promise<void>;
    const holdDrafts = () => {
      const hold = deferredPromise<void>();
      held = hold;
      return () => hold.resolve();
    };
    const appDraftsManager = {
      syncDraft: vi.fn((args: Parameters<typeof manager.syncDraft>[0]) => manager.syncDraft(args)),
      getDraft: vi.fn(async(peerId: PeerId, threadId?: number) => {
        await held;
        return manager.getDraft(peerId, threadId);
      })
    };
    const listMiddleware = getMiddleware();
    const listeners = new Map<string, (...args: any[]) => void>();
    const host = Object.assign(Object.create(ChatInput.prototype), {
      chat: {
        type: ChatType.Chat,
        destroyMiddlewareHelper,
        isMonoforum,
        canManageDirectMessages,
        peerId: NULL_PEER_ID,
        container: document.createElement('div'),
        bubbles: {getMiddleware: (callback?: () => boolean) => listMiddleware.get(callback)}
      },
      chatInput: document.createElement('div'),
      messageInput: field.input,
      richMessageInput: {
        editor,
        canWriteRich,
        requireRich: noop,
        syncEditorSchema: noop,
        prepareForRichMessage: noop,
        field: Object.assign(field, {measureHeight: noop})
      },
      listenerSetter: {add: () => (event: string, callback: (...args: any[]) => void) => listeners.set(event, callback)},
      messageEditingGeneration: 0,
      inputValueGeneration: 0,
      draftSaveRevision: 0,
      ownSends: [],
      managers: {appDraftsManager},
      effect: (): DocId | undefined => undefined,
      setEffect: noop,
      setMessageInputEditable: noop,
      updateMessageInputPlaceholder: () => ({oldKey: 'Message', oldArgs: [] as any[]}),
      updateKeyboardPlaceholder: noop,
      updateEphemeralComposer: noop,
      updateSendBtn: noop,
      center: noop,
      btnSuggestPost: document.createElement('button'),
      canShowSuggestPostButton: () => false,
      inputState: {set: noop},
      setCurrentHover: noop,
      onMessageInput: vi.fn(() => {
        if(!host.editMsgId && !host.processingDraftMessage) host.saveDraftDebounced();
      })
    });
    host.saveDraftDebounced = debounce(() => host.saveDraft(), SAVE_DELAY, false, true);
    host.setChatListeners();

    // Chat.setPeer changes the chat IDs before the old list is cleaned, so keep go and jump separate.
    const go = (target: ChatTarget) => {
      listeners.get('peer_changing')!(host.chat);
      Object.assign(host.chat, {threadId: undefined, monoforumThreadId: undefined}, target);
    };
    const jump = () => listMiddleware.clean();
    const clean = (): void => void host.clearInput();
    const layOut = () => {
      jump();
      clean();
      return host.updateMessageInput(true, true, {});
    };
    const open = async(target: ChatTarget) => {
      go(target);
      await layOut();
      await settle();
    };
    const type = (text: string) => {
      editor.setTextWithEntities(text);
      host.onMessageInput();
    };
    const fromElsewhere = (target: ChatTarget, value: string | DraftMessage.draftMessage) => {
      const draft = drafts[draftKey(target)] = typeof(value) === 'string' ? draftMessage({message: value}) : value;
      listeners.get('draft_updated')!({...target, draft});
    };
    const sentElsewhere = (target: ChatTarget) => {
      delete drafts[draftKey(target)];
      listeners.get('draft_updated')!({...target, draft: undefined, force: true});
    };
    return {host, editor, listeners, syncDraft: appDraftsManager.syncDraft, holdDrafts, go, jump, clean, layOut, open, type, fromElsewhere, sentElsewhere};
  }

  return {mount, settle};
}

const A = 42 as PeerId, B = 43 as PeerId, C = 44 as PeerId;
const B_DRAFT = 'The draft of B';
const {mount, settle} = useComposersOverDrafts();

function setup(where: (peerId: PeerId) => ChatTarget = (peerId) => ({peerId}), isMonoforum = false, canManageDirectMessages = isMonoforum) {
  const composer = mount({drafts: {[draftKey(where(B))]: draftMessage({message: B_DRAFT})}, isMonoforum, canManageDirectMessages});
  const saves = () => composer.syncDraft.mock.calls.map(([{localDraft, peerId, threadId, monoforumThreadId}]) => {
    const key = draftKey({peerId, threadId, monoforumThreadId});
    return [A, B, C].findIndex((peerId) => draftKey(where(peerId)) === key) + ':' + ((localDraft as DraftMessage.draftMessage)?.message ?? '');
  });
  return {
    ...composer,
    go: (peerId: PeerId) => composer.go(where(peerId)),
    open: (peerId: PeerId) => composer.open(where(peerId)),
    fromElsewhere: (peerId: PeerId, message: string) => composer.fromElsewhere(where(peerId), message),
    saves
  };
}

const PLACES: [string, (peerId: PeerId) => ChatTarget, boolean, boolean][] = [
  ['chats', (peerId) => ({peerId}), false, false],
  ['topics of one forum', (peerId) => ({peerId: A, threadId: peerId}), false, false],
  ['threads of one channel\'s direct messages', (peerId) => ({peerId: A, monoforumThreadId: peerId}), true, true],
  ['a subscriber\'s direct messages with channels', (peerId) => ({peerId}), true, false]
];

describe.each(PLACES)('%s', (_, where, ...rights) => {
  test.each([
    ['B left again at once', true],
    ['the save that waited in A came', false]
  ])('A\'s field is not saved for B, opened, when %s', async(_, leaveAgain) => {
    const {open, go, type, saves} = setup(where, ...rights);
    await open(A);
    type('Typed in A');
    go(B);
    if(leaveAgain) go(C);
    vi.advanceTimersByTime(SAVE_DELAY);
    await flush();
    expect(saves()).toEqual(['0:Typed in A']);
  });

  test('Enter in A, still shown while B is opened, sends nothing: the text stays A\'s draft, and B sends its own once shown', async() => {
    const {host, editor, go, layOut, open, type, saves} = setup(where, ...rights);
    const send = host.sendFieldMessage = vi.fn(async() => {});
    await open(A);
    type('Typed in A');
    go(B);
    host.sendSilent = true;
    await host.sendMessage();
    expect(send).not.toHaveBeenCalled();
    expect(host.sendSilent).toBeUndefined();
    expect(saves()).toEqual(['0:Typed in A']);

    await layOut();
    await settle();
    expect(editor.getRichValue().value).toBe(B_DRAFT);
    await host.sendMessage();
    expect(send).toHaveBeenCalledOnce();
  });

  test('a sticker, a GIF or an inline result picked in A, still shown while B is opened, does not go to B', async() => {
    const {host, go, layOut, open} = setup(where, ...rights);
    await open(A);
    expect(host.handOffForQuickSend()).toBe(true);
    go(B);
    expect(host.handOffForQuickSend()).toBe(false);
    await layOut();
    await settle();
    expect(host.handOffForQuickSend()).toBe(true);
  });

  test('a message sent to B from another tab leaves alone what is typed in A', async() => {
    const {editor, open, type, saves, sentElsewhere} = setup(where, ...rights);
    await open(A);
    type('Typed in A');
    sentElsewhere(where(B));
    await settle();
    expect(editor.getRichValue().value).toBe('Typed in A');
    vi.advanceTimersByTime(SAVE_DELAY);
    await flush();
    expect(saves()).toEqual(['0:Typed in A']);
  });

  test('B opened and left before its draft is back in the field keeps its draft', async() => {
    const {holdDrafts, layOut, open, go, saves} = setup(where, ...rights);
    await open(A);
    go(B);
    const release = holdDrafts();
    void layOut();
    await flush();
    go(C);
    release();
    await settle();
    expect(saves()).toEqual([]);
  });
});

test('an answer typed over all the direct messages of a channel stays when a message goes to one of its threads from elsewhere', async() => {
  const {editor, open, type, sentElsewhere} = mount({isMonoforum: true});
  await open({peerId: A});
  type('An answer to B');
  sentElsewhere({peerId: A, monoforumThreadId: C});
  await settle();
  expect(editor.getRichValue().value).toBe('An answer to B');
});

test.each([
  ['nothing written meanwhile keeps its draft', undefined, []],
  ['what is written meanwhile is saved for it', 'Written meanwhile', ['1:Written meanwhile']]
])('a chat left while its draft is on its way back into the field: %s', async(_, written, saved) => {
  const {editor, holdDrafts, clean, open, go, type, saves} = setup();
  await open(B);
  expect(editor.getRichValue().value).toBe(B_DRAFT);
  const release = holdDrafts();
  clean();
  if(written) type(written);
  go(C);
  release();
  await settle();
  expect(editor.getRichValue().value).toBe(written ?? '');
  expect(saves()).toEqual(saved);
});

test('B\'s draft, back before B\'s layout and written in, is saved for B only', async() => {
  const {editor, clean, open, go, type, saves} = setup();
  await open(A);
  go(B);
  clean();
  await settle();
  expect(editor.getRichValue().value).toBe(B_DRAFT);
  type('B, written in');
  go(A);
  go(C);
  vi.advanceTimersByTime(SAVE_DELAY);
  await flush();
  expect(saves()).toEqual(['1:B, written in']);
});

test.each([
  ['a draft from elsewhere', 'B from elsewhere'],
  ['a layout of B\'s asked for again (`ChatBubbles.refreshInput`)', B_DRAFT]
])('%s for a chat being opened waits for its opening', async(how, latest) => {
  const {host, editor, layOut, open, go, type, saves, fromElsewhere} = setup();
  await open(A);
  go(B);
  if(how.startsWith('a draft')) fromElsewhere(B, latest);
  else void host.updateMessageInput(true, true, {});
  await settle();
  expect(editor.getRichValue().value).toBe('');
  await layOut();
  await settle();
  expect(editor.getRichValue().value).toBe(latest);
  type('B, written in');
  go(C);
  expect(saves()).toEqual(['1:B, written in']);
});

test.each(['Спасибо', 'شكرا'])('a panel emoji goes after the restored draft "%s" without focusing the field on return', async(text) => {
  const target = {peerId: A};
  const {host, editor, open} = mount({drafts: {[draftKey(target)]: draftMessage({message: text})}});
  await open(target);
  Object.defineProperty(host.messageInput, 'isContentEditable', {value: true});
  editor.focusAtEnd();
  document.dispatchEvent(new Event('selectionchange'));
  host.messageInput.blur();
  cancelSelection();
  await open({peerId: B});
  await open(target);
  expect(editor.getRichValue().value).toBe(text);
  expect(document.activeElement).not.toBe(host.messageInput);

  const emoji = '🙂';
  host.insertAtCaret(emoji, getEmojiEntityFromEmoji(emoji), false);
  const value = text + emoji;
  expect(editor.getRichValue()).toMatchObject({value, caretPos: value.length});
});

test('a draft from elsewhere for the chat open takes its field', async() => {
  const {editor, open, go, type, saves, fromElsewhere} = setup();
  await open(B);
  fromElsewhere(B, 'B from elsewhere');
  await settle();
  expect(editor.getRichValue().value).toBe('B from elsewhere');
  type('B, written in');
  go(C);
  expect(saves()).toEqual(['1:B, written in']);
});

test('a restore begun in a chat left reads nothing into the field', async() => {
  const {host, editor, clean, open, go, saves} = setup();
  await open(A);
  const richReady = deferredPromise<void>();
  host.richMessageInput.richReady = richReady;
  clean();
  go(B);
  richReady.resolve();
  await settle();
  expect(editor.getRichValue().value).toBe('');
  go(A);
  go(C);
  expect(saves()).toEqual([]);
});

test('a restore cut short by a jump within the chat leaves the field the chat\'s', async() => {
  const {host, clean, jump, open, saves} = setup();
  await open(A);
  const richReady = deferredPromise<void>();
  host.richMessageInput.richReady = richReady;
  clean();
  jump();
  richReady.resolve();
  await settle();
  host.replyToMsgId = 10;
  host.saveDraft();
  expect(saves()).toEqual(['0:']);
});

test('a field whose editor gives way to another schema while its draft comes back keeps the draft', async() => {
  const {host, holdDrafts, clean, open, go, saves} = setup();
  await open(B);
  const release = holdDrafts();
  clean();
  await flush();
  host.richMessageInput.editor = reloadChatInputEditor(host.richMessageInput.editor, createChatInputEditor, {});
  go(C);
  release();
  await settle();
  expect(saves()).toEqual([]);
});

test('a field written in after its editor gave way to another schema is saved as the user leaves it', async() => {
  const {host, holdDrafts, clean, open, go, saves} = setup();
  await open(B);
  const release = holdDrafts();
  clean();
  await flush();
  const editor = host.richMessageInput.editor = reloadChatInputEditor(host.richMessageInput.editor, createChatInputEditor, {});
  editor.setTextWithEntities('Written');
  host.saveDraft();
  editor.setTextWithEntities('');
  go(C);
  release();
  await settle();
  expect(saves()).toEqual(['1:Written', '1:']);
});

test('a field given a block in an editor of another schema while its draft comes back is saved as the user leaves it', async() => {
  const {host, holdDrafts, clean, open, go, saves} = setup();
  await open(B);
  const release = holdDrafts();
  clean();
  await flush();
  const editor = host.richMessageInput.editor = reloadChatInputEditor(host.richMessageInput.editor, createChatInputEditor, {});
  expect(editor.insertTable({columns: 2, rows: 2})).not.toBe(false);
  go(C);
  release();
  await settle();
  expect(saves()).toEqual(['1:']);
});

test('a bot command picked in A, still shown while B is opened, does not take the place of A\'s text', async() => {
  const {host, editor, open, go, type} = setup();
  const send = host.sendFieldMessage = vi.fn(async() => {});
  await open(A);
  type('Typed in A');
  go(B);
  expect(host.sendBotCommand('/start')).toBe(false);
  expect(send).not.toHaveBeenCalled();
  expect(editor.getRichValue().value).toBe('Typed in A');
});

test('an edit in A, still shown while B is opened, is not taken for B\'s', async() => {
  const {host, open, go} = setup();
  const save = host.saveEditedMessage = vi.fn(async() => {});
  await open(A);
  host.editMsgId = 5;
  await host.sendMessage();
  expect(save).toHaveBeenCalledOnce();
  go(B);
  await host.sendMessage();
  expect(save).toHaveBeenCalledOnce();
});

test('an edit in A, put away as B is opened, leaves the field empty: B\'s draft is not sent from there, A\'s is not erased', async() => {
  const {host, editor, layOut, open, go, saves, fromElsewhere} = setup();
  const send = host.sendFieldMessage = vi.fn(async() => {});
  await open(A);
  fromElsewhere(A, 'The draft of A');
  await settle();
  Object.assign(host, {helperType: 'edit', editMsgId: 5});
  editor.setTextWithEntities('Edited');
  go(B);
  host.clearHelper();
  await settle();
  expect(editor.getRichValue().value).toBe('');
  await host.sendMessage();
  expect(send).not.toHaveBeenCalled();

  go(A);
  go(C);
  expect(saves()).toEqual([]);

  await open(A);
  expect(editor.getRichValue().value).toBe('The draft of A');
  go(B);
  await layOut();
  await settle();
  expect(editor.getRichValue().value).toBe(B_DRAFT);
});

test('a chat come back to before the next one opened sends its field', async() => {
  const {host, open, go, type} = setup();
  const send = host.sendFieldMessage = vi.fn(async() => {});
  await open(A);
  type('Typed in A');
  go(B);
  go(A);
  await host.sendMessage();
  expect(send).toHaveBeenCalledOnce();
});

test.each([
  ['Saved Messages by chat', ChatType.Saved],
  ['scheduled messages', ChatType.Scheduled]
])('a field with no drafts (%s) is sent from there, never to the next chat being opened, and saved for neither', async(_, noDraftsType) => {
  const {host, clean, open, go, type, saves} = setup();
  const send = host.sendFieldMessage = vi.fn(async() => {});
  await open(A);
  host.chat.type = noDraftsType;
  clean();
  await settle();
  type('Written there');
  await host.sendMessage(true);
  expect(send).toHaveBeenCalledOnce();

  go(B);
  host.chat.type = ChatType.Chat;
  await host.sendMessage();
  expect(send).toHaveBeenCalledOnce();
  expect(saves()).toEqual([]);
});

test('B, whose field is ready before the rest of it is on screen, sends nothing till it is', async() => {
  const {host, open, go, clean, type} = setup();
  const send = host.sendFieldMessage = vi.fn(async() => {});
  await open(A);
  go(B);
  host.chat.peerChanged = false;
  clean();
  await settle();
  type('Typed under the title of A');
  await host.sendMessage();
  expect(host.handOffForQuickSend()).toBe(false);
  expect(send).not.toHaveBeenCalled();

  host.chat.peerChanged = true;
  await host.sendMessage();
  expect(send).toHaveBeenCalledOnce();
});

test('scheduled messages with a search opening over them publish nothing', async() => {
  const {host, clean, open, type} = setup();
  const send = host.sendFieldMessage = vi.fn(async() => {});
  await open(A);
  host.chat.type = ChatType.Scheduled;
  clean();
  await settle();
  type('For later');
  host.chat.type = ChatType.Search;
  await host.sendMessage();
  expect(send).not.toHaveBeenCalled();

  clean();
  await settle();
  await host.sendMessage();
  expect(send).toHaveBeenCalledOnce();
});

test('a chat come back to before the next one opened saves its field for itself', async() => {
  const {open, go, type, saves} = setup();
  await open(A);
  type('Typed in A');
  go(B);
  go(A);
  type('Typed in A, more');
  vi.advanceTimersByTime(SAVE_DELAY);
  await flush();
  expect(saves()).toEqual(['0:Typed in A', '0:Typed in A, more']);
});

test('a field a chat with no drafts took is saved for no chat', async() => {
  const {host, clean, open, go, type, saves} = setup();
  await open(A);
  go(A);
  host.chat.type = ChatType.Scheduled;
  clean();
  await settle();
  type('Scheduled in A');
  go(A);
  host.chat.type = ChatType.Chat;
  go(B);
  expect(saves()).toEqual([]);
});

test.each([
  ['the chat still open', false],
  ['the chat left at once', true]
])('a text the media window took and gave back is the chat\'s draft again, %s', async(_, leaves) => {
  const {host, editor, open, go, type, saves} = setup();
  await open(A);
  type('Typed in A');
  vi.advanceTimersByTime(SAVE_DELAY);
  await flush();
  const taken = host.getCurrentInputAsDraft();
  type('');
  vi.advanceTimersByTime(SAVE_DELAY);
  await flush();
  expect(saves()).toEqual(['0:Typed in A', '0:']);

  await host.setDraft(taken, false, true);
  if(leaves) go(B);
  await settle();
  expect(editor.getRichValue().value).toBe('Typed in A');
  expect(saves()).toEqual(['0:Typed in A', '0:', '0:Typed in A']);
});

test.each([
  ['while the emptied field is being saved', false, false],
  ['once the emptied field is saved', true, false],
  ['while the emptied field is being saved, the chat left as the window gives it back', false, true]
])('a draft another tab writes after the media window took the text (%s) is neither erased nor written over', async(_, isSaved, leaves) => {
  const {host, editor, open, go, type, fromElsewhere, saves} = setup();
  await open(A);
  type('Typed in A');
  vi.advanceTimersByTime(SAVE_DELAY);
  await settle();
  const taken = host.getCurrentInputAsDraft();
  type('');
  host.saveDraft();
  if(isSaved) await settle();
  fromElsewhere(A, 'Newer');
  await settle();
  expect(editor.getRichValue().value).toBe(isSaved ? 'Newer' : '');
  vi.advanceTimersByTime(SAVE_DELAY);
  await settle();
  expect(saves()).toEqual(['0:Typed in A', '0:']);

  // * the window gives the text back into an empty field only
  if(!isSaved) await host.setDraft(taken, false, true);
  if(leaves) go(B);
  await settle();
  await settle();
  if(!leaves) expect(editor.getRichValue().value).toBe('Newer');
  expect((await host.managers.appDraftsManager.getDraft(A))?.message).toBe('Newer');
});

test('a chat left before the field emptied by the media window is saved does not erase a draft another tab wrote', async() => {
  const {host, open, type, go, fromElsewhere, saves} = setup();
  await open(A);
  type('Typed in A');
  vi.advanceTimersByTime(SAVE_DELAY);
  await settle();
  type('');
  host.saveDraft();
  fromElsewhere(A, 'Newer');
  go(B);
  await settle();
  expect(saves()).toEqual(['0:Typed in A', '0:']);
  expect((await host.managers.appDraftsManager.getDraft(A))?.message).toBe('Newer');

  // * the same is saved again once it is not on its way
  await open(A);
  type('');
  go(B);
  expect(saves()).toEqual(['0:Typed in A', '0:', '0:']);
});

test('a text of an edit the media window gave back is no draft', async() => {
  const {host, editor, open, saves} = setup();
  await open(A);
  host.editMsgId = 1;
  await host.setDraft(draftMessage({message: 'Edited'}), false, true);
  await settle();
  vi.advanceTimersByTime(SAVE_DELAY);
  await flush();
  expect(editor.getRichValue().value).toBe('Edited');
  expect(saves()).toEqual([]);
});

test.each([
  [ChatType.Scheduled, undefined],
  [ChatType.Scheduled, 1],
  [ChatType.Stories, undefined],
  [ChatType.Saved, undefined],
  [ChatType.Welcome, undefined]
])('a chat with no drafts (%s, message edited: %s) takes back the text the media window took, saved for no chat', async(type, editMsgId) => {
  const {host, editor, clean, open, saves} = setup();
  await open(A);
  host.chat.type = type;
  clean();
  await settle();
  host.editMsgId = editMsgId;
  await host.setDraft(draftMessage({message: 'A caption'}), false, true);
  await settle();
  vi.advanceTimersByTime(SAVE_DELAY);
  await flush();
  expect(editor.getRichValue().value).toBe('A caption');
  expect(saves()).toEqual([]);
});

test('a chat with no drafts handles its field\'s input once its edit is put away', async() => {
  const {host, open, saves} = setup();
  await open(A);
  host.chat.type = ChatType.Scheduled;
  Object.assign(host, {helperType: 'edit', editMsgId: 1});
  const helpers: string[] = [];
  host.onMessageInput.mockImplementation(() => helpers.push(host.helperType));
  host.clearHelper();
  await settle();
  expect(helpers).toEqual([undefined]);
  expect(saves()).toEqual([]);
});

test.each([
  ['Back', ChatType.Chat, true, true],
  ['Back, its comments', ChatType.Discussion, true, true],
  ['another chat picked in the list', ChatType.Chat, false, true],
  ['another chat picked in the list, a search in it', ChatType.Search, false, true],
  ['another chat picked in the list, its scheduled messages', ChatType.Scheduled, false, false]
])('a chat over another closed right after typing (%s): its text is saved as it is left, never the emptied field', async(_, chatType, isBack, isSaved) => {
  const {host, editor, listeners, open, type, saves} = setup();
  await open(A);
  host.chat.type = chatType;
  Object.assign(host, {
    autocompleteHelperController: {toggleListNavigation: noop, destroy: noop},
    placeholderParamsMiddlewareHelper: {destroy: noop},
    middlewareHelper: {destroy: noop}
  });
  host.listenerSetter.removeAll = noop;
  // * the editor goes with the composer, and its text with it
  host.richMessageInput.destroy = () => editor.setTextWithEntities('');
  type('Typed in A');

  if(isBack) listeners.get('peer_changing')!(host.chat);
  listeners.get('chat_changing')!({from: host.chat, to: {}});
  const saved = isSaved ? ['0:Typed in A'] : [];
  expect([...new Set(saves())]).toEqual(saved);

  host.destroy();
  vi.advanceTimersByTime(SAVE_DELAY);
  await flush();
  expect([...new Set(saves())]).toEqual(saved);
});

async function openSaved(threadId: number, type = ChatType.Saved) {
  const composer = mount();
  const {host, listeners, open} = composer;
  host.chat.type = type;
  await open({peerId: A, threadId});
  return {
    ...composer,
    updateDraft: async(draft?: DraftMessage.draftMessage, force?: boolean) => {
      listeners.get('draft_updated')!({peerId: A, draft, force});
      await settle();
    }
  };
}

test.each([
  ['', ChatType.Saved],
  [' searched by a hashtag', ChatType.Search]
])('the draft of Saved Messages, changed elsewhere, comes into My Notes%s', async(_, type) => {
  const {editor, updateDraft} = await openSaved(A, type);
  await updateDraft(draftMessage({message: 'From the phone'}));
  expect(editor.getRichValue().value).toBe('From the phone');
});

test('a note sent leaves the next one, begun meanwhile, in the field', async() => {
  const {host, editor, type, updateDraft} = await openSaved(A);
  host.expectOwnDraftClears(1);
  type('The next note');
  await updateDraft(undefined, true);
  expect(editor.getRichValue().value).toBe('The next note');
});

test('a note deleted is no longer replied to in My Notes', async() => {
  const {host, listeners} = await openSaved(A);
  host.replyToMsgId = 10;
  listeners.get('history_delete')!({peerId: A, msgs: new Set([10])});
  expect(host.replyToMsgId).toBeUndefined();
});

test('the draft of Saved Messages does not come into another chat within it', async() => {
  const {editor, updateDraft} = await openSaved(B);
  await updateDraft(draftMessage({message: 'From the phone'}));
  expect(editor.getRichValue().value).toBe('');
});

test('the field of a chat opened is saved for it', async() => {
  const {editor, open, type, saves, go} = setup();
  await open(A);
  await open(B);
  expect(editor.getRichValue().value).toBe(B_DRAFT);
  type('Typed in B');
  go(C);
  expect(saves()).toEqual(['1:Typed in B']);
});

test('a reply chosen in a chat with no draft is saved for it', async() => {
  const {host, open, saves} = setup();
  await open(A);
  host.replyToMsgId = 10;
  host.saveDraft();
  expect(saves()).toEqual(['0:']);
  expect(host.managers.appDraftsManager.syncDraft.mock.calls[0][0].localDraft).toMatchObject({reply_to: {reply_to_msg_id: 10}});
});

test.each([
  ['a chat', false],
  ['a channel\'s direct messages', true]
])('a message sent to %s from another tab leaves an edit in progress here alone', async(_, isMonoforum) => {
  const {host, editor, open, sentElsewhere} = setup();
  await open(A);
  host.chat.isMonoforum = isMonoforum;
  host.onMessageSent = vi.fn();
  host.editMsgId = 1;
  editor.setTextWithEntities('Half of the edit');
  sentElsewhere({peerId: A});
  await settle();
  expect(host.onMessageSent).not.toHaveBeenCalled();
  expect(editor.getRichValue().value).toBe('Half of the edit');
});

describe('what was typed before an edit', () => {
  const SENT = 'A sent message';

  function editing(composer: ReturnType<typeof setup>) {
    const {host, editor} = composer;
    host.chat.getMessage = (mid: number) => ({_: 'message', pFlags: {}, mid, message: SENT});
    host.getPlaceholderParams = async() => ({key: 'Message'});
    // * the plate itself is not the test's: only what it does to the helper and the field
    host.setTopInfo = ({type, callerFunc, input, editDraft, richMessage}: any) => {
      host.clearHelper(type, true);
      host.helperType = type;
      host.helperFunc = callerFunc;
      if(input !== undefined) host.setInputValue(input, true, !editDraft, editDraft, richMessage);
    };
    return async() => {
      await host.initMessageEditing(5);
      await settle();
      expect(editor.getRichValue().value).toBe(SENT);
    };
  }

  test.each(['editable', 'photo caption', 'deleted', 'another account'])('returning to a topic with an unfinished edit (%s)', async(state) => {
    const switchAccount = () => rootScope.dispatchEventSingle('account_switched', {from: 1, to: 2});
    onTestFinished(switchAccount);
    const composer = setup((threadId) => ({peerId: A, threadId}));
    const {host, editor, open, go, layOut, saves} = composer;
    const edit = editing(composer);
    const isCaption = state === 'photo caption';
    if(isCaption) {
      const {getMessage} = host.chat;
      host.chat.getMessage = (mid: number) => ({...getMessage(mid), media: {_: 'messageMediaPhoto'}});
      host.chat.canSend = async() => true;
      host.managers.appWebPagesManager = {getWebPage: vi.fn(async() => undefined), getWebPagePreview: vi.fn(async() => undefined)};
      delete host.setTopInfo;
      host.replyElements = {content: document.createElement('div'), iconBtn: document.createElement('button')};
      host.createButtonIcon = () => document.createElement('button');
      host.notifyChatInputHeight = host.t = noop;
      const onMessageInput = host.onMessageInput.getMockImplementation();
      host.onMessageInput.mockImplementation(() => {
        const {value} = editor.getRichValue();
        host.processWebPage(value, parseEntities(value));
        onMessageInput();
      });
    }
    await open(B);
    await edit();
    const text = isCaption ? 'تعديل الرسالة https://telegram.org' : 'تعديل الرسالة';
    const bold = {_: 'messageEntityBold', offset: 0, length: 5} as const;
    editor.setTextWithEntities(text, [bold]);
    host.onMessageInput();

    go(C);
    host.clearHelper();
    await layOut();
    await settle();
    expect(editor.getRichValue().value).toBe('');
    if(state === 'editable') {
      host.chat.isPreview = true;
      await open(B);
      expect(host.editMsgId).toBeUndefined();
      await open(C);
      host.chat.isPreview = false;
    }
    if(state === 'deleted') host.chat.getMessage = noop;
    if(state === 'another account') switchAccount();
    await open(B);
    if(state === 'editable' || isCaption) {
      expect(host.editMsgId).toBe(5);
      expect(editor.getRichValue()).toMatchObject({value: text, entities: [bold]});
      if(isCaption) {
        expect(host.managers.appWebPagesManager.getWebPage).not.toHaveBeenCalled();
        expect(host.managers.appWebPagesManager.getWebPagePreview).not.toHaveBeenCalled();
      }
    } else {
      expect(host.editMsgId).toBeUndefined();
      expect(editor.getRichValue().value).toBe(B_DRAFT);
    }

    host.clearHelper();
    await settle();
    expect(editor.getRichValue().value).toBe(B_DRAFT);
    await open(C);
    await open(B);
    expect(host.editMsgId).toBeUndefined();
    expect(saves()).toEqual([]);
  });

  // * the draft last saved is the chat's
  const giveSaved = ({host, syncDraft}: ReturnType<typeof setup>) => host.managers.appDraftsManager.getDraft
  .mockImplementation(async() => syncDraft.mock.calls[syncDraft.mock.calls.length - 1]?.[0].localDraft);

  test.each([
    ['the scheduled messages', ChatType.Scheduled, false],
    ['Saved Messages by chat', ChatType.Saved, false],
    ['all the direct messages of a channel', ChatType.Chat, true]
  ])('comes back after it in %s, which keep no drafts, and is saved for none', async(_, chatType, isMonoforum) => {
    const composer = setup(undefined, isMonoforum);
    const {host, editor, open, type, saves} = composer;
    const edit = editing(composer);
    host.chat.type = chatType;
    await open(A);
    type('Typed before');
    await edit();
    // * another message edited in place of the first
    await edit();

    host.clearHelper();
    await settle();
    expect(editor.getRichValue().value).toBe('Typed before');
    expect(saves()).toEqual([]);
  });

  test('comes back in a chat with drafts though the edit began before it was saved', async() => {
    const composer = setup();
    const {host, editor, open, type, saves} = composer;
    const edit = editing(composer);
    await open(A);
    giveSaved(composer);
    type('Typed before');
    await edit();
    vi.advanceTimersByTime(SAVE_DELAY);
    await flush();

    host.clearHelper();
    await settle();
    expect(editor.getRichValue().value).toBe('Typed before');
    expect(saves()).toEqual(['0:Typed before']);
  });

  describe('and the reply chosen during it', () => {
    const REPLY = {replyToMsgId: 10}, QUOTE = {replyToMsgId: 11, replyToQuote: {text: 'quoted', offset: 0}};

    function replying(composer: ReturnType<typeof setup>) {
      const {host} = composer;
      const edit = editing(composer);
      const menuItem = () => ({element: document.createElement('div')});
      Object.assign(host.chat.bubbles, {canForward: () => true});
      Object.assign(host, {replyElements: {replyInAnother: menuItem(), doNotReply: menuItem(), doNotQuote: menuItem()}});
      host.managers.appMessagesManager = {getMessageByPeer: async(_: PeerId, mid: number) => ({_: 'message', pFlags: {}, mid, message: 'Answered'})};
      return edit;
    }

    test.each([
      ['a chat with drafts', ChatType.Chat],
      ['the scheduled messages, which keep none', ChatType.Scheduled]
    ])('come back after it in %s, the last reply chosen in place of the one before the edit', async(_, chatType) => {
      const composer = setup();
      const {host, editor, go, open, type, syncDraft} = composer;
      const edit = replying(composer);
      host.chat.type = chatType;
      await open(A);
      giveSaved(composer);
      type('Typed before');
      await host.initMessageReply({replyToMsgId: 9});
      await edit();
      type('A corrected message');

      await host.initMessageReply(REPLY);
      await host.initMessageReply(QUOTE);
      await settle();
      expect(editor.getRichValue().value).toBe('A corrected message');
      expect(host.editMsgId).toBe(5);
      expect(host.getReplyTo()).toBeUndefined();

      host.clearHelper();
      await settle();
      expect(editor.getRichValue().value).toBe('Typed before');
      expect(host.helperType).toBe('reply');
      expect(host.getReplyTo()).toMatchObject(QUOTE);

      syncDraft.mockClear();
      go(B);
      expect(syncDraft.mock.calls.map(([{localDraft}]) => localDraft)).toMatchObject(chatType === ChatType.Chat ?
        [{message: 'Typed before', reply_to: {reply_to_msg_id: 11, quote_text: 'quoted'}}] :
        []);
    });

    test('comes to the field left empty before it, once the edit is saved', async() => {
      const composer = setup();
      const {host, editor, open} = composer;
      const edit = replying(composer);
      await open(A);
      await edit();
      await host.initMessageReply(REPLY);
      // * as `onMessageSent` does after a saved edit
      host.clearInput();
      host.clearHelper();
      await settle();
      expect(editor.getRichValue().value).toBe('');
      expect(host.getReplyTo()).toMatchObject(REPLY);
    });

    test('is let go with the chat, or as a forward takes the place of the edit', async() => {
      for(const leave of [
        ({go, host}: ReturnType<typeof setup>) => (go(B), host.clearHelper()),
        ({host}: ReturnType<typeof setup>) => host.clearHelper('forward', true)
      ]) {
        const composer = setup();
        const edit = replying(composer);
        await composer.open(A);
        await edit();
        await composer.host.initMessageReply(REPLY);
        leave(composer);
        await settle();
        composer.host.clearHelper();
        await settle();
        expect(composer.host.getReplyTo()).toBeUndefined();
      }
    });
  });

  test('is not given to the chat opened over the edit', async() => {
    const composer = setup();
    const {host, editor, go, layOut, open, type} = composer;
    const edit = editing(composer);
    host.chat.type = ChatType.Scheduled;
    await open(A);
    type('Typed before');
    await edit();

    go(C);
    host.chat.type = ChatType.Chat;
    host.clearHelper();
    await layOut();
    await settle();
    expect(editor.getRichValue().value).toBe('');
  });
});

test('a sticker, a GIF or an inline result is not sent from an edit that stands in place of a button', async() => {
  const {host, open} = setup();
  await open(A);
  Object.assign(host, {editMsgId: 5, isButtonNeeded: true});
  expect(host.handOffForQuickSend()).toBe(false);
  host.isButtonNeeded = false;
  expect(host.handOffForQuickSend()).toBe(true);
});

test('a draft does not take the page of the link that was replaced while the next one\'s is loading', async() => {
  const {host, open, type} = setup();
  await open(A);
  type('https://b.example');
  host.willSendWebPage = {_: 'webPage', pFlags: {}, url: 'https://a.example'};
  host.getWebPagePromise = Promise.resolve();
  expect(host.getCurrentInputAsDraft().media).toBeUndefined();
  host.getWebPagePromise = undefined;
  expect(host.getCurrentInputAsDraft().media).toMatchObject({url: 'https://a.example'});
});

describe('the page put away before the typing pauses', () => {
  const putAway = (listeners: Map<string, () => void>, event: string, hidden = true) => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
    listeners.get(event)?.();
  };

  test.each(['visibilitychange', 'pagehide'])('what was typed is saved at once and once (%s)', async(event) => {
    const {open, type, saves, listeners} = setup();
    await open(A);
    type('Typed to the last');
    vi.advanceTimersByTime(SAVE_DELAY / 2);
    expect(saves()).toEqual([]);
    putAway(listeners, event);
    expect(saves()).toEqual(['0:Typed to the last']);
    vi.advanceTimersByTime(SAVE_DELAY);
    expect(saves()).toEqual(['0:Typed to the last']);
  });

  test('nothing is saved with nothing typed, or on coming back', async() => {
    const {open, type, saves, listeners} = setup();
    await open(B);
    putAway(listeners, 'visibilitychange');
    type('Typed in B');
    putAway(listeners, 'visibilitychange', false);
    expect(saves()).toEqual([]);
  });

  test('a message being edited is not saved as a draft', async() => {
    const {host, open, type, saves, listeners} = setup();
    await open(A);
    type('An edit');
    host.editMsgId = 1;
    putAway(listeners, 'visibilitychange');
    expect(saves()).toEqual([]);
  });
});

test.each(['history_delete', 'ephemeral_history_delete'])('a reply whose message is deleted leaves the preview of the link shown over it (%s)', async(event) => {
  const {host, open, listeners} = setup();
  await open(A);
  const preview = {_: 'webPage', url: 'https://telegram.org'};
  Object.assign(host, {helperType: 'reply', replyToMsgId: 10, willSendWebPage: preview});
  host.clearHelper = vi.fn();
  listeners.get(event)!({peerId: A, msgs: new Set([10])});
  expect(host.replyToMsgId).toBeUndefined();
  expect(host.willSendWebPage).toBe(preview);
  expect(host.clearHelper).not.toHaveBeenCalled();
});

test('a message sent to the chat from another tab clears the field that holds no edit', async() => {
  const {host, editor, open, sentElsewhere} = setup();
  await open(A);
  host.onMessageSent = vi.fn();
  editor.setTextWithEntities('The draft both tabs hold');
  sentElsewhere({peerId: A});
  await settle();
  expect(host.onMessageSent).toHaveBeenCalledOnce();
});

describe('the direct messages of a channel in one chat', () => {
  test('what a subscriber typed comes back with the chat, and what was sent does not', async() => {
    const drafts: Record<string, DraftMessage.draftMessage> = {};
    const {host, editor, open, type, syncDraft, sentElsewhere} = mount({drafts, isMonoforum: true, canManageDirectMessages: false});
    syncDraft.mockImplementation(async({peerId, monoforumThreadId, localDraft}) => {
      drafts[draftKey({peerId, monoforumThreadId})] = localDraft as DraftMessage.draftMessage;
      return true;
    });
    host.onMessageSent = vi.fn();
    const text = () => editor.getRichValue().value;

    await open({peerId: A});
    type('Not sent yet');
    await open({peerId: B});
    expect(text()).toBe('');
    await open({peerId: A});
    expect(text()).toBe('Not sent yet');

    sentElsewhere({peerId: A});
    await settle();
    await open({peerId: B});
    await open({peerId: A});
    expect(text()).toBe('');
  });

  test('have no draft for an admin: it is the threads\' that have', async() => {
    const {editor, open, go, type, saves} = setup(undefined, true);
    await open(B);
    expect(editor.getRichValue().value).toBe('');
    type('To nobody in particular');
    go(C);
    expect(saves()).toEqual([]);
  });

  test.each([
    ['a subscriber\'s draft names no thread', false, undefined],
    ['an admin\'s draft names the thread', true, C]
  ])('a reply in %s', async(_, canManageDirectMessages, thread) => {
    const {host, editor, open} = setup(undefined, true, canManageDirectMessages);
    await open(A);
    if(canManageDirectMessages) host.chat.monoforumThreadId = C;
    const message = {_: 'message', mid: 10, peerId: A, saved_peer_id: {_: 'peerUser', user_id: C}};
    expect(host.getChatInputReplyToFromMessage(message).replyToMonoforumPeerId).toBe(thread);

    // a draft of another session's may still name it
    Object.assign(host, {replyToMsgId: 10, replyToMonoforumPeerId: C});
    editor.setTextWithEntities('An answer');
    expect(host.getCurrentInputAsDraft().reply_to).toMatchObject({reply_to_msg_id: 10});
    expect(host.getCurrentInputAsDraft().reply_to.monoforum_peer_id).toBe(thread);
  });
});
