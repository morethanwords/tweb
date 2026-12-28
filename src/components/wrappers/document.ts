import {isIpRevealingExtension, isIpRevealingMimeType} from '@environment/ipRevealingDocuments';
import MEDIA_MIME_TYPES_SUPPORTED from '@environment/mediaMimeTypesSupport';
import {EXTENSION_MIME_TYPE_MAP} from '@environment/mimeTypeMap';
import IS_PDF_VIEWER_SUPPORTED from '@environment/pdfViewerSupport';
import {CancellablePromise} from '@helpers/cancellablePromise';
import {clearBadCharsAndTrim} from '@helpers/cleanSearchText';
import {formatFullSentTime} from '@helpers/date';
import {simulateClickEvent, attachClickEvent, CLICK_EVENT_NAME, hasMouseMovedSinceDown, isKeyboardClick} from '@helpers/dom/clickEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import formatBytes from '@helpers/formatBytes';
import {MediaSizeType} from '@helpers/mediaSizes';
import noop from '@helpers/noop';
import {Message, MessageMedia, WebPage} from '@layer';
import {MyDocument} from '@appManagers/appDocsManager';
import appDownloadManager, {getDiscFileName, Progress} from '@lib/appDownloadManager';
import {ReadingManagers} from '@lib/managers';
import getDownloadMediaDetails from '@appManagers/utils/download/getDownloadMediaDetails';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import I18n, {joinElementsWith} from '@lib/langPack';
import Button from '@components/button';
import {FontWeightBold} from '@config/font';
import Modes from '@config/modes';
import {DOCUMENT_A11Y_STATE_EVENT, documentTransferState, updateDocumentAccessibleName} from '@components/chat/messageNavigation';
import {MAX_FILE_SAVE_SIZE} from '@appManagers/constants';
import apiManagerProxy from '@lib/apiManagerProxy';
import wrapPlainText from '@lib/richTextProcessor/wrapPlainText';
import rootScope from '@lib/rootScope';
import type {ThumbCache} from '@lib/storages/thumbs';
import {MediaSearchContext} from '@components/appMediaPlaybackController';
import createAudioElement, {AudioElement} from '@components/audio';
import {emptyMediaListLoaderFactory} from '@components/emptyMediaListLoader';
import warnOfSavedIpRevealing from '@components/popups/savedIpRevealing';
import LazyLoadQueue from '@components/lazyLoadQueue';
import {MiddleEllipsisElement} from '@components/middleEllipsis';
import ProgressivePreloader from '@components/preloader';
import wrapPhoto from '@components/wrappers/photo';
import wrapSenderToPeer from '@components/wrappers/senderToPeer';
import wrapSentTime from '@components/wrappers/sentTime';
import {Middleware} from '@helpers/middleware';
import readBlobAsText from '@helpers/blob/readBlobAsText';
import SolidJSHotReloadGuardProvider, {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';
import {openMarkdownInstantView} from '@components/markdownInstantView';
import {addPdfFileMessage, readPdfFile} from '@components/pdfViewer/files';
import openPdfInNewTab from '@components/pdfViewer/newTab';
import isModKeyPressed from '@helpers/dom/isModKeyPressed';
import {getManagersSession, isSessionLeaving, type AccountSession} from '@lib/accounts/getCurrentAccount';
import isLastInputPointer from '@helpers/dom/inputModality';
import isPlayableDocument from '@appManagers/utils/docs/isPlayableDocument';
import {hotListen} from '@helpers/hotModule';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';

const attachToDownloadOfRow: WeakMap<HTMLElement, () => void> = new WeakMap();

hotListen(import.meta.hot, rootScope, 'document_downloading', (docId) => {
  const elements = Array.from(document.querySelectorAll(`.document[data-doc-id="${docId}"]`)) as HTMLElement[];
  elements.forEach((element) => attachToDownloadOfRow.get(element)?.());
});

const MAX_PDF_READ_SIZE = 40 * 1024 * 1024;
const PDF_MIME_TYPES = new Set([EXTENSION_MIME_TYPE_MAP.pdf, 'application/x-pdf']);

// A handled mousedown must also swallow its follow-up click, which could activate the surrounding message or link.
function takePress(e?: Event) {
  if(!e) return;
  cancelEvent(e);
  cancelClickOrNextIfNotClick(e);
}

// * the Download of a PDF read in the app: the bytes kept for it, saved at once (nothing downloaded again), or saved as any
// * file is once they have been let go of. Made out here, so that what a PDF tab keeps for it holds the file, not the
// * message's row (a closure made in wrapDocument would)
function makePdfSave(doc: MyDocument, pdfFile: ReturnType<typeof readPdfFile>, ipRevealing: boolean) {
  return () => {
    if(pdfFile.isGone()) {
      return;
    }

    const blob = pdfFile.kept();
    if(blob) appDownloadManager.saveBlobToDisc({media: doc}, blob);
    else appDownloadManager.downloadToDisc({media: doc}).catch(noop);
    if(ipRevealing) warnOfSavedIpRevealing();
  };
}

function asksForNewTab(e?: Event) {
  return !!e && 'button' in e && ((e as MouseEvent).button === 1 || isModKeyPressed(e as MouseEvent));
}

function makePdfNewTab(
  title: string,
  doc: MyDocument,
  pdfFile: ReturnType<typeof readPdfFile>,
  ipRevealing: boolean,
  session: AccountSession
) {
  return (pressed?: Promise<Blob>, onNotStarted?: () => void) => openPdfInNewTab({
    loadFile: () => pdfFile.load(),
    pressed,
    onNotStarted,
    title,
    fileName: getDiscFileName({media: doc}),
    ipRevealing,
    keep: pdfFile.keepTab,
    session
  });
}

/** Dispatched, bubbling, from a document the user opens (saves, reads), with `{message, doc}`. */
export const DOCUMENT_OPENED_EVENT = 'document-opened';

export default async function wrapDocument({
  message,
  middleware,
  withTime,
  fontWeight,
  voiceAsMusic,
  showSender,
  searchContext,
  loadPromises,
  autoDownloadSize,
  lazyLoadQueue,
  sizeType,
  managers = rootScope.managers,
  cacheContext,
  fontSize,
  getSize,
  canTranscribeVoice,
  isOut,
  clickable,
  uploadingFileName,
  shouldWrapAsVoice,
  customAudioToTextButton,
  globalMedia,
  doc: docOverride,
  slot,
  draft,
  cover
}: {
  message: Message.message,
  middleware: Middleware,
  withTime?: boolean,
  fontWeight?: number,
  voiceAsMusic?: boolean,
  showSender?: boolean,
  searchContext?: MediaSearchContext,
  loadPromises?: Promise<any>[],
  autoDownloadSize?: number,
  lazyLoadQueue?: LazyLoadQueue,
  sizeType?: MediaSizeType,
  managers?: ReadingManagers,
  cacheContext?: ThumbCache,
  fontSize?: number,
  getSize?: () => number,
  canTranscribeVoice?: boolean,
  isOut?: boolean,
  clickable?: boolean,
  uploadingFileName?: string,
  customAudioToTextButton?: HTMLElement,
  shouldWrapAsVoice?: boolean,
  globalMedia?: HTMLMediaElement,
  doc?: MyDocument,
  slot?: number,
  draft?: boolean,
  cover?: string
}): Promise<HTMLElement> {
  fontWeight ??= +FontWeightBold;
  sizeType ??= '' as any;
  fontSize ??= 16;
  const noAutoDownload = autoDownloadSize === 0;

  const doc = docOverride ?? (((message.media as MessageMedia.messageMediaDocument).document || ((message.media as MessageMedia.messageMediaWebPage).webpage as WebPage.webPage).document) as MyDocument);
  uploadingFileName ??= message?.uploadingFileName?.[0];
  if(isPlayableDocument(doc)) {
    return createAudioElement({
      message,
      middleware,
      doc: docOverride,
      // Slotted audio (e.g. poll description / explanation) should not participate in any chat-wide
      // playlist. Use an empty list loader so next/previous navigation is a no-op.
      ...(slot !== undefined ? {mediaSlot: slot, listLoaderFactory: emptyMediaListLoaderFactory} : {}),
      withTime,
      voiceAsMusic,
      searchContext,
      showSender,
      noAutoDownload,
      clickable,
      lazyLoadQueue,
      loadPromises,
      uploadingFileName,
      shouldWrapAsVoice,
      customAudioToTextButton,
      globalMedia,
      isOut,
      canTranscribe: canTranscribeVoice && doc.type === 'voice',
      fontWeight,
      fontSize,
      sizeType,
      getSize,
      cover
    });
  }

  const extSplitted = doc.file_name ? doc.file_name.split('.') : '';
  let ext = '';
  ext = extSplitted.length > 1 && Array.isArray(extSplitted) ?
    clearBadCharsAndTrim(extSplitted.pop()!.split(/\s/, 1)[0].toLowerCase()) :
    'file';

  const docDiv = document.createElement('div');
  docDiv.classList.add('document', `ext-${ext}`);
  docDiv.dataset.docId = '' + doc.id;
  (docDiv as any).doc = doc;
  (docDiv as any).message = message;

  const canActivate = !(!uploadingFileName && message.pFlags.is_outgoing && !message.mid);
  const canOpen = canActivate && !draft;
  const canSaveToCache = doc.size !== undefined && doc.size <= MAX_FILE_SAVE_SIZE;
  // * a PDF by its type, or by its name when its type says nothing (none, or any bytes at all); the viewer holds the whole
  // * file in memory and draws in the app's own process: a heavy one would take the app down too
  // * (a MIME type is the same in any case, and with any parameters after it)
  const mimeTypeOf = (doc: MyDocument) => doc.mime_type?.split(';')[0].trim().toLowerCase();
  const isTypedPdf = (doc: MyDocument) => doc.type === 'pdf' || PDF_MIME_TYPES.has(mimeTypeOf(doc) ?? '');
  const isPdf = (doc: MyDocument) => {
    const mimeType = mimeTypeOf(doc);
    return isTypedPdf(doc) || (ext === 'pdf' && (!mimeType || mimeType === 'application/octet-stream'));
  };
  const isMarkdown = (doc: MyDocument) => !isTypedPdf(doc) &&
    (ext === 'md' || ext === 'markdown' || /^text\/(x-)?markdown\b/i.test(doc.mime_type || ''));
  const isReadable = (doc: MyDocument) => IS_PDF_VIEWER_SUPPORTED && isPdf(doc) && doc.size !== undefined && doc.size <= MAX_PDF_READ_SIZE;
  const isViewable = (doc: MyDocument) => !!doc.mime_type && MEDIA_MIME_TYPES_SUPPORTED.has(doc.mime_type) && !!doc.thumbs?.length && canSaveToCache;
  const canOpenNewTab = () => canOpen && !(docDiv as any).message?.pending && isReadable((docDiv as any).doc);
  const opensNewTab = (e?: Event) => canOpenNewTab() && asksForNewTab(e);
  const icoDiv = canOpen && Modes.a11y ? Button('', {noRipple: true}) : document.createElement('div');
  if(canOpen && Modes.a11y) {
    const opens = isMarkdown(doc) || isReadable(doc) || isViewable(doc);
    icoDiv.setAttribute('aria-label', I18n.format(opens ? 'AccDescr.OpenDocument' : 'AccDescr.DownloadDocument', true, [doc.file_name || 'Unknown.file']));
  }
  icoDiv.classList.add('document-ico');
  let icoTextEl: HTMLElement;

  cacheContext ||= apiManagerProxy.getCacheContext(doc);
  let hasThumb = false;
  if((doc.thumbs?.length || (message.pFlags.is_outgoing && cacheContext.url && doc.type === 'photo'))) {
    docDiv.classList.add('document-with-thumb');
    hasThumb = true;

    const imgs: (HTMLImageElement | HTMLCanvasElement | HTMLVideoElement)[] = [];
    // ! WARNING, use thumbs for check when thumb will be generated for media
    if(message.pFlags.is_outgoing && (doc.type === 'photo' || doc.type === 'video') && cacheContext.url) {
      const image = document.createElement('img');
      image.src = cacheContext.url;
      image.alt = '';
      icoDiv.append(image);
      imgs.push(image);
    } else {
      const perf = performance.now();
      const wrapped = await wrapPhoto({
        photo: doc,
        message: undefined,
        container: icoDiv,
        boxWidth: 54,
        boxHeight: 54,
        loadPromises,
        withoutPreloader: true,
        lazyLoadQueue,
        middleware,
        size: choosePhotoSize(doc, 54, 54, true),
        managers
      });
      icoDiv.style.width = icoDiv.style.height = '';
      if(wrapped.images.thumb) imgs.push(wrapped.images.thumb);
      if(wrapped.images.full) imgs.push(wrapped.images.full);
    }

    imgs.forEach((img) => img.classList.add('document-thumb'));
  } else {
    icoTextEl = document.createElement('span');
    icoTextEl.classList.add('document-ico-text');
    icoTextEl.innerText = ext;
    icoDiv.append(icoTextEl);
  }

  const fileName = doc.file_name ? wrapPlainText(doc.file_name) : 'Unknown.file';
  const descriptionEl = document.createElement('div');
  descriptionEl.classList.add('document-description');
  const bytesContainer = document.createElement('span');
  const bytesEl = formatBytes(doc.size ?? 0);
  const bytesJoiner = ' / ';

  const descriptionParts: (HTMLElement | string | DocumentFragment)[] = [bytesEl];

  if(withTime) {
    descriptionParts.push(formatFullSentTime(message.date));
  }

  if(showSender) {
    descriptionParts.push(await wrapSenderToPeer(message));
  }

  let progressRoom: HTMLElement | undefined;
  if(!withTime && !showSender) {
    progressRoom = document.createElement('span');
    progressRoom.append(bytesJoiner, formatBytes(doc.size ?? 0));
    progressRoom.style.visibility = 'hidden';
  }

  docDiv.innerHTML = `
  ${(cacheContext.downloaded && !uploadingFileName) || !message.mid || !hasThumb ? '' : `<div class="document-download"></div>`}
  <div class="document-name"></div>
  <div class="document-size"></div>
  `;

  const nameDiv = docDiv.querySelector('.document-name') as HTMLElement;
  const middleEllipsisEl = MiddleEllipsisElement.create();
  middleEllipsisEl.dataset.fontWeight = '' + fontWeight;
  middleEllipsisEl.dataset.fontSize = '' + fontSize;
  middleEllipsisEl.dataset.sizeType = sizeType;
  (middleEllipsisEl as any).getSize = getSize;
  middleEllipsisEl.textContent = fileName;

  if(!message.mid) {
    docDiv.classList.add('downloaded');
  }

  nameDiv.append(middleEllipsisEl);

  if(showSender) {
    nameDiv.append(wrapSentTime(message));
  }

  const sizeDiv = docDiv.querySelector('.document-size') as HTMLElement;
  bytesContainer.append(...joinElementsWith(descriptionParts, ' · '));
  if(progressRoom) bytesContainer.append(progressRoom);
  sizeDiv.append(bytesContainer);

  docDiv.prepend(icoDiv);

  let transferComplete = false;
  const updateDownloadAccessibleName = (progress?: string) => {
    if(!Modes.a11y) return;
    const state = progress || documentTransferState({
      cached: !!cacheContext.downloaded || docDiv.classList.contains('downloaded'),
      cacheable: canSaveToCache,
      complete: transferComplete,
      uploading: !!uploadingFileName && !transferComplete
    });
    // Do not read the visual size text: a hidden progress placeholder reserves
    // width for the second value even when no transfer is running.
    docDiv.dataset.a11yFileSize = bytesEl.textContent || '';
    if(docDiv.dataset.a11yFileState !== state) {
      docDiv.dataset.a11yFileState = state;
      docDiv.dispatchEvent(new Event(DOCUMENT_A11Y_STATE_EVENT, {bubbles: true}));
    }
    if(!canOpen) return;
    const opens = isMarkdown(doc) || isReadable(doc) || isViewable(doc);
    const action = I18n.format(opens ? 'AccDescr.OpenDocument' : 'AccDescr.DownloadDocument', true, [doc.file_name || 'Unknown.file']);
    docDiv.dataset.a11yFileAction = action;
    updateDocumentAccessibleName(docDiv);
  };
  updateDownloadAccessibleName();

  if(!canActivate) {
    return docDiv;
  }

  let downloadDiv: HTMLElement | null = null, preloader: ProgressivePreloader | null = null;
  const onLoad = () => {
    transferComplete = true;
    docDiv.classList.remove('downloading');

    if(doc.size !== undefined && doc.size > MAX_FILE_SAVE_SIZE && !uploadingFileName) {
      if(preloader && downloadDiv) {
        preloader.setManual();
        preloader.attach(downloadDiv);
        preloader.preloader.classList.add('manual');
        preloader.setDownloadFunction(load);
      }
      return;
    }

    if(canSaveToCache) {
      docDiv.classList.add('downloaded');
    }

    if(downloadDiv) {
      if(downloadDiv !== icoDiv) {
        const _downloadDiv = downloadDiv;
        setTimeout(() => {
          _downloadDiv.remove();
        }, 200);
      }

      downloadDiv = null;
    }

    if(preloader) {
      preloader = null;
    }
  };

  // Only the focused transfer is announced, at meaningful milestones, not every packet.
  let progressAnnouncement: HTMLElement | undefined;
  let lastMilestone = -1;
  let transferRevision = 0;
  const clearProgressAnnouncement = () => {
    progressAnnouncement?.remove();
    progressAnnouncement = undefined;
  };
  const announceProgress = (text: string) => {
    if(!Modes.a11y || !docDiv.contains(docDiv.ownerDocument.activeElement)) return;
    if(!progressAnnouncement) {
      progressAnnouncement = document.createElement('span');
      progressAnnouncement.className = 'sr-only';
      progressAnnouncement.setAttribute('role', 'status');
      docDiv.append(progressAnnouncement);
    }
    progressAnnouncement.textContent = text;
  };
  const addByteProgress = (promise: CancellablePromise<any>) => {
    const revision = ++transferRevision;
    clearProgressAnnouncement();
    docDiv.classList.add('downloading');
    transferComplete = false;
    lastMilestone = -1;
    updateDownloadAccessibleName(I18n.format(uploadingFileName ? 'AccDescr.FileUploading' : 'AccDescr.FileDownloading', true));

    const sizeContainer = document.createElement('span');
    const _bytesContainer = formatBytes(doc.size ?? 0);
    sizeContainer.style.position = 'absolute';
    sizeContainer.style.insetInlineStart = '0';
    promise.then(() => revision === transferRevision ? preloader?.whenCaughtUp() : undefined).then(() => {
      if(revision === transferRevision) onLoad();
    }, () => {
      if(revision === transferRevision) docDiv.classList.remove('downloading');
    }).finally(() => {
      sizeContainer.remove();
      if(revision !== transferRevision) return;
      bytesContainer.style.visibility = '';
      clearProgressAnnouncement();
      updateDownloadAccessibleName();
    });

    const format = (bytes: number) => formatBytes(bytes);
    let d = format(0);
    bytesContainer.style.visibility = 'hidden';
    sizeContainer.append(d, bytesJoiner, _bytesContainer);
    bytesContainer.parentElement?.append(sizeContainer);
    promise.addNotifyListener((progress: Progress) => {
      if(revision !== transferRevision || promise.isFulfilled || promise.isRejected) return;
      const _d = format(progress.done);
      d.replaceWith(_d);
      d = _d;
      const total = doc.size ?? 0;
      if(total > 0 && Modes.a11y) {
        const percent = Math.min(99, Math.floor(progress.done * 100 / total));
        const milestone = Math.floor(percent / 10);
        if(milestone !== lastMilestone) {
          lastMilestone = milestone;
          const text = I18n.format(uploadingFileName ? 'AccDescr.FileUploadingProgress' : 'AccDescr.FileDownloadingProgress', true, [percent, _d.textContent, formatBytes(total).textContent]);
          updateDownloadAccessibleName(text);
          announceProgress(text);
        }
      }
    });
  };

  // ! DO NOT USE ASYNC/AWAIT HERE ! SAFARI WON'T LET DOWNLOAD THE FILE BECAUSE OF ASYNC
  const load = (e?: Event, onlyAttach?: boolean, newTab = opensNewTab(e)) => {
    const save = !e || e.isTrusted;
    const doc = (docDiv as any).doc;
    const rowMessage: Message.message = (docDiv as any).message;
    // A file the media viewer shows is told of by the viewer.
    const viewed = isViewable(doc) && !isMarkdown(doc) && !isReadable(doc);
    if(!onlyAttach && e?.isTrusted && !viewed) {
      docDiv.dispatchEvent(new CustomEvent(DOCUMENT_OPENED_EVENT, {bubbles: true, detail: {message: rowMessage, doc}}));
    }

    let download: CancellablePromise<any>;
    const queueId = hotReloadGuard.appImManager.chat?.bubbles?.lazyLoadQueue.queueId;
    const ipRevealing = isIpRevealingMimeType(doc.mime_type) || isIpRevealingExtension(ext);
    const warnOfSaved = () => {
      if(ipRevealing) warnOfSavedIpRevealing();
    };

    const pdfCacheKey = `pdf-${doc.id}`;
    const pdfTitle = doc.file_name || 'PDF';
    const pdfOpener = Modes.a11y && (!isLastInputPointer() || (e?.type === 'click' && (e as MouseEvent).detail === 0)) ? icoDiv : undefined;
    if(onlyAttach) {
      download = appDownloadManager.attachToDownloadToDisc(doc);
    } else if(!save) {
      download = appDownloadManager.downloadToDisc({media: doc, queueId}, true);
    } else if(isMarkdown(doc)) {
      takePress(e);
      download = appDownloadManager.downloadMedia({media: doc, queueId});
      download.then(readBlobAsText).then((raw) => {
        openMarkdownInstantView({
          raw,
          HotReloadGuardProvider: SolidJSHotReloadGuardProvider
        });
      }).catch(noop);
    } else if(isReadable(doc) && !newTab && hotReloadGuard.showOpenPdfInAppBrowser(pdfCacheKey, pdfOpener)) {
      takePress(e);
      addPdfFileMessage(doc, rowMessage);
      return;
    } else if(isReadable(doc)) {
      takePress(e);
      // never through a URL of this origin (a blob or the service worker): whatever the browser
      // renders there is a document of the app's own — the viewer reads the bytes in a sandbox, in a
      // tab of its own too (the app's page, which takes the bytes from this one)
      const session = getManagersSession(managers);
      if(isSessionLeaving(session)) {
        return;
      }

      const pressedAt = performance.now();
      const pdfFile = readPdfFile(doc, rowMessage);
      const openInNewTab = makePdfNewTab(pdfTitle, doc, pdfFile, ipRevealing, session);
      download = pdfFile.load(queueId);
      const openInApp = () => download.then(() => hotReloadGuard.openPdfInAppBrowser({
        loadFile: pdfFile.load,
        onPageChange: pdfFile.setPage,
        isGone: pdfFile.isGone,
        fileName: pdfTitle,
        cacheKey: pdfCacheKey,
        onDownload: makePdfSave(doc, pdfFile, ipRevealing),
        openInNewTab,
        session,
        opener: pdfOpener,
        returnFocusTo: Modes.a11y ? icoDiv : undefined,
        pressedAt
      })).catch(noop);
      // Open the PDF tab during the user gesture, before awaiting the download, so the browser allows window.open.
      const inNewTab = newTab && openInNewTab(download, openInApp);
      if(!inNewTab) openInApp();
    } else if(isViewable(doc)) {
      download = appDownloadManager.downloadMediaURL({media: doc, queueId});
    } else {
      download = appDownloadManager.downloadToDisc({media: doc, queueId});
      warnOfSaved();
    }

    const rowBusy = !!downloadDiv && !!preloader?.isBusy();
    if(!rowBusy) download.catch(() => {
      docDiv.classList.remove('downloading');
    });

    if(downloadDiv && preloader && !rowBusy) {
      preloader.attach(downloadDiv, true, download);
      addByteProgress(download);
    }
  };

  const downloadFileNames = ['1', undefined].map((downloadId) => getDownloadMediaDetails({media: doc, downloadId}).fileName);
  if(await managers.apiFileManager.isDownloading(downloadFileNames)) {
    downloadDiv = docDiv.querySelector<HTMLElement>('.document-download') || icoDiv;
    const promise = appDownloadManager.attachToDownloadToDisc(doc);

    preloader = new ProgressivePreloader();
    preloader.attach(downloadDiv, false, promise);
    preloader.setDownloadFunction(load);
    addByteProgress(promise);
  } else if(!cacheContext.downloaded || uploadingFileName) {
    downloadDiv = docDiv.querySelector<HTMLElement>('.document-download') || icoDiv;
    preloader = new ProgressivePreloader({
      isUpload: !!uploadingFileName
    });

    if(!uploadingFileName) {
      preloader.construct();
      preloader.setManual();
      preloader.attach(downloadDiv);
      preloader.setDownloadFunction(load);

      if(autoDownloadSize !== undefined && doc.size !== undefined && autoDownloadSize >= doc.size) {
        simulateClickEvent(preloader.preloader);
      }
    } else {
      const uploadPromise = appDownloadManager.getUpload(uploadingFileName);
      preloader.attachPromise(uploadPromise);
      preloader.attach(downloadDiv);
      addByteProgress(uploadPromise);
    }
  }

  attachClickEvent(docDiv, (e) => {
    if(findUpClassName(e.target, 'time')) { // prevent downloading by clicking on time
      return;
    } else if(docDiv.closest('.is-selecting')) {
      return;
    }

    if(preloader) {
      preloader.onClick(e);
    } else if(canOpen) {
      load(e);
    }
  });

  // * a PDF's tab of its own asked for, as on a link: with the modifier, or the middle button (no autoscroll on its
  // * press). Taken before the row's own press, whatever its transfer is doing: the spinner's would cancel a download.
  // * Listened for on a row that can be one only (the message being sent is asked at the press)
  // * (on a touch-capable device: where the mousedown held back from the row below began - the shared moved-since-down
  // * guard, which listens on the document, misses it)
  let heldDownOn: EventTarget | null | undefined;
  // * (`asked`: the press asks for it - by its event, or, for the click of a mousedown held back, by that mousedown)
  const takesNewTabPress = (e: MouseEvent, asked = opensNewTab(e)) => {
    const moved = heldDownOn && e.type === 'click' ? e.target !== heldDownOn : hasMouseMovedSinceDown(e);
    return asked &&
      !moved &&
      !findUpClassName(e.target, 'time') &&
      !docDiv.closest('.is-selecting');
  };
  if(canOpen && isReadable(doc)) {
    docDiv.addEventListener('click', (e: MouseEvent) => {
      // A pointer released off the row may leave heldDownOn set. A keyboard click must ignore that earlier press.
      if(isKeyboardClick(e)) heldDownOn = undefined;
      const asked = heldDownOn ? canOpenNewTab() : opensNewTab(e);
      if(!e.button && takesNewTabPress(e, asked)) load(e, false, true);
      heldDownOn = undefined;
    }, {capture: true});
    if(CLICK_EVENT_NAME !== 'click') docDiv.addEventListener(CLICK_EVENT_NAME, (e: MouseEvent) => {
      heldDownOn = undefined;
      if(!e.button && takesNewTabPress(e)) {
        heldDownOn = e.target;
        e.stopPropagation();
      }
    }, {capture: true});
    docDiv.addEventListener('auxclick', (e) => {
      if(e.button === 1 && takesNewTabPress(e)) load(e);
    });
    docDiv.addEventListener('mousedown', (e) => {
      if(e.button === 1 && opensNewTab(e)) e.preventDefault();
    });
  }

  attachToDownloadOfRow.set(docDiv, () => {
    if(preloader?.preloader.classList.contains('manual')) {
      load(undefined, true);
    }
  });

  return docDiv;
}
