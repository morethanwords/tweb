/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {Document, PhotoSize, WallPaper, WallPaperSettings} from '@layer';
import {ReferenceContext} from '@lib/storages/references';
import {getFullDate} from '@helpers/date/getFullDate';
import isObject from '@helpers/object/isObject';
import safeReplaceArrayInObject from '@helpers/object/safeReplaceArrayInObject';
import {AppManager} from '@appManagers/manager';
import wrapPlainText from '@lib/richTextProcessor/wrapPlainText';
import assumeType from '@helpers/assumeType';
import {getEnvironment} from '@environment/utils';
import MTProtoMessagePort from '@lib/mainWorker/mainMessagePort';
import getDocumentInputFileLocation from '@appManagers/utils/docs/getDocumentInputFileLocation';
import getDocumentURL from '@appManagers/utils/docs/getDocumentURL';
import makeError from '@helpers/makeError';
import {EXTENSION_MIME_TYPE_MAP, MIME_TYPE_ALIASES, MIME_TYPE_EXTENSION_MAP} from '@environment/mimeTypeMap';
import {QUALITY_FILE_MIME_TYPE, THUMB_TYPE_FULL} from '@appManagers/constants';
import tsNow from '@helpers/tsNow';
import appManagersManager from '@appManagers/appManagersManager';
import tryPatchMp4 from '@helpers/fixChromiumMp4';
import StickerType from '@config/stickerType';
import {makeObjectUrlOwner} from '@helpers/objectUrlUtils';
import SharedObjectUrlCache from '@lib/mainWorker/sharedObjectUrlCache';

export type MyDocument = Document.document;

// TODO: если залить картинку файлом, а потом перезайти в диалог - превьюшка заново скачается

type WallPaperId = WallPaper.wallPaper['id'];

let uploadWallPaperTempId = 0;
const FIXED_CHROMIUM_MP4_CACHE_LIMIT = 2;
// * a quality file lists a video's segments: some hundred bytes a minute
const HLS_QUALITY_FILE_MAX_SIZE = 8 * 1024 * 1024;
const FIXED_CHROMIUM_MP4_CACHE_BYTES_LIMIT = 32 * 1024 * 1024;

type FixedChromiumMp4CacheEntry = {
  promise: Promise<string>,
  url?: string
};

// * the extensions of each kind of document, as tdesktop's Core::DetectNameType has them, the kind's own first
const VIDEO_EXTENSIONS = 'mp4 3g2 3gp 3gpp avi flv gif h264 m4s m4v mkv mov mpeg mpg ogv vob webm wmv';
const AUDIO_EXTENSIONS = 'mp3 aac ac3 aif aiff amr caf flac m4a m4b mid midi oga ogg opus wav wma';
const KIND_EXTENSIONS: {[type in MyDocument['type']]?: string[]} = Object.fromEntries(Object.entries({
  video: VIDEO_EXTENSIONS,
  gif: VIDEO_EXTENSIONS,
  round: VIDEO_EXTENSIONS,
  audio: AUDIO_EXTENSIONS,
  voice: 'ogg ' + AUDIO_EXTENSIONS,
  photo: 'jpg avif bmp gif heic heif jfif jpeg jxl png svg tif tiff webp',
  sticker: 'webp tgs webm'
}).map(([type, extensions]) => [type, extensions.split(' ')]));

function getFileNameExtension(fileName: string) {
  const dot = fileName.lastIndexOf('.');
  return dot === -1 ? '' : fileName.slice(dot + 1).toLowerCase();
}

/**
 * A document shown as what it is - a video, a GIF, a round or voice message, a track, a picture, a sticker - prints
 * no name of its own, yet is saved under the one its sender gave it, which the sender sets apart from what makes it
 * one. So its name ends in an extension of its kind, as tdesktop's DocumentData::enforceNameType has it: its MIME
 * type's when that is one, the kind's own otherwise. What the document is shown as stays as it is
 */
function enforceDocumentNameType(doc: MyDocument) {
  const extensions = doc.file_name && KIND_EXTENSIONS[doc.type];
  if(!extensions || extensions.includes(getFileNameExtension(doc.file_name))) {
    return;
  }

  const extension = MIME_TYPE_EXTENSION_MAP[MIME_TYPE_ALIASES[doc.mime_type] || doc.mime_type];
  doc.file_name += '.' + (extensions.includes(extension) ? extension : extensions[0]);
}

// let TEST_FILE_REFERENCE = '5436366378309293244', TEST_FILE_REFERENCE_TIMES = 3;

export class AppDocsManager extends AppManager {
  private docs: {
    [docId: DocId]: MyDocument
  };

  private uploadingWallPapers: {
    [id: WallPaperId]: {
      document: MyDocument,
      file: File
    }
  };

  private fixingChromiumMp4: Map<string, FixedChromiumMp4CacheEntry>;
  private fixingChromiumMp4ObjectURLCache: SharedObjectUrlCache<string>;

  private requestingDocParts: {[docId: DocId]: Set<() => void>};

  public altDocsByMainMediaDocument: {[docId: DocId]: Document.document[]};

  protected after() {
    this.docs = {};
    this.uploadingWallPapers = {};
    this.fixingChromiumMp4 = new Map();
    this.fixingChromiumMp4ObjectURLCache = new SharedObjectUrlCache<string>({
      getOwner: (src) => makeObjectUrlOwner('fixed-mp4', this.getAccountNumber(), src),
      maxBytes: FIXED_CHROMIUM_MP4_CACHE_BYTES_LIMIT,
      maxURLs: FIXED_CHROMIUM_MP4_CACHE_LIMIT,
      onEvict: (src, url) => {
        if(this.fixingChromiumMp4.get(src)?.url === url) {
          this.fixingChromiumMp4.delete(src);
        }
      }
    });
    this.requestingDocParts = {};
    this.altDocsByMainMediaDocument = {};

    MTProtoMessagePort.getInstance<false>().addEventListener('serviceWorkerOnline', (online) => {
      if(!online) {
        this.onServiceWorkerFail();
      }
    });
  }

  private onServiceWorkerFail = () => {
    for(const id in this.docs) {
      const doc = this.docs[id];

      if(doc.supportsStreaming) {
        delete doc.supportsStreaming;
        this.thumbsStorage.deleteCacheContext(doc);
      }
    }
  };

  public saveDoc(doc: Document, context?: ReferenceContext, altDocuments?: Document[]): MyDocument {
    if(!doc || doc._ === 'documentEmpty') {
      return;
    }

    // * force it to be string everywhere, at least for HLS streaming
    doc.id = doc.id.toString();

    // if(doc.id === TEST_FILE_REFERENCE) {
    //   console.warn('Testing FILE_REFERENCE_EXPIRED', new Error().stack);
    //   // const bytes = [1, 0, 0, 94, 36, 105, 111, 78, 62, 44, 236, 195, 129, 108, 129, 3, 9, 0, 208, 161, 139, 179, 15, 94, 167];
    //   const bytes = [1, 0, 0, 94, 36, 105, 111, 78, 62, 44, 236, 195, 129, 108, 129, 3, 9, 0, 208, 161, 139, 179, 15, 94, 166];
    //   doc.file_reference = bytes;
    //   if(!--TEST_FILE_REFERENCE_TIMES) {
    //     TEST_FILE_REFERENCE = '';
    //   }
    // }

    if(altDocuments) {
      const saved = altDocuments.map((altDoc) => this.saveDoc(altDoc, context)).filter(Boolean);
      this.altDocsByMainMediaDocument[doc.id] = saved;
      altDocuments.splice(0, altDocuments.length, ...saved);
    }

    const oldDoc = this.docs[doc.id];

    if(doc.file_reference) { // * because we can have a new object w/o the file_reference while sending
      safeReplaceArrayInObject('file_reference', oldDoc, doc);
      this.referencesStorage.saveContext(doc.file_reference, context);
    }

    // console.log('saveDoc', apiDoc, this.docs[apiDoc.id]);
    // if(oldDoc) {
    //   //if(doc._ !== 'documentEmpty' && doc._ === d._) {
    //     if(doc.thumbs) {
    //       if(!oldDoc.thumbs) oldDoc.thumbs = doc.thumbs;
    //       /* else if(apiDoc.thumbs[0].bytes && !d.thumbs[0].bytes) {
    //         d.thumbs.unshift(apiDoc.thumbs[0]);
    //       } else if(d.thumbs[0].url) { // fix for converted thumb in safari
    //         apiDoc.thumbs[0] = d.thumbs[0];
    //       } */
    //     }

    //   //}

    //   return oldDoc;

    //   //return Object.assign(d, apiDoc, context);
    //   //return context ? Object.assign(d, context) : d;
    // }

    if(!oldDoc) {
      this.docs[doc.id] = doc;
    }

    // * exclude from state
    // defineNotNumerableProperties(doc, [/* 'thumbs',  */'type', 'h', 'w', 'file_name',
    // 'file', 'duration', 'downloaded', 'url', 'audioTitle',
    // 'audioPerformer', 'sticker', 'stickerEmoji', 'stickerEmojiRaw',
    // 'stickerSetInput', 'stickerThumbConverted', 'animated', 'supportsStreaming']);

    for(let i = 0, length = doc.attributes.length; i < length; ++i) {
      const attribute = doc.attributes[i];
      switch(attribute._) {
        case 'documentAttributeFilename': {
          doc.file_name = wrapPlainText(attribute.file_name);
          break;
        }

        case 'documentAttributeAudio': {
          if(doc.type === 'round') {
            break;
          }

          doc.duration = attribute.duration;
          doc.type = attribute.pFlags.voice && doc.mime_type === EXTENSION_MIME_TYPE_MAP.ogg ? 'voice' : 'audio';
          break;
        }

        case 'documentAttributeVideo': {
          doc.duration = attribute.duration;
          doc.w = attribute.w;
          doc.h = attribute.h;
          // apiDoc.supportsStreaming = attribute.pFlags?.supports_streaming/*  && apiDoc.size > 524288 */;
          if(/* apiDoc.thumbs &&  */attribute.pFlags.round_message) {
            doc.type = 'round';
          } else /* if(apiDoc.thumbs) */ {
            doc.type = 'video';
          }
          break;
        }

        case 'documentAttributeCustomEmoji':
        case 'documentAttributeSticker': {
          if(attribute.alt !== undefined) {
            doc.stickerEmojiRaw = attribute.alt;
          }

          if(attribute.stickerset) {
            if(attribute.stickerset._ === 'inputStickerSetEmpty') {
              delete attribute.stickerset;
            } else if(attribute.stickerset._ === 'inputStickerSetID') {
              doc.stickerSetInput = attribute.stickerset;
            }
          }

          // * there can be no thumbs, then it is a document
          if(/* apiDoc.thumbs &&  */doc.mime_type === EXTENSION_MIME_TYPE_MAP.webp && (doc.thumbs || getEnvironment().IMAGE_MIME_TYPES_SUPPORTED.has(doc.mime_type))) {
            doc.type = 'sticker';
            doc.sticker = StickerType.Static;
          } else if(doc.mime_type === EXTENSION_MIME_TYPE_MAP.webm) {
            // if(!getEnvironment().IS_WEBM_SUPPORTED) {
            //   break;
            // }

            doc.type = 'sticker';
            doc.sticker = StickerType.WebM;
            doc.animated = true;
          }
          break;
        }

        case 'documentAttributeImageSize': {
          doc.type = 'photo';
          doc.w = attribute.w;
          doc.h = attribute.h;
          break;
        }

        case 'documentAttributeAnimated': {
          if((doc.mime_type === EXTENSION_MIME_TYPE_MAP.gif || doc.mime_type === EXTENSION_MIME_TYPE_MAP.mp4)/*  && apiDoc.thumbs */) {
            doc.type = 'gif';
          }

          doc.animated = true;
          break;
        }
      }
    }

    if(!doc.mime_type) {
      const ext = (doc.file_name || '').split('.').pop();
      const mappedMimeType = ext && EXTENSION_MIME_TYPE_MAP[ext.toLowerCase() as any as MTFileExtension];
      if(mappedMimeType) {
        doc.mime_type = mappedMimeType;
      } else {
        switch(doc.type) {
          case 'gif':
          case 'video':
          case 'round':
            doc.mime_type = EXTENSION_MIME_TYPE_MAP.mp4;
            break;
          case 'sticker':
            doc.mime_type = EXTENSION_MIME_TYPE_MAP.webp;
            break;
          case 'audio':
            doc.mime_type = EXTENSION_MIME_TYPE_MAP.mp3;
            break;
          case 'voice':
            doc.mime_type = EXTENSION_MIME_TYPE_MAP.ogg;
            break;
          default:
            doc.mime_type = 'application/octet-stream';
            break;
        }
      }
    } else if(doc.mime_type === EXTENSION_MIME_TYPE_MAP.pdf) {
      doc.type = 'pdf';
    } else if(doc.mime_type === EXTENSION_MIME_TYPE_MAP.gif) {
      doc.type = 'gif';
    } else if(doc.mime_type === EXTENSION_MIME_TYPE_MAP.tgs && doc.file_name === 'AnimatedSticker.tgs') {
      doc.type = 'sticker';
      doc.animated = true;
      doc.sticker = StickerType.Lottie;
    }

    enforceDocumentNameType(doc);

    if(doc.type === 'voice' || doc.type === 'round') {
      // * the extension of the name it was sent with, which is one of its kind by now
      const ext = doc.file_name?.split('.').pop();
      const date = getFullDate(new Date(doc.date * 1000), {monthAsNumber: true, leadingZero: true}).replace(/[:\.]/g, '-').replace(', ', '_');
      doc.file_name = `${doc.type}_${date}${ext ? '.' + ext : ''}`;
    }

    if(
      appManagersManager.isServiceWorkerOnline &&
      (
        (doc.type === 'gif' && doc.size > 8e6) ||
        doc.type === 'audio' ||
        doc.type === 'video'
      )/*  || doc.mime_type.indexOf('video/') === 0 */
    ) {
      doc.supportsStreaming = true;

      const cacheContext = this.thumbsStorage.getCacheContext(doc);
      // const supportsHlsStreaming = (altDocuments || []).some((doc) => isDocumentHlsQualityFile(doc));

      /**
       * Need to override when supportsHlsStreaming=true as for some reason the message.media
       * comes first without alt_documents, and later comes with them
       */
      if(!cacheContext.url/*  || supportsHlsStreaming */) {
        this.thumbsStorage.setCacheContextURL(doc, undefined, getDocumentURL(doc/* , {supportsHlsStreaming} */), 0);
      }
    } else {
      doc.supportsStreaming = false;
    }

    // for testing purposes
    // doc.supportsStreaming = false;
    // doc.url = ''; // * this will break upload urls

    doc.file_name ||= '';

    /* if(!doc.url) {
      doc.url = this.getFileURL(doc);
    } */

    if(oldDoc) {
      return Object.assign(oldDoc, doc);
    }

    return doc;
  }

  public getDoc(docId: DocId | MyDocument): MyDocument {
    return isObject<MyDocument>(docId) ? docId : this.docs[docId];
  }

  /**
   * A document the service worker asks for by an id out of a URL, which a page or a file being played can name as
   * well: only one the app has, by its id - never an object put in its place
   */
  public getDocById(docId: DocId): MyDocument {
    if((typeof(docId) === 'string' || typeof(docId) === 'number') && Object.prototype.hasOwnProperty.call(this.docs, docId)) {
      return this.docs[docId];
    }
  }

  /** A video's quality file (an HLS playlist of a few kilobytes) the service worker turns into one of its own */
  public downloadHlsQualityFile(docId: DocId) {
    const doc = this.getDocById(docId);
    if(doc?.mime_type !== QUALITY_FILE_MIME_TYPE || doc.size > HLS_QUALITY_FILE_MAX_SIZE) {
      return Promise.reject(makeError('NO_DOC'));
    }

    return this.downloadDoc(doc);
  }

  public downloadDoc(doc: MyDocument, queueId?: number, onlyCache?: boolean) {
    return this.apiFileManager.downloadMedia({
      media: doc,
      queueId,
      onlyCache
    });
  }

  public saveWebPConvertedStrippedThumb(docId: DocId, bytes: Uint8Array) {
    const doc = this.getDoc(docId);
    if(!doc) {
      return;
    }

    const thumb = doc.thumbs && doc.thumbs.find((thumb) => thumb._ === 'photoStrippedSize') as PhotoSize.photoStrippedSize;
    if(!thumb) {
      return;
    }

    doc.pFlags.stickerThumbConverted = true;
    thumb.bytes = bytes;
  }

  public prepareWallPaperUpload(file: File) {
    const id = 'wallpaper-upload-' + ++uploadWallPaperTempId;

    const thumb = {
      _: 'photoSize',
      h: 0,
      w: 0,
      location: {} as any,
      size: file.size,
      type: THUMB_TYPE_FULL
    } as PhotoSize.photoSize;
    let document: MyDocument = {
      _: 'document',
      access_hash: '',
      attributes: [],
      dc_id: 0,
      file_reference: [],
      id,
      mime_type: file.type as MTMimeType,
      size: file.size,
      date: tsNow(true),
      pFlags: {},
      thumbs: [thumb],
      file_name: file.name
    };

    document = this.saveDoc(document);

    this.thumbsStorage.setCacheContextBlob(document, undefined, file, file.size);

    const wallpaper: WallPaper.wallPaper = {
      _: 'wallPaper',
      access_hash: '',
      document: document,
      id,
      slug: id,
      pFlags: {}
    };

    this.uploadingWallPapers[id] = {
      document,
      file
    };

    return wallpaper;
  }

  /**
   * `forChat` — a wallpaper for one chat (messages.setChatWallPaper), which stays out of the
   * account's own list.
   */
  public uploadWallPaper(id: WallPaperId, options: {forChat?: boolean, settings?: WallPaperSettings} = {}) {
    const {document, file} = this.uploadingWallPapers[id];
    delete this.uploadingWallPapers[id];

    const upload = this.apiFileManager.upload({file, fileName: file.name});
    return upload.then((inputFile) => {
      return this.apiManager.invokeApi('account.uploadWallPaper', {
        for_chat: options.forChat || undefined,
        file: inputFile,
        mime_type: file.type,
        settings: options.settings || {
          _: 'wallPaperSettings',
          pFlags: {}
        }
      }).then((wallPaper) => {
        assumeType<WallPaper.wallPaper>(wallPaper);
        wallPaper.document = this.saveDoc(wallPaper.document);
        this.thumbsStorage.moveCacheContext(document, wallPaper.document);

        return wallPaper;
      });
    }).catch((error) => {
      this.thumbsStorage.deleteCacheContext(document);
      throw error;
    });
  }

  /** A prepared wallpaper that will not be uploaded after all. */
  public discardWallPaperUpload(id: WallPaperId) {
    const uploading = this.uploadingWallPapers[id];
    if(!uploading) {
      return;
    }

    delete this.uploadingWallPapers[id];
    this.thumbsStorage.deleteCacheContext(uploading.document);
  }

  public requestDocPart(docId: DocId, dcId: number, offset: number, limit: number) {
    const doc = this.getDocById(docId);
    if(!doc) {
      return Promise.reject(makeError('NO_DOC'));
    }

    const set = this.requestingDocParts[docId] ??= new Set();

    const onFinish = () => {
      if(
        set.delete(cancel) &&
        !set.size &&
        this.requestingDocParts[docId] === set
      ) {
        delete this.requestingDocParts[docId];
      }
    };

    let canceled = false;
    const cancel = () => {
      canceled = true;
      onFinish();
    };

    set.add(cancel);

    const promise = this.apiFileManager.requestFilePart({
      // The caller's dcId can come from the service worker's `stream/` URL, which any
      // page can craft; the saved document already knows which DC it lives on.
      dcId: doc.dc_id ?? dcId,
      location: getDocumentInputFileLocation(doc),
      offset,
      limit,
      checkCancel: () => {
        if(canceled) {
          throw makeError('DOWNLOAD_CANCELED');
        }
      }
    });

    promise.finally(onFinish);

    return promise;
  }

  public cancelDocPartsRequests(docId: DocId) {
    const set = this.requestingDocParts[docId];
    if(!set) {
      return;
    }

    for(const cancel of set) {
      cancel();
    }
  }

  public fixChromiumMp4(src: string) {
    const cached = this.fixingChromiumMp4.get(src);
    if(cached) {
      this.fixingChromiumMp4ObjectURLCache.touch(src);
      return cached.promise;
    }

    const entry: FixedChromiumMp4CacheEntry = {
      promise: undefined
    };
    entry.promise = fetch(src)
    .then((response) => response.arrayBuffer())
    .then((ab) => {
      const u8 = new Uint8Array(ab);
      tryPatchMp4(u8);
      entry.url = this.fixingChromiumMp4ObjectURLCache.create(src, new Blob([u8])).url;
      return entry.url;
    }).catch((error) => {
      if(this.fixingChromiumMp4.get(src) === entry) {
        this.fixingChromiumMp4.delete(src);
        if(entry.url) {
          this.fixingChromiumMp4ObjectURLCache.delete(src, entry.url);
        }
      }
      throw error;
    });
    this.fixingChromiumMp4.set(src, entry);
    return entry.promise;
  }

  public getAltDocsByDocument(docId: DocId) {
    const doc = this.getDocById(docId);
    return doc && this.altDocsByMainMediaDocument[doc.id];
  }
}
