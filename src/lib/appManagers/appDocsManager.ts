/*
 * Originally from:
 * https://github.com/zhukov/webogram
 * Copyright (C) 2014 Igor Zhukov <igor.beatle@gmail.com>
 * https://github.com/zhukov/webogram/blob/master/LICENSE
 */

import {fileNameFromUserString} from '@helpers/string/bidiControls';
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


type WallPaperId = WallPaper.wallPaper['id'];

const docPartId = (docId: DocId, offset: number, limit: number) => `${docId}_${offset}_${limit}`;

let uploadWallPaperTempId = 0;
const FIXED_CHROMIUM_MP4_CACHE_LIMIT = 2;
// An HLS quality file lists the segments and grows by only a few hundred bytes per minute of video.
const HLS_QUALITY_FILE_MAX_SIZE = 8 * 1024 * 1024;
const MAX_MEDIA_POSITIONS = 256; // tdesktop kMaxSavedPlaybackPositions
const FIXED_CHROMIUM_MP4_CACHE_BYTES_LIMIT = 32 * 1024 * 1024;

type FixedChromiumMp4CacheEntry = {
  promise: Promise<string>,
  url?: string
};

const VIDEO_EXTENSIONS = 'mp4 3g2 3gp 3gpp avi flv gif h264 m4s m4v mkv mov mpeg mpg ogv vob webm wmv';
const AUDIO_EXTENSIONS = 'mp3 aac ac3 aif aiff amr caf flac m4a m4b mid midi oga ogg opus wav wma';
const KIND_EXTENSIONS: {[type in NonNullable<MyDocument['type']>]?: string[]} = Object.fromEntries(Object.entries({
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

/** A document shown as a kind (video, GIF, voice, track, picture, sticker) is saved under its sender's name: it must end in an extension of its kind (tdesktop's enforceNameType); what it is shown as stays. */
function enforceDocumentNameType(doc: MyDocument) {
  if(!doc.file_name || !doc.type) {
    return;
  }

  const extensions = KIND_EXTENSIONS[doc.type];
  if(!extensions || extensions.includes(getFileNameExtension(doc.file_name))) {
    return;
  }

  const mimeType = doc.mime_type ? (MIME_TYPE_ALIASES[doc.mime_type] || doc.mime_type) : undefined;
  const extension = mimeType ? MIME_TYPE_EXTENSION_MAP[mimeType] : undefined;
  doc.file_name += '.' + (extension && extensions.includes(extension) ? extension : extensions[0]);
}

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

  public saveDoc(doc: MyDocument, context?: ReferenceContext, altDocuments?: Document[]): MyDocument;
  public saveDoc(doc: Document | undefined, context?: ReferenceContext, altDocuments?: Document[]): MyDocument | undefined;
  public saveDoc(doc: Document | undefined, context?: ReferenceContext, altDocuments?: Document[]): MyDocument | undefined {
    if(!doc || doc._ === 'documentEmpty') {
      return;
    }

    // * force it to be string everywhere, at least for HLS streaming
    doc.id = doc.id.toString();

    if(altDocuments) {
      const saved = altDocuments.map((altDoc) => this.saveDoc(altDoc, context)).filter((altDoc): altDoc is MyDocument => Boolean(altDoc));
      this.altDocsByMainMediaDocument[doc.id] = saved;
      altDocuments.splice(0, altDocuments.length, ...saved);
    }

    const oldDoc = this.docs[doc.id];

    if(doc.file_reference) { // * because we can have a new object w/o the file_reference while sending
      safeReplaceArrayInObject('file_reference', oldDoc, doc);
      this.referencesStorage.saveContext(doc.file_reference, context);
    }

    if(!oldDoc) {
      this.docs[doc.id] = doc;
    }

    for(let i = 0, length = doc.attributes.length; i < length; ++i) {
      const attribute = doc.attributes[i];
      switch(attribute._) {
        case 'documentAttributeFilename': {
          doc.file_name = fileNameFromUserString(wrapPlainText(attribute.file_name));
          break;
        }

        case 'documentAttributeAudio': {
          if(doc.type === 'round') {
            break;
          }

          doc.duration = attribute.duration;
          doc.type = attribute.pFlags.voice ? 'voice' : 'audio';
          break;
        }

        case 'documentAttributeVideo': {
          doc.duration = attribute.duration;
          doc.w = attribute.w;
          doc.h = attribute.h;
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
              delete (attribute as Partial<typeof attribute>).stickerset;
            } else if(attribute.stickerset._ === 'inputStickerSetID') {
              doc.stickerSetInput = attribute.stickerset;
            }
          }

          // * there can be no thumbs, then it is a document
          if(/* apiDoc.thumbs &&  */doc.mime_type === EXTENSION_MIME_TYPE_MAP.webp && (doc.thumbs || getEnvironment().IMAGE_MIME_TYPES_SUPPORTED.has(doc.mime_type))) {
            doc.type = 'sticker';
            doc.sticker = StickerType.Static;
          } else if(doc.mime_type === EXTENSION_MIME_TYPE_MAP.webm) {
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
      // the apps send a voice message with no file name at all
      const ext = doc.file_name ? doc.file_name.split('.').pop() : MIME_TYPE_EXTENSION_MAP[doc.mime_type];
      const date = getFullDate(new Date(doc.date * 1000), {monthAsNumber: true, leadingZero: true}).replace(/[:\.]/g, '-').replace(', ', '_');
      doc.file_name = `${doc.type}_${date}${ext ? '.' + ext : ''}`;
    }

    if(
      appManagersManager.isServiceWorkerOnline &&
      (
        (doc.type === 'gif' && (doc.size ?? 0) > 8e6) ||
        doc.type === 'audio' ||
        doc.type === 'video'
      )/*  || doc.mime_type.indexOf('video/') === 0 */
    ) {
      doc.supportsStreaming = true;

      const cacheContext = this.thumbsStorage.getCacheContext(doc);

      /** Needed with supportsHlsStreaming: message.media first comes without alt_documents, later with them. */
      if(!cacheContext.url/*  || supportsHlsStreaming */) {
        this.thumbsStorage.setCacheContextURL(doc, undefined, getDocumentURL(doc/* , {supportsHlsStreaming} */), 0);
      }
    } else {
      doc.supportsStreaming = false;
    }

    doc.file_name ||= '';

    if(oldDoc) {
      return Object.assign(oldDoc, doc);
    }

    return doc;
  }

  public getDoc(docId: DocId | MyDocument): MyDocument {
    return isObject<MyDocument>(docId) ? docId : this.docs[docId];
  }

  /** Only a document the app has, by id - never an object put in its place. */
  public getDocById(docId: DocId): MyDocument | undefined {
    if((typeof(docId) === 'string' || typeof(docId) === 'number') && Object.prototype.hasOwnProperty.call(this.docs, docId)) {
      return this.docs[docId];
    }
  }

  public downloadHlsQualityFile(docId: DocId) {
    const doc = this.getDocById(docId);
    if(!doc || doc.mime_type !== QUALITY_FILE_MIME_TYPE || (doc.size ?? 0) > HLS_QUALITY_FILE_MAX_SIZE) {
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

  /** `forChat` is a wallpaper for one chat, kept out of the account's own list. */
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
        const savedDoc = this.saveDoc(wallPaper.document);
        if(savedDoc) {
          wallPaper.document = savedDoc;
          this.thumbsStorage.moveCacheContext(document, savedDoc);
        }

        return wallPaper;
      });
    }).catch((error) => {
      this.thumbsStorage.deleteCacheContext(document);
      throw error;
    });
  }

  public discardWallPaperUpload(id: WallPaperId) {
    const uploading = this.uploadingWallPapers[id];
    if(!uploading) {
      return;
    }

    delete this.uploadingWallPapers[id];
    this.thumbsStorage.deleteCacheContext(uploading.document);
  }

  public requestDocPart(docId: DocId, dcId: number, offset: number, limit: number, priority?: number) {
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
      id: docPartId(doc.id, offset, limit),
      location: getDocumentInputFileLocation(doc),
      offset,
      limit,
      priority,
      checkCancel: () => {
        if(canceled) {
          throw makeError('DOWNLOAD_CANCELED');
        }
      }
    });

    promise.finally(onFinish);

    return promise;
  }

  public prioritizeDocPart(docId: DocId, offset: number, limit: number, priority: number) {
    const doc = this.getDocById(docId);
    if(doc) this.apiFileManager.prioritizeDownload(doc.dc_id, docPartId(doc.id, offset, limit), priority);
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

    const promise = fetch(src)
    .then((response) => response.arrayBuffer())
    .then((ab) => {
      const u8 = new Uint8Array(ab);
      tryPatchMp4(u8);
      const url = this.fixingChromiumMp4ObjectURLCache.create(src, new Blob([u8])).url;
      entry.url = url;
      return url;
    }).catch((error) => {
      if(this.fixingChromiumMp4.get(src) === entry) {
        this.fixingChromiumMp4.delete(src);
        if(entry.url) {
          this.fixingChromiumMp4ObjectURLCache.delete(src, entry.url);
        }
      }
      throw error;
    });
    const entry: FixedChromiumMp4CacheEntry = {promise};
    this.fixingChromiumMp4.set(src, entry);
    return promise;
  }

  public getAltDocsByDocument(docId: DocId) {
    const doc = this.getDocById(docId);
    return doc && this.altDocsByMainMediaDocument[doc.id];
  }

  /** `position` is in seconds, 0 forgets it */
  public async saveMediaPosition(docId: DocId, position: number) {
    const {mediaPositions} = await this.appStateManager.getState();
    const positions = mediaPositions.filter(([id]) => id !== docId);
    if(position) positions.push([docId, position]);
    else if(positions.length === mediaPositions.length) return;
    this.appStateManager.pushToState('mediaPositions', positions.slice(-MAX_MEDIA_POSITIONS));
  }
}
