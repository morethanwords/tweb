// @vitest-environment ./src/tests/domEnv.ts
import '@/tests/mocks/chatInputIntegrationUi';
import '@helpers/peerIdPolyfill';
import ChatInput from '@components/chat/input';
import {ChatType} from '@components/chat/chatType';
import {mountChatInputEditor} from '@/tests/helpers/chatInputEditor';
import createChatInputEditor from '@components/chat/inputEditor';
import reloadChatInputEditor from '@components/chat/inputEditor/reload';
import deferredPromise from '@helpers/cancellablePromise';
import pause from '@helpers/schedulers/pause';
import type {DraftMessage, InputReplyTo, MessageEntity} from '@layer';

vi.mock('@lib/appImManager', () => ({AppImManager: class {}, APP_TABS: {}, default: {}}));
const frames = vi.hoisted(() => [] as Array<() => void>);
vi.mock('@helpers/schedulers', async(original) => ({
  ...await original<typeof import('@helpers/schedulers')>(),
  fastRaf: (callback: () => void) => frames.push(callback)
}));
const toastNew = vi.hoisted(() => vi.fn());
vi.mock('@components/toast', () => ({toast: toastNew, toastNew}));

const richDraft = (value: string): DraftMessage.draftMessage => ({
  _: 'draftMessage', date: 0, pFlags: {no_webpage: true}, message: '',
  rich_message: {_: 'richMessage', pFlags: {}, photos: [], documents: [], blocks: [
    {_: 'pageBlockHeading2', text: {_: 'textPlain', text: value}}
  ]}
});

const unsupportedDraft = (): DraftMessage.draftMessage => ({
  _: 'draftMessage', date: 0, pFlags: {no_webpage: true}, message: '',
  rich_message: {_: 'richMessage', pFlags: {}, photos: [], documents: [], blocks: [
    {_: 'pageBlockTitle', text: {_: 'textPlain', text: 'Not editable here'}}
  ]}
});

let mounted: ReturnType<typeof mountChatInputEditor>;
afterEach(() => {mounted?.editor.destroy(); mounted?.input.remove(); frames.length = 0;});

function setup({canWriteRich = true} = {}) {
  mounted = mountChatInputEditor();
  const {editor, input} = mounted;
  let effect: string | undefined;
  const saves: ReturnType<typeof deferredPromise<boolean>>[] = [];
  const syncDraft = vi.fn((_args: {localDraft?: DraftMessage.draftMessage}) => {
    const save = deferredPromise<boolean>();
    saves.push(save);
    return save;
  });
  const host = Object.assign(Object.create(ChatInput.prototype), {
    chat: {type: ChatType.Chat, peerId: 42, threadId: undefined},
    fieldOwner: {peerId: 42, threadId: undefined, monoforumThreadId: undefined},
    messageInput: input,
    richMessageInput: {
      editor,
      canWriteRich,
      prepareForRichMessage() {},
      field: {input, syncFromInput() {}, setValueSilently: (value: string | Node) => host.richMessageInput.editor.setContent(value)}
    },
    inputValueGeneration: 0,
    appliedInputDraft: {value: undefined},
    draftSaveRevision: 0,
    managers: {appDraftsManager: {syncDraft, getDraft: async(): Promise<undefined> => undefined}},
    getMiddleware: () => () => true,
    effect: () => effect,
    setEffect: (value?: string) => effect = value,
    clearHelper: vi.fn(),
    saveDraftDebounced: {pending: false, isDebounced() {return this.pending;}, clearTimeout() {this.pending = false;}},
    clearInput: vi.fn(async(_restore: boolean, _emit: boolean, value: string | {text: string, entities?: MessageEntity[]} = '') => {
      ++host.inputValueGeneration;
      host.appliedInputDraft = undefined;
      if(typeof value === 'string') host.richMessageInput.editor.setTextWithEntities(value);
      else host.richMessageInput.editor.setTextWithEntities(value.text, value.entities);
    }),
    onMessageInput: vi.fn((_event?: Event, suppressDraftSync?: boolean) => {
      if(!suppressDraftSync && !host.processingDraftMessage) host.saveDraft();
    })
  });
  const flush = () => {while(frames.length) frames.shift()!();};
  const fromElsewhere = (draft: DraftMessage.draftMessage) => host.setDraft(draft, true);
  const apply = async(value: string) => {
    const result = await fromElsewhere(richDraft(value));
    flush();
    return result;
  };
  const confirmSaves = async() => {
    saves.splice(0).forEach((save) => save.resolve(true));
    await pause(0);
  };
  return {host, editor, syncDraft, apply, flush, fromElsewhere, confirmSaves, saves};
}

test('does not re-save a received rich draft during hydration or chat leave', async() => {
  const {host, editor, apply, syncDraft} = setup();
  expect(await apply('Remote')).toBe(true);
  host.saveDraft();
  expect(editor.getRichValue().value).toBe('Remote');
  expect(syncDraft).not.toHaveBeenCalled();
});

test('applies subsequent remote revisions to an untouched nonempty composer', async() => {
  const {host, editor, apply, syncDraft} = setup();
  await apply('First');
  expect(await apply('Second')).toBe(true);
  expect(editor.getRichValue().value).toBe('Second');
  host.saveDraft();
  expect(syncDraft).not.toHaveBeenCalled();
});

test('keeps local changes ahead of a remote update and sends them once', async() => {
  const {host, editor, apply, syncDraft} = setup();
  await apply('Remote');
  editor.setTextWithEntities('My edit');
  expect(await apply('Other session')).toBe(false);
  host.saveDraft();
  expect(editor.getRichValue().value).toBe('My edit');
  expect(syncDraft).toHaveBeenCalledTimes(1);
  expect(syncDraft.mock.calls[0][0].localDraft!.message).toBe('My edit');
});

test('a draft keeps the space that a text of a link has before a bot\'s name', () => {
  const {host, editor, syncDraft} = setup();
  editor.setTextWithEntities(' @somebot query, edited ');
  host.saveDraft();
  expect(syncDraft.mock.calls[0][0].localDraft!.message).toBe(' @somebot query, edited');
});

test('takes a newer draft from another session over text already saved here', async() => {
  const {host, editor, flush, syncDraft, fromElsewhere, confirmSaves} = setup();
  editor.setTextWithEntities('Typed and saved');
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(1);
  await confirmSaves();
  expect(await fromElsewhere(richDraft('Newer elsewhere'))).toBe(true);
  flush();
  expect(editor.getRichValue().value).toBe('Newer elsewhere');
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(1);
});

test('keeps the field over a save of its own that comes back late', async() => {
  const {host, editor, syncDraft} = setup();
  editor.setTextWithEntities('First');
  host.saveDraft();
  const first = syncDraft.mock.calls[0][0].localDraft;
  editor.setTextWithEntities('Second');
  host.saveDraft();
  expect(await host.setDraft(first, true)).toBe(false);
  expect(editor.getRichValue().value).toBe('Second');
});

test('keeps the field it emptied over a save of its own that comes back late', async() => {
  const {host, editor, syncDraft} = setup();
  editor.setTextWithEntities('First');
  host.saveDraft();
  const first = syncDraft.mock.calls[0][0].localDraft;
  mounted.tiptap.chain().selectAll().deleteSelection().run();
  host.saveDraft();
  expect(syncDraft.mock.calls[1][0].localDraft).toBeUndefined();
  expect(await host.setDraft(first, true)).toBe(false);
  expect(editor.isEmpty()).toBe(true);
});

test('keeps text whose save failed over a draft from elsewhere', async() => {
  const {host, editor, saves, fromElsewhere} = setup();
  editor.setTextWithEntities('Mine, not saved');
  host.saveDraft();
  saves[0].reject({type: 'NETWORK_BAD_REQUEST'});
  await pause(0);
  expect(await fromElsewhere(richDraft('Older elsewhere'))).toBe(false);
  expect(editor.getRichValue().value).toBe('Mine, not saved');
});

test('keeps an effect chosen after the text was saved over a draft from elsewhere', async() => {
  const {host, editor, flush, fromElsewhere, confirmSaves} = setup();
  editor.setTextWithEntities('With an effect');
  host.saveDraft();
  await confirmSaves();
  host.setEffect('42');
  expect(await fromElsewhere(richDraft('Elsewhere'))).toBe(false);
  flush();
  expect(editor.getRichValue().value).toBe('With an effect');
  expect(host.effect()).toBe('42');
});

test('keeps a change whose save is on its way over a draft that came meanwhile', async() => {
  const {host, editor, fromElsewhere, confirmSaves} = setup();
  editor.setTextWithEntities('Saved');
  host.saveDraft();
  await confirmSaves();
  editor.setTextWithEntities('Changed and saved at once');
  host.saveDraft();
  expect(await fromElsewhere(richDraft('Sent before it came'))).toBe(false);
  expect(editor.getRichValue().value).toBe('Changed and saved at once');
});

test('puts no draft over messages picked to forward', async() => {
  const {host, editor, syncDraft, fromElsewhere, confirmSaves} = setup();
  editor.setTextWithEntities('A comment to them');
  host.forwarding = {[42]: [1, 2]};
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(1);
  await confirmSaves();
  expect(await fromElsewhere(richDraft('Elsewhere'))).toBe(false);
  expect(host.forwarding).toEqual({[42]: [1, 2]});
  expect(editor.getRichValue().value).toBe('A comment to them');
});

test('puts no draft over a post being suggested', async() => {
  const {host, editor, fromElsewhere, confirmSaves} = setup();
  editor.setTextWithEntities('A post to suggest');
  // Drafts carry neither a suggested post's price nor its schedule. Restoring one here would turn the suggestion into an ordinary message.
  host.suggestedPost = {stars: 100};
  host.saveDraft();
  await confirmSaves();
  expect(await fromElsewhere(richDraft('Elsewhere'))).toBe(false);
  expect(editor.getRichValue().value).toBe('A post to suggest');
});

test('keeps what is written while a draft from another session waits for the editor', async() => {
  const {host, editor, fromElsewhere, confirmSaves} = setup();
  editor.setTextWithEntities('Saved before');
  host.saveDraft();
  await confirmSaves();
  const ready = deferredPromise<void>();
  host.richMessageInput.richReady = ready;
  const applying = fromElsewhere(richDraft('Older elsewhere'));
  editor.setTextWithEntities('Written meanwhile');
  host.saveDraft();
  await confirmSaves();
  ready.resolve();
  expect(await applying).toBe(false);
  expect(editor.getRichValue().value).toBe('Written meanwhile');
});

test('takes a draft from elsewhere into a field a send emptied once the send\'s clear is back', async() => {
  const {host, editor, flush, fromElsewhere} = setup();
  host.ownSends = [{clears: 1, until: Date.now() + 30e3, saveRevision: host.draftSaveRevision}];
  host.appliedInputDraft = undefined;
  expect(host.takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(true);
  expect(await fromElsewhere(richDraft('Elsewhere'))).toBe(true);
  flush();
  expect(editor.getRichValue().value).toBe('Elsewhere');
});

test('keeps text whose save ends while a draft that came during it waits for the editor', async() => {
  const {host, editor, confirmSaves, fromElsewhere} = setup();
  editor.setTextWithEntities('Mine');
  host.saveDraft();
  const ready = deferredPromise<void>();
  host.richMessageInput.richReady = ready;
  const applying = fromElsewhere(richDraft('Older elsewhere'));
  await confirmSaves();
  ready.resolve();
  expect(await applying).toBe(false);
  expect(editor.getRichValue().value).toBe('Mine');
});

test('saves the erasing of a message begun after a send whose clear comes back late', () => {
  const {host, editor, syncDraft} = setup();
  host.ownSends = [{clears: 1, until: Date.now() + 30e3, saveRevision: host.draftSaveRevision}];
  host.appliedInputDraft = undefined;
  editor.setTextWithEntities('Next message');
  host.saveDraft();
  editor.setTextWithEntities('');
  expect(host.takeOwnDraftUpdate(42, undefined, undefined, false, true)).toBe(true);
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(2);
  expect(syncDraft.mock.calls[1][0].localDraft).toBeUndefined();
});

test('takes a draft from elsewhere after a restore whose rich draft it could not load', async() => {
  const {host, editor, flush, fromElsewhere} = setup();
  host.appliedInputDraft = undefined;
  host.managers.appDraftsManager.getDraft = async() => unsupportedDraft();
  expect(await host.setDraft(undefined, false)).toBe(false);
  expect(await fromElsewhere(richDraft('Can be shown'))).toBe(true);
  flush();
  expect(editor.getRichValue().value).toBe('Can be shown');
});

test('takes a plain draft from elsewhere after a restore whose rich draft it may not write', async() => {
  const {host, editor, flush, fromElsewhere} = setup({canWriteRich: false});
  host.appliedInputDraft = undefined;
  host.managers.appDraftsManager.getDraft = async() => richDraft('Rich');
  expect(await host.setDraft(undefined, false)).toBe(false);
  expect(await fromElsewhere({_: 'draftMessage', date: 0, pFlags: {}, message: 'Plain'})).toBe(true);
  flush();
  expect(editor.getRichValue().value).toBe('Plain');
});

test('fills a field restored empty with a draft from elsewhere', async() => {
  const {host, editor, flush, fromElsewhere} = setup();
  host.appliedInputDraft = undefined;
  expect(await fromElsewhere(richDraft('Before the restore'))).toBe(false);
  await host.setDraft(undefined, false);
  expect(await fromElsewhere(richDraft('Elsewhere'))).toBe(true);
  flush();
  expect(editor.getRichValue().value).toBe('Elsewhere');
});

test('puts no draft over a message being edited', async() => {
  const {host, editor, apply} = setup();
  editor.setTextWithEntities('The message as edited');
  host.editMsgId = 5;
  expect(await apply('Draft elsewhere')).toBe(false);
  expect(editor.getRichValue().value).toBe('The message as edited');
});

test.each(['reply', 'effect'] as const)('saves a locally changed %s even when text is unchanged', async(kind) => {
  const {host, apply, syncDraft} = setup();
  await apply('Remote');
  if(kind === 'reply') host.replyToMsgId = 9;
  else host.setEffect('42');
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(1);
  const draft = syncDraft.mock.calls[0][0].localDraft!;
  if(kind === 'reply') expect((draft.reply_to as InputReplyTo.inputReplyToMessage).reply_to_msg_id).toBe(9);
  else expect(draft.effect).toBe('42');
});

test('resaves undo to the former received content after a local draft was published', async() => {
  const {host, editor, apply, syncDraft} = setup();
  await apply('Remote');
  editor.setTextWithEntities('My edit');
  host.saveDraft();
  editor.setRichMessage(richDraft('Remote').rich_message!);
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(2);
});

test('clears an untouched received draft without restoring or echoing it', async() => {
  const {host, editor, apply, syncDraft} = setup();
  await apply('Remote');
  await host.setDraft(undefined, true);
  expect(host.clearInput).toHaveBeenCalledWith(false, false);
  expect(host.onMessageInput).toHaveBeenCalledWith(undefined, true);
  expect(editor.isEmpty()).toBe(true);
  host.saveDraft();
  expect(syncDraft).not.toHaveBeenCalled();
});

test('leaves no save pending once a received draft is in', async() => {
  const {host, apply} = setup();
  host.saveDraftDebounced.pending = true;
  await apply('Remote');
  expect(host.saveDraftDebounced.isDebounced()).toBe(false);
});

test('counts the reply of a received draft as received, though it is set once its message is read', async() => {
  const {host, flush, syncDraft} = setup();
  host.initMessageReply = async({replyToMsgId}: {replyToMsgId: number}) => {
    await new Promise((resolve) => setTimeout(resolve));
    host.replyToMsgId = replyToMsgId;
  };
  const draft = richDraft('Remote');
  draft.reply_to = {_: 'inputReplyToMessage', reply_to_msg_id: 9} as DraftMessage.draftMessage['reply_to'];
  expect(await host.setDraft(draft, true)).toBe(true);
  flush();
  await new Promise((resolve) => setTimeout(resolve));
  host.saveDraft();
  expect(syncDraft).not.toHaveBeenCalled();
});

test('saves an effect chosen while the reply of a received draft is read', async() => {
  const {host, flush, syncDraft} = setup();
  const read = deferredPromise<void>();
  host.initMessageReply = async({replyToMsgId}: {replyToMsgId: number}) => {
    await read;
    host.replyToMsgId = replyToMsgId;
  };
  const draft = richDraft('Remote');
  draft.reply_to = {_: 'inputReplyToMessage', reply_to_msg_id: 9} as DraftMessage.draftMessage['reply_to'];
  await host.setDraft(draft, true);
  flush();
  host.setEffect('42');
  read.resolve();
  await new Promise((resolve) => setTimeout(resolve));
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(1);
  expect(syncDraft.mock.calls[0][0].localDraft!.effect).toBe('42');
});

test('counts the page of a received draft\'s link as received, though it comes after the text', async() => {
  const {host, editor, flush, fromElsewhere, syncDraft} = setup();
  const url = 'https://telegram.org/';
  const entities: MessageEntity[] = [{_: 'messageEntityUrl', offset: 0, length: url.length}];
  const page = deferredPromise<any>();
  host.chat.canSend = async() => true;
  host.managers.appWebPagesManager = {getWebPage: () => page};
  host.setTopInfo = host.setCurrentHover = vi.fn();
  host.onMessageInput = () => host.processWebPage(host.processingDraftMessage ? url : '', entities);
  await fromElsewhere({_: 'draftMessage', date: 0, pFlags: {}, message: url, entities});
  flush();
  page.resolve({_: 'webPage', id: '1', pFlags: {}, url});
  await pause(0);
  expect(host.willSendWebPage).toMatchObject({url});
  host.saveDraft();
  expect(syncDraft).not.toHaveBeenCalled();

  // sent or erased on another device
  await host.setDraft(undefined, true);
  expect(editor.isEmpty()).toBe(true);
});

test('a clear that comes while the reply of a received draft is read leaves no text behind', async() => {
  const {host, editor, flush} = setup();
  const asked = deferredPromise<void>(), read = deferredPromise<void>();
  host.initMessageReply = async({replyToMsgId}: {replyToMsgId: number}) => {
    asked.resolve();
    await read;
    host.replyToMsgId = replyToMsgId;
  };
  const draft = richDraft('Remote');
  draft.reply_to = {_: 'inputReplyToMessage', reply_to_msg_id: 9} as DraftMessage.draftMessage['reply_to'];
  const applying = host.setDraft(draft, true);
  await asked;
  await host.setDraft(undefined, true);
  read.resolve();
  await applying;
  flush();
  expect(editor.isEmpty()).toBe(true);
});

test('keeps the undo history of an emptied composer when its own cleared draft comes back', async() => {
  const {host, editor, syncDraft} = setup();
  editor.setTextWithEntities('Typed and saved');
  host.saveDraft();
  mounted.tiptap.chain().selectAll().deleteSelection().run();
  expect(editor.isEmpty()).toBe(true);
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(2);
  expect(syncDraft.mock.calls[1][0].localDraft).toBeUndefined();
  expect(await host.setDraft(undefined, true)).toBe(true);
  expect(host.clearInput).not.toHaveBeenCalled();
  expect(editor.undo()).toBe(true);
  expect(editor.getRichValue().value).toBe('Typed and saved');
});

test('a cleared draft still takes a reply off an otherwise empty composer', async() => {
  const {host} = setup();
  host.replyToMsgId = 9;
  host.getReplyTo = () => ({replyToMsgId: 9});
  host.appliedInputDraft = {value: host.getCurrentInputAsDraft()};
  await host.setDraft(undefined, true);
  expect(host.clearInput).toHaveBeenCalledWith(false, false);
  expect(host.clearHelper).toHaveBeenCalled();
});

test('treats a programmatic local replacement as a new draft', async() => {
  const {host, apply, flush, syncDraft} = setup();
  await apply('Remote');
  host.setInputValue('Local replacement', false, false);
  flush();
  expect(syncDraft).toHaveBeenCalledTimes(1);
  expect(syncDraft.mock.calls[0][0].localDraft!.message).toBe('Local replacement');
});

test('does not mark typing before a deferred hydration frame as received content', () => {
  const {host, editor, flush, syncDraft} = setup();
  const draft = richDraft('Remote');
  host.setInputValue('', true, false, draft, draft.rich_message);
  editor.setTextWithEntities('Typed before frame');
  flush();
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(1);
  expect(syncDraft.mock.calls[0][0].localDraft!.message).toBe('Typed before frame');
});

test('saves what is typed over a rich draft the composer could not load', async() => {
  const {host, editor, syncDraft} = setup();
  expect(await host.setDraft(unsupportedDraft(), true)).toBe(false);
  expect(toastNew).toHaveBeenCalled();

  host.saveDraft();
  expect(syncDraft).not.toHaveBeenCalled();

  editor.setTextWithEntities('My own text');
  host.acceptUserEditOverUnsupportedRichMessageDraft();
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(1);
  expect(syncDraft.mock.calls[0][0].localDraft!.message).toBe('My own text');
});

test('keeps a rich draft out of a field that may not write rich text', async() => {
  const {host, editor, syncDraft} = setup({canWriteRich: false});
  toastNew.mockClear();
  expect(await host.setDraft(richDraft('Remote'), true)).toBe(false);
  expect(editor.getRichValue().value).toBe('');
  expect(toastNew).not.toHaveBeenCalled();

  host.saveDraft();
  expect(syncDraft).not.toHaveBeenCalled();

  editor.setTextWithEntities('My own text');
  host.acceptUserEditOverUnsupportedRichMessageDraft();
  host.saveDraft();
  expect(syncDraft).toHaveBeenCalledTimes(1);
  expect(syncDraft.mock.calls[0][0].localDraft!.message).toBe('My own text');
});

function setupSaved(threadId: number) {
  const composer = setup();
  const {host} = composer;
  Object.assign(host.chat, {type: ChatType.Saved, threadId});
  host.fieldOwner = {peerId: 42, threadId, monoforumThreadId: undefined};
  return composer;
}

test('saves what is written in My Notes as it is left', () => {
  const {host, editor, syncDraft} = setupSaved(42);
  editor.setTextWithEntities('A note');
  host.onPeerChanging(host.chat);
  expect(syncDraft).toHaveBeenCalledTimes(1);
  expect(syncDraft.mock.calls[0][0].localDraft!.message).toBe('A note');
});

test('brings the draft back into My Notes', async() => {
  const {host, editor, flush} = setupSaved(42);
  host.managers.appDraftsManager.getDraft = async() => richDraft('From the phone');
  expect(await host.setDraft(undefined, false)).toBe(true);
  flush();
  expect(editor.getRichValue().value).toBe('From the phone');
});

test('a reply in the draft of My Notes names no thread: Saved Messages has none', () => {
  const {host, syncDraft} = setupSaved(42);
  host.replyToMsgId = 10;
  host.saveDraft();
  const replyTo = syncDraft.mock.calls[0][0].localDraft!.reply_to as InputReplyTo.inputReplyToMessage;
  expect(replyTo.reply_to_msg_id).toBe(10);
  expect(replyTo.top_msg_id).toBeUndefined();
});

test('another chat within Saved Messages neither saves nor takes a draft', async() => {
  const {host, editor, syncDraft} = setupSaved(7);
  host.managers.appDraftsManager.getDraft = async() => richDraft('Of Saved Messages');
  expect(await host.setDraft(undefined, false)).toBe(false);
  editor.setTextWithEntities('Not to be kept');
  host.onPeerChanging(host.chat);
  host.saveDraft();
  expect(syncDraft).not.toHaveBeenCalled();
});

test('restores a draft into the editor the field settles on', async() => {
  const {host, editor, syncDraft, flush} = setup();
  let settle!: () => void;
  host.richMessageInput.richReady = new Promise<void>((resolve) => settle = resolve);
  let answer!: (draft: DraftMessage.draftMessage) => void;
  host.managers.appDraftsManager.getDraft = () => new Promise((resolve) => answer = resolve);

  const restoring = host.setDraft(undefined, false);
  const replacement = reloadChatInputEditor(editor, createChatInputEditor, {});
  host.richMessageInput.editor = replacement;
  mounted.editor = replacement;
  settle();
  await Promise.resolve();
  answer(richDraft('Saved'));
  expect(await restoring).toBe(true);
  flush();

  expect(replacement.getRichValue().value).toBe('Saved');
  host.saveDraft();
  expect(syncDraft).not.toHaveBeenCalled();
});

test('hands the text being typed over to the supergroup its group became, without the reply', () => {
  const {host, editor, syncDraft} = setup();
  host.replyToMsgId = 7;
  editor.setTextWithEntities('Half a message');

  host.copyDraftTo(-99);

  expect(syncDraft).toHaveBeenCalledTimes(1);
  expect(syncDraft.mock.calls[0][0]).toMatchObject({peerId: -99, onlyOverEmpty: true});
  expect(syncDraft.mock.calls[0][0].localDraft!.message).toBe('Half a message');
  expect(syncDraft.mock.calls[0][0].localDraft!.reply_to).toBeUndefined();
});

test('leaves the draft of the supergroup alone when nothing was typed', () => {
  const {host, syncDraft} = setup();
  host.replyToMsgId = 7;

  host.copyDraftTo(-99);

  expect(syncDraft).not.toHaveBeenCalled();
});

test('a chat opened to reply or to forward into it takes its draft\'s text, not its reply', async() => {
  const draft = richDraft('Kept');
  draft.reply_to = {_: 'inputReplyToMessage', reply_to_msg_id: 9} as DraftMessage.draftMessage['reply_to'];
  for(const [chosen, keepsDraftReply] of [
    [{replyToMsgId: 5}, false],
    [{forwarding: {[42]: [1]}}, false],
    [{replyToMsgId: 5, replyIsAutomatic: true}, true],
    [{}, true]
  ] as const) {
    const {host, editor, flush, syncDraft} = setup();
    Object.assign(host, chosen);
    host.managers.appDraftsManager.getDraft = async() => draft;
    host.initMessageReply = vi.fn(async() => {});
    expect(await host.setDraft(undefined, false)).toBe(true);
    expect(editor.getRichValue().value).toBe('Kept');
    expect(host.initMessageReply).toHaveBeenCalledTimes(keepsDraftReply ? 1 : 0);
    if('replyToMsgId' in chosen && !keepsDraftReply) {
      flush();
      host.saveDraft();
      expect((syncDraft.mock.calls[0][0].localDraft!.reply_to as InputReplyTo.inputReplyToMessage).reply_to_msg_id).toBe(5);
    }
    mounted.editor.destroy();
    mounted.input.remove();
  }
});
