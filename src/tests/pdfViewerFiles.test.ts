const mocks = vi.hoisted(() => ({
  downloadMedia: vi.fn(),
  forgetDownload: vi.fn(),
  recheckMessages: vi.fn()
}));

vi.mock('@lib/accounts/bindManagersToAccount', () => ({
  bindManagersToSession: () => ({
    appMessagesManager: {recheckMessages: mocks.recheckMessages}
  })
}));

vi.mock('@lib/appDownloadManager', () => ({
  default: {
    downloadMedia: mocks.downloadMedia,
    forgetDownload: mocks.forgetDownload
  }
}));

import {PDF_KEPT_BYTES, PDF_KEPT_FOR, addPdfFileMessage, forgetPdfFilesOfAccount, readPdfFile} from '@components/pdfViewer/files';
import rootScope from '@lib/rootScope';
import deferredPromise from '@helpers/cancellablePromise';
import type {MyDocument} from '@appManagers/appDocsManager';
import type {AnyDialog} from '@lib/storages/dialogs';

let lastId = 0;
const makeDocument = () => ({_: 'document', id: 'pdf-files-' + ++lastId}) as unknown as MyDocument;
const message = {peerId: 1 as PeerId, mid: 10};
const bytes = new Blob(['%PDF-1.7']);

// * the download the next ask of the file gets
function nextDownload() {
  const download = deferredPromise<Blob>();
  mocks.downloadMedia.mockReturnValueOnce(download);
  return download;
}

// * a file pressed, downloaded and open in a page, in sight
async function openFile() {
  const doc = makeDocument();
  const download = nextDownload();
  const file = readPdfFile(doc, message);
  file.load(1);
  download.resolve(bytes);
  await vi.advanceTimersByTimeAsync(0);
  const close = vi.fn();
  file.setPage('shown', close);
  return {doc, file, close};
}

describe('PDF files read in the app', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('keeps the bytes downloaded, in place of the download manager, while its page is in sight', async() => {
    const doc = makeDocument();
    const download = nextDownload();
    const file = readPdfFile(doc, message);
    expect(file.load(5)).toBe(download);
    expect(mocks.downloadMedia).toHaveBeenCalledWith({media: doc, queueId: 5});
    download.resolve(bytes);
    await vi.advanceTimersByTimeAsync(0);
    expect(mocks.forgetDownload).toHaveBeenCalledWith({media: doc});
    expect(file.kept()).toBe(bytes);

    file.setPage('shown', vi.fn());
    await vi.advanceTimersByTimeAsync(PDF_KEPT_FOR * 2);
    expect(file.kept()).toBe(bytes);
    // * loaded again (a move into a PiP window): nothing is downloaded
    await expect(file.load()).resolves.toBe(bytes);
    expect(mocks.downloadMedia).toHaveBeenCalledTimes(1);
  });

  it('lets go of them a while after its page goes out of sight, and reads them again once it is back', async() => {
    const {doc, file} = await openFile();
    file.setPage('hidden', vi.fn());
    await vi.advanceTimersByTimeAsync(PDF_KEPT_FOR - 1000);
    file.setPage('shown', vi.fn()); // * back in time: kept
    await vi.advanceTimersByTimeAsync(PDF_KEPT_FOR);
    expect(file.kept()).toBe(bytes);

    file.setPage('hidden', vi.fn());
    await vi.advanceTimersByTimeAsync(PDF_KEPT_FOR);
    expect(file.kept()).toBeUndefined();

    file.setPage('shown', vi.fn());
    const again = nextDownload();
    expect(file.load()).toBe(again);
    expect(mocks.downloadMedia).toHaveBeenLastCalledWith({media: doc, queueId: undefined});
    again.resolve(bytes);
    await vi.advanceTimersByTimeAsync(0);
    expect(file.kept()).toBe(bytes);
  });

  it('lets go of them a while after its page closes, unless it is pressed again before', async() => {
    const {doc, file} = await openFile();
    file.setPage('closed', vi.fn());
    await vi.advanceTimersByTimeAsync(PDF_KEPT_FOR / 2);
    expect(file.kept()).toBe(bytes);

    // * pressed again: the bytes kept open it, nothing is downloaded
    const pressed = readPdfFile(doc, message);
    await expect(pressed.load()).resolves.toBe(bytes);
    expect(mocks.downloadMedia).toHaveBeenCalledTimes(1);
    // * (and not opened after all — asked for before the reader moved on: still let go of in a while)
    await vi.advanceTimersByTimeAsync(PDF_KEPT_FOR);
    expect(pressed.kept()).toBeUndefined();

    // * pressed after that: downloaded again
    const again = nextDownload();
    expect(readPdfFile(doc, message).load()).toBe(again);
  });

  it('keeps the bytes of the files out of sight within the budget, letting go of the one unseen the longest first', async() => {
    const large = (size: number) => ({size}) as Blob;
    const open = async(blob: Blob) => {
      const download = nextDownload();
      const file = readPdfFile(makeDocument(), message);
      file.load();
      download.resolve(blob);
      await vi.advanceTimersByTimeAsync(1000);
      file.setPage('shown', vi.fn());
      return file;
    };
    const share = PDF_KEPT_BYTES / 2 + 1; // * (two of them: past the budget)
    const first = await open(large(share));
    const shown = await open(large(PDF_KEPT_BYTES)); // * (in sight: not counted)
    const second = await open(large(share));
    first.setPage('hidden', vi.fn());
    await vi.advanceTimersByTimeAsync(1000);
    second.setPage('hidden', vi.fn());
    expect(first.kept()).toBeUndefined();
    expect(second.kept()).toBeDefined();
    expect(shown.kept()).toBeDefined();

    // * one put away past the budget on its own stays, for its while
    shown.setPage('closed', vi.fn());
    expect(shown.kept()).toBeDefined();
    expect(second.kept()).toBeUndefined();
  });

  it('still goes with its message when the budget took its bytes while its page was on its way', async() => {
    const pressed = async(mid: number) => {
      const download = nextDownload();
      const file = readPdfFile(makeDocument(), {peerId: 3 as PeerId, mid});
      file.load();
      download.resolve({size: PDF_KEPT_BYTES / 2 + 1} as Blob);
      await vi.advanceTimersByTimeAsync(1000);
      return file;
    };
    const first = await pressed(30);
    await pressed(31);
    expect(first.kept()).toBeUndefined();
    rootScope.dispatchEventSingle('history_delete', {peerId: 3 as PeerId, msgs: new Set([30])});
    expect(first.isGone()).toBe(true);
  });

  it('keeps them for a page that opens behind the one shown only for a while', async() => {
    const doc = makeDocument();
    const download = nextDownload();
    const file = readPdfFile(doc, message);
    file.load();
    download.resolve(bytes);
    await vi.advanceTimersByTimeAsync(0);
    file.setPage('hidden', vi.fn());
    await vi.advanceTimersByTimeAsync(PDF_KEPT_FOR);
    expect(file.kept()).toBeUndefined();
  });

  it('closes its page and lets go of the bytes at once when its message is deleted', async() => {
    const {file, close} = await openFile();
    rootScope.dispatchEventSingle('history_delete', {peerId: message.peerId, msgs: new Set([message.mid + 1])});
    expect(close).not.toHaveBeenCalled();
    expect(file.kept()).toBe(bytes);

    rootScope.dispatchEventSingle('history_delete', {peerId: message.peerId, msgs: new Set([message.mid])});
    expect(close).toHaveBeenCalledTimes(1);
    expect(file.kept()).toBeUndefined();
    expect(file.isGone()).toBe(true);
    // * the page closing after that keeps nothing for later
    file.setPage('closed', close);
    await vi.advanceTimersByTimeAsync(PDF_KEPT_FOR);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('opens nothing of a message deleted while its file downloads', async() => {
    const doc = makeDocument();
    const download = nextDownload();
    const file = readPdfFile(doc, message);
    file.load();
    rootScope.dispatchEventSingle('ephemeral_history_delete', {peerId: message.peerId, msgs: new Set([message.mid])});
    download.resolve(bytes);
    await vi.advanceTimersByTimeAsync(0);
    expect(file.isGone()).toBe(true);
    expect(file.kept()).toBeUndefined();
  });

  it('stays while another message it was opened from is there', async() => {
    const {doc, file, close} = await openFile();
    const other = {peerId: 2 as PeerId, mid: 20};
    addPdfFileMessage(doc, other); // * brought forward from another message
    rootScope.dispatchEventSingle('history_delete', {peerId: message.peerId, msgs: new Set([message.mid])});
    expect(close).not.toHaveBeenCalled();
    expect(file.kept()).toBe(bytes);

    rootScope.dispatchEventSingle('history_delete', {peerId: other.peerId, msgs: new Set([other.mid])});
    expect(close).toHaveBeenCalledTimes(1);
    expect(file.kept()).toBeUndefined();
  });

  it('goes with its scheduled message cancelled, which a message of the history of the same id is not', async() => {
    const doc = makeDocument();
    const download = nextDownload();
    const scheduled = {...message, pFlags: {is_scheduled: true as const}};
    const file = readPdfFile(doc, scheduled);
    file.load();
    download.resolve(bytes);
    await vi.advanceTimersByTimeAsync(0);
    const close = vi.fn();
    file.setPage('shown', close);

    rootScope.dispatchEventSingle('history_delete', {peerId: message.peerId, msgs: new Set([message.mid])});
    rootScope.dispatchEventSingle('dialog_flush', {peerId: message.peerId, dialog: undefined});
    expect(close).not.toHaveBeenCalled();
    rootScope.dispatchEventSingle('scheduled_delete', {peerId: message.peerId, mids: [message.mid]});
    expect(close).toHaveBeenCalledTimes(1);
    expect(file.kept()).toBeUndefined();
  });

  it('asks for the messages of a channel whose history loaded anew, and goes from those not there or holding another file', async() => {
    const channel = {peerId: -100 as PeerId, mid: 1};
    const opened = (message: {peerId: PeerId, mid: number, pFlags?: {is_scheduled?: true}}) => {
      const doc = makeDocument();
      const file = readPdfFile(doc, message);
      const close = vi.fn();
      file.setPage('hidden', close);
      return {doc, file, close};
    };
    const stays = opened(channel);
    const goes = opened({...channel, mid: 2});
    const scheduled = opened({...channel, mid: 2, pFlags: {is_scheduled: true}});
    const replaced = opened({...channel, mid: 3});
    const unanswered = opened({...channel, mid: 4});
    const asMessage = (mid: number, document: MyDocument) => ({_: 'message', mid, media: {_: 'messageMediaDocument', document}});
    mocks.recheckMessages.mockResolvedValueOnce({
      messages: [asMessage(1, stays.doc), {_: 'messageEmpty', mid: 2}, asMessage(3, makeDocument()), {_: 'messageEmpty', mid: 4}],
      gone: [2] // * (4's request failed)
    });
    rootScope.dispatchEventSingle('history_reload', channel.peerId);
    expect(mocks.recheckMessages).toHaveBeenCalledWith(channel.peerId, [1, 2, 3, 4]);
    // * a file opened from one of them while the answer is on its way (another one in its place) is not judged by it
    const reopened = opened({...channel, mid: 3});
    await vi.advanceTimersByTimeAsync(0);
    expect(goes.close).toHaveBeenCalled();
    expect(goes.file.isGone()).toBe(true);
    expect(replaced.close).toHaveBeenCalled();
    expect(reopened.close).not.toHaveBeenCalled();
    expect(stays.close).not.toHaveBeenCalled();
    expect(scheduled.close).not.toHaveBeenCalled();
    expect(unanswered.close).not.toHaveBeenCalled();
  });

  it('goes from a message edited to hold another file in its place, not from one whose caption is edited', async() => {
    const {doc, file, close} = await openFile();
    const edited = (media: unknown) => ({_: 'message', mid: message.mid, peerId: message.peerId, pFlags: {}, media}) as any;
    const editEvent = (media: unknown) => ({storageKey: `${message.peerId}_history` as any, peerId: message.peerId, mid: message.mid, message: edited(media)});
    rootScope.dispatchEventSingle('message_edit', editEvent({_: 'messageMediaDocument', document: doc}));
    // * (in a web page of its own now)
    rootScope.dispatchEventSingle('message_edit', editEvent({_: 'messageMediaWebPage', webpage: {_: 'webPage', document: doc}}));
    expect(close).not.toHaveBeenCalled();

    rootScope.dispatchEventSingle('message_edit', editEvent({_: 'messageMediaDocument', document: makeDocument()}));
    expect(close).toHaveBeenCalled();
    expect(file.kept()).toBeUndefined();

    // * an ephemeral message's edit the same way
    const ephemeral = await openFile();
    rootScope.dispatchEventSingle('ephemeral_history_edit', editEvent({_: 'messageMediaDocument', document: makeDocument()}));
    expect(ephemeral.close).toHaveBeenCalled();
  });

  it('goes with its welcome message deleted, which a message of the history of the same id is not', async() => {
    const doc = makeDocument();
    const download = nextDownload();
    const file = readPdfFile(doc, {...message, pFlags: {welcome_template: true}});
    file.load();
    download.resolve(bytes);
    await vi.advanceTimersByTimeAsync(0);
    const close = vi.fn();
    file.setPage('shown', close);
    rootScope.dispatchEventSingle('history_delete', {peerId: message.peerId, msgs: new Set([message.mid])});
    rootScope.dispatchEventSingle('scheduled_delete', {peerId: message.peerId, mids: [message.mid]});
    expect(close).not.toHaveBeenCalled();
    rootScope.dispatchEventSingle('welcome_messages_delete', {peerId: message.peerId, mids: [message.mid]});
    expect(close).toHaveBeenCalled();
  });

  it('goes with the account it was opened in', async() => {
    const {file, close} = await openFile();
    forgetPdfFilesOfAccount();
    expect(close).toHaveBeenCalled();
    expect(file.isGone()).toBe(true);
    expect(file.kept()).toBeUndefined();
  });

  it('goes with the account a press made while the switch went on was of, once the next one is in', async() => {
    forgetPdfFilesOfAccount(); // * (the switch has begun)
    const {file, close} = await openFile();
    const tab = vi.fn();
    file.keepTab(tab);
    rootScope.dispatchEventSingle('account_switched', {from: 1, to: 2});
    expect(close).toHaveBeenCalled();
    expect(tab).toHaveBeenCalledTimes(1);
    expect(file.isGone()).toBe(true);
  });

  it('closes the tabs of their own it is open in with its page, at its message deleted', async() => {
    const {file, close} = await openFile();
    const tab = vi.fn(), other = vi.fn();
    file.keepTab(tab);
    file.keepTab(other);
    rootScope.dispatchEventSingle('history_delete', {peerId: message.peerId, msgs: new Set([message.mid])});
    expect(close).toHaveBeenCalledTimes(1);
    expect(tab).toHaveBeenCalledTimes(1);
    expect(other).toHaveBeenCalledTimes(1);
    // * one asked for after that is closed at once
    const late = vi.fn();
    file.keepTab(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('follows its message for a tab of its own after its page closed and its bytes went, till the tab is gone', async() => {
    const {doc, file} = await openFile();
    const tab = vi.fn();
    const forget = file.keepTab(tab);
    file.setPage('closed', vi.fn());
    await vi.advanceTimersByTimeAsync(PDF_KEPT_FOR);
    expect(file.kept()).toBeUndefined();
    forgetPdfFilesOfAccount();
    expect(tab).toHaveBeenCalledTimes(1);

    // * a tab closed by the reader: the file is followed no more
    const again = readPdfFile(doc, message);
    const closedTab = vi.fn();
    again.keepTab(closedTab)();
    forget();
    rootScope.dispatchEventSingle('history_delete', {peerId: message.peerId, msgs: new Set([message.mid])});
    expect(closedTab).not.toHaveBeenCalled();
  });

  it('follows its message for a page on its way when a tab of its own closes before the download is over', async() => {
    const doc = makeDocument();
    const download = nextDownload();
    const file = readPdfFile(doc, message);
    file.load(1); // * (pressed: its page opens once this is over)
    file.keepTab(vi.fn())(); // * a tab of its own, opened and closed meanwhile
    rootScope.dispatchEventSingle('history_delete', {peerId: message.peerId, msgs: new Set([message.mid])});
    expect(file.isGone()).toBe(true);
    download.resolve(bytes);
    await vi.advanceTimersByTimeAsync(0);
    expect(file.kept()).toBeUndefined();
  });

  it('goes with its history cleared, and with its chat', async() => {
    const cleared = await openFile();
    rootScope.dispatchEventSingle('dialog_flush', {peerId: message.peerId, dialog: undefined});
    expect(cleared.close).toHaveBeenCalled();
    expect(cleared.file.kept()).toBeUndefined();

    const left = await openFile();
    // * a dialog dropped is not the chat gone (one that came back with no messages, a group moved to a supergroup)
    rootScope.dispatchEventSingle('dialog_drop', {_: 'dialog', peerId: message.peerId} as unknown as AnyDialog);
    expect(left.close).not.toHaveBeenCalled();
    rootScope.dispatchEventSingle('peer_deleted', message.peerId);
    expect(left.close).toHaveBeenCalled();
    expect(left.file.kept()).toBeUndefined();
  });
});
