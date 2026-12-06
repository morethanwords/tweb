import '@/tests/mocks/chatInputIntegrationUi';
import {SAVE_DELAY, draftKey, flush, useComposersOverDrafts} from '@/tests/helpers/composerOverDrafts';
import type {ChatTarget} from '@components/chat/chatTarget';
import {ChatType} from '@components/chat/chatType';
import createChatInputEditor from '@components/chat/inputEditor';
import reloadChatInputEditor from '@components/chat/inputEditor/reload';
import {draftMessage} from '@/tests/helpers/drafts';
import deferredPromise from '@helpers/cancellablePromise';
import type {DraftMessage} from '@layer';

/*
 * The composer's field is one for every chat the column shows: `Chat.setPeer` changes the chat's ids at once, and the
 * field keeps the chat it left until the next chat's opening clears it and takes that chat's draft back from the
 * drafts. A save of the field in between - the chat left again at once, a save that waited - went under the ids the
 * chat had then: the text of one chat into another's draft, or a field still empty over the draft it was about to
 * show. The field is saved for the chat whose content it holds, and only while that chat is open.
 */

const A = 42 as PeerId, B = 43 as PeerId, C = 44 as PeerId;
const B_DRAFT = 'The draft of B';
const {mount, settle} = useComposersOverDrafts();

/**
 * A composer no chat is open in yet, over drafts where the chats are `where(A)`, `where(B)`, `where(C)`: three chats, or
 * three topics of one forum, or three threads of one channel's direct messages; the second has a draft
 */
function setup(where: (peerId: PeerId) => ChatTarget = (peerId) => ({peerId}), isMonoforum = false) {
  const composer = mount({drafts: {[draftKey(where(B))]: draftMessage({message: B_DRAFT})}, isMonoforum});
  /** which chats were saved (0 for A, 1 for B, 2 for C), and what */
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
  // * the first change saved the field for A; what came before B's opening found the field A's still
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

  // * B laid out, its draft still on its way back into the field: the field holds nothing of it yet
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

// * an edit closed and a message sent clear the field to take the chat's draft back (`clearInput`): the field is the
// * user's meanwhile, and what they write is saved for the chat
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

// * `Chat.finishPeerChange` clears the field before the rest of the chat is ready: B's draft is back before B is laid
// * out, and is B's to save - not A's, gone back to before B was laid out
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

// * the field holds A's till B's opening clears it, and a draft of B's put into it then would be saved for neither: B's
// * opening shows the drafts' latest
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

// * as before: an open chat's field in step with the drafts takes a draft saved elsewhere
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

// * a restore begun in A (a message sent there clears the field to take A's draft back) waits for the field's schema as
// * the chat goes to B, whose list is not up yet (`Chat.setPeer` changes the ids first): it is A's, and reads nothing
// * of B's into the field - which holds nothing of A's then, to save for A either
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
  // * back in A before B opened, and left again
  go(A);
  go(C);
  expect(saves()).toEqual([]);
});

// * a jump within the chat replaces its list, which cuts a restore short too (the composer's waits are the list's): the
// * field is still the chat's, and a reply chosen alone then is saved for it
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

// * an editor of another schema put in the field's place (the composer collapsing after an edit) writes nothing in it:
// * the field is held as it was while its draft comes back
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

// * written in that editor and saved, the field is the user's: emptied again, it is saved so, the draft on its way or not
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

// * what is written in that editor is the user's, as in any: a block that sends nothing alone (an empty table) too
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

// * back before the next chat's opening: the field still holds the chat's own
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

// * a chat's scheduled messages are of its ids, and keep no drafts: what is written there is saved for no chat, also when
// * the chat comes back and is left again before its opening clears the field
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

// * a chat with no drafts takes its draft back as others do, after a microtask: an edit put away there (`clearHelper`)
// * has gone by the time the field's input is handled, which looks for a link's preview in it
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

// * as before: once a chat is open, the field is its own
test('the field of a chat opened is saved for it', async() => {
  const {editor, open, type, saves, go} = setup();
  await open(A);
  await open(B);
  expect(editor.getRichValue().value).toBe(B_DRAFT);
  type('Typed in B');
  go(C);
  expect(saves()).toEqual(['1:Typed in B']);
});

// * as before: a chat with no draft has its field back as soon as the drafts say so, and a reply chosen alone is saved
test('a reply chosen in a chat with no draft is saved for it', async() => {
  const {host, open, saves} = setup();
  await open(A);
  host.replyToMsgId = 10;
  host.saveDraft();
  expect(saves()).toEqual(['0:']);
  expect(host.managers.appDraftsManager.syncDraft.mock.calls[0][0].localDraft).toMatchObject({reply_to: {reply_to_msg_id: 10}});
});
