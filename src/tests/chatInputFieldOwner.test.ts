// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import deferredPromise from '@helpers/cancellablePromise';
import {getMiddleware} from '@helpers/middleware';
import noop from '@helpers/noop';
import debounce from '@helpers/schedulers/debounce';
import {NULL_PEER_ID} from '@appManagers/constants';
import getPeerThreadKey from '@appManagers/utils/messages/getPeerThreadKey';
import type {ChatTarget} from '@components/chat/chatTarget';
import {ChatType} from '@components/chat/chatType';
import ChatInput from '@components/chat/input';
import createChatInputEditor from '@components/chat/inputEditor';
import reloadChatInputEditor from '@components/chat/inputEditor/reload';
import InputField from '@components/inputField';
import type {DraftMessage} from '@layer';
import {drawnByHand} from '@/tests/helpers/animationFrames';
import {draftMessage} from '@/tests/helpers/drafts';
import {makeDraftSyncManager} from '@/tests/helpers/draftSync';

const SAVE_DELAY = 2500;
const draftKey = ({peerId, threadId, monoforumThreadId}: ChatTarget) => getPeerThreadKey(peerId, threadId || monoforumThreadId);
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

  function mount({drafts = {}, isMonoforum = false, canWriteRich = true}: {
    drafts?: Record<string, DraftMessage.draftMessage>,
    isMonoforum?: boolean,
    canWriteRich?: boolean
  } = {}) {
    const field = new InputField({withLinebreaks: true});
    document.body.append(field.container);
    const editor = createChatInputEditor(field.input);
    unmount.push(() => {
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
        isMonoforum,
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

function setup(where: (peerId: PeerId) => ChatTarget = (peerId) => ({peerId}), isMonoforum = false) {
  const composer = mount({drafts: {[draftKey(where(B))]: draftMessage({message: B_DRAFT})}, isMonoforum});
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

const PLACES: [string, (peerId: PeerId) => ChatTarget, boolean][] = [
  ['chats', (peerId) => ({peerId}), false],
  ['topics of one forum', (peerId) => ({peerId: A, threadId: peerId}), false],
  ['threads of one channel\'s direct messages', (peerId) => ({peerId: A, monoforumThreadId: peerId}), true]
];

describe.each(PLACES)('%s', (_, where, isMonoforum) => {
  test.each([
    ['B left again at once', true],
    ['the save that waited in A came', false]
  ])('A\'s field is not saved for B, opened, when %s', async(_, leaveAgain) => {
    const {open, go, type, saves} = setup(where, isMonoforum);
    await open(A);
    type('Typed in A');
    go(B);
    if(leaveAgain) go(C);
    vi.advanceTimersByTime(SAVE_DELAY);
    await flush();
    expect(saves()).toEqual(['0:Typed in A']);
  });

  test('Enter in A, still shown while B is opened, sends nothing: the text stays A\'s draft, and B sends its own once shown', async() => {
    const {host, editor, go, layOut, open, type, saves} = setup(where, isMonoforum);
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
    const {host, go, layOut, open} = setup(where, isMonoforum);
    await open(A);
    expect(host.handOffForQuickSend()).toBe(true);
    go(B);
    expect(host.handOffForQuickSend()).toBe(false);
    await layOut();
    await settle();
    expect(host.handOffForQuickSend()).toBe(true);
  });

  test('B opened and left before its draft is back in the field keeps its draft', async() => {
    const {holdDrafts, layOut, open, go, saves} = setup(where, isMonoforum);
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
  ['while the emptied field is being saved', false],
  ['once the emptied field is saved', true]
])('a draft another tab writes after the media window took the text (%s) is neither erased nor written over', async(_, isSaved) => {
  const {host, editor, open, type, fromElsewhere, saves} = setup();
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
  await settle();
  await settle();
  expect(editor.getRichValue().value).toBe('Newer');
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

test('a message sent to the chat from another tab clears the field that holds no edit', async() => {
  const {host, editor, open, sentElsewhere} = setup();
  await open(A);
  host.onMessageSent = vi.fn();
  editor.setTextWithEntities('The draft both tabs hold');
  sentElsewhere({peerId: A});
  await settle();
  expect(host.onMessageSent).toHaveBeenCalledOnce();
});
