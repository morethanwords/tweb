import '@/tests/mocks/chatInputIntegrationUi';
import {SAVE_DELAY, draftKey, flush, useComposersOverDrafts} from '@/tests/helpers/composerOverDrafts';
import type {ChatTarget} from '@components/chat/chatTarget';
import {ChatType} from '@components/chat/chatType';
import createChatInputEditor from '@components/chat/inputEditor';
import reloadChatInputEditor from '@components/chat/inputEditor/reload';
import {draftMessage} from '@/tests/helpers/drafts';
import deferredPromise from '@helpers/cancellablePromise';
import type {DraftMessage} from '@layer';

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
