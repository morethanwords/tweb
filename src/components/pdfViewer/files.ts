/*
 * The PDFs read in the app, by document: the bytes each one's page loads, and for how long they are kept. A downloaded file is kept here, not by the
 * download manager (whose budget a large one would take whole). Once no page has shown it for a while its bytes go and come again from the cache;
 * once the messages it was opened from are gone (deleted, cancelled or sent from the scheduled ones, history cleared, chat left) it goes at once, with
 * its page and its browser tabs of their own (newTab.ts). Another account in the tab takes them all.
 */
import type {MyDocument} from '@appManagers/appDocsManager';
import appDownloadManager from '@lib/appDownloadManager';
import rootScope from '@lib/rootScope';
import {hotListen} from '@helpers/hotModule';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import noop from '@helpers/noop';
import {bindManagersToSession} from '@lib/accounts/bindManagersToAccount';
import type {Message} from '@layer';

export const PDF_KEPT_FOR = 5 * 60 * 1000;
// all such files together: the download manager's budget for whole downloads, which these are kept out of (RESOLVED_DOWNLOAD_BYTES_LIMIT);
// past it the one out of sight the longest goes first, as there the one put away last stays
export const PDF_KEPT_BYTES = 32 * 1024 * 1024;

export type PdfPageState = 'shown' | 'hidden' | 'closed';

// a scheduled message's id is numbered apart from the history's, and so is a welcome message's (a chat's template)
type PdfFileMessage = {peerId?: PeerId, mid?: number, pFlags?: {is_scheduled?: true, welcome_template?: true}};
type PdfSourceKind = 'history' | 'scheduled' | 'welcome';
type PdfSource = {peerId: PeerId, mid: number, kind: PdfSourceKind};
const getSourceKind = (message: PdfFileMessage): PdfSourceKind => {
  return message.pFlags?.is_scheduled ? 'scheduled' : message.pFlags?.welcome_template ? 'welcome' : 'history';
};

type PdfFile = {
  doc: MyDocument,
  // the file goes once none of its messages is left
  sources: PdfSource[],
  blob?: Blob,
  page?: {shown: boolean, close: () => void},
  // browser tabs of their own (newTab.ts), by what closes each: they close with the page's reasons
  tabs?: Set<() => void>,
  // the release of its bytes on its way: none while its page is in sight, or while a press of it downloads it
  timeout?: number,
  // loads of its bytes on their way: a page or a tab waits for each, so the file is held meanwhile
  loading?: number,
  unseenSince?: number,
  gone?: boolean
};

const files: Map<DocId, PdfFile> = new Map();

const keep = (file: PdfFile) => {
  if(!files.has(file.doc.id)) files.set(file.doc.id, file);
};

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

// only the bytes: a file keeps its messages till its while is over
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
hotListen(import.meta.hot, rootScope, 'scheduled_delete', ({peerId, mids}) => {
  forgetGone((source) => source.kind === 'scheduled' && source.peerId === peerId && mids.includes(source.mid));
});
hotListen(import.meta.hot, rootScope, 'welcome_messages_delete', ({peerId, mids}) => {
  forgetGone((source) => source.kind === 'welcome' && source.peerId === peerId && mids.includes(source.mid));
});
hotListen(import.meta.hot, rootScope, 'dialog_flush', ({peerId}) => {
  forgetGone((source) => source.kind === 'history' && source.peerId === peerId);
});
hotListen(import.meta.hot, rootScope, 'peer_deleted', (peerId) => {
  forgetGone((source) => source.peerId === peerId);
});
const holdsDocument = (value: unknown, docId: DocId, depth = 0): boolean => {
  if(!value || typeof(value) !== 'object' || ArrayBuffer.isView(value) || depth > 8) {
    return false;
  } else if((value as MyDocument)._ === 'document' && (value as MyDocument).id === docId) {
    return true;
  }

  return Object.values(value).some((child) => holdsDocument(child, docId, depth + 1));
};

// a channel's history loaded anew (more missed than is told message by message): the messages the files were opened from are asked for
// again; those the server says are gone, or that hold another file now, go. A request that fails takes none
hotListen(import.meta.hot, rootScope, 'history_reload', (peerId) => {
  // Keep the source objects from this request. A PDF opened from the same message while the check is pending may hold a different document.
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

const onEdit = ({peerId, mid, message}: {peerId: PeerId, mid: number, message: unknown}) => {
  const kind = getSourceKind(message as Message.message);
  forgetGone((source, file) => {
    return source.peerId === peerId && source.mid === mid && source.kind === kind && !holdsDocument(message, file.doc.id);
  });
};
hotListen(import.meta.hot, rootScope, 'message_edit', onEdit);
hotListen(import.meta.hot, rootScope, 'ephemeral_history_edit', onEdit);
export function forgetPdfFilesOfAccount() {
  forgetGone(() => true);
}
// The switch clears PDFs when it starts. Clear again on completion for files opened on the old account while its screens were closing.
hotListen(import.meta.hot, rootScope, 'account_switched', forgetPdfFilesOfAccount);

const addSource = (file: PdfFile, message: PdfFileMessage) => {
  const kind = getSourceKind(message);
  if(!file.sources.some((source) => source.peerId === message.peerId && source.mid === message.mid && source.kind === kind)) {
    file.sources.push({peerId: message.peerId, mid: message.mid, kind});
  }
};

export function addPdfFileMessage(doc: MyDocument, message: PdfFileMessage) {
  const file = files.get(doc.id);
  if(file) {
    addSource(file, message);
  }
}

export function readPdfFile(doc: MyDocument, message: PdfFileMessage) {
  let file = files.get(doc.id);
  if(!file) {
    files.set(doc.id, file = {doc, sources: []});
  }

  addSource(file, message);

  cancelRelease(file);

  const load = (queueId?: number): CancellablePromise<Blob> => {
    let loading: CancellablePromise<Blob>;
    if(file.blob) {
      loading = deferredPromise<Blob>();
      loading.resolve(file.blob);
    } else {
      loading = appDownloadManager.downloadMedia({media: doc, queueId});
      appDownloadManager.forgetDownload({media: doc});
      loading.then((blob) => {
        if(!file.gone) file.blob = blob;
      }, noop);
    }

    file.loading = (file.loading ?? 0) + 1;
    loading.catch(noop).finally(() => {
      --file.loading;
      if(!file.gone && !file.page?.shown) releaseLater(file);
    });
    return loading;
  };

  let page: PdfFile['page'];
  return {
    isGone: () => !!file.gone,
    kept: () => file.blob,
    load,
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

      keep(file);
      file.page = page ??= {shown: false, close};
      page.shown = state === 'shown';
      if(page.shown) cancelRelease(file);
      else releaseLater(file);
    },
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
