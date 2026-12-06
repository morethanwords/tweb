import {isIpRevealingExtension, isIpRevealingMimeType} from '@environment/ipRevealingDocuments';
import MEDIA_MIME_TYPES_SUPPORTED from '@environment/mediaMimeTypesSupport';
import {EXTENSION_MIME_TYPE_MAP} from '@environment/mimeTypeMap';
import IS_PDF_VIEWER_SUPPORTED from '@environment/pdfViewerSupport';
import {CancellablePromise} from '@helpers/cancellablePromise';
import {clearBadCharsAndTrim} from '@helpers/cleanSearchText';
import {formatFullSentTime} from '@helpers/date';
import {simulateClickEvent, attachClickEvent} from '@helpers/dom/clickEvent';
import findUpClassName from '@helpers/dom/findUpClassName';
import formatBytes from '@helpers/formatBytes';
import {MediaSizeType} from '@helpers/mediaSizes';
import noop from '@helpers/noop';
import {Message, MessageMedia, WebPage} from '@layer';
import {MyDocument} from '@appManagers/appDocsManager';
import appDownloadManager, {Progress} from '@lib/appDownloadManager';
import {ReadingManagers} from '@lib/managers';
import getDownloadMediaDetails from '@appManagers/utils/download/getDownloadMediaDetails';
import choosePhotoSize from '@appManagers/utils/photos/choosePhotoSize';
import I18n, {joinElementsWith} from '@lib/langPack';
import Button from '@components/button';
import Modes from '@config/modes';
import {MAX_FILE_SAVE_SIZE} from '@appManagers/constants';
import apiManagerProxy from '@lib/apiManagerProxy';
import wrapPlainText from '@lib/richTextProcessor/wrapPlainText';
import rootScope from '@lib/rootScope';
import type {ThumbCache} from '@lib/storages/thumbs';
import {MediaSearchContext} from '@components/appMediaPlaybackController';
import createAudioElement, {AudioElement} from '@components/audio';
import {emptyMediaListLoaderFactory} from '@components/emptyMediaListLoader';
import confirmationPopup from '@components/confirmationPopup';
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
import {getManagersSession} from '@lib/accounts/getCurrentAccount';
import isLastInputPointer from '@helpers/dom/inputModality';
import isPlayableDocument from '@appManagers/utils/docs/isPlayableDocument';
import {hotListen} from '@helpers/hotModule';
import cancelEvent from '@helpers/dom/cancelEvent';
import cancelClickOrNextIfNotClick from '@helpers/dom/cancelClickOrNextIfNotClick';

// * a file shown in more than one place (another message, shared media, another tab) shows a download of it started
// * in one of them everywhere: the other rows join it and never start one
const attachToDownloadOfRow: WeakMap<HTMLElement, () => void> = new WeakMap();

hotListen(import.meta.hot, rootScope, 'document_downloading', (docId) => {
  const elements = Array.from(document.querySelectorAll(`.document[data-doc-id="${docId}"]`)) as HTMLElement[];
  elements.forEach((element) => attachToDownloadOfRow.get(element)?.());
});

// * a larger PDF is downloaded to the disk, as a file the app does not open is
const MAX_PDF_READ_SIZE = 40 * 1024 * 1024;
// * the types a PDF is sent with: its own, and the alias some apps still give it
const PDF_MIME_TYPES = new Set([EXTENSION_MIME_TYPE_MAP.pdf, 'application/x-pdf']);

// * a press on a file the app opens itself is the file's, all of it: nothing of the message around it acts on it (the
// * media viewer of an album of files), nor on the click a touch screen's press (a `mousedown`) is followed by (a link
// * around the file, a web page's preview). Never window.event's when no press is given
function takePress(e?: Event) {
  if(!e) return;
  cancelEvent(e);
  cancelClickOrNextIfNotClick(e);
}

// * a file that reaches the network when opened from the disk (an SVG, a web page) is saved with a word about it
function warnOfSavedIpRevealing() {
  confirmationPopup({
    descriptionLangKey: 'Chat.File.QuickLook.Svg',
    button: {
      langKey: 'OK',
      isCancel: true
    }
  });
}

// * the Download of a PDF read in the app: the bytes kept for it, saved at once (nothing downloaded again), or saved as any
// * file is once they have been let go of. Made out here, so that what a PDF tab keeps for it holds the file, not the
// * message's row (a closure made in wrapDocument would)
function makePdfSave(doc: MyDocument, pdfFile: ReturnType<typeof readPdfFile>, ipRevealing: boolean) {
  return () => {
    if(pdfFile.isGone()) {
      return; // * (its messages gone: from a menu opened before)
    }

    const blob = pdfFile.kept();
    if(blob) appDownloadManager.saveBlobToDisc({media: doc}, blob);
    else appDownloadManager.downloadToDisc({media: doc}).catch(noop);
    if(ipRevealing) warnOfSavedIpRevealing();
  };
}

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
  /** Keep the duration out of the subtitle until the row plays. See `AudioElementOptions`. */
  /** Give an audio row the hover of a clickable Row. See `AudioElementOptions`. */
  clickable?: boolean,
  uploadingFileName?: string,
  customAudioToTextButton?: HTMLElement,
  shouldWrapAsVoice?: boolean,
  globalMedia?: HTMLMediaElement,
  /**
   * Optional pre-extracted document. When provided, it overrides the
   * default extraction from `message.media` (or its webpage). Useful when
   * the document lives in a sibling field of the message (e.g. poll
   * `solution_media` / `attached_media`).
   */
  doc?: MyDocument,
  /**
   * Optional storage-key disambiguator forwarded to the underlying
   * AudioElement / `appMediaPlaybackController.addMedia`. See
   * `AddMediaArgs.slot`.
   */
  slot?: number,
  /**
   * A file of a draft, as the composer shows one: the user's own, not sent yet. Its upload shows and
   * cancels as an outgoing message's does; nothing else opens or downloads it.
   */
  draft?: boolean,
  /** A track's cover before it is sent (an object URL). See `AudioElementOptions`. */
  cover?: string
}): Promise<HTMLElement> {
  fontWeight ??= 500;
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
    // * up to the first white space of any kind: a class name holds none, a tab or a line break included
    clearBadCharsAndTrim(extSplitted.pop().split(/\s/, 1)[0].toLowerCase()) :
    'file';

  const docDiv = document.createElement('div');
  docDiv.classList.add('document', `ext-${ext}`);
  docDiv.dataset.docId = '' + doc.id;
  (docDiv as any).doc = doc;
  (docDiv as any).message = message;

  // return docDiv;

  const canActivate = !(!uploadingFileName && message.pFlags.is_outgoing && !message.mid);
  const canOpen = canActivate && !draft;
  // * what a click does with the file (`load` takes the same turns): a Markdown one opens in Instant View, a PDF
  // * of up to 40 MB in the in-app browser, a medium the viewer plays is kept for the bubble to open it there, and
  // * any other is downloaded to the disk
  const canSaveToCache = doc.size <= MAX_FILE_SAVE_SIZE;
  // * a PDF by its type, or by its name when its type says nothing (none, or any bytes at all); the viewer holds the whole
  // * file in memory and draws in the app's own process: a heavy one would take the app down too
  // * (a MIME type is the same in any case, and with any parameters after it)
  const mimeTypeOf = (doc: MyDocument) => doc.mime_type?.split(';')[0].trim().toLowerCase();
  const isTypedPdf = (doc: MyDocument) => doc.type === 'pdf' || PDF_MIME_TYPES.has(mimeTypeOf(doc));
  const isPdf = (doc: MyDocument) => {
    const mimeType = mimeTypeOf(doc);
    return isTypedPdf(doc) || (ext === 'pdf' && (!mimeType || mimeType === 'application/octet-stream'));
  };
  // * (a PDF by its type is no text, whatever its name: read or downloaded as a PDF)
  const isMarkdown = (doc: MyDocument) => !isTypedPdf(doc) &&
    (ext === 'md' || ext === 'markdown' || /^text\/(x-)?markdown\b/i.test(doc.mime_type || ''));
  const isReadable = (doc: MyDocument) => IS_PDF_VIEWER_SUPPORTED && isPdf(doc) && doc.size <= MAX_PDF_READ_SIZE;
  const isViewable = (doc: MyDocument) => MEDIA_MIME_TYPES_SUPPORTED.has(doc.mime_type) && !!doc.thumbs?.length && canSaveToCache;
  const icoDiv = canOpen && Modes.a11y ? Button('', {noRipple: true}) : document.createElement('div');
  if(canOpen && Modes.a11y) {
    const opens = isMarkdown(doc) || isReadable(doc) || isViewable(doc);
    icoDiv.setAttribute('aria-label', I18n.format(opens ? 'AccDescr.OpenDocument' : 'AccDescr.DownloadDocument', true, [doc.file_name || 'Unknown.file']));
  }
  icoDiv.classList.add('document-ico');
  let icoTextEl: HTMLElement;

  const hadContext = !!cacheContext;
  const getCacheContext = () => {
    return hadContext ? cacheContext : apiManagerProxy.getCacheContext(doc);
  };

  cacheContext = getCacheContext();
  let hasThumb = false;
  if((doc.thumbs?.length || (message.pFlags.is_outgoing && cacheContext.url && doc.type === 'photo'))/*  && doc.mime_type !== 'image/gif' */) {
    docDiv.classList.add('document-with-thumb');
    hasThumb = true;

    const imgs: (HTMLImageElement | HTMLCanvasElement | HTMLVideoElement)[] = [];
    // ! WARNING, use thumbs for check when thumb will be generated for media
    if(message.pFlags.is_outgoing && ['photo', 'video'].includes(doc.type) && cacheContext.url) {
      const image = document.createElement('img');
      image.src = cacheContext.url;
      image.alt = '';
      icoDiv.append(image);
      imgs.push(image);
    } else {
      const perf = performance.now();
      const wrapped = await wrapPhoto({
        photo: doc,
        message: null,
        container: icoDiv,
        boxWidth: 54,
        boxHeight: 54,
        loadPromises,
        withoutPreloader: true,
        lazyLoadQueue,
        size: choosePhotoSize(doc, 54, 54, true),
        managers
      });
      // console.log('was wrapping photo', performance.now() - perf);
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

  // let fileName = stringMiddleOverflow(doc.file_name || 'Unknown.file', 26);
  const fileName = doc.file_name ? wrapPlainText(doc.file_name) : 'Unknown.file';
  const descriptionEl = document.createElement('div');
  descriptionEl.classList.add('document-description');
  const bytesContainer = document.createElement('span');
  const bytesEl = formatBytes(doc.size);
  const bytesJoiner = ' / ';

  const descriptionParts: (HTMLElement | string | DocumentFragment)[] = [bytesEl];

  if(withTime) {
    descriptionParts.push(formatFullSentTime(message.date));
  }

  if(showSender) {
    descriptionParts.push(await wrapSenderToPeer(message));
  }

  // the room the download's progress takes ("1 MB / 2 MB") kept when nothing follows the size: after
  // the parts rather than one of them, or their separator stood before an empty place
  let progressRoom: HTMLElement;
  if(!withTime && !showSender) {
    progressRoom = document.createElement('span');
    progressRoom.append(bytesJoiner, formatBytes(doc.size));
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
  // setInnerHTML(middleEllipsisEl, fileName);

  // * new media popup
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

  if(!canActivate) {
    return docDiv;
  }

  let downloadDiv: HTMLElement, preloader: ProgressivePreloader = null;
  const onLoad = () => {
    docDiv.classList.remove('downloading');

    if(/* !hasThumb ||  */(doc.size > MAX_FILE_SAVE_SIZE && !uploadingFileName)) {
      preloader.setManual();
      preloader.attach(downloadDiv);
      preloader.preloader.classList.add('manual');
      preloader.setDownloadFunction(load);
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

  const addByteProgress = (promise: CancellablePromise<any>) => {
    docDiv.classList.add('downloading');

    const sizeContainer = document.createElement('span');
    const _bytesContainer = formatBytes(doc.size);
    sizeContainer.style.position = 'absolute';
    sizeContainer.style.insetInlineStart = '0';
    // a transfer that failed or was cancelled leaves the row as it was, as a failed download does; one
    // that is done shows the file once its progress has come round to the end
    promise.then(() => preloader?.whenCaughtUp()).then(onLoad, () => docDiv.classList.remove('downloading')).finally(() => {
      // sizeContainer.replaceWith(bytesContainer);
      bytesContainer.style.visibility = '';
      sizeContainer.remove();
      // b && b.classList.remove('hide');
    });

    // b && b.classList.add('hide');

    const format = (bytes: number) => formatBytes(bytes);
    let d = format(0);
    bytesContainer.style.visibility = 'hidden';
    // bytesContainer.replaceWith(sizeContainer);
    sizeContainer.append(d, bytesJoiner, _bytesContainer);
    bytesContainer.parentElement.append(sizeContainer);
    promise.addNotifyListener((progress: Progress) => {
      const _d = format(progress.done);
      d.replaceWith(_d);
      d = _d;
    });
  };

  // ! DO NOT USE ASYNC/AWAIT HERE ! SAFARI WON'T LET DOWNLOAD THE FILE BECAUSE OF ASYNC
  const load = (e?: Event, onlyAttach?: boolean) => {
    const save = !e || e.isTrusted;
    const doc = (docDiv as any).doc;
    // * (the message the row stands for now: the sent one, once a row of one being sent is kept for it)
    const rowMessage: Message.message = (docDiv as any).message;
    // const doc = await managers.appDocsManager.getDoc(docDiv.dataset.docId);
    let download: CancellablePromise<any>;
    const queueId = hotReloadGuard.appImManager.chat?.bubbles?.lazyLoadQueue.queueId;
    // * (whatever its type says it is)
    const ipRevealing = isIpRevealingMimeType(doc.mime_type) || isIpRevealingExtension(ext);
    const warnOfSaved = () => {
      if(ipRevealing) warnOfSavedIpRevealing();
    };

    const pdfCacheKey = `pdf-${doc.id}`;
    // * pressed from the keyboard: the keyboard follows it into the document, and comes back here after
    // * (or by an assistive technology, whose click no pointer made: `detail` 0, whatever input came last)
    const pdfOpener = Modes.a11y && (!isLastInputPointer() || (e?.type === 'click' && (e as MouseEvent).detail === 0)) ? icoDiv : undefined;
    if(onlyAttach) {
      download = appDownloadManager.attachToDownloadToDisc(doc);
    } else if(!save) {
      download = appDownloadManager.downloadToDisc({media: doc, queueId}, true);
    } else if(isMarkdown(doc)) {
      takePress(e); // * opened here: nothing else of the message (the media viewer of its album) takes the press too
      download = appDownloadManager.downloadMedia({media: doc, queueId});
      download.then(readBlobAsText).then((raw) => {
        openMarkdownInstantView({
          raw,
          HotReloadGuardProvider: SolidJSHotReloadGuardProvider
        });
      }).catch(noop);
    } else if(isReadable(doc) && hotReloadGuard.showOpenPdfInAppBrowser(pdfCacheKey, pdfOpener)) {
      takePress(e);
      addPdfFileMessage(doc, rowMessage); // * (it stays open while this message has it too)
      return; // * open already: brought forward, not downloaded again
    } else if(isReadable(doc)) {
      takePress(e);
      // never through a URL of this origin (a blob or the service worker): whatever the browser
      // renders there is a document of the app's own — the viewer reads the bytes in a sandbox
      // * the account it is opened in, as it is pressed: a switch while it downloads opens nothing on the other one
      const session = getManagersSession(managers);
      const pressedAt = performance.now();
      // * (kept from its last reading, if it was not long ago, and let go of once nothing shows it, or its message goes)
      const pdfFile = readPdfFile(doc, rowMessage);
      download = pdfFile.load(queueId);
      download.then(() => hotReloadGuard.openPdfInAppBrowser({
        loadFile: pdfFile.load,
        onPageChange: pdfFile.setPage,
        isGone: pdfFile.isGone,
        fileName: doc.file_name || 'PDF',
        cacheKey: pdfCacheKey,
        onDownload: makePdfSave(doc, pdfFile, ipRevealing),
        session,
        opener: pdfOpener,
        returnFocusTo: Modes.a11y ? icoDiv : undefined,
        pressedAt
      })).catch(noop);
    } else if(isViewable(doc)) {
      download = appDownloadManager.downloadMediaURL({media: doc, queueId});
    } else {
      download = appDownloadManager.downloadToDisc({media: doc, queueId});
      warnOfSaved();
    }

    download.catch(() => {
      docDiv.classList.remove('downloading');
    });

    if(downloadDiv) {
      preloader.attach(downloadDiv, true, download);
      addByteProgress(download);
    }
  };

  // * the file on its way when the row is drawn: saved to the disk (streamed), or downloaded whole (read in the app)
  const downloadFileNames = ['1', undefined].map((downloadId) => getDownloadMediaDetails({media: doc, downloadId}).fileName);
  if(await managers.apiFileManager.isDownloading(downloadFileNames)) {
    downloadDiv = docDiv.querySelector('.document-download') || icoDiv;
    // * the save may be over by the time this reaches it: then the file waits for a click
    const promise = appDownloadManager.attachToDownloadToDisc(doc);

    preloader = new ProgressivePreloader();
    preloader.attach(downloadDiv, false, promise);
    preloader.setDownloadFunction(load);
    addByteProgress(promise);
  } else if(!cacheContext.downloaded || uploadingFileName) {
    downloadDiv = docDiv.querySelector('.document-download') || icoDiv;
    preloader = new ProgressivePreloader({
      isUpload: !!uploadingFileName
    });

    if(!uploadingFileName) {
      preloader.construct();
      preloader.setManual();
      preloader.attach(downloadDiv);
      preloader.setDownloadFunction(load);

      if(autoDownloadSize !== undefined && autoDownloadSize >= doc.size) {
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
      return; // * a list selecting its messages takes the press (one from the keyboard too): it selects, nothing opens
    }

    if(preloader) {
      preloader.onClick(e);
    } else if(canOpen) {
      load(e);
    }
  });

  attachToDownloadOfRow.set(docDiv, () => {
    if(preloader?.preloader.classList.contains('manual')) {
      load(undefined, true);
    }
  });

  return docDiv;
}
