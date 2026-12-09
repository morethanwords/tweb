/*
 * The PDFs read in the app, by document: the bytes each one's page loads, and for how long they are kept. A file
 * downloaded to be read is kept here, not by the download manager (whose budget a large one would take whole): for its
 * page to load it again (moved into or out of a PiP window, back in sight after its frame was let go of) and for its
 * Download, which saves it at once. Once no page has shown it for a while (out of sight, or closed), its bytes go, and
 * come again from the cache if it is read again. Once the messages it was opened from are gone (deleted, by anyone or
 * by their timer, cancelled or sent from the scheduled ones, a chat's welcome message deleted, their history cleared, their
 * chat left or deleted), they go
 * at once, and its page closes, and so do the browser tabs of their own it is open in (newTab.ts). Another account in the
 * tab takes them all.
 */
import type {MyDocument} from '@appManagers/appDocsManager';
import appDownloadManager from '@lib/appDownloadManager';
import rootScope from '@lib/rootScope';
import {hotListen} from '@helpers/hotModule';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {Message} from '@layer';

// * how long the bytes of a file that no page shows are kept
export const PDF_KEPT_FOR = 5 * 60 * 1000;
// * and how many of them, of all such files together: the download manager's budget for whole downloads, which these
// * are kept out of (appDownloadManager's RESOLVED_DOWNLOAD_BYTES_LIMIT). Past it the one out of sight the longest goes
// * first; as there, the one put away last stays
export const PDF_KEPT_BYTES = 32 * 1024 * 1024;

export type PdfPageState = 'shown' | 'hidden' | 'closed';

// * a message a file was opened from: a scheduled one's id is numbered apart from the history's, and so is a welcome
// * message's (a chat's template, deleted with welcome_messages_delete)
type PdfFileMessage = {peerId?: PeerId, mid?: number, pFlags?: {is_scheduled?: true, welcome_template?: true}};
type PdfSourceKind = 'history' | 'scheduled' | 'welcome';
type PdfSource = {peerId: PeerId, mid: number, kind: PdfSourceKind};
const getSourceKind = (message: PdfFileMessage): PdfSourceKind => {
  return message.pFlags?.is_scheduled ? 'scheduled' : message.pFlags?.welcome_template ? 'welcome' : 'history';
};

type PdfFile = {
  doc: MyDocument,
  // * the messages it was opened from (pressed in, its page open or not): it goes once none of them is left
  sources: PdfSource[],
  blob?: Blob,
  // * the page it is open in: whether that is in sight, and what closes it
  page?: {shown: boolean, close: () => void},
  // * the browser tabs of their own it is open in (newTab.ts), by what closes each: they hold the file themselves, and
  // * close with its page's reasons
  tabs?: Set<() => void>,
  // * the release of its bytes on its way: none while its page is in sight, or while a press of it downloads it
  timeout?: number,
  // * how many loads of its bytes are on their way: a page or a tab waits for each, so it is held meanwhile
  loading?: number,
  // * since when no page has shown it (the release's start)
  unseenSince?: number,
  // * its messages gone: nothing more of it is opened or kept
  gone?: boolean
};

// * while a page shows it, a press of it downloads it, or its bytes are kept
const files: Map<DocId, PdfFile> = new Map();

// * the file kept again (one let go of while a page or a tab of it was on its way)
const keep = (file: PdfFile) => {
  if(!files.has(file.doc.id)) files.set(file.doc.id, file);
};

// * the file let go of once nothing holds it: no page, no tab of its own, no load on its way, no bytes kept or on their
// * way to be let go of
const dropIfUnheld = (file: PdfFile) => {
  if(
    !file.page &&
    !file.tabs?.size &&
    !file.loading &&
    !file.blob &&
    file.timeout === undefined &&
    files.get(file.doc.id) === file
  ) {
    files.delete(file.doc.id);
  }
};

// * its bytes let go of, and the file with them when no page or tab holds it
const release = (file: PdfFile) => {
  clearTimeout(file.timeout);
  file.timeout = file.blob = undefined;
  dropIfUnheld(file);
};

const releaseLater = (file: PdfFile) => {
  clearTimeout(file.timeout);
  file.timeout = window.setTimeout(() => release(file), PDF_KEPT_FOR);
  file.unseenSince = performance.now();
  keepWithinBudget(file);
};

// * the bytes of the files no page shows within PDF_KEPT_BYTES, but for the one put away last. Only the bytes: a file
// * keeps its messages till its while is over (one on its way to its page is still the file whose messages may go)
const keepWithinBudget = (last: PdfFile) => {
  const unseen = [...files.values()].filter((file) => file !== last && file.blob && file.timeout !== undefined);
  let bytes = unseen.reduce((bytes, file) => bytes + file.blob.size, last.blob?.size ?? 0);
  unseen.sort((a, b) => a.unseenSince - b.unseenSince);
  for(const file of unseen) {
    if(bytes <= PDF_KEPT_BYTES) {
      break;
    }

    bytes -= file.blob.size;
    file.blob = undefined;
  }
};

const cancelRelease = (file: PdfFile) => {
  clearTimeout(file.timeout);
  file.timeout = undefined;
};

// * the messages gone taken off the files', and those left with none go: their pages closed, their bytes let go of
const forgetGone = (isGone: (source: PdfSource, file: PdfFile) => boolean) => {
  files.forEach((file) => {
    file.sources = file.sources.filter((source) => !isGone(source, file));
    if(file.sources.length) {
      return;
    }

    file.gone = true;
    files.delete(file.doc.id);
    release(file);
    file.page?.close();
    file.tabs?.forEach((close) => close());
  });
};

hotListen(import.meta.hot, rootScope, 'history_delete', ({peerId, msgs}) => {
  forgetGone((source) => source.kind === 'history' && source.peerId === peerId && msgs.has(source.mid));
});
hotListen(import.meta.hot, rootScope, 'ephemeral_history_delete', ({peerId, msgs}) => {
  forgetGone((source) => source.kind === 'history' && source.peerId === peerId && msgs.has(source.mid));
});
// * (one sent at its time leaves the scheduled ones as a cancelled one does)
hotListen(import.meta.hot, rootScope, 'scheduled_delete', ({peerId, mids}) => {
  forgetGone((source) => source.kind === 'scheduled' && source.peerId === peerId && mids.includes(source.mid));
});
hotListen(import.meta.hot, rootScope, 'welcome_messages_delete', ({peerId, mids}) => {
  forgetGone((source) => source.kind === 'welcome' && source.peerId === peerId && mids.includes(source.mid));
});
// * (the scheduled and welcome ones stay with a history cleared)
hotListen(import.meta.hot, rootScope, 'dialog_flush', ({peerId}) => {
  forgetGone((source) => source.kind === 'history' && source.peerId === peerId);
});
// * the chat left or deleted (its dialog loaded or not; a topic's or a saved chat's own messages go with their deletion)
hotListen(import.meta.hot, rootScope, 'peer_deleted', (peerId) => {
  forgetGone((source) => source.peerId === peerId);
});
// * whether this holds the document anywhere: a message's media, its web page, a poll's or a paid post's parts
const holdsDocument = (value: unknown, docId: DocId, depth = 0): boolean => {
  if(!value || typeof(value) !== 'object' || ArrayBuffer.isView(value) || depth > 8) {
    return false;
  } else if((value as MyDocument)._ === 'document' && (value as MyDocument).id === docId) {
    return true;
  }

  return Object.values(value).some((child) => holdsDocument(child, docId, depth + 1));
};

// * a channel's history loaded anew (more of it missed than is told message by message): the messages of it the files
// * were opened from are asked for again, and those the server says are not there go, and those that hold another file
// * now (an edit missed with the rest). A request that fails takes none
hotListen(import.meta.hot, rootScope, 'history_reload', (peerId) => {
  // * (those asked about only: a file opened from one of them since, another file maybe, is not judged by the answer)
  const asked = new Set([...files.values()].flatMap((file) => {
    return file.sources.filter((source) => source.kind === 'history' && source.peerId === peerId);
  }));
  const mids = [...new Set([...asked].map((source) => source.mid))];
  if(!mids.length) {
    return;
  }

  const {appMessagesManager} = bindManagersToSession(rootScope.managers);
  appMessagesManager.recheckMessages(peerId, mids).then(({messages, gone}) => {
    forgetGone((source, file) => {
      if(!asked.has(source)) return false;
      const message = messages[mids.indexOf(source.mid)];
      return gone.includes(source.mid) || (message?._ === 'message' && !holdsDocument(message, file.doc.id));
    });
  }, noop);
});

// * a message edited to hold another file in its place: the file goes from it (an edit of its caption keeps it)
const onEdit = ({peerId, mid, message}: {peerId: PeerId, mid: number, message: unknown}) => {
  const kind = getSourceKind(message as Message.message);
  forgetGone((source, file) => {
    return source.peerId === peerId && source.mid === mid && source.kind === kind && !holdsDocument(message, file.doc.id);
  });
};
hotListen(import.meta.hot, rootScope, 'message_edit', onEdit);
hotListen(import.meta.hot, rootScope, 'ephemeral_history_edit', onEdit);
/**
 * Another account in the tab: what was opened in the one before goes with it - its pages and its tabs of their own - as
 * its browser is closed, when the switch begins (switchAccount's closeOverlays), not once the next account is in
 */
export function forgetPdfFilesOfAccount() {
  forgetGone(() => true);
}
// * (and once it is in: a file the account before was pressed for while the switch went on goes too)
hotListen(import.meta.hot, rootScope, 'account_switched', forgetPdfFilesOfAccount);

const addSource = (file: PdfFile, message: PdfFileMessage) => {
  const kind = getSourceKind(message);
  if(!file.sources.some((source) => source.peerId === message.peerId && source.mid === message.mid && source.kind === kind)) {
    file.sources.push({peerId: message.peerId, mid: message.mid, kind});
  }
};

/** The PDF of this document, open already, pressed in this message too: it goes once this one is gone as well. */
export function addPdfFileMessage(doc: MyDocument, message: PdfFileMessage) {
  const file = files.get(doc.id);
  if(file) {
    addSource(file, message);
  }
}

/**
 * The PDF of this document, pressed in this message. Pressed again while it has no page (on its way, or closed a while
 * ago), it is the same file, with the bytes it keeps.
 */
export function readPdfFile(doc: MyDocument, message: PdfFileMessage) {
  let file = files.get(doc.id);
  if(!file) {
    files.set(doc.id, file = {doc, sources: []});
  }

  addSource(file, message);

  cancelRelease(file); // * (till its download is over: kept for a page that opens then)

  // * the bytes, kept or downloaded (in the queue of the row pressed, the first time), and kept from then on
  const load = (queueId?: number): CancellablePromise<Blob> => {
    let loading: CancellablePromise<Blob>;
    if(file.blob) {
      loading = deferredPromise<Blob>();
      loading.resolve(file.blob);
    } else {
      loading = appDownloadManager.downloadMedia({media: doc, queueId});
      appDownloadManager.forgetDownload({media: doc}); // * (kept here instead)
      loading.then((blob) => {
        if(!file.gone) file.blob = blob;
      }, noop);
    }

    // * no page to show it (none opened, or one out of sight): let go of in a while, unless one comes into sight
    file.loading = (file.loading ?? 0) + 1;
    loading.catch(noop).finally(() => {
      --file.loading;
      if(!file.gone && !file.page?.shown) releaseLater(file);
    });
    return loading;
  };

  // * the page this press opens
  let page: PdfFile['page'];
  return {
    // * its messages gone since it was pressed: nothing is opened
    isGone: () => !!file.gone,
    // * the bytes kept, if they are
    kept: () => file.blob,
    load,
    // * told by its page whenever it comes into sight, goes out of it, or closes; handed what closes the page
    setPage: (state: PdfPageState, close: () => void) => {
      if(file.gone) {
        return;
      } else if(state === 'closed') {
        if(file.page === page) {
          file.page = page = undefined;
          releaseLater(file);
        }

        return;
      }

      keep(file); // * (one let go of while its page was on its way is the file again)
      file.page = page ??= {shown: false, close};
      page.shown = state === 'shown';
      if(page.shown) cancelRelease(file);
      else releaseLater(file);
    },
    // * a browser tab of its own it is opened in, handed what closes that: it closes with the page's reasons (its messages
    // * gone, another account), at once if they are gone already. Gives back what forgets the tab, once it is closed
    keepTab: (close: () => void) => {
      if(file.gone) {
        close();
        return noop;
      }

      keep(file);
      (file.tabs ??= new Set()).add(close);
      return () => {
        file.tabs.delete(close);
        dropIfUnheld(file);
      };
    }
  };
}
