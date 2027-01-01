import type {MyDocument} from '@appManagers/appDocsManager';
import type {SearchSuperContext} from '@components/appSearchSuper';
import rootScope from '@lib/rootScope';
import deferredPromise, {CancellablePromise} from '@helpers/cancellablePromise';
import {IS_APPLE, IS_SAFARI} from '@environment/userAgent';
import {MOUNT_CLASS_TO} from '@config/debug';
import {getAppWindow} from '@helpers/appWindow';
import simulateEvent from '@helpers/dom/dispatchEvent';
import {Document, Message, PhotoSize} from '@layer';
import getAudioTitles from '@appManagers/utils/docs/getAudioTitles';
import IS_TOUCH_SUPPORTED from '@environment/touchSupport';
import I18n from '@lib/langPack';
import SearchListLoader from '@helpers/searchListLoader';
import copy from '@helpers/object/copy';
import deepEqual from '@helpers/object/deepEqual';
import clamp from '@helpers/number/clamp';
import ListenerSetter from '@helpers/listenerSetter';
import MusicListenTracker from '@helpers/musicListenTracker';
import {TabManagers} from '@lib/managers';
import getMediaFromMessage from '@appManagers/utils/messages/getMediaFromMessage';
import getPeerTitle from '@components/wrappers/getPeerTitle';
import appDownloadManager from '@lib/appDownloadManager';
import onMediaLoad from '@helpers/onMediaLoad';
import EventListenerBase from '@helpers/eventListenerBase';
import animationIntersector from '@components/animationIntersector';
import PasscodeLockScreenController from '@components/passcodeLock/passcodeLockScreenController';
import apiManagerProxy from '@lib/apiManagerProxy';
import setCurrentTime from '@helpers/dom/setCurrentTime';
import safePlay from '@helpers/dom/safePlay';
import playOrReload from '@helpers/dom/playOrReload';
import {pinObjectURL} from '@helpers/objectUrl';
import clearMediaElementSource from '@helpers/dom/clearMediaElementSource';
import createMediaMetadataObjectURLPins from '@helpers/mediaMetadataObjectURLPins';
import type {Middleware} from '@helpers/middleware';
import ListLoader, {ListLoaderOptions} from '../helpers/listLoader';
import getVoiceAuthor from '@appManagers/utils/messages/getVoiceAuthor';
import isPlayableDocument from '@appManagers/utils/docs/isPlayableDocument';
import {ChatType, getMessageChatType} from '@components/chat/chatType';
import {getMediaPosition, trackMediaPosition} from '@components/mediaPosition';

// TODO: Safari: проверить стрим, включить его и сразу попробовать включить видео или другую песню
// TODO: Safari: попробовать замаскировать подгрузку последнего чанка
// TODO: Safari: пофиксить момент, когда заканчивается песня и пытаешься включить её заново - прогресс сразу в конце

export type MediaItem = {mid: number, peerId: PeerId};

const SHOULD_USE_SAFARI_FIX = (() => {
  try {
    const match = navigator.userAgent.match(/ Version\/(\d+)/);
    return IS_SAFARI && !!match && +match[1] < 14;
  } catch(err) {
    return false;
  }
})();

const SEEK_OFFSET = 10;

export type MediaSearchContext = SearchSuperContext & Partial<{
  isScheduled: boolean,
  skipSensitive: boolean,
  useSearch: boolean
}>;

type MediaDetails = {
  peerId: PeerId,
  mid: number,
  /** The key under which the media is stored in `this.media` / `this.scheduled`: `mid + (slot ?? 0)` */
  storageKey: number,
  docId: DocId,
  doc: MyDocument,
  message: Message.message,
  consumers?: Set<Middleware>,
  unpin?: () => void,
  clean?: boolean,
  replaced?: boolean,
  load?: CancellablePromise<void>,
  isScheduled?: boolean,
  isSingle?: boolean
};

export type MediaListLoader = ListLoader<MediaItem, Message.message> & {
  goRound: (length: number, dispatchJump?: boolean) => void
  getPrevious: (withOtherSide?: boolean) => MediaItem[]
  getNext: (withOtherSide?: boolean) => MediaItem[]
  cleanup: () => void
  setCurrent: (item: MediaItem) => void
  repositionTo?: (mid: number, peerId: PeerId) => boolean
  getMessage?: (item: MediaItem) => Message.message | undefined
};
export type MediaListLoaderOptions = Omit<ListLoaderOptions<MediaItem, Message.message>, 'loadMore'> & {
  onEmptied?: () => void,
};
export type MediaListLoaderFactory = (options: MediaListLoaderOptions) => MediaListLoader;

export type PlaybackMediaType = 'voice' | 'video' | 'audio';

export type AddMediaArgs = {
  message: Message.message;
  autoload: boolean;
  clean?: boolean;
  middleware?: Middleware;
  /** Overrides the extraction of the document from `message.media` (e.g. poll `solution_media`) */
  doc?: MyDocument;
  /** Disambiguator added to `mid` in the storage key, so sibling media of one message coexist (small fractions: `0.1`, `0.2`). Slotted entries are not reachable via `getMedia` / `playItem`, being no part of a playlist */
  slot?: number;
};

export class AppMediaPlaybackController extends EventListenerBase<{
  play: (details: NonNullable<ReturnType<AppMediaPlaybackController['getPlayingDetails']>>) => void,
  singleMedia: (media?: HTMLMediaElement) => void,
  playbackRestored: () => void,
  pause: () => void,
  playbackParams: (params: ReturnType<AppMediaPlaybackController['getPlaybackParams']>, changed: keyof typeof params) => void,
  stop: () => void
}> {
  private container: HTMLElement;
  private media: Map<PeerId, Map<number, HTMLMediaElement>> = new Map();
  private scheduled: AppMediaPlaybackController['media'] = new Map();
  private mediaDetails: Map<HTMLMediaElement, MediaDetails> = new Map();
  // The viewer releases single playback on entering PiP. Its message follows the video there.
  private singleMediaMessages = new WeakMap<HTMLMediaElement, Message.message>();
  private singleMediaStops = new WeakMap<HTMLMediaElement, VoidFunction>();
  private playingMedia: HTMLMediaElement | undefined;
  private playingMediaType: PlaybackMediaType | undefined;

  private waitingMediaForLoad: Map<PeerId, Map<number, CancellablePromise<void>>> = new Map();
  private waitingScheduledMediaForLoad: AppMediaPlaybackController['waitingMediaForLoad'] = new Map();
  private waitingDocumentsForLoad: {[docId: string]: Set<HTMLMediaElement>} = {};

  public willBePlayedMedia: HTMLMediaElement | undefined;
  private searchContext: MediaSearchContext | undefined;

  private listLoader: MediaListLoader | undefined;
  private listLoaderFactory: MediaListLoaderFactory;

  public volume: number;
  public rememberedVolume: number;
  /** Voice/round-only boost on top of the shared `volume` (WebAudio gain, {@link applyVolumeToMedia}): the 0–100% slider range is `volume`, 100–200% is this boost. Both are clamped to [0, 1] */
  public boost: number;
  public muted: boolean;
  public playbackRate: number;
  public loop: boolean;
  public round: boolean;
  private _volume: number;
  private _boost: number;
  private _muted: boolean;
  private _playbackRate: number;
  private _loop: boolean;
  private _round: boolean;
  private lockedSwitchers: boolean;
  private playbackRates: Record<PlaybackMediaType, number> = {
    voice: 1,
    video: 1,
    audio: 1
  };

  private pip: {video: HTMLVideoElement, inline: boolean, yielded: boolean} | undefined;
  private inlineVideo: HTMLVideoElement | undefined;
  private managers: TabManagers;
  private skipMediaPlayEvent: boolean;
  private resumeAfterCall = false;

  private gainAudioContext: AudioContext;
  private mediaGainMap: WeakMap<HTMLMediaElement, {source: MediaElementAudioSourceNode, gain: GainNode, limiter: DynamicsCompressorNode}> = new WeakMap();

  private musicListenTracker: MusicListenTracker;
  private setMediaMetadata = createMediaMetadataObjectURLPins();

  construct(managers: TabManagers) {
    this.managers = managers;
    this.musicListenTracker = new MusicListenTracker((inputDoc, listenedDuration) => {
      this.managers.appMessagesManager.reportMusicListen(inputDoc, listenedDuration).catch(() => {});
    });
    this.container = document.createElement('div');
    this.container.style.cssText = 'display: none;';
    document.body.append(this.container);

    if(navigator.mediaSession) {
      const actions: {[action in MediaSessionAction]?: MediaSessionActionHandler} = {
        play: this.browserPlay,
        pause: this.browserPause,
        stop: this.browserStop,
        seekbackward: this.browserSeekBackward,
        seekforward: this.browserSeekForward,
        seekto: this.browserSeekTo,
        previoustrack: this.browserPrevious,
        nexttrack: this.browserNext
      };

      for(const action in actions) {
        try {
          navigator.mediaSession.setActionHandler(action as MediaSessionAction, actions[action as MediaSessionAction] ?? null);
        } catch(err) {
          console.warn('MediaSession action is not supported:', action);
        }
      }
    }

    rootScope.addEventListener('document_downloaded', (docId) => {
      const set = this.waitingDocumentsForLoad[docId];
      if(set) {
        for(const media of set) {
          this.onMediaDocumentLoad(media);
        }
      }
    });

    rootScope.addEventListener('media_call', (active) => {
      if(active) {
        this.resumeAfterCall = this.playingMediaType !== 'video' && this.pause();
      } else if(this.resumeAfterCall) {
        this.play();
      }
    });

    rootScope.addEventListener('media_play', () => {
      if(this.skipMediaPlayEvent) {
        this.skipMediaPlayEvent = false;
        return;
      }

      this.pauseOtherMedia();
    });

    const properties: {[key: PropertyKey]: PropertyDescriptor} = {};
    const keys = [
      'volume' as const,
      'boost' as const,
      'muted' as const,
      'playbackRate' as const,
      'loop' as const,
      'round' as const
    ];
    keys.forEach((key) => {
      const _key = ('_' + key) as `_${typeof key}`;
      properties[key] = {
        get: () => this[_key],
        set: (value: number | boolean) => {
          // `volume` and the voice-only boost both stay in [0, 1]; the boost never touches video/music
          if(key === 'volume' || key === 'boost') {
            value = clamp(value as number, 0, 1);
          }

          if(this[_key] === value) {
            return;
          }

          // @ts-ignore
          this[_key] = value;
          if(this.playingMedia && (key !== 'loop' || this.playingMediaType === 'audio') && key !== 'round') {
            if(key === 'volume' || key === 'muted' || key === 'boost') {
              this.applyVolumeToMedia(this.playingMedia, this.getVolumeForType(this.playingMediaType), this.muted, this.playingMediaType);
            } else {
              // @ts-ignore
              this.playingMedia[key] = value;
            }
          }

          if(key === 'playbackRate' && this.playingMediaType !== undefined) {
            this.playbackRates[this.playingMediaType] = value as number;
          }

          this.dispatchEvent('playbackParams', this.getPlaybackParams(), key);
        }
      };
    });
    Object.defineProperties(this, properties);

    this.addEventListener('play', (details) => {
      if(details.doc.type === 'round') {
        animationIntersector.toggleMediaPause(false);
      }

      this.musicListenTracker.onPlay(details);
    });

    this.addEventListener('pause', () => {
      animationIntersector.toggleMediaPause(true);
    });

    this.addEventListener('stop', () => {
      this.musicListenTracker.finish();
    });
  }

  private getOrCreateMediaGain(media: HTMLMediaElement) {
    let entry = this.mediaGainMap.get(media);
    if(entry) return entry;

    try {
      const AC = (window.AudioContext || (window as any).webkitAudioContext) as typeof AudioContext;
      if(!AC) return undefined;
      if(!this.gainAudioContext) this.gainAudioContext = new AC();
      const ctx = this.gainAudioContext;

      const source = ctx.createMediaElementSource(media);
      const gain = ctx.createGain();
      // Brick-wall limiter after the gain — keeps amplified peaks below 0 dB so quadratic
      // boosts raise perceived loudness instead of just clipping to the same ceiling.
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0;
      limiter.release.value = 0.05;
      source.connect(gain);
      gain.connect(limiter);
      limiter.connect(ctx.destination);
      entry = {source, gain, limiter};
      this.mediaGainMap.set(media, entry);

      if(ctx.state === 'suspended') ctx.resume().catch(() => {});

      return entry;
    } catch(e) {
      return undefined;
    }
  }

  private getVolumeForType(mediaType: PlaybackMediaType | undefined) {
    return mediaType === 'voice' ? clamp(this._volume + this._boost, 0, 2) : this._volume;
  }

  /**
   * A video the controller does not play itself (one autoplaying in a chat, a peek at one) sounds as
   * loud as everything else - or is silent, when everything is.
   */
  public applySharedVolume(video: HTMLVideoElement) {
    this.applyVolumeToMedia(video, this.getVolumeForType('video'), this.muted, 'video');
  }

  private applyVolumeToMedia(
    media: HTMLMediaElement,
    volume: number,
    muted: boolean,
    mediaType: PlaybackMediaType | undefined
  ) {
    if(mediaType === 'voice') {
      const entry = this.getOrCreateMediaGain(media);
      if(entry) {
        if(this.gainAudioContext?.state === 'suspended') this.gainAudioContext.resume().catch(() => {});
        // Below 100% linear (natural volume control), above 100% quadratic so the slider
        // delivers perceptual loudness, not just a 2× peak multiplier (e.g. 200% → 4× ≈ +12 dB).
        const amp = volume <= 1 ? volume : volume * volume;
        const target = muted ? 0 : amp;
        try {
          entry.gain.gain.setTargetAtTime(target, this.gainAudioContext.currentTime, 0.01);
        } catch(e) {
          entry.gain.gain.value = target;
        }
        media.volume = 1;
        media.muted = muted;
        return;
      }
    }

    media.volume = Math.min(volume, 1);
    media.muted = muted;
  }

  public getPlaybackParams() {
    // Startup saves the normalized values before construct installs the public getters.
    return {
      volume: this._volume,
      boost: this._boost,
      muted: this._muted,
      playbackRate: this._playbackRate,
      playbackRates: this.playbackRates,
      loop: this._loop,
      round: this._round
    };
  }

  public setPlaybackParams(params: ReturnType<AppMediaPlaybackController['getPlaybackParams']>) {
    this.playbackRates = params.playbackRates;
    this._volume = clamp(params.volume ?? 1, 0, 1);
    this.rememberedVolume = this._volume || 1;
    // older states stored the voice boost inside `volume`: when `boost` is absent, recover it from the part of `volume` above 100%
    this._boost = clamp(params.boost ?? Math.max((params.volume ?? 1) - 1, 0), 0, 1);
    this._muted = params.muted;
    this._playbackRate = params.playbackRate;
    this._loop = params.loop;
    this._round = params.round;
  }

  public seekBackward = (details: MediaSessionActionDetails, media = this.playingMedia) => {
    if(media) {
      setCurrentTime(media, Math.max(0, media.currentTime - (details.seekOffset || SEEK_OFFSET)));
    }
  };

  public seekForward = (details: MediaSessionActionDetails, media = this.playingMedia) => {
    if(media) {
      setCurrentTime(media, Math.min(media.duration, media.currentTime + (details.seekOffset || SEEK_OFFSET)));
    }
  };

  public seekTo = (details: MediaSessionActionDetails, media = this.playingMedia) => {
    if(media && details.seekTime !== undefined) {
      setCurrentTime(media, details.seekTime);
    }
  };

  public addMedia(args: AddMediaArgs): HTMLMediaElement {
    const {message, autoload, clean, doc: docOverride, slot, middleware} = args;
    const peerId = message.peerId!;
    const mid = message.mid!;
    const storageKey = mid + (slot ?? 0);

    const isScheduled = !!message.pFlags.is_scheduled;
    const s = isScheduled ? this.scheduled : this.media;
    const doc = docOverride ?? (getMediaFromMessage(message, true) as Document.document);
    let media = this.getMedia(peerId, storageKey, isScheduled);
    if(media) {
      const details = this.mediaDetails.get(media);
      if(details) {
        const editDate = message.edit_date || 0;
        const knownEditDate = details.message.edit_date || 0;
        // another file is the message's after an edit; a copy from before it (a search under way) must not bring the old file back. An edit that
        // left the date as it was is told by the tab's copy of the message, which takes an edit before the chat hears of it
        const isOlderCopy = editDate < knownEditDate ||
          (editDate === knownEditDate && !this.isMessageFile(message, doc, isScheduled));
        if(!doc || details.docId === doc.id || isOlderCopy) {
          if(editDate > knownEditDate) {
            details.message = message;
          }

          this.bindMediaMiddleware(media, middleware);
          return media;
        }

        this.replaceMedia(media);
      }
    }

    let storage = s.get(peerId);
    if(!storage) {
      s.set(peerId, storage = new Map());
    }

    storage.set(storageKey, media = document.createElement(doc.type === 'round' || doc.type === 'video' ? 'video' : 'audio'));

    if(doc.type === 'round') {
      media.setAttribute('playsinline', 'true');
    }

    const details: MediaDetails = {
      peerId,
      mid,
      storageKey,
      docId: doc.id,
      doc,
      message,
      clean,
      isScheduled: message.pFlags.is_scheduled
    };

    this.mediaDetails.set(media, details);
    this.bindMediaMiddleware(media, middleware);

    media.volume = 1;

    this.container.append(media);

    media.addEventListener('play', this.onPlay);
    media.addEventListener('pause', this.onPause);
    media.addEventListener('ended', this.onEnded);
    media.addEventListener('error', this.onError);
    trackMediaPosition(media, doc, this.managers, () => this.playingMedia === media);

    // * listened once it plays: a seek of a paused one (a link to a moment of it, the progress bar) fires a
    // * `timeupdate` too, with nothing played
    if(doc.type !== 'audio' && message?.pFlags.media_unread && message.fromId !== rootScope.myId) {
      media.addEventListener('playing', () => {
        this.managers.appMessagesManager.readMessages(peerId, [mid]);
      }, {once: true});
    }

    const deferred = deferredPromise<void>();
    if(autoload) {
      deferred.resolve();
    } else {
      const w = message.pFlags.is_scheduled ? this.waitingScheduledMediaForLoad : this.waitingMediaForLoad;
      let waitingStorage = w.get(peerId);
      if(!waitingStorage) {
        w.set(peerId, waitingStorage = new Map());
      }

      waitingStorage.set(storageKey, deferred);
      details.load = deferred;
    }

    deferred.then(() => {
      if(doc.supportsStreaming || (apiManagerProxy.getCacheContext(doc)).url) {
        this.onMediaDocumentLoad(media);
      } else {
        let set = this.waitingDocumentsForLoad[doc.id];
        if(!set) {
          set = this.waitingDocumentsForLoad[doc.id] = new Set();
        }

        set.add(media);
        appDownloadManager.downloadMediaURL({media: doc});
      }
    });

    return media;
  }

  public getMedia(peerId: PeerId, mid: number, isScheduled?: boolean) {
    const s = (isScheduled ? this.scheduled : this.media).get(peerId);
    return s?.get(mid);
  }

  private onMediaDocumentLoad = async(media: HTMLMediaElement) => {
    const details = this.mediaDetails.get(media);
    if(!details) {
      return;
    }

    const doc = await this.managers.appDocsManager.getDoc(details.docId);
    if(this.mediaDetails.get(media) !== details) {
      return;
    }
    if(doc.type === 'audio' && doc.supportsStreaming && SHOULD_USE_SAFARI_FIX) {
      this.handleSafariStreamable(media);
    }

    const cacheContext = apiManagerProxy.getCacheContext(doc);
    // playback needs the blob URL alive for seeks/loops: pin it until the media element is removed
    details.unpin?.();
    details.unpin = pinObjectURL(cacheContext.url);
    media.src = cacheContext.url;

    if(this.playingMedia === media) {
      media.playbackRate = this.playbackRate;

      if(doc.type === 'audio') {
        media.loop = this.loop;
      }
    }

    const set = this.waitingDocumentsForLoad[doc.id];
    if(set) {
      set.delete(media);

      if(!set.size) {
        delete this.waitingDocumentsForLoad[doc.id];
      }
    }
  };

  private bindMediaMiddleware(media: HTMLMediaElement, middleware?: Middleware) {
    if(!middleware) {
      return;
    }

    const details = this.mediaDetails.get(media);
    if(!details) {
      return;
    }

    const consumers = details.consumers ??= new Set();
    if(consumers.has(middleware)) {
      return;
    }

    consumers.add(middleware);
    details.clean = false;
    middleware.onClean(() => {
      if(this.mediaDetails.get(media) !== details) {
        return;
      }

      consumers.delete(middleware);
      if(consumers.size) {
        return;
      }

      this.releaseMedia(media);
    });
  }

  private isMessageFile(message: Message.message, doc: Document.document, isScheduled: boolean) {
    if(message.peerId === undefined || message.mid === undefined) {
      return false;
    }

    const current = this.getMirroredMessage(message.peerId, message.mid, message, isScheduled);
    return (getMediaFromMessage(current, true) as Document.document)?.id === doc.id;
  }

  /**
   * The tab's copy of a message by its id, in the store of `like`: a welcome message's ids are its store's own, as a
   * scheduled one's, and the history's message of the same id is another one
   */
  private getMirroredMessage(peerId: PeerId, mid: number, like: Message.message | undefined, isScheduled?: boolean) {
    if(like && getMessageChatType(like, isScheduled) === ChatType.Welcome) {
      return apiManagerProxy.getMessageFromStorage(`${peerId}_welcome`, mid) as Message.message;
    }

    return apiManagerProxy.getMessageByPeerOrScheduled(peerId, mid, isScheduled) as Message.message;
  }

  // * nothing holds it any more: it goes, or once it stops if it plays - or is about to: asked to play (a list went on to
  // * it), it is the playing one only once the browser says so
  private releaseMedia(media: HTMLMediaElement) {
    if(media === this.playingMedia || !media.paused) {
      const details = this.mediaDetails.get(media);
      if(details) {
        details.clean = true;
      }
    } else {
      this.removeMedia(media);
    }
  }

  public holdMedia(media: HTMLMediaElement, middleware: Middleware) {
    if(this.mediaDetails.has(media)) {
      this.bindMediaMiddleware(media, middleware);
    }
  }

  private removeMedia(media: HTMLMediaElement) {
    const details = this.mediaDetails.get(media);
    if(!details) {
      return;
    }

    clearMediaElementSource(media);
    details.unpin?.();
    details.unpin = undefined;
    if(!details.replaced) {
      this.forgetStorageKey(details);
    }

    this.waitingDocumentsForLoad[details.docId]?.delete(media);
    media.remove();
    this.mediaDetails.delete(media);
  }

  /** An edit put another file in the message: the old file's track gives its place up to the new one's; rows still showing it keep it until they go */
  private replaceMedia(media: HTMLMediaElement) {
    const details = this.mediaDetails.get(media);
    if(!details) {
      return;
    }

    this.forgetStorageKey(details);
    details.replaced = true;
    if(!details.consumers?.size) {
      this.releaseMedia(media);
    }
  }

  private forgetStorageKey(details: MediaDetails) {
    const storage = (details.isScheduled ? this.scheduled : this.media).get(details.peerId);
    storage?.delete(details.storageKey);
    if(!storage?.size) {
      (details.isScheduled ? this.scheduled : this.media).delete(details.peerId);
    }
    const waiting = (details.isScheduled ?
      this.waitingScheduledMediaForLoad :
      this.waitingMediaForLoad).get(details.peerId);
    waiting?.delete(details.storageKey);
    if(!waiting?.size) {
      (details.isScheduled ?
        this.waitingScheduledMediaForLoad :
        this.waitingMediaForLoad).delete(details.peerId);
    }
  }

  // safari подгрузит последний чанк и песня включится,
  // при этом этот чанк нельзя руками отдать из SW, потому что браузер тогда теряется
  private handleSafariStreamable(media: HTMLMediaElement) {
    media.addEventListener('play', () => {
      const currentTime = media.currentTime;

      media.addEventListener('progress', () => {
        setCurrentTime(media, media.duration - 1);

        media.addEventListener('progress', () => {
          setCurrentTime(media, currentTime);

          if(!media.paused) {
            safePlay(media);
          }
        }, {once: true});
      }, {once: true});
    });
  }

  // Pass the row's media element so it can load its original file after an edit gives the message key to a replacement.
  public resolveWaitingForLoadMedia(peerId: PeerId, mid: number, isScheduled?: boolean, slot?: number, media?: HTMLMediaElement) {
    const details = media && this.mediaDetails.get(media);
    if(details?.replaced) {
      details.load?.resolve();
      return;
    }

    const w = isScheduled ? this.waitingScheduledMediaForLoad : this.waitingMediaForLoad;
    const storage = w.get(peerId);
    if(!storage) {
      return;
    }

    const storageKey = mid + (slot ?? 0);
    const promise = storage.get(storageKey);
    if(promise) {
      promise.resolve();
      storage.delete(storageKey);

      if(!storage.size) {
        w.delete(peerId);
      }
    }
  }

  public isSafariBuffering(media: HTMLMediaElement) {
    // @ts-ignore
    return !!media.safariBuffering;
  }

  private setSafariBuffering(media: HTMLMediaElement, value: boolean) {
    // @ts-ignore
    media.safariBuffering = value;
  }

  private get mediaSessionOwner() {
    return this.browserVideo || this.playingMedia;
  }

  private async setNewMediadata(message: Message.message, playingMedia = this.playingMedia) {
    if(!playingMedia || this.mediaSessionOwner !== playingMedia || (!this.pip && getAppWindow().document.pictureInPictureElement)) {
      return;
    }

    try {
      await onMediaLoad(playingMedia, undefined, false); // have to wait for load, otherwise on macOS won't set
    } catch(err) {
      // * it can be loaded again by a press on Play
      playingMedia.addEventListener('canplay', () => this.setNewMediadata(message, playingMedia), {once: true});
      return;
    }

    const doc = getMediaFromMessage(message, true) as MyDocument;
    if(!doc) return;

    const artwork: MediaImage[] = [];

    const isVoice = doc.type === 'voice' || doc.type === 'round';
    let title = '', artist = '';

    if(doc.thumbs?.length) {
      const size = doc.thumbs[doc.thumbs.length - 1];
      if(!(size as PhotoSize.photoStrippedSize).bytes) {
        const cacheContext = apiManagerProxy.getCacheContext(doc, size.type);

        if(cacheContext.url) {
          artwork.push({
            src: cacheContext.url,
            sizes: `${(size as PhotoSize.photoSize).w}x${(size as PhotoSize.photoSize).h}`,
            type: 'image/jpeg'
          });
        } else {
          const download = appDownloadManager.downloadMediaURL({media: doc, thumb: size});
          download.then(() => {
            if(this.mediaSessionOwner !== playingMedia || !cacheContext.url) {
              return;
            }

            this.setNewMediadata(message, playingMedia);
          });
        }
      }
    }

    if(isVoice) {
      const author = getVoiceAuthor(message);
      const peerId = author.peerId || message.peerId;
      if(author.name) {
        title = author.name;
      } else if(peerId) {
        title = await getPeerTitle({peerId, plainText: true, onlyFirstName: false});
      }
      artist = I18n.format(doc.type === 'voice' ? 'AttachAudio' : 'AttachRound', true);
    } else {
      const titles = getAudioTitles(doc);
      title = titles?.title || '';
      artist = titles?.performer || '';
    }

    if(!artwork.length) {
      if(IS_APPLE) {
        if(IS_TOUCH_SUPPORTED) {
          artwork.push({
            src: `assets/img/apple-touch-icon-precomposed.png`,
            sizes: '180x180',
            type: 'image/png'
          });
        } else {
          artwork.push({
            src: `assets/img/apple-touch-icon.png`,
            sizes: '180x180',
            type: 'image/png'
          });
        }
      } else {
        [72, 96, 144, 192, 256, 384, 512].forEach((size) => {
          const sizes = `${size}x${size}`;
          artwork.push({
            src: `assets/img/android-chrome-${sizes}.png`,
            sizes,
            type: 'image/png'
          });
        });
      }
    }

    // * the track went while its sender was read (another track, an account switch that stopped it): the
    // * OS media panel is not given the name of what no longer plays
    if(this.mediaSessionOwner !== playingMedia) {
      return;
    }

    const metadata = new MediaMetadata({
      title,
      artist,
      artwork
    });

    this.setMediaMetadata(metadata);
  }

  public setCurrentMediadata() {
    if(!navigator.mediaSession) return;
    const playingMedia = this.mediaSessionOwner;
    const message = playingMedia ? (this.getMessageByMedia(playingMedia) ?? this.singleMediaMessages.get(playingMedia)) : undefined;
    if(playingMedia && message) this.setNewMediadata(message, playingMedia);
    else this.setMediaMetadata(null);
  }

  private getMessageByMedia(media: HTMLMediaElement | undefined): Message.message | undefined {
    return media && this.mediaDetails.get(media)?.message;
  }

  public getPlayingDetails() {
    const {playingMedia} = this;
    if(!playingMedia) {
      return;
    }

    const message = this.getMessageByMedia(playingMedia);
    if(!message) {
      return;
    }

    const details = this.mediaDetails.get(playingMedia);

    return {
      doc: details?.doc || getMediaFromMessage(message, true) as MyDocument,
      message,
      media: playingMedia,
      isSavedMusic: Boolean(message.pFlags.fakeForSavedMusic),
      /** The message was built only to render a row (the music picker's preview list): there is no chat message behind it to open */
      isLocal: Boolean(message.pFlags.local),
      /** Added with a non-zero `slot`: played in isolation, its list loader is empty, so next/previous and looping are not meaningful */
      isSlotted: !!details && details.storageKey !== details.mid,
      playbackParams: this.getPlaybackParams()
    };
  }

  private onPlay = (e: Event) => {
    const media = e.target as HTMLMediaElement;
    const details = this.mediaDetails.get(media);
    if(!details) {
      return;
    }

    const {peerId, mid, message, doc} = details;

    this.resumeAfterCall = false;
    this.pausePipForMedia();

    const previousMedia = this.playingMedia;
    if(previousMedia !== media) {
      this.stop();
      this.setMedia(media, message);
      // * one further than that has been put there by its progress bar; `play` comes late, when a loaded one is already moving
      const position = media.currentTime < 1 && getMediaPosition(doc);
      if(position) setCurrentTime(media, position);

      const verify = (element: MediaItem) => element.mid === mid && element.peerId === peerId;
      const listLoader = this.listLoader;
      const current = listLoader?.current;
      if(!current || !verify(current)) {
        let jumpLength: number | undefined;

        if(listLoader) {
          for(const withOtherSide of [false, true]) {
            const previous = listLoader.getPrevious(withOtherSide);

            let idx = previous.findIndex(verify);
            if(idx !== -1) {
              jumpLength = -(previous.length - idx);
            } else {
              const next = listLoader.getNext(withOtherSide);
              idx = next.findIndex(verify);
              if(idx !== -1) {
                jumpLength = idx + 1;
              }
            }

            if(jumpLength !== undefined) {
              break;
            }
          }
        }

        if(jumpLength) {
          this.go(jumpLength, false);
        } else if(!listLoader?.repositionTo?.(mid, peerId)) {
          this.setTargets({peerId, mid});
        }
      }
    }

    setTimeout(() => {
      if(this.playingMedia !== media) {
        return;
      }

      const playingDetails = this.getPlayingDetails();
      if(playingDetails) {
        this.dispatchEvent('play', playingDetails);
      }
      this.pauseMediaInOtherTabs();
    }, 0);
  };

  private onPause = (e?: Event) => {
    this.dispatchEvent('pause');
  };

  // a failed media goes on counting as playing: the press that should start it again would pause it
  private onError = (e: Event) => {
    (e.target as HTMLMediaElement).pause();
  };

  private onEnded = (e?: Event) => {
    if(e && !e.isTrusted) {
      return;
    }

    this.onPause(e);

    const listLoader = this.listLoader;
    const details = this.getPlayingDetails();
    const isSongOfList = this.playingMediaType === 'audio' && !this.lockedSwitchers && !details?.isSlotted && !!listLoader?.current;
    // * after the last song comes the first one, and a song alone in its list is both
    if(
      this.round &&
      isSongOfList &&
      (this.next() || (!listLoader.getPrevious(false).length && this.play()))
    ) {
      return;
    }

    if(
      this.lockedSwitchers ||
      !listLoader ||
      (!this.round && listLoader.current && !listLoader.getNext(false).length) ||
      !listLoader.getNext(true).length ||
      !this.next()
    ) {
      // * the last song stays in the player, as in tdesktop and on the phones; one of a list to pick from does not
      if(isSongOfList && (!details?.isLocal || details.isSavedMusic)) return;
      this.stop();
      this.dispatchEvent('stop');
    }
  };

  public pauseOtherMedia(except?: HTMLMediaElement) {
    if(this.playingMedia !== except) this.pause();
    if(this.pip && this.pip.video !== except) this.pip.video.pause();
  }

  // The same element can become audible in the post or in PiP, even after the post is gone.
  public watchInlineVideo(video: HTMLVideoElement, source: Middleware) {
    const unsubscribe = () => {
      rootScope.removeEventListener('media_play', onOtherMedia);
      rootScope.removeEventListener('app_locked', mute);
    };
    const release = () => {
      unsubscribe();
      if(this.inlineVideo !== video) return;
      this.inlineVideo = undefined;
      this.setCurrentMediadata();
    };
    const onOtherMedia = () => {
      if(this.pip?.video !== video) video.muted = true;
      release();
    };
    const mute = () => {
      video.muted = true;
      release();
    };
    const update = () => {
      if(video.muted || !video.volume) {
        release();
        return;
      }
      // The browser may deliver volumechange after recording or an audible peek has taken the sound.
      if(PasscodeLockScreenController.getIsLocked() || this.mediaLessPlayback) return mute();

      if(this.inlineVideo === video) return;

      // Pending sound yields to other players too, but must not hear its own handoff.
      unsubscribe();
      if(!video.paused && video.readyState >= video.HAVE_FUTURE_DATA) {
        this.pauseOtherMedia(video);
        this.pauseMediaInOtherTabs();
        this.inlineVideo = video;
        this.setCurrentMediadata();
      }
      rootScope.addEventListener('media_play', onOtherMedia);
      rootScope.addEventListener('app_locked', mute);
    };
    const listeners = new ListenerSetter();
    listeners.add(video)('playing', update);
    listeners.add(video)('volumechange', update);
    listeners.add(video)('ended', release);
    listeners.add(video)('error', release);
    listeners.addCleanup(release);
    source.onClean(() => listeners.removeAll());
  }

  public pauseMediaInOtherTabs() {
    this.skipMediaPlayEvent = true;
    rootScope.dispatchEvent('media_play');
  }

  public toggle(play?: boolean, media = this.playingMedia) {
    if(!media) {
      return false;
    }

    if(media === this.playingMedia) this.resumeAfterCall = false;
    if(play === undefined) {
      play = media.paused;
    }

    if(media.paused !== play) {
      return false;
    }

    if(play) {
      playOrReload(media);
    } else {
      media.pause();
    }

    return true;
  }

  public getPlayingMedia() {
    return this.playingMedia;
  }

  public getGlobalSliderVolume() {
    return this.getVolumeForType(this.playingMediaType);
  }

  /** For voice the 0–100% part sets the shared master and the 100–200% part the voice-only boost, so the boost stays out of `volume` */
  public setGlobalSliderVolume(value: number) {
    if(this.playingMediaType === 'voice') {
      this.boost = Math.max(value - 1, 0);
      this.volume = Math.min(value, 1);
    } else {
      this.volume = value;
    }
  }

  public play = () => {
    return this.toggle(true);
  };

  public pause = () => {
    return this.toggle(false);
  };

  private rewind(media: HTMLMediaElement) {
    this.toggle(false, media);
    setCurrentTime(media, 0);
    simulateEvent(media, 'ended'); // ! important, will be used to hide controls for audio element
  }

  public stop = (media = this.playingMedia, force?: boolean) => {
    if(!media) {
      return false;
    }

    this.rewind(media);

    if(media === this.playingMedia) {
      const details = this.mediaDetails.get(media);
      if(details?.clean) {
        this.removeMedia(media);
      }

      this.clearPlayingMedia();
    }

    if(force) {
      if(!this.mediaSessionOwner) this.setCurrentMediadata();
      this.dispatchEvent('stop');
    }

    return true;
  };

  /**
   * The tab moves to another account: the playback stops, and none of the previous account's media
   * may answer for a message of the new one - the ids of a private chat's messages repeat across accounts.
   */
  public resetForAccountSwitch() {
    this.inlineVideo = undefined;
    this.stop(undefined, true);
    for(const media of [...this.mediaDetails.keys()]) {
      this.removeMedia(media);
    }

    this.listLoader?.cleanup();
    this.listLoader =
      this.searchContext =
      this.willBePlayedMedia =
      undefined;

    // * the OS media panel goes on naming the last track and its sender otherwise, its artwork pinned
    if(navigator.mediaSession) {
      this.setMediaMetadata(null);
    }
  }

  public playItem = (item: MediaItem) => {
    const {peerId, mid} = item;
    const isScheduled = this.searchContext?.isScheduled;
    const media = this.getMedia(peerId, mid, isScheduled) || this.addMediaOfItem(item, isScheduled);
    if(!media) {
      this.stop(undefined, true);
      return;
    }

    playOrReload(media);

    setTimeout(() => {
      this.resolveWaitingForLoadMedia(peerId, mid, isScheduled, undefined, media);
    }, 0);
  };

  /**
   * A row lets go of its track as it goes (its chat closed, its bubble scrolled out of the chat), while the
   * list opened from it still goes on to that track: it is made again from its message, and let go of again
   * once it stops, unless a row has taken it meanwhile.
   */
  private addMediaOfItem({peerId, mid}: MediaItem, isScheduled?: boolean) {
    const message = this.listLoader?.getMessage?.({peerId, mid}) ??
      this.getMirroredMessage(peerId, mid, this.getMessageByMedia(this.playingMedia), isScheduled);
    const doc = getMediaFromMessage(message, true) as MyDocument;
    if(doc?._ !== 'document' || !isPlayableDocument(doc)) {
      return;
    }

    return this.addMedia({message, doc, autoload: false, clean: true});
  }

  public go = (length: number, dispatchJump?: boolean) => {
    const listLoader = this.listLoader;
    if(this.lockedSwitchers || !listLoader) {
      return;
    }

    if(this.playingMediaType === 'audio') {
      return listLoader.goRound(length, dispatchJump);
    } else {
      return listLoader.go(length, dispatchJump);
    }
  };

  private get mediaLessPlayback() {
    return this.lockedSwitchers && !this.playingMedia;
  }

  private pausePipForMedia() {
    const pip = this.pip;
    if(!pip) return;
    pip.video.pause();
    if(pip.inline && !pip.yielded) this.updatePip({...pip, yielded: true});
  }

  // A track that took over from PiP keeps the keys even when paused.
  private get browserVideo() {
    return this.inlineVideo || (this.pip?.yielded && this.playingMedia ? undefined : this.pip?.video);
  }

  private clearPlayingMedia() {
    this.playingMedia = undefined;
    this.playingMediaType = undefined;
    // A muted PiP takes the keys back without a play or volume event.
    if(this.pip?.inline) this.setCurrentMediadata();
  }

  private bindBrowserCallback(cb: (video: HTMLVideoElement | undefined, details: MediaSessionActionDetails) => void) {
    const handler: MediaSessionActionHandler = (details) => {
      if(this.mediaLessPlayback || !this.mediaSessionOwner) return;
      const video = this.browserVideo;
      if(this.inlineVideo) {
        if(details.action === 'pause' || details.action === 'stop') this.inlineVideo.autoplay = false;
        else if(details.action === 'play') this.inlineVideo.autoplay = true;
      }
      cb(video, details);
    };

    return handler;
  }

  public browserPlay = this.bindBrowserCallback((video) => this.toggle(true, video));
  public browserPause = this.bindBrowserCallback((video) => this.toggle(false, video));
  // the track stays in the player, for Play to start it over, as tdesktop: only the plate's cross closes it
  public browserStop = this.bindBrowserCallback((video) => {
    const media = video || this.playingMedia;
    if(!media) return;
    const onStop = this.singleMediaStops.get(media);
    if(onStop && !video) onStop();
    else this.rewind(media);
  });
  public browserSeekBackward = this.bindBrowserCallback((video, details) => this.seekBackward(details, video));
  public browserSeekForward = this.bindBrowserCallback((video, details) => this.seekForward(details, video));
  public browserSeekTo = this.bindBrowserCallback((video, details) => this.seekTo(details, video));
  public browserNext = this.bindBrowserCallback((video) => video || this.next());
  public browserPrevious = this.bindBrowserCallback((video) => video ? this.seekToStart(video) : this.previous());

  public next = () => {
    return this.go(1);
  };

  public previous = () => {
    // * of a song that is over Previous is the one before it, not its own start
    if(!this.playingMedia?.ended && this.seekToStart(this.playingMedia)) {
      return;
    }

    return this.go(-1);
  };

  public seekToStart(media: HTMLMediaElement | undefined) {
    if(media && media.currentTime > 5) {
      setCurrentTime(media, 0);
      this.toggle(true, media);
      return true;
    }

    return false;
  }

  public willBePlayed(media: HTMLMediaElement | undefined) {
    this.willBePlayedMedia = media;
  }

  public getListLoaderFactory() {
    return this.listLoaderFactory;
  }

  public setSearchContext(context: MediaSearchContext) {
    if(deepEqual(this.searchContext, context)) {
      return false;
    }

    this.searchContext = copy(context);
    return true;
  }

  public getSearchContext() {
    return this.searchContext;
  }

  private static defaultLoaderFactory: MediaListLoaderFactory = (options: MediaListLoaderOptions) => new SearchListLoader(options);

  public setTargets(
    current: MediaItem,
    prev?: MediaItem[],
    next?: MediaItem[],
    loaderFactory: MediaListLoaderFactory = AppMediaPlaybackController.defaultLoaderFactory
  ) {
    let listLoader = this.listLoader;
    if(!listLoader || this.listLoaderFactory !== loaderFactory) {
      listLoader?.cleanup();

      listLoader = this.listLoader = loaderFactory({
        loadCount: 10,
        loadWhenLeft: 5,
        processItem: (message: Message.message) => {
          if(message.peerId === undefined || message.mid === undefined) {
            return;
          }

          this.addMedia({message, autoload: false});
          return {peerId: message.peerId, mid: message.mid};
        },
        onJump: (item, older) => {
          this.playItem(item);
        },
        onEmptied: () => {
          this.dispatchEvent('stop');
          this.stop();
        }
      });
      this.listLoaderFactory = loaderFactory;
    } else {
      listLoader.reset();
    }


    if(listLoader instanceof SearchListLoader && this.searchContext) {
      const reverse = this.searchContext.folderId !== undefined ? false : true;
      listLoader.setSearchContext(this.searchContext);
      if(prev) {
        listLoader.setTargets(prev, next ?? [], reverse);
      } else {
        listLoader.reverse = reverse;
      }
    }

    listLoader.setCurrent(current);

    listLoader.load(true);
    listLoader.load(false);
  }

  public setMedia(media: HTMLMediaElement, message?: Message.message, standalone?: boolean) {
    const doc = this.mediaDetails.get(media)?.doc ?? getMediaFromMessage(message, true) as MyDocument;
    // A poll video has no message here and a paid album's first attachment may be a photo.
    const mediaType: PlaybackMediaType = doc?.type === 'voice' || doc?.type === 'round' ? 'voice' :
      media.tagName === 'VIDEO' ? 'video' : 'audio';

    this._playbackRate = this.playbackRates[mediaType];

    this.playingMedia = media;
    this.playingMediaType = mediaType;
    if(!standalone) {
      this.applyVolumeToMedia(media, this.getVolumeForType(mediaType), this.muted, mediaType);
      media.playbackRate = this.playbackRate;
      if(mediaType === 'audio') {
        media.loop = this.loop;
      }
    }

    if('mediaSession' in navigator && message) {
      this.setNewMediadata(message);
    }
  }

  public setSingleMedia({
    media,
    message,
    standalone,
    onStop
  }: {
    media?: HTMLMediaElement,
    message?: Message.message,
    standalone?: boolean,
    /** The Stop key, in place of starting the media over */
    onStop?: VoidFunction
  } = {}) {
    const playingMedia = this.playingMedia;

    const wasPlaying = this.pause();

    // Recording and audible peek take exclusive playback without supplying a media element.
    const onPlay = () => {
      if(media) this.pausePipForMedia();
      else this.pip?.video.pause();
      this.pauseMediaInOtherTabs();
    };
    if(media) {
      if(message) this.singleMediaMessages.set(media, message);
      else this.singleMediaMessages.delete(media);
      if(onStop) this.singleMediaStops.set(media, onStop);
      media.addEventListener('play', onPlay);
    }
    if(!media?.paused) onPlay();

    this.willBePlayed(undefined);
    if(media) this.setMedia(media, message, standalone);
    else this.clearPlayingMedia();
    this.toggleSwitchers(false);

    this.dispatchEvent('singleMedia', media);

    return (playPaused = wasPlaying) => {
      this.toggleSwitchers(true);

      if(playingMedia) {
        const playingMessage = this.getMessageByMedia(playingMedia);
        if(playingMessage) {
          this.setMedia(playingMedia, playingMessage);
          if(media && !playPaused) this.dispatchEvent('playbackRestored');
        } else if(wasPlaying) {
          this.next() || this.previous();
        } else if(this.playingMedia === media) {
          this.dispatchEvent('stop');
        }
      }

      if(this.playingMedia === media) {
        this.clearPlayingMedia();
      }

      if(media) {
        media.removeEventListener('play', onPlay);
      }

      if(playPaused) {
        this.play();
      }
    };
  }

  public toggleSwitchers(enabled: boolean) {
    this.lockedSwitchers = !enabled;
  }

  private updatePip(pip?: AppMediaPlaybackController['pip']) {
    const previous = this.mediaSessionOwner;
    this.pip = pip;
    if(this.mediaSessionOwner !== previous) this.setCurrentMediadata();
  }

  public setPictureInPicture(video: HTMLVideoElement, inline = false) {
    this.updatePip({video, inline, yielded: inline && !!this.playingMedia && !this.playingMedia.paused});

    const listenerSetter = new ListenerSetter();
    listenerSetter.add(video)('leavepictureinpicture', () => {
      if(this.pip?.video === video) {
        this.updatePip();
      }
      listenerSetter.removeAll();
    }, {once: true});

    if(!inline) listenerSetter.add(video)('playing', () => {
      if(this.playingMedia !== video) {
        this.pause();
      }

      this.pauseMediaInOtherTabs();
    });
    return listenerSetter;
  }
}

const appMediaPlaybackController = new AppMediaPlaybackController();
MOUNT_CLASS_TO.appMediaPlaybackController = appMediaPlaybackController;
export default appMediaPlaybackController;

if(import.meta.hot) import.meta.hot.accept();
