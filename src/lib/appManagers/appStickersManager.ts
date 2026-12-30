import type {MyDocument} from '@appManagers/appDocsManager';
import type {DownloadOptions} from '@appManagers/apiFileManager';
import {Document, InputFileLocation, InputStickerSet, MessageEntity, MessagesAllStickers, MessagesFavedStickers, MessagesFeaturedStickers, MessagesFoundStickerSets, MessagesRecentStickers, MessagesStickers, MessagesStickerSet, PhotoSize, StickerPack, StickerSet, StickerSetCovered, Update, VideoSize} from '@layer';
import {Modify} from '@types';
import type AppStorage from '@lib/storage';
import type {AccountDatabase} from '@config/databases/state';
import assumeType from '@helpers/assumeType';
import fixBase64String from '@helpers/fixBase64String';
import forEachReverse from '@helpers/array/forEachReverse';
import findAndSplice from '@helpers/array/findAndSplice';
import {AppManager} from '@appManagers/manager';
import fixEmoji, {cleanEmoji} from '@lib/richTextProcessor/fixEmoji';
import {removeEmojiTone} from '@vendor/emoji';
import ctx from '@environment/ctx';
import {getEnvironment} from '@environment/utils';
import getDocumentInput from '@appManagers/utils/docs/getDocumentInput';
import getPhotoInput from '@appManagers/utils/photos/getPhotoInput';
import getStickerEffectThumb from '@appManagers/utils/stickers/getStickerEffectThumb';
import tsNow from '@helpers/tsNow';
import SearchIndex from '@lib/searchIndex';
import getEmojisInText from '@lib/richTextProcessor/getEmojisInText';
import toArray from '@helpers/array/toArray';
import base64ToBytes from '@helpers/string/base64ToBytes';
import StickerType from '@config/stickerType';
import {ReferenceContext} from '@lib/storages/references';
import {STICKERS_LOCAL_IDS, STICKERS_LOCAL_IDS_SET, STICKER_LOCAL_SET_ID, MyMessagesStickerSet, MyStickerSetInput} from '@lib/appManagers/utils/stickers/constants';
import {getStickerSetInputByDice, getStickerSetInputById, getStickerSetInputByLocalId, getStickerSetInputByShortName, getStickerSetInputByStickerSet} from '@lib/appManagers/utils/stickers/getStickerSetInput';
import isStickerSetAdded from '@lib/appManagers/utils/stickers/isStickerSetAdded';
import getStickerSetType from '@lib/appManagers/utils/stickers/getStickerSetType';
import filterUnique from '@helpers/array/filterUnique';
import noop from '@helpers/noop';
import App from '@config/app';
import forgetFailedRequest from '@helpers/forgetFailedRequest';
import forgetSettledRequest from '@helpers/forgetSettledRequest';
import OptimisticListChanges from '@appManagers/utils/optimisticListChanges';

const CACHE_TIME = 3600e3;
const SEARCH_STICKERS_LIMIT = 50;
const OLD_FEATURED_STICKERS_LIMIT = 40;
const ARCHIVED_STICKERS_LIMIT = 15;
// Match Desktop's one-second window for batching reads of featured sets.
const READ_FEATURED_STICKERS_DELAY = 1000;

const FAVED_STICKERS_KEY = 'favedStickers:';
const RECENT_STICKERS_KEY = 'recentStickers:';

// * the first character of the key of a search by emoji that reads the user's own sets (getStickersByEmoticon)
const OUR_STICKERS_SEARCH = '1';

export type FoundStickersPage = {
  stickers: MyDocument[],
  nextOffset?: number
};

export class AppStickersManager extends AppManager {
  private storage: AppStorage<Record<Long, MyMessagesStickerSet>, AccountDatabase>;

  private getStickerSetPromises: Map<string, Promise<MyMessagesStickerSet | null>>;
  private getStickersByEmoticonsPromises: {[emoticon: string]: Promise<MyDocument[]> | undefined};

  private greetingStickers: MyDocument[];
  private getGreetingStickersTimeout?: number;
  private getGreetingStickersPromise?: Promise<void>;

  private sounds: Record<string, MyDocument>;
  private getAnimatedEmojiSoundsPromise?: Promise<void>;

  private favedStickers?: MyDocument[];
  private favedStickersChanges = new OptimisticListChanges<MyDocument>();
  private recentStickers?: MyDocument[];
  private installedStickerSets?: StickerSet.stickerSet[];

  private names: Record<string, InputStickerSet.inputStickerSetID>;

  private attachedStickers: Map<string, Promise<StickerSet.stickerSet[]>>;

  private foundStickers: Map<string, Promise<FoundStickersPage>>;

  private featuredUnread: Set<string>;
  private featuredRead: Set<string>;
  private readFeaturedTimeout?: number;

  private indexes: Partial<{
    stickers: SearchIndex<DocId>,
    emojis: SearchIndex<DocId>
  }>;

  protected after() {
    this.storage = this.appStoragesManager.getStickerSetsStore();
    this.clear(true);

    this.rootScope.addEventListener('user_auth', () => {
      setTimeout(() => {
        this.getAnimatedEmojiStickerSet();

        Promise.resolve(this.getLocalStickerSet(STICKERS_LOCAL_IDS.GENERIC_ANIMATIONS)).then(async(messagesStickerSet) => {
          for(const doc of messagesStickerSet?.documents || []) {
            await this.apiFileManager.downloadMedia({media: doc as Document.document});
          }
        });
      }, 1000);

      if(!this.getGreetingStickersPromise) {
        this.getGreetingStickersTimeout ??= ctx.setTimeout(() => {
          this.getGreetingStickersTimeout = undefined;
          this.getGreetingSticker(true).catch(noop);
        }, 5000);
      }

      this.rootScope.addEventListener('app_config', () => this.onStickersUpdated('faved', true));
    });

    this.apiUpdatesManager.addMultipleEventsListeners({
      updateNewStickerSet: (update) => {
        const stickerSet = update.stickerset as MyMessagesStickerSet;
        this.saveStickerSet(stickerSet, this.getCacheKey(getStickerSetInputById(stickerSet.set)));
        this.onStickerSetChanged('stickers_installed', stickerSet.set);
      },

      updateRecentStickers: () => this.onStickersUpdated('recent', true),

      // * some trending sets were seen on another device, which ones it does not say: their read marks are
      // asked for again, as tdesktop's api_updates.cpp does — with none unread here, none can change
      updateReadFeaturedStickers: () => {
        if(this.featuredUnread.size) {
          this.getFeaturedStickers().catch(noop);
        }
      },

      updateFavedStickers: () => this.onStickersUpdated('faved', true),

      updateMoveStickerSetToTop: (update) => {
        this.rootScope.dispatchEvent('stickers_top', update.stickerset);
      },

      updateStickerSets: (update) => {
        if(this.installedStickerSets && getStickerSetType(update) === 'stickers') {
          this.getAllStickers(true).catch(noop);
        }
      },

      updateStickerSetsOrder: (update) => {
        this.rootScope.dispatchEvent('stickers_order', {
          type: getStickerSetType(update),
          order: update.order
        });
      }
    });
  }

  public clear = (init?: boolean) => {
    this.installedStickerSets = undefined;
    this.getStickerSetPromises = new Map();
    this.getStickersByEmoticonsPromises = {};
    this.sounds = {};
    this.names = {};
    this.indexes = {};
    this.attachedStickers = new Map();
    this.foundStickers = new Map();
    this.featuredUnread = new Set();
    this.featuredRead = new Set();
    if(this.readFeaturedTimeout) {
      ctx.clearTimeout(this.readFeaturedTimeout);
      this.readFeaturedTimeout = undefined;
    }
  };

  private async onStickersUpdated(type: 'faved' | 'recent', overwrite: boolean) {
    const stickers = await (type === 'faved' ? this.getFavedStickersStickers(overwrite) : this.getRecentStickersStickers(overwrite));
    this.rootScope.dispatchEvent('stickers_updated', {
      type,
      stickers
    });
  }

  public getGreetingSticker(justPreload = false) {
    if(this.getGreetingStickersTimeout) {
      clearTimeout(this.getGreetingStickersTimeout);
      this.getGreetingStickersTimeout = undefined;
    }

    const promise = this.getGreetingStickersPromise ??= forgetFailedRequest(this.getStickersByEmoticon({
      emoticon: '👋⭐️',
      includeServerStickers: true,
      overwrite: true
    }).then((docs) => {
      if(!docs.length) throw 'NO_STICKERS';
      this.greetingStickers = docs.slice() as Document.document[];
      this.greetingStickers.sort((a, b) => Math.random() - Math.random());
    }), () => this.getGreetingStickersPromise, () => this.getGreetingStickersPromise = undefined);

    return promise.then(() => {
      let doc: Document.document | undefined;
      if(!justPreload) {
        doc = this.greetingStickers.shift()!;
        this.greetingStickers.push(doc);
      }

      this.apiFileManager.downloadMedia({media: this.greetingStickers[0]});

      return doc;
    });
  }

  private saveStickers(docs: Document[], context?: ReferenceContext) {
    if(!docs || (docs as any).saved) return docs as MyDocument[];
    (docs as any).saved = true;
    forEachReverse(docs, (doc, idx) => {
      const savedDoc = this.appDocsManager.saveDoc(doc, context);

      if(!savedDoc) docs.splice(idx, 1);
      else docs[idx] = savedDoc;
    });

    return docs as MyDocument[];
  }

  private canUseStickerSetCache(set: MyMessagesStickerSet | undefined, useCache?: boolean): set is MyMessagesStickerSet {
    return !!(set && set.documents?.length && (useCache || (set.refreshTime !== undefined && (Date.now() - set.refreshTime) < CACHE_TIME)));
  }

  public getStickerSet(set: MyStickerSetInput | string, params: Partial<{
    overwrite: boolean,
    useCache: boolean
  }> = {}): MaybePromise<MyMessagesStickerSet | null> {
    if(typeof(set) === 'string') {
      set = this.names[set] || getStickerSetInputByShortName(set);
    }

    const cacheKey = this.getCacheKey(set);
    const loading = this.getStickerSetPromises.get(cacheKey);
    if(loading) {
      return loading;
    }

    if(!params.overwrite) {
      const cachedSet = this.storage.getFromCache(cacheKey);
      if(this.canUseStickerSetCache(cachedSet, params.useCache)) {
        return cachedSet;
      }
    }

    // * settles whatever happens: a promise left pending would be kept for the set until a reload
    const promise = (async(): Promise<MyMessagesStickerSet> => {
      if(!params.overwrite) {
        try {
          const cachedSet = await this.storage.get(cacheKey);
          if(this.canUseStickerSetCache(cachedSet, params.useCache)) {
            delete (cachedSet.documents as any).saved;
            this.saveStickerSetLocal(cachedSet);
            return cachedSet;
          }
        } catch(err) {
          this.log.error('getStickerSet: cached set', cacheKey, err);
        }
      }

      const stickerSet = await this.apiManager.invokeApi('messages.getStickerSet', {
        stickerset: set,
        hash: 0
      }) as MyMessagesStickerSet;

      this.saveStickerSet(stickerSet, cacheKey);
      return stickerSet;
    })().catch((): MyMessagesStickerSet | null => null);

    this.getStickerSetPromises.set(cacheKey, promise);
    return forgetSettledRequest(this.getStickerSetPromises, cacheKey, promise);
  }

  public getLocalStickerSet(id: STICKER_LOCAL_SET_ID) {
    return this.getStickerSet(getStickerSetInputByLocalId(id));
  }

  public getAnimatedEmojiStickerSet() {
    return Promise.all([
      this.getLocalStickerSet(STICKERS_LOCAL_IDS.EMOJI),
      this.getLocalStickerSet(STICKERS_LOCAL_IDS.EMOJI_ANIMATIONS),
      this.getAnimatedEmojiSounds(),
      this.getLocalStickerSet(STICKERS_LOCAL_IDS.GENERIC_ANIMATIONS)
    ]).then(([emoji, animations]) => {
      return {emoji, animations};
    });
  }

  public getAnimatedEmojiSounds(overwrite?: boolean) {
    if(this.getAnimatedEmojiSoundsPromise && !overwrite) return this.getAnimatedEmojiSoundsPromise;
    const promise = this.getAnimatedEmojiSoundsPromise = forgetFailedRequest(Promise.all([
      this.apiManager.getAppConfig(overwrite),
      this.apiManager.getConfig()
    ]).then(([appConfig, config]) => {
      if(this.getAnimatedEmojiSoundsPromise !== promise) {
        return;
      }

      for(const emoji in appConfig.emojies_sounds) {
        const sound = appConfig.emojies_sounds[emoji];
        const bytes = base64ToBytes(sound.file_reference_base64);

        const doc = this.appDocsManager.saveDoc({
          _: 'document',
          pFlags: {},
          id: sound.id,
          access_hash: sound.access_hash,
          attributes: [{
            _: 'documentAttributeAudio',
            duration: 1,
            pFlags: {
              voice: true
            }
          }],
          date: 0,
          dc_id: config.this_dc,
          file_reference: bytes,
          mime_type: 'audio/ogg'
        }, {
          type: 'emojiesSounds'
        });

        this.sounds[emoji] = doc;
      }
    }), () => this.getAnimatedEmojiSoundsPromise, () => this.getAnimatedEmojiSoundsPromise = undefined);

    return promise;
  }

  public async getRecentStickers(overwrite?: boolean): Promise<Modify<MessagesRecentStickers.messagesRecentStickers, {
    stickers: Document[]
  }>> {
    const res = await this.apiManager.invokeApiHashable({
      method: 'messages.getRecentStickers',
      processResult: (res) => {
        assumeType<MessagesRecentStickers.messagesRecentStickers>(res);

        this.recentStickers = res.stickers as MyDocument[];
        this.saveStickers(res.stickers, {type: 'recentStickers'});
        return res;
      },
      overwrite
    });

    return res;
  }

  public getRecentStickersStickers(overwrite?: boolean) {
    if(overwrite) this.recentStickers = undefined;
    else if(this.recentStickers) return this.recentStickers;
    return this.getRecentStickers(overwrite).then(() => this.recentStickers ?? []);
  }

  public async saveRecentSticker(docId: DocId, unsave = false, attached?: boolean) {
    await this.getRecentStickersStickers();

    const doc = this.appDocsManager.getDoc(docId);

    const recentStickers = this.recentStickers ??= [];
    findAndSplice(recentStickers, (_doc) => _doc.id === docId);
    if(!unsave) {
      recentStickers.unshift(doc);

      const docEmoticon = doc.stickerEmojiRaw ? fixEmoji(doc.stickerEmojiRaw) : undefined;
      for(const emoticon in this.getStickersByEmoticonsPromises) {
        const promise = this.getStickersByEmoticonsPromises[emoticon];
        promise?.then((stickers) => {
          const _doc = findAndSplice(stickers, (_doc) => _doc.id === doc.id);
          if(_doc) {
            stickers.unshift(_doc);
          } else if(docEmoticon && emoticon.includes(docEmoticon)) {
            stickers.unshift(doc);
          }
        }, noop);
      }
    }

    this.rootScope.dispatchEvent('sticker_updated', {type: 'recent', faved: !unsave, document: doc});

    if(unsave) {
      this.onStickersUpdated('recent', false);
    }

    return this.apiFileManager.invokeApiWithReference({
      context: doc,
      change: true,
      key: RECENT_STICKERS_KEY + doc.id,
      callback: () => this.apiManager.invokeApi('messages.saveRecentSticker', {
        id: getDocumentInput(doc),
        unsave,
        attached
      })
    });
  }

  public getAnimatedEmojiSticker(emoji: string, isAnimation?: boolean) {
    const id = isAnimation ? STICKERS_LOCAL_IDS.EMOJI_ANIMATIONS : STICKERS_LOCAL_IDS.EMOJI;
    const cacheKey = this.getCacheKey(getStickerSetInputByLocalId(id));
    const stickerSet = this.storage.getFromCache(cacheKey);
    if(!stickerSet?.documents) return;

    if(isAnimation) {
      if(['🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎'].includes(emoji)) {
        emoji = '❤️';
      }
    }

    emoji = cleanEmoji(emoji);
    const pack = stickerSet.packs.find((p) => p.emoticon === emoji);
    return pack ? this.appDocsManager.getDoc(pack.documents[0]) : undefined;
  }

  public getAnimatedEmojiSoundDocument(emoji: string) {
    return this.sounds[cleanEmoji(emoji)];
  }

  public preloadAnimatedEmojiSticker(emoji: string) {
    const preloadEmojiPromise = this.getAnimatedEmojiStickerSet().then(() => {
      return this.getAnimatedEmojiSticker(emoji);
    });

    return Promise.all([
      preloadEmojiPromise,
      this.preloadAnimatedEmojiStickerAnimation(emoji)
    ]).then(([doc, a]) => {
      return {
        doc: doc,
        animation: a?.doc,
        sound: a?.sound
      };
    });
  }

  public preloadAnimatedEmojiStickerAnimation(emoji: string) {
    return this.getAnimatedEmojiStickerSet().then(() => {
      return this.getAnimatedEmojiSticker(emoji, true);
    }).then((doc) => {
      if(!doc) {
        return;
      }

      const sound = this.getAnimatedEmojiSoundDocument(emoji);
      return Promise.all([
        this.preloadSticker(doc.id),
        sound ? this.preloadSticker(sound.id) : undefined
      ]).then(() => {
        return {doc, sound};
      });
    });
  }

  public preloadSticker(docId: DocId, isPremiumEffect?: boolean) {
    const doc = this.appDocsManager.getDoc(docId);
    return this.apiFileManager.downloadMedia({media: doc, thumb: isPremiumEffect ? doc.video_thumbs?.[0] as Extract<VideoSize, VideoSize.videoSize> : undefined});
  }

  public getEmojisSearchIndex() {
    return this.indexes.emojis;
  }

  private indexStickerSet(stickerSet: MessagesStickerSet.messagesStickerSet) {
    const isEmojis = stickerSet.set.pFlags.emojis;
    const index = this.indexes[isEmojis ? 'emojis' : 'stickers'] ??= new SearchIndex({minChars: 2, fullWords: true});

    const map: Map<DocId, string[]> = new Map();
    stickerSet.keywords.forEach((keyword) => {
      map.set(keyword.document_id, keyword.keyword.slice());
    });

    stickerSet.packs.forEach((pack) => {
      const emoticon = cleanEmoji(pack.emoticon);
      pack.documents.forEach((docId) => {
        let array = map.get(docId);
        if(!array) {
          map.set(docId, array = []);
        }

        array.push(emoticon);
      });
    });

    const shouldRemove = !isStickerSetAdded(stickerSet.set);
    map.forEach((keywords, docId) => {
      index.indexObjectArray(docId as DocId, shouldRemove ? [] : keywords);
    });
  }

  private getCacheKey(input: MyStickerSetInput) {
    return JSON.stringify(input);
  }

  private saveStickerSetLocal(stickerSet: MessagesStickerSet.messagesStickerSet) {
    const inputStickerSet = getStickerSetInputByStickerSet(stickerSet.set);
    if(stickerSet.set.short_name) {
      this.names[stickerSet.set.short_name] = inputStickerSet as any;
    }

    this.saveStickers(stickerSet.documents, {
      type: 'stickerSet',
      input: inputStickerSet
    });
    this.indexStickerSet(stickerSet);
  }

  private saveStickerSet(res: Omit<MessagesStickerSet.messagesStickerSet, '_'>, cacheKey: string) {
    const newSet: MessagesStickerSet = {
      _: 'messages.stickerSet',
      set: res.set,
      packs: res.packs,
      documents: res.documents as Document[],
      keywords: res.keywords
    };

    let stickerSet = this.storage.getFromCache(cacheKey);
    if(stickerSet) {
      Object.assign(stickerSet, newSet);
    } else {
      stickerSet = this.storage.setToCache(cacheKey, newSet);
    }

    this.saveStickerSetLocal(newSet);

    const needSave = isStickerSetAdded(stickerSet.set) || STICKERS_LOCAL_IDS_SET.has(newSet.set.id as any);
    stickerSet.refreshTime = Date.now();
    this.storage.set({[cacheKey]: stickerSet}, !needSave);
  }

  public getStickerSetThumbDownloadOptions(stickerSet: StickerSet.stickerSet): DownloadOptions {
    const thumb = stickerSet.thumbs!.find((thumb) => thumb._ === 'photoSize') as PhotoSize.photoSize;
    const dcId = stickerSet.thumb_dc_id!;

    const isLottie = thumb.type === 'a';
    const isVideo = thumb.type === 'v';

    const input: InputFileLocation.inputStickerSetThumb = {
      _: 'inputStickerSetThumb',
      stickerset: getStickerSetInputByStickerSet(stickerSet),
      thumb_version: stickerSet.thumb_version!
    };

    return {
      dcId,
      location: input,
      size: thumb.size,
      mimeType: isLottie ? 'application/x-tgsticker' : (isVideo && getEnvironment().IS_WEBM_SUPPORTED ? 'video/webm' : 'image/webp')
    };
  }

  private saveCoveredStickerSets(sets: StickerSetCovered[]) {
    sets.forEach((covered) => {
      const isFull = covered._ === 'stickerSetFullCovered';
      this.saveStickerSet({
        set: covered.set,
        documents: isFull ? covered.documents : [],
        packs: isFull ? covered.packs : [],
        keywords: isFull ? covered.keywords : []
      }, this.getCacheKey(getStickerSetInputById(covered.set)));
    });
  }

  public async getFeaturedStickers() {
    const res = await this.apiManager.invokeApiHashable({
      method: 'messages.getFeaturedStickers',
      processResult: (res) => {
        assumeType<MessagesFeaturedStickers.messagesFeaturedStickers>(res);

        this.saveCoveredStickerSets(res.sets);
        // * the current sets' read marks are the server's, the older sets' stay as their pages said
        // (tdesktop's featuredSetsReceived), and a set seen here that is yet to be sent stays read
        res.sets.forEach((covered) => this.featuredUnread.delete('' + covered.set.id));
        res.unread.forEach((id) => {
          const key = '' + id;
          if(!this.featuredRead.has(key)) {
            this.featuredUnread.add(key);
          }
        });

        return res;
      }
    });

    return res.sets;
  }

  public getOldFeaturedStickers(offset: number) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getOldFeaturedStickers',
      params: {
        offset,
        limit: OLD_FEATURED_STICKERS_LIMIT,
        hash: 0
      },
      processResult: (res) => {
        if(res._ !== 'messages.featuredStickers') {
          return {sets: [] as StickerSetCovered[], nextOffset: undefined as number | undefined};
        }

        this.saveCoveredStickerSets(res.sets);
        res.unread.forEach((id) => this.featuredUnread.add('' + id));

        return {
          sets: res.sets,
          nextOffset: res.sets.length < OLD_FEATURED_STICKERS_LIMIT ? undefined : offset + res.sets.length
        };
      }
    });
  }

  public readFeaturedStickerSets(ids: StickerSet.stickerSet['id'][]) {
    for(const id of ids) {
      const key = '' + id;
      if(this.featuredUnread.delete(key)) {
        this.featuredRead.add(key);
      }
    }

    if(!this.featuredRead.size || this.readFeaturedTimeout) {
      return;
    }

    this.readFeaturedTimeout = ctx.setTimeout(() => {
      this.readFeaturedTimeout = undefined;
      const id = [...this.featuredRead];
      this.featuredRead.clear();
      this.apiManager.invokeApi('messages.readFeaturedStickers', {id});
    }, READ_FEATURED_STICKERS_DELAY);
  }

  // Pass a limit of 0 to ask the server for the total without loading a page.
  public getArchivedStickers(offsetId: StickerSet.stickerSet['id'] = 0, limit = ARCHIVED_STICKERS_LIMIT) {
    return this.apiManager.invokeApiSingleProcess({
      method: 'messages.getArchivedStickers',
      params: {
        offset_id: offsetId,
        limit
      },
      processResult: (archived) => {
        const sets = archived.sets.map((covered) => covered.set as StickerSet.stickerSet);
        // * a set kept here as the user's own that the server lists archived was archived on another
        // device: so it is here too, documents kept — or Add, which toggles, would remove it instead
        sets.forEach((set) => {
          if(this.getCachedStickerSets(set).some(({stickerSet}) => isStickerSetAdded(stickerSet.set))) {
            this.onStickerSetArchived(set);
          }
        });

        return {
          count: archived.count,
          sets
        };
      }
    });
  }

  public getPromoPremiumStickers() {
    return this.getStickersByEmoticon({
      emoticon: '⭐️⭐️',
      includeServerStickers: true
    });
  }

  public getPremiumStickers() {
    return this.getStickersByEmoticon({
      emoticon: '📂⭐️',
      includeServerStickers: true
    });
  }

  public getFavedStickers(overwrite?: boolean) {
    return this.apiManager.invokeApiHashable({
      method: 'messages.getFavedStickers',
      processResult: (favedStickers) => {
        assumeType<MessagesFavedStickers.messagesFavedStickers>(favedStickers);
        this.saveStickers(favedStickers.stickers, {type: 'favedStickers'});
        this.favedStickers = favedStickers.stickers as MyDocument[];
        return favedStickers;
      },
      overwrite
    });
  }

  public getFavedStickersStickers(overwrite?: boolean) {
    if(overwrite) this.favedStickers = undefined;
    else if(this.favedStickers) return this.favedStickers;
    return this.getFavedStickers(overwrite).then(() => this.favedStickers ?? []);
  }

  /**
   * The faved or the recent stickers read from the server for the fresh file references of their documents alone (the
   * references storage's refresh): the list kept here stays as it is. It may hold a change the server has yet to take -
   * one gone back for a fresh reference among them - which the server's list put in its place would drop.
   */
  public refreshStickersReferences(type: 'faved' | 'recent') {
    const request = type === 'faved' ?
      this.apiManager.invokeApiSingle('messages.getFavedStickers', {hash: 0}) :
      this.apiManager.invokeApiSingle('messages.getRecentStickers', {hash: 0});
    return request.then((res) => {
      assumeType<MessagesFavedStickers.messagesFavedStickers | MessagesRecentStickers.messagesRecentStickers>(res);
      this.saveStickers(res.stickers, {type: type === 'faved' ? 'favedStickers' : 'recentStickers'});
    });
  }

  public getFavedStickersLimit() {
    return this.apiManager.getLimit('favedStickers');
  }

  public async faveSticker(docId: DocId, unfave = false) {
    if(!this.favedStickers) {
      await this.getFavedStickersStickers();
    }

    const limit = await this.getFavedStickersLimit();

    const doc = this.appDocsManager.getDoc(docId);
    const favedStickers = this.favedStickers ??= [];
    const {change, limitReached} = this.favedStickersChanges.make(favedStickers, doc, unfave, limit);

    this.rootScope.dispatchEvent('sticker_updated', {type: 'faved', faved: !unfave, document: doc, limitReached});

    return this.apiFileManager.invokeApiWithReference({
      context: doc,
      change: true,
      key: FAVED_STICKERS_KEY + doc.id,
      callback: () => this.apiManager.invokeApi('messages.faveSticker', {
        id: getDocumentInput(doc),
        unfave
      })
    }).then(() => {
      this.favedStickersChanges.answer(change);
      if(unfave) {
        this.onStickersUpdated('faved', true);
      }
    }, (err) => {
      const faved = this.favedStickersChanges.revert(change, this.favedStickers);
      if(faved) {
        this.rootScope.dispatchEvent('stickers_updated', {type: 'faved', stickers: faved, reverted: true});
      }

      throw err;
    });
  }

  /**
   * A set is cached under its id and, once opened by its link (`t.me/addstickers/...`), under its short name
   * as well — two separate copies, both of which have to follow the set's state.
   */
  private getCachedStickerSets(set: StickerSet.stickerSet) {
    const inputs: MyStickerSetInput[] = [getStickerSetInputByStickerSet(set)];
    if(set.short_name) {
      inputs.push(getStickerSetInputByShortName(set.short_name));
    }

    return inputs.map((input) => {
      const cacheKey = this.getCacheKey(input);
      return {stickerSet: this.storage.getFromCache(cacheKey), cacheKey};
    }).filter((entry): entry is {stickerSet: MyMessagesStickerSet, cacheKey: string} => !!entry.stickerSet);
  }

  private updateStickerSet(set: StickerSet.stickerSet, update: (set: StickerSet.stickerSet) => void, forget?: boolean) {
    const cached = this.getCachedStickerSets(set);
    if(!cached.length) {
      update(set);
      return set;
    }

    cached.forEach(({stickerSet, cacheKey}) => {
      update(stickerSet.set);
      this.saveStickerSetLocal(stickerSet);
      if(forget) {
        this.storage.delete(cacheKey, true);
      }
    });

    return cached[0].stickerSet.set;
  }

  private getKeptStickerSet(set: StickerSet.stickerSet) {
    return this.getCachedStickerSets(set)[0]?.stickerSet.set ?? set;
  }

  public async toggleStickerSet(set: StickerSet.stickerSet) {
    set = this.getKeptStickerSet(set);
    if(!isStickerSetAdded(set)) {
      return this.installStickerSet(set, false);
    }

    const res = await this.apiManager.invokeApi('messages.uninstallStickerSet', {
      stickerset: getStickerSetInputByStickerSet(set)
    });

    if(res) {
      this.onStickerSetUninstalled(set);
      return true;
    }

    return false;
  }

  public archiveStickerSet(set: StickerSet.stickerSet) {
    return this.installStickerSet(set, true);
  }

  private async installStickerSet(set: StickerSet.stickerSet, archived: boolean) {
    const result = await this.apiManager.invokeApi('messages.installStickerSet', {
      stickerset: getStickerSetInputByStickerSet(set),
      archived
    });

    if(archived) {
      this.onStickerSetArchived(set);
    } else {
      set = this.updateStickerSet(set, (set) => {
        delete set.pFlags.archived;
        set.installed_date = tsNow(true);
      });
      this.onStickerSetChanged('stickers_installed', set);
    }

    if(result._ === 'messages.stickerSetInstallResultArchive') {
      result.sets.forEach((covered) => this.onStickerSetArchived(covered.set));
    }

    return true;
  }

  private onStickerSetUninstalled(set: StickerSet.stickerSet) {
    set = this.updateStickerSet(set, (set) => {
      delete set.installed_date;
    }, true);
    this.onStickerSetChanged('stickers_deleted', set);
  }

  private onStickerSetArchived(set: StickerSet.stickerSet) {
    set = this.updateStickerSet(set, (set) => {
      set.pFlags.archived = true;
      set.installed_date ||= tsNow(true);
    }, true);
    this.onStickerSetChanged('stickers_deleted', set);
  }

  /**
   * A set added to the user's or taken out of them: every list of sets is told, and the searches by emoji that read the
   * user's own sets (the composer's suggestions, the panel's search) are made anew from now on - kept, they would go on
   * suggesting a removed set's stickers, and none of an added one's, for the emoji searched before
   */
  private onStickerSetChanged(name: 'stickers_installed' | 'stickers_deleted', set: StickerSet.stickerSet) {
    if(this.installedStickerSets && getStickerSetType(set) === 'stickers') {
      this.installedStickerSets = this.installedStickerSets.filter((installed) => installed.id !== set.id);
      if(name === 'stickers_installed') this.installedStickerSets.push(set);
    }

    for(const cacheKey in this.getStickersByEmoticonsPromises) {
      if(cacheKey[0] === OUR_STICKERS_SEARCH) {
        delete this.getStickersByEmoticonsPromises[cacheKey];
      }
    }

    this.rootScope.dispatchEvent(name, set);
  }

  public setStickerSetsAdded(sets: StickerSet.stickerSet[], added: boolean) {
    return Promise.all(sets.map((set) => {
      return isStickerSetAdded(this.getKeptStickerSet(set)) === added ? false : this.toggleStickerSet(set);
    }));
  }

  public async searchStickerSets(query: string, excludeFeatured = true) {
    const flags = excludeFeatured ? 1 : 0;
    const res = await this.apiManager.invokeApiHashable({
      method: 'messages.searchStickerSets',
      params: {
        flags,
        exclude_featured: excludeFeatured || undefined,
        q: query
      },
      processResult: (res) => {
        assumeType<MessagesFoundStickerSets.messagesFoundStickerSets>(res);

        this.saveCoveredStickerSets(res.sets);

        return res;
      }
    });

    const foundSaved: StickerSetCovered[] = [];
    const cache = this.storage.getCache();
    for(const id in cache) {
      const cached = cache[id];
      if(!cached) {
        continue;
      }

      const {set} = cached;

      if(set.title.toLowerCase().includes(query.toLowerCase()) && !res.sets.find((c) => c.set.id === set.id)) {
        foundSaved.push({_: 'stickerSetNoCovered', set});
      }
    }

    return res.sets.concat(foundSaved);
  }

  private processAllStickersResult = (allStickers: MessagesAllStickers) => {
    assumeType<MessagesAllStickers.messagesAllStickers>(allStickers);

    return allStickers;
  };

  public getAllStickers(refresh = false) {
    const previous = this.installedStickerSets;
    // Keep the request key stable across hashes so an update can supersede an in-flight read.
    const options = {cacheKey: 'installed', overwrite: refresh};
    return this.apiManager.invokeApiHashable({
      method: 'messages.getAllStickers',
      options,
      processResult: this.processAllStickersResult
    }).then((result) => {
      // An install or removal made while the list was in flight takes precedence.
      if(previous !== this.installedStickerSets) return result;
      this.installedStickerSets = result.sets;
      if(previous) {
        const installed = new Set(result.sets.map((set) => set.id));
        for(const set of previous) {
          if(!installed.has(set.id) && isStickerSetAdded(this.getKeptStickerSet(set))) this.onStickerSetUninstalled(set);
        }
      }

      return result;
    });
  }

  public getEmojiStickers() {
    return this.apiManager.invokeApiHashable({
      method: 'messages.getEmojiStickers',
      processResult: this.processAllStickersResult
    });
  }

  private onPreloadStickerSetsResult = (allStickers: MessagesAllStickers) => {
    const sets = (allStickers as MessagesAllStickers.messagesAllStickers).sets;
    const promises = sets.map((set) => this.getStickerSet(getStickerSetInputByStickerSet(set), {useCache: true}));
    return Promise.all(promises);
  };

  public preloadStickerSets() {
    return this.getAllStickers().then(this.onPreloadStickerSetsResult);
  }

  public preloadEmojiSets() {
    return this.getEmojiStickers().then(this.onPreloadStickerSetsResult);
  }

  // TODO: detect "🤷" by "🤷‍♂️"
  public getStickersByEmoticon({
    emoticon,
    includeOurStickers,
    includeServerStickers,
    excludePremiumEffectStickers,
    overwrite
  }: {
    emoticon: string | string[],
    includeOurStickers?: boolean,
    includeServerStickers?: boolean,
    excludePremiumEffectStickers?: boolean,
    overwrite?: boolean
  }) {
    // a set is found by its emoji whatever the skin tone, as in tdlib
    const emoticonArray = toArray(emoticon).map((emoji) => fixEmoji(removeEmojiTone(emoji))).filter(Boolean);
    emoticon = emoticonArray.join('');
    const cacheKey = (includeOurStickers ? OUR_STICKERS_SEARCH : '0') + (includeServerStickers ? '1' : '0') + emoticon;
    const cached = this.getStickersByEmoticonsPromises[cacheKey];
    if(cached && !overwrite) {
      return cached;
    }

    const promise = Promise.all([
      includeServerStickers ? this.apiManager.invokeApiHashable({
        method: 'messages.getStickers',
        params: {
          emoticon
        },
        processResult: (stickers) => stickers,
        overwrite
      }) : undefined,
      includeOurStickers ? this.preloadStickerSets() : [],
      includeOurStickers ? this.getRecentStickers() : undefined
    ]).then(([messagesStickers, installedSets, recentStickers]) => {
      const foundStickers = messagesStickers ?
        this.saveStickers(
          (messagesStickers as MessagesStickers.messagesStickers).stickers,
          {type: 'stickerSearch', emoticon}
        ) :
        [];
      const cachedStickersAnimated: Document.document[] = [], cachedStickersStatic: Document.document[] = [];

      const cleanEmoticons = emoticonArray.map(cleanEmoji);
      const iteratePacks = (packs: StickerPack.stickerPack[]) => {
        const cleanPacks = packs.map(({emoticon, documents}) => ({emoticon: cleanEmoji(emoticon), documents}));
        for(const emoticon of cleanEmoticons) {
          for(const pack of cleanPacks) {
            if(pack.emoticon.includes(emoticon)) {
              for(const docId of pack.documents) {
                const doc = this.appDocsManager.getDoc(docId);
                (doc.animated ? cachedStickersAnimated : cachedStickersStatic).push(doc);
              }
            }
          }
        }
      };

      if(recentStickers) {
        iteratePacks(recentStickers.packs);
        const stickers = recentStickers.stickers;
        [cachedStickersAnimated, cachedStickersStatic].forEach((s) => {
          s.sort((a, b) => stickers.indexOf(a) - stickers.indexOf(b));
        });
      }

      let incomplete = false;
      for(const set of installedSets) {
        if(set) {
          iteratePacks(set.packs);
        } else {
          incomplete = true;
        }
      }

      if(incomplete && this.getStickersByEmoticonsPromises[cacheKey] === promise) {
        delete this.getStickersByEmoticonsPromises[cacheKey];
      }

      const stickers = [...new Set(cachedStickersAnimated.concat(cachedStickersStatic, foundStickers))]/* .filter((doc) => !doc.animated) */;
      return this.filterShowableStickers(stickers, excludePremiumEffectStickers);
    });

    return this.getStickersByEmoticonsPromises[cacheKey] = forgetFailedRequest(
      promise,
      () => this.getStickersByEmoticonsPromises[cacheKey],
      () => delete this.getStickersByEmoticonsPromises[cacheKey]
    );
  }

  private filterShowableStickers(stickers: MyDocument[], excludePremiumEffectStickers?: boolean) {
    forEachReverse(stickers, (sticker, idx, arr) => {
      if((sticker.sticker === StickerType.WebM && !getEnvironment().IS_WEBM_SUPPORTED) ||
        (excludePremiumEffectStickers && !this.rootScope.premium && getStickerEffectThumb(sticker))) {
        arr.splice(idx, 1);
      }
    });

    return stickers;
  }

  private async splitSearchQuery(query: string): Promise<string[]> {
    query = query.trim();
    if(!query) {
      return [];
    }

    let emojis = getEmojisInText(query);
    if(!emojis.length) {
      emojis = (await this.appEmojiManager.prepareAndSearchEmojis({q: query, limit: 200, minChars: 1})).map(({emoji}) => emoji);
    }

    return emojis;
  }

  public async searchStickers(query: string): Promise<MyDocument[]> {
    return this.getStickersByEmoticon({
      emoticon: await this.splitSearchQuery(query),
      includeOurStickers: true
    });
  }

  // Browsers do not expose the input method language that Desktop sends, so use the same languages as local emoji keyword search.
  private getStickersSearchLangCodes() {
    return filterUnique([this.networkerFactory.language, App.langPackCode]);
  }

  public searchStickersOnServer(
    query: string,
    offset = 0,
    overwrite?: boolean,
    langCodes = this.getStickersSearchLangCodes()
  ): Promise<FoundStickersPage> {
    query = query.trim();
    if(!query) {
      return Promise.resolve({stickers: []});
    }

    const key = [langCodes.join(','), offset, query].join('\n');
    const cached = this.foundStickers.get(key);
    if(cached && !overwrite) {
      return cached;
    }

    const promise = forgetFailedRequest(this.apiManager.invokeApi('messages.searchStickers', {
      q: query,
      emoticon: '',
      lang_code: langCodes,
      offset,
      limit: SEARCH_STICKERS_LIMIT,
      hash: 0
    }).then((found): FoundStickersPage => {
      const stickers = found._ === 'messages.foundStickers' ?
        this.saveStickers(found.stickers, {type: 'stickerSearchQuery', q: query, offset, langCodes}) :
        [];

      return {
        stickers: this.filterShowableStickers(stickers.slice()),
        nextOffset: found.next_offset !== undefined && found.next_offset > offset ? found.next_offset : undefined
      };
    }), () => this.foundStickers.get(key), () => this.foundStickers.delete(key));

    this.foundStickers.set(key, promise);
    return promise;
  }

  public clearRecentStickers() {
    // * a change on its way, sent once more for a fresh reference after the clear, would fill the list again
    this.apiFileManager.supersedeReferenceRequests(RECENT_STICKERS_KEY);
    if(this.recentStickers) {
      this.recentStickers.length = 0;
      this.onStickersUpdated('recent', false);
    }

    return this.apiManager.invokeApi('messages.clearRecentStickers');
  }

  public reorderStickerSets(order: StickerSet.stickerSet['id'][], emojis?: boolean, masks?: boolean) {
    return this.apiManager.invokeApi('messages.reorderStickerSets', {
      emojis,
      masks,
      order
    }).then(() => {
      this.apiUpdatesManager.processLocalUpdate({
        _: 'updateStickerSetsOrder',
        order,
        pFlags: {
          emojis: emojis || undefined,
          masks: masks || undefined
        }
      });
    });
  }

  public getAttachedStickers(type: 'photo' | 'document', id: Long) {
    const key = type + '_' + id;
    let promise = this.attachedStickers.get(key);
    if(promise) {
      return promise;
    }

    promise = this.apiManager.invokeApi('messages.getAttachedStickers', {
      media: type === 'photo' ? {
        _: 'inputStickeredMediaPhoto',
        id: getPhotoInput(this.appPhotosManager.getPhoto(id))
      } : {
        _: 'inputStickeredMediaDocument',
        id: getDocumentInput(this.appDocsManager.getDoc(id))
      }
    }).then((coveredSets) => {
      return coveredSets.map((covered) => covered.set as StickerSet.stickerSet);
    }, (err) => {
      this.attachedStickers.delete(key);
      throw err;
    });

    this.attachedStickers.set(key, promise);
    return promise;
  }

  public getStickerSetByDice(emoticon: string) {
    return this.getStickerSet(getStickerSetInputByDice(emoticon));
  }
}
